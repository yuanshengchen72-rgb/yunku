import { createHash, randomBytes } from "node:crypto";

export interface CloudLibraryTicketPayload {
  tenantId: string;
  userId: string;
  returnTo: string;
}

interface StoredTicket extends CloudLibraryTicketPayload {
  expiresAt: number;
}

function hashTicket(ticket: string): string {
  return createHash("sha256").update(ticket).digest("base64url");
}

export class CloudLibraryTicketStore {
  private readonly tickets = new Map<string, StoredTicket>();

  issue(payload: CloudLibraryTicketPayload, ttlMs = 10 * 60 * 1000): string {
    const ticket = randomBytes(32).toString("base64url");
    this.tickets.set(hashTicket(ticket), {
      ...payload,
      expiresAt: Date.now() + ttlMs
    });
    return ticket;
  }

  consume(ticket: string): CloudLibraryTicketPayload | undefined {
    const key = hashTicket(ticket);
    const value = this.tickets.get(key);
    this.tickets.delete(key);
    if (!value || value.expiresAt <= Date.now()) return undefined;
    return {
      tenantId: value.tenantId,
      userId: value.userId,
      returnTo: value.returnTo
    };
  }
}
