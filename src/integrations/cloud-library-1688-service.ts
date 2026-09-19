import {
  productResolveRequestSchema,
  productResolveResponseSchema,
  type CloudLibraryProductResolveResponse
} from "./cloud-library-1688-contract.js";
import type { Alibaba1688Connector } from "../connectors/alibaba1688/connector.js";
import { AlibabaAuthorizationRequiredError } from "../connectors/alibaba1688/real-connector.js";
import { AlibabaApiError } from "../connectors/alibaba1688/api-client.js";
import { InvalidOfferReferenceError, parseOfferId } from "../domain/offer-id.js";
import type { OfferSnapshot } from "../shared/contracts.js";

export type CloudLibraryBridgeErrorCode =
  | "ALIBABA_AUTH_REQUIRED"
  | "INVALID_PRODUCT_REFERENCE"
  | "UPSTREAM_RATE_LIMITED"
  | "UPSTREAM_PRODUCT_ERROR";

export class CloudLibraryBridgeError extends Error {
  constructor(
    readonly code: CloudLibraryBridgeErrorCode,
    readonly httpStatus: 409 | 422 | 429 | 502,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
  }
}

export class CloudLibrary1688Service {
  constructor(private readonly connector: Alibaba1688Connector) {}

  async resolve(
    tenantId: string,
    request: unknown
  ): Promise<CloudLibraryProductResolveResponse> {
    const parsed = productResolveRequestSchema.parse(request);
    const items = [];
    for (const item of parsed.items) {
      const offerId = parseOfferReference(item.sourceGoodsId ?? item.sourceUrl);
      let snapshot: OfferSnapshot;
      try {
        snapshot = await this.connector.getProductInfo({ tenantId, offerId });
      } catch (error) {
        throw mapBridgeError(error);
      }
      items.push(toResolveItem(snapshot, offerId, item.sourceUrl));
    }
    return productResolveResponseSchema.parse({ items });
  }
}

function parseOfferReference(value: string | undefined): string {
  if (!value) {
    throw new CloudLibraryBridgeError(
      "INVALID_PRODUCT_REFERENCE",
      422,
      "商品项必须包含 1688 商品 ID 或详情链接"
    );
  }
  try {
    return parseOfferId(value);
  } catch (error) {
    if (error instanceof InvalidOfferReferenceError) {
      throw new CloudLibraryBridgeError("INVALID_PRODUCT_REFERENCE", 422, error.message, { cause: error });
    }
    throw error;
  }
}

function toResolveItem(
  snapshot: OfferSnapshot,
  requestedOfferId: string,
  requestedUrl?: string
) {
  const sourceGoodsId = snapshot.offerId || requestedOfferId;
  const sourceUrl = requestedUrl ?? `https://detail.1688.com/offer/${sourceGoodsId}.html`;
  const sourceStock = snapshot.skus.reduce((total, sku) => total + sku.availableStock, 0);
  const minimumPrice = Math.min(...snapshot.skus.map((sku) => sku.priceCents));
  const sourceSnapshot = {
    offerId: snapshot.offerId,
    title: snapshot.title,
    categoryId: snapshot.categoryId,
    imageUrls: snapshot.imageUrls,
    detailHtml: snapshot.detailHtml,
    skus: snapshot.skus,
    importedAt: snapshot.importedAt
  };
  assertNoSecretFields(sourceSnapshot);
  return {
    sourceGoodsId,
    sourceUrl,
    title: snapshot.title,
    ...(minimumPrice >= 0 ? { sourcePrice: (minimumPrice / 100).toFixed(2) } : {}),
    sourceStock,
    ...(snapshot.imageUrls[0] ? { sourceImage: snapshot.imageUrls[0] } : {}),
    media: snapshot.imageUrls.map((url, index) => ({
      type: index === 0 ? "main" : "gallery",
      url
    })),
    attributes: snapshot.skus.flatMap((sku) => Object.entries(sku.attributes).map(([name, value]) => ({ name, value }))),
    skus: snapshot.skus,
    sourceSnapshot
  };
}

function assertNoSecretFields(value: unknown, path = ""): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoSecretFields(item, `${path}[${index}]`));
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, item] of Object.entries(value)) {
    if (/(access[_-]?token|refresh[_-]?token|appsecret|secret|cookie)/i.test(key)) {
      throw new CloudLibraryBridgeError(
        "UPSTREAM_PRODUCT_ERROR",
        502,
        `商品响应包含禁止返回的字段（${path ? `${path}.` : ""}${key}）`
      );
    }
    assertNoSecretFields(item, `${path ? `${path}.` : ""}${key}`);
  }
}

function mapBridgeError(error: unknown): CloudLibraryBridgeError {
  if (error instanceof CloudLibraryBridgeError) return error;
  if (error instanceof AlibabaAuthorizationRequiredError) {
    return new CloudLibraryBridgeError("ALIBABA_AUTH_REQUIRED", 409, "请先授权 1688 账号", { cause: error });
  }
  if (error instanceof AlibabaApiError) {
    const text = `${error.code ?? ""} ${error.message}`;
    if (/429|rate|频率|限流/i.test(text)) {
      return new CloudLibraryBridgeError("UPSTREAM_RATE_LIMITED", 429, "1688 接口当前受限，请稍后重试", { cause: error });
    }
    return new CloudLibraryBridgeError("UPSTREAM_PRODUCT_ERROR", 502, "1688 商品接口返回失败", { cause: error });
  }
  return new CloudLibraryBridgeError("UPSTREAM_PRODUCT_ERROR", 502, "获取 1688 商品失败", { cause: error });
}
