import { describe, expect, it } from "vitest";
import {
  productResolveRequestSchema,
  productResolveResponseSchema
} from "../src/integrations/cloud-library-1688-contract.js";

describe("cloud library 1688 bridge contract", () => {
  it("accepts a product resolve item with a 1688 URL", () => {
    expect(productResolveRequestSchema.parse({
      items: [{ sourceUrl: "https://detail.1688.com/offer/789870588118.html" }]
    }).items).toHaveLength(1);
  });

  it("rejects an empty resolve batch", () => {
    expect(() => productResolveRequestSchema.parse({ items: [] })).toThrow();
  });

  it("never includes token fields in the public response schema", () => {
    expect(productResolveResponseSchema.safeParse({ items: [{ access_token: "secret" }] }).success).toBe(false);
  });
});
