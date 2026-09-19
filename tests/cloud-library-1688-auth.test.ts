import { describe, expect, it } from "vitest";
import { buildApp } from "../src/server/app.js";
import type { ServerConfig } from "../src/server/config.js";
import { CloudLibraryTicketStore } from "../src/server/cloud-library-ticket-store.js";
import { AlibabaOAuthClient } from "../src/connectors/alibaba1688/oauth.js";
import {
  EncryptedInMemoryAlibabaAuthorizationRepository,
  TokenCipher
} from "../src/connectors/alibaba1688/auth-store.js";

const testConfig: ServerConfig = {
  nodeEnv: "test",
  port: 3000,
  webOrigin: "http://localhost:5173",
  cloudLibraryOrigin: "http://localhost:18107",
  cloudLibraryServiceToken: "cloud-service-token",
  alibabaAppKey: "3255489",
  alibabaCallbackUrl: "https://dianchao1688.com/api/auth/1688/callback",
  alibabaAuthorizeUrl: "https://auth.1688.com/oauth/authorize",
  alibabaGatewayUrl: "https://gw.open.1688.com",
  connectorMode: "mock",
  devAuthEnabled: true
};

describe("cloud library 1688 authorization handoff", () => {
  it("consumes a cloud-library ticket once", () => {
    const tickets = new CloudLibraryTicketStore();
    const ticket = tickets.issue({
      tenantId: "tenant:a",
      userId: "user:a",
      returnTo: "/goods/goods_list"
    });

    expect(tickets.consume(ticket)?.tenantId).toBe("tenant:a");
    expect(tickets.consume(ticket)).toBeUndefined();
  });

  it("rejects an external returnTo URL", async () => {
    const oauthClient = new AlibabaOAuthClient({
      appKey: testConfig.alibabaAppKey,
      appSecret: "test-secret",
      callbackUrl: testConfig.alibabaCallbackUrl,
      authorizeUrl: testConfig.alibabaAuthorizeUrl,
      gatewayUrl: testConfig.alibabaGatewayUrl
    });
    const app = await buildApp({ config: testConfig, oauthClient });
    const response = await app.inject({
      method: "GET",
      url: "/api/integrations/cloud-library/1688/authorize?returnTo=https%3A%2F%2Fevil.example%2Fcallback",
      headers: {
        authorization: "Bearer cloud-service-token",
        "x-cloud-library-tenant": "tenant:a",
        "x-cloud-library-user": "user:a",
        "x-cloud-library-request-id": "00000000-0000-4000-8000-000000000001"
      }
    });

    expect(response.statusCode).toBe(400);
    await app.close();
  });

  it("returns a bound authorize URL and a masked status without tokens", async () => {
    const authorizations = new EncryptedInMemoryAlibabaAuthorizationRepository(
      new TokenCipher(Buffer.alloc(32, 4))
    );
    await authorizations.upsert({
      tenantId: "tenant:a",
      alibabaUserId: "account-123456",
      accessToken: "secret-access-token",
      refreshToken: "secret-refresh-token",
      accessTokenExpiresAt: new Date(Date.now() + 60_000)
    });
    const oauthClient = new AlibabaOAuthClient({
      appKey: testConfig.alibabaAppKey,
      appSecret: "test-secret",
      callbackUrl: testConfig.alibabaCallbackUrl,
      authorizeUrl: testConfig.alibabaAuthorizeUrl,
      gatewayUrl: testConfig.alibabaGatewayUrl
    });
    const app = await buildApp({ config: testConfig, authorizations, oauthClient });

    const authorize = await app.inject({
      method: "GET",
      url: "/api/integrations/cloud-library/1688/authorize?returnTo=%2Fgoods%2Fgoods_list",
      headers: {
        authorization: "Bearer cloud-service-token",
        "x-cloud-library-tenant": "tenant:a",
        "x-cloud-library-user": "user:a",
        "x-cloud-library-request-id": "00000000-0000-4000-8000-000000000002"
      }
    });
    expect(authorize.statusCode).toBe(200);
    const url = new URL(authorize.json<{ url: string }>().url);
    expect(url.searchParams.get("client_id")).toBe("3255489");
    expect(url.searchParams.get("redirect_uri")).toBe(testConfig.alibabaCallbackUrl);
    expect(url.searchParams.get("state")).toMatch(/^cl_/);

    const status = await app.inject({
      method: "GET",
      url: "/api/integrations/cloud-library/1688/authorization",
      headers: {
        authorization: "Bearer cloud-service-token",
        "x-cloud-library-tenant": "tenant:a",
        "x-cloud-library-request-id": "00000000-0000-4000-8000-000000000003"
      }
    });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({ status: "authorized" });
    expect(status.body).not.toContain("secret-access-token");
    expect(status.body).not.toContain("secret-refresh-token");
    await app.close();
  });

  it("exchanges a cloud-library state and redirects with a one-time ticket", async () => {
    const authorizations = new EncryptedInMemoryAlibabaAuthorizationRepository(
      new TokenCipher(Buffer.alloc(32, 5))
    );
    const tickets = new CloudLibraryTicketStore();
    const oauthClient = new AlibabaOAuthClient({
      appKey: testConfig.alibabaAppKey,
      appSecret: "test-secret",
      callbackUrl: testConfig.alibabaCallbackUrl,
      authorizeUrl: testConfig.alibabaAuthorizeUrl,
      gatewayUrl: testConfig.alibabaGatewayUrl,
      fetchImplementation: (async () => new Response(JSON.stringify({
        access_token: "access-token",
        refresh_token: "refresh-token",
        expires_in: 3600,
        memberId: "b2b-cloud-user"
      }), { status: 200 })) as typeof fetch
    });
    const app = await buildApp({
      config: testConfig,
      authorizations,
      oauthClient,
      cloudLibraryTickets: tickets
    });
    const authorize = await app.inject({
      method: "GET",
      url: "/api/integrations/cloud-library/1688/authorize?returnTo=%2Fgoods%2Fgoods_list",
      headers: {
        authorization: "Bearer cloud-service-token",
        "x-cloud-library-tenant": "tenant:callback",
        "x-cloud-library-user": "user:callback",
        "x-cloud-library-request-id": "00000000-0000-4000-8000-000000000004"
      }
    });
    const state = new URL(authorize.json<{ url: string }>().url).searchParams.get("state");
    const callback = await app.inject({
      method: "GET",
      url: `/api/auth/1688/callback?code=one-time-code&state=${encodeURIComponent(state!)}`
    });
    expect(callback.statusCode).toBe(302);
    const redirect = new URL(callback.headers.location!);
    expect(redirect.origin).toBe(testConfig.cloudLibraryOrigin);
    expect(redirect.pathname).toBe("/goods/goods_list");
    const ticket = redirect.searchParams.get("cloud_ticket");
    expect(ticket).toBeTruthy();
    expect(tickets.consume(ticket!)).toMatchObject({
      tenantId: "tenant:callback",
      userId: "user:callback",
      returnTo: "/goods/goods_list"
    });
    expect(tickets.consume(ticket!)).toBeUndefined();
    const stored = await authorizations.findByTenantId("tenant:callback");
    expect(stored?.alibabaUserId).toBe("b2b-cloud-user");
    expect(await authorizations.findByTenantId("tenant:b2b-cloud-user")).toBeUndefined();
    await app.close();
  });

  it("consumes a cloud-library ticket only for its bound tenant", async () => {
    const authorizations = new EncryptedInMemoryAlibabaAuthorizationRepository(
      new TokenCipher(Buffer.alloc(32, 6))
    );
    await authorizations.upsert({
      tenantId: "tenant:consume",
      alibabaUserId: "account-9988",
      accessToken: "secret-access-token",
      refreshToken: "secret-refresh-token",
      accessTokenExpiresAt: new Date(Date.now() + 60_000)
    });
    const tickets = new CloudLibraryTicketStore();
    const ticket = tickets.issue({
      tenantId: "tenant:consume",
      userId: "user:consume",
      returnTo: "/goods/goods_list"
    });
    const app = await buildApp({ config: testConfig, authorizations, cloudLibraryTickets: tickets });

    const wrongTenant = await app.inject({
      method: "POST",
      url: "/api/integrations/cloud-library/1688/authorization:consume",
      headers: {
        authorization: "Bearer cloud-service-token",
        "x-cloud-library-tenant": "tenant:other",
        "x-cloud-library-request-id": "00000000-0000-4000-8000-000000000005"
      },
      payload: { ticket }
    });
    expect(wrongTenant.statusCode).toBe(400);

    const replay = await app.inject({
      method: "POST",
      url: "/api/integrations/cloud-library/1688/authorization:consume",
      headers: {
        authorization: "Bearer cloud-service-token",
        "x-cloud-library-tenant": "tenant:consume",
        "x-cloud-library-request-id": "00000000-0000-4000-8000-000000000006"
      },
      payload: { ticket }
    });
    expect(replay.statusCode).toBe(400);

    const freshTicket = tickets.issue({
      tenantId: "tenant:consume",
      userId: "user:consume",
      returnTo: "/goods/goods_list"
    });
    const consumed = await app.inject({
      method: "POST",
      url: "/api/integrations/cloud-library/1688/authorization:consume",
      headers: {
        authorization: "Bearer cloud-service-token",
        "x-cloud-library-tenant": "tenant:consume",
        "x-cloud-library-request-id": "00000000-0000-4000-8000-000000000007"
      },
      payload: { ticket: freshTicket }
    });
    expect(consumed.statusCode).toBe(200);
    expect(consumed.json()).toMatchObject({ status: "authorized" });
    expect(consumed.body).not.toContain("secret-access-token");
    await app.close();
  });
});
