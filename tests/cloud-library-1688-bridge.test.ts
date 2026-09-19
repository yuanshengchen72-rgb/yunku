import { describe, expect, it } from "vitest";
import { buildApp } from "../src/server/app.js";
import type { ServerConfig } from "../src/server/config.js";
import {
  EncryptedInMemoryAlibabaAuthorizationRepository,
  TokenCipher
} from "../src/connectors/alibaba1688/auth-store.js";
import type { Alibaba1688Connector } from "../src/connectors/alibaba1688/connector.js";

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

const connector: Alibaba1688Connector = {
  async getProductInfo() {
    return {
      offerId: "789870588118",
      title: "商品标题",
      categoryId: "cat-1",
      imageUrls: ["https://img.example/main.jpg", "https://img.example/detail.jpg"],
      detailHtml: "<p>详情</p>",
      skus: [{
        sourceSkuId: "sku-1",
        attributes: { 颜色: "红色" },
        priceCents: 1250,
        availableStock: 8
      }],
      importedAt: new Date().toISOString()
    };
  },
  async searchOffers() {
    return { items: [], page: 1, pageSize: 20, total: 0 };
  }
};

function headers() {
  return {
    authorization: "Bearer cloud-service-token",
    "x-cloud-library-tenant": "tenant:a",
    "x-cloud-library-request-id": "00000000-0000-4000-8000-000000000010"
  };
}

describe("cloud library 1688 product bridge", () => {
  it("resolves a URL through the authorized tenant connector", async () => {
    const authorizations = new EncryptedInMemoryAlibabaAuthorizationRepository(
      new TokenCipher(Buffer.alloc(32, 6))
    );
    await authorizations.upsert({
      tenantId: "tenant:a",
      alibabaUserId: "account-a",
      accessToken: "secret-access-token"
    });
    const app = await buildApp({ config: testConfig, connector, authorizations });
    const response = await app.inject({
      method: "POST",
      url: "/api/integrations/cloud-library/1688/products:resolve",
      headers: headers(),
      payload: { items: [{ sourceUrl: "https://detail.1688.com/offer/789870588118.html" }] }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().items[0]).toMatchObject({
      sourceGoodsId: "789870588118",
      title: "商品标题",
      sourcePrice: "12.50",
      sourceStock: 8
    });
    expect(response.body).not.toContain("access_token");
    expect(response.body).not.toContain("secret-access-token");
    await app.close();
  });

  it("maps an unauthorized tenant to 409", async () => {
    const app = await buildApp({ config: testConfig, connector });
    const response = await app.inject({
      method: "POST",
      url: "/api/integrations/cloud-library/1688/products:resolve",
      headers: headers(),
      payload: { items: [{ sourceGoodsId: "789870588118" }] }
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("ALIBABA_AUTH_REQUIRED");
    await app.close();
  });
});
