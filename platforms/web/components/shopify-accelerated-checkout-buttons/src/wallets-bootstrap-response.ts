import { parseBuyerConsent, type WalletBuyerConsent } from "./wallets-buyer-consent";
import type { PortableWalletsContext } from "./wallets-portable-adapter";

/** The slice of the storefront wallet bootstrap response Checkout Kit reads. */
export interface WalletBootstrapResponse {
  /** PW's `wallet-configs`, passed through as received: PW reads fields Checkout Kit does not. */
  readonly walletConfigs: ReadonlyArray<unknown>;
  readonly flags: ReadonlyArray<string>;
  readonly variantConfigs: ReadonlyArray<WalletBootstrapVariant>;
  /** Set for a cart bootstrap; `null` for a Buy Now (product) bootstrap. */
  readonly cart: { readonly requiresShipping: boolean; readonly hasSellingPlan: boolean } | null;
  readonly buyerCountry: string;
  readonly buyerCurrency: string;
  /** Leniently parsed: a malformed notice is left out, never failing the bootstrap. */
  readonly buyerConsent: WalletBuyerConsent;
  /**
   * The shop's numeric ID, for PW's telemetry. Left out when the response has none, as from
   * a storefront that predates it, or when it isn't a positive integer.
   */
  readonly shopId?: string;
}

export interface WalletBootstrapVariant {
  /** The variant's numeric ID. */
  readonly id: string;
  readonly requiresShipping: boolean;
}

/** The selected variant and selling plan in Buy Now. */
export interface WalletBootstrapSelection {
  readonly variantId?: string | undefined;
  readonly sellingPlanId?: string | undefined;
}

/**
 * Validates the bootstrap response, so a malformed one fails as a bootstrap failure rather
 * than reaching PW. Unknown fields are ignored. `recommendedWallet` and `fallbackWallet`
 * are not read yet.
 */
export function parseWalletBootstrapResponse(payload: unknown): WalletBootstrapResponse {
  if (!isRecord(payload)) throw invalid("response");

  const walletConfigs = payload.walletConfigs;
  if (!Array.isArray(walletConfigs) || !walletConfigs.every(isWalletConfig)) {
    throw invalid("walletConfigs");
  }
  const flags = payload.flags ?? [];
  if (!Array.isArray(flags) || !flags.every((flag) => typeof flag === "string")) {
    throw invalid("flags");
  }
  const variants = payload.variantConfigs ?? [];
  if (!Array.isArray(variants) || !variants.every(isVariant)) throw invalid("variantConfigs");
  const cart = payload.cart ?? null;
  if (cart !== null && !isRecord(cart)) throw invalid("cart");
  const { buyerCountry, buyerCurrency } = payload;
  if (!isNonEmptyString(buyerCountry)) throw invalid("buyerCountry");
  if (!isNonEmptyString(buyerCurrency)) throw invalid("buyerCurrency");
  const shopId = shopIdentifier(payload.shopId);

  return {
    walletConfigs,
    flags: flags as ReadonlyArray<string>,
    variantConfigs: variants.map((variant) => ({
      id: String(variant.id),
      requiresShipping: shippingRequired(variant.requiresShipping),
    })),
    cart:
      cart === null
        ? null
        : {
            requiresShipping: shippingRequired(cart.requiresShipping),
            hasSellingPlan: cart.hasSellingPlan === true,
          },
    buyerCountry,
    buyerCurrency,
    buyerConsent: parseBuyerConsent(payload.buyerConsent),
    ...(shopId === undefined ? {} : { shopId }),
  };
}

// Storefronts send a number. The transport's parse returns it as a string, and
// `createWalletBootstrapInput` parses that result again, so both forms are read.
function shopIdentifier(value: unknown): string | undefined {
  const id = typeof value === "string" && /^[1-9]\d*$/.test(value) ? Number(value) : value;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? String(id) : undefined;
}

/**
 * PW's initial context. A cart bootstrap supplies both flags. For Buy Now, shipping comes
 * from the selected variant when the bootstrap lists it, otherwise from any listed variant
 * that needs it, and a selling plan counts when one is selected.
 */
export function portableWalletsContext(
  response: WalletBootstrapResponse,
  selection: WalletBootstrapSelection = {},
): PortableWalletsContext {
  if (response.cart) return response.cart;
  const variant = findVariant(response, selection.variantId);
  return {
    requiresShipping: variant
      ? variant.requiresShipping
      : response.variantConfigs.length === 0 ||
        response.variantConfigs.some((candidate) => candidate.requiresShipping),
    hasSellingPlan: Boolean(selection.sellingPlanId),
  };
}

/**
 * Whether a Buy Now bootstrap lists the variant: one of its product's variants, whose
 * wallets and context the bootstrap already covers.
 */
export function listsVariant(response: WalletBootstrapResponse, variantId: string): boolean {
  return response.cart === null && findVariant(response, variantId) !== undefined;
}

function findVariant(
  response: WalletBootstrapResponse,
  variantId: string | undefined,
): WalletBootstrapVariant | undefined {
  const id = variantId === undefined ? undefined : numericId(variantId);
  return id === undefined
    ? undefined
    : response.variantConfigs.find((candidate) => candidate.id === id);
}

// An unknown flag requires shipping: asking for an address beats skipping a needed one.
function shippingRequired(flag: unknown): boolean {
  return typeof flag === "boolean" ? flag : true;
}

/** The bootstrap's `variantConfigs` use numeric IDs; Checkout Kit takes a `ProductVariant` GID or the number. */
function numericId(id: string): string | undefined {
  return /(\d+)$/.exec(id)?.[1];
}

function isWalletConfig(value: unknown): boolean {
  return isRecord(value) && isNonEmptyString(value.name);
}

function isVariant(value: unknown): value is { id: unknown; requiresShipping?: unknown } {
  return (
    isRecord(value) &&
    (isNonEmptyString(value.id) || (typeof value.id === "number" && Number.isFinite(value.id)))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function invalid(field: string): Error {
  return new Error(`The wallet bootstrap response has an invalid ${field}.`);
}
