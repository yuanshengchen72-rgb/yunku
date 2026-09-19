import { randomUUID } from "node:crypto";

interface OAuthState {
  returnTo: string;
  expiresAt: number;
  cloudLibrary?: {
    tenantId: string;
    userId: string;
  };
}

export interface CloudLibraryOAuthState {
  returnTo: string;
  tenantId: string;
  userId: string;
}

export function isSafeReturnTo(value: string): boolean {
  return value.startsWith("/") && !value.startsWith("//");
}

export class OAuthStateStore {
  private readonly states = new Map<string, OAuthState>();

  issue(returnTo = "/", ttlMs = 10 * 60 * 1000): string {
    const state = `dc_${randomUUID()}`;
    this.states.set(state, { returnTo: this.safeReturnTo(returnTo), expiresAt: Date.now() + ttlMs });
    return state;
  }

  issueCloudLibrary(
    input: CloudLibraryOAuthState,
    ttlMs = 10 * 60 * 1000
  ): string {
    const state = `cl_${randomUUID()}`;
    this.states.set(state, {
      returnTo: this.safeReturnTo(input.returnTo),
      cloudLibrary: {
        tenantId: input.tenantId,
        userId: input.userId
      },
      expiresAt: Date.now() + ttlMs
    });
    return state;
  }

  consume(state: string): OAuthState | undefined {
    const value = this.states.get(state);
    this.states.delete(state);
    if (!value || value.expiresAt <= Date.now()) return undefined;
    return value;
  }

  isDianchaoState(state: string): boolean {
    return state.startsWith("dc_");
  }

  isCloudLibraryState(state: string): boolean {
    return state.startsWith("cl_");
  }

  toCloudLibraryState(value: OAuthState): CloudLibraryOAuthState | undefined {
    if (!value.cloudLibrary) return undefined;
    return {
      returnTo: value.returnTo,
      tenantId: value.cloudLibrary.tenantId,
      userId: value.cloudLibrary.userId
    };
  }

  private safeReturnTo(value: string): string {
    return isSafeReturnTo(value) ? value : "/";
  }
}
