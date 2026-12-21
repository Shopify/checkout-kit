import { isRecord } from "@shopify/embedded-protocol/envelope";

/** The `config.shop_id` of each Shop Pay handler of a copy of a checkout, in its order. */
export function shopIds(checkout: unknown): unknown[] {
  const ucp = isRecord(checkout) ? checkout.ucp : undefined;
  const handlers =
    isRecord(ucp) && isRecord(ucp.payment_handlers)
      ? ucp.payment_handlers["dev.shopify.shop_pay"]
      : undefined;
  return (Array.isArray(handlers) ? handlers : []).map((handler) =>
    isRecord(handler) && isRecord(handler.config) ? handler.config.shop_id : undefined,
  );
}

/**
 * The shop a copy of a checkout is of: the `shop_id` of its first Shop Pay handler that has one, the
 * handler Shopify reads. A string of digits or a number names a shop, so `"01001"`, `"1001"` and
 * `1001` are one shop. Null when the copy names none.
 */
export function shopOf(checkout: unknown): string | null {
  const shopId = shopIds(checkout).find(
    (each) => each !== undefined && each !== null && each !== false,
  );
  const digits = typeof shopId === "number" ? String(shopId) : shopId;
  return typeof digits === "string" && /^\d+$/.test(digits)
    ? digits.replace(/^0+/, "") || null
    : null;
}
