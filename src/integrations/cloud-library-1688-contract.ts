import { z } from "zod";

const offerIdSchema = z.string().trim().regex(/^\d{6,30}$/, "1688 商品 ID 格式不正确");
const offerUrlSchema = z.string().trim().url().refine(
  (value) => /^https:\/\/detail\.1688\.com\/offer\/\d{6,30}(?:\.html)?(?:[?#].*)?$/i.test(value),
  "必须是 detail.1688.com 的商品详情链接"
);

export const authorizationRequestSchema = z.object({
  tenantId: z.string().trim().min(1).max(128),
  userId: z.string().trim().min(1).max(128),
  returnTo: z.string().trim().regex(/^\/[^/].*$/, "回跳地址必须是站内相对路径"),
  requestId: z.string().uuid()
}).strict();

export type CloudLibraryAuthorizationRequest = z.infer<typeof authorizationRequestSchema>;

export const authorizationStatusSchema = z.object({
  status: z.enum(["unauthorized", "authorized", "expired"]),
  authorizedAccount: z.string().trim().min(1).max(128).optional(),
  expiresAt: z.iso.datetime().optional()
}).strict();

export type CloudLibraryAuthorizationStatus = z.infer<typeof authorizationStatusSchema>;

const resolveItemSchema = z.object({
  sourceGoodsId: offerIdSchema.optional(),
  sourceUrl: offerUrlSchema.optional()
}).strict().refine(
  (value) => value.sourceGoodsId !== undefined || value.sourceUrl !== undefined,
  "商品项必须包含 sourceGoodsId 或 sourceUrl"
);

export const productResolveRequestSchema = z.object({
  items: z.array(resolveItemSchema).min(1).max(1000)
}).strict();

export type CloudLibraryProductResolveRequest = z.infer<typeof productResolveRequestSchema>;

const mediaSchema = z.record(z.string(), z.unknown());
const attributeSchema = z.record(z.string(), z.unknown());
const skuSchema = z.record(z.string(), z.unknown());

const productResolveItemSchema = z.object({
  sourceGoodsId: offerIdSchema,
  sourceUrl: offerUrlSchema,
  title: z.string().trim().min(1),
  sourcePrice: z.string().optional(),
  sourceStock: z.number().int().nonnegative().optional(),
  sourceImage: z.string().url().optional(),
  media: z.array(mediaSchema),
  attributes: z.array(attributeSchema),
  skus: z.array(skuSchema),
  sourceSnapshot: z.record(z.string(), z.unknown())
}).strict();

export const productResolveResponseSchema = z.object({
  items: z.array(productResolveItemSchema)
}).strict();

export type CloudLibraryProductResolveResponse = z.infer<typeof productResolveResponseSchema>;
