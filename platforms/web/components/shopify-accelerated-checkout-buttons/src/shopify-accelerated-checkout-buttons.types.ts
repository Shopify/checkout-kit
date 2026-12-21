import type { ShopifyAcceleratedCheckoutButtons } from "./shopify-accelerated-checkout-buttons";

// Core's `LogLevel`, declared here so the declaration build needs no files from core
// (`wallets-log-level.test.ts` checks they match).
/**
 * Console logging verbosity, ordered as a threshold: `debug` is the most
 * verbose and `none` silences everything. Selecting a level emits that level
 * and every more-severe level (e.g. `warn` also emits `error`).
 */
export type LogLevel = "debug" | "warn" | "error" | "none";

// The tag `ShopifyAcceleratedCheckoutButtons.register()` uses by default. Both the
// package root and the component entry reach this module, so either import alone
// types `document.createElement("shopify-accelerated-checkout-buttons")`.
declare global {
  interface HTMLElementTagNameMap {
    "shopify-accelerated-checkout-buttons": ShopifyAcceleratedCheckoutButtons;
  }
}

export type AcceleratedCheckoutLayout = "horizontal" | "vertical";

/**
 * What a buyer picked. `buy_it_now` is the unbranded Buy it now button, and
 * `more_payment_options` the "More payment options" link Buy now shows under the wallets. New
 * wallets can be added, so handle other names too.
 */
export type WalletName =
  | "shop_pay"
  | "apple_pay"
  | "google_pay"
  | "paypal"
  | "amazon_pay"
  | "buy_with_prime"
  | "buy_it_now"
  | "more_payment_options"
  | (string & {});

/**
 * Opaque existing-cart reference. It includes the cart's key, so render it only into pages for
 * that buyer, and keep it out of URLs, logs, events and telemetry. Its transport-specific
 * representation is not part of this API.
 */
export type CartIdentifier = string;

/** Documented error codes. New codes can be added, so handle unknown codes too. */
export type AcceleratedCheckoutErrorCode =
  /** No longer purchasable, e.g. out of stock. */
  | "merchandise_unavailable"
  /**
   * The cart failed validation, such as a merchant rule (Shopify Function) or an invalid
   * gift card recipient; may include `message` with its text.
   */
  | "cart_validation_rejected"
  /**
   * An input is missing or invalid, such as both `cartId` and `variantId`, a missing
   * `country`, or an invalid `layout`. With `log-level` at `warn`, the console names the input.
   */
  | "configuration_invalid"
  /** The wallet provider failed to load or launch. */
  | "wallet_provider_unavailable"
  /**
   * A local Checkout Kit failure: the wallets couldn't set up, a cart update failed, or
   * `onCartRequest` rejected (other than with an `AbortError`) or resolved without a valid
   * `cartId`.
   */
  | "sdk_error"
  /** The wallet buttons reported an error Checkout Kit doesn't recognize. */
  | "unknown";

export interface AcceleratedCheckoutError {
  code: AcceleratedCheckoutErrorCode | (string & {});
  /** Optional localized text to show the buyer. Render it as plain text. */
  message?: string;
}

/**
 * Whether the wallet buttons are showing. Read it from `availability`, or from the `render` event,
 * which carries it whenever setup settles.
 */
export type AcceleratedCheckoutAvailability =
  /** Setting up: the element shows a loading skeleton. */
  | { state: "loading" }
  /** Wallet buttons are showing. */
  | {
      state: "ready";
      /** The wallets showing, in order. */
      wallets: ReadonlyArray<string>;
      /** Wallets that couldn't load on this device. The others still show. */
      failed: ReadonlyArray<string>;
    }
  /**
   * No wallet buttons are showing, and the element renders nothing. `no_wallet`: no wallet applies
   * to this buyer or device, or `wallet-count` is 0. `setup_error`: setup failed; `error` says why.
   */
  | { state: "unavailable"; reason: "no_wallet" | "setup_error" };

/** The `render` event's detail: the outcome when setup settles, never `loading`. */
export interface AcceleratedCheckoutRenderEventDetail {
  availability: Exclude<AcceleratedCheckoutAvailability, { state: "loading" }>;
}

/** The `error` event's detail: a new error. The event never reports that an error went away. */
export interface AcceleratedCheckoutErrorEventDetail {
  error: AcceleratedCheckoutError;
}

/** The element's store context: which store and market. */
export interface WalletStoreContext {
  readonly storeDomain: string;
  readonly country: string;
  readonly language: string;
}

/**
 * The inputs that decide which checkout the buttons are for: the store context, and the cart or
 * the Buy now variant and selling plan. Presentation, credentials and `onCartRequest` aren't part
 * of it.
 */
export type WalletInputsSnapshot = CartInputsSnapshot | BuyNowInputsSnapshot;

/** The inputs in cart mode: the store context and the existing cart. */
export type CartInputsSnapshot = WalletStoreContext & {
  readonly cartId: CartIdentifier;
  readonly variantId?: undefined;
  readonly sellingPlanId?: undefined;
};

/** The inputs in Buy now: the store context and the selected variant and selling plan. */
export type BuyNowInputsSnapshot = WalletStoreContext & {
  readonly cartId?: undefined;
  readonly variantId: string;
  readonly sellingPlanId?: string | undefined;
};

/** Internal: what the wallet adapter passes when a buyer picks a wallet in Buy now. */
export interface GetCartRequest {
  /** The element's inputs, in Buy now. */
  readonly inputs: BuyNowInputsSnapshot;
  readonly wallet: string;
  readonly signal: AbortSignal;
}

/**
 * Internal: resolves with the new cart's identifier, which the wallet adapter validates. The
 * element adapts the merchant's `onCartRequest` to this.
 */
export type GetCart = (request: GetCartRequest) => Promise<unknown>;

/**
 * What `onCartRequest` receives when a buyer picks a wallet in Buy now: the element's store
 * context, variant and selling plan at that moment, the wallet, and a signal for the attempt.
 * Quantity isn't an element input, so read it from your own state.
 */
export interface AcceleratedCheckoutCartRequestContext {
  readonly storeDomain: string;
  readonly country: string;
  readonly language: string;
  readonly variantId: string;
  readonly sellingPlanId?: string;
  /**
   * What the buyer picked: a wallet such as `shop_pay`, or `more_payment_options` for the
   * "More payment options" link.
   */
  readonly wallet: WalletName;
  /** Aborts if the buyer cancels or the buttons stop. Then nothing is reported. */
  readonly signal: AbortSignal;
}

/**
 * A function you assign, not an event: Checkout Kit calls it when a buyer picks a wallet in Buy
 * Now, and it creates a cart and resolves with `{ cartId }`.
 *
 * Reject only when there's no cart. If `cartCreate` returns a cart whose item sold out, resolve
 * with it anyway: the buttons detect it and report `merchandise_unavailable`.
 *
 * If you've already told the buyer why, for example that too little is in stock, reject with an
 * error named `AbortError`, such as `new DOMException("Not enough stock", "AbortError")`: the
 * wallet closes, the element doesn't dispatch an `error` event, and the buttons stay ready for the
 * buyer to try again. For a product that needs shipping, Google Pay instead shows a generic error
 * in its sheet until the buyer closes it. Any other rejection, or a missing or invalid `cartId`,
 * ends the attempt, and an `error` event usually reports `sdk_error`. Google Pay can show that
 * failure in its own sheet instead, with no `error` event.
 *
 * Once `context.signal` aborts, because the buyer closed the wallet or the buttons stopped,
 * whatever it resolves or rejects with is ignored and nothing is reported. Pass the signal to
 * `fetch` to stop the request.
 */
export type AcceleratedCheckoutCartRequestHandler = (
  context: AcceleratedCheckoutCartRequestContext,
) => Promise<{ readonly cartId: CartIdentifier }>;

type Clearable<T> = T | null | undefined;

interface AcceleratedCheckoutCommonConfiguration {
  storeDomain?: Clearable<string>;
  country?: Clearable<string>;
  language?: Clearable<string>;
  storefrontAccessToken?: Clearable<string>;
  customerAccessToken?: Clearable<string>;
  walletCount?: Clearable<number>;
  layout?: Clearable<AcceleratedCheckoutLayout>;
  disabled?: Clearable<boolean>;
  hideMorePaymentOptions?: Clearable<boolean>;
  /**
   * `false` turns off the element's anonymous diagnostic metrics, as the `telemetry`
   * property does. The wallet buttons still send their own diagnostics.
   */
  telemetry?: Clearable<boolean>;
}

/**
 * A replay-safe Buy now patch accepted by `configure()`. It can set Buy now
 * inputs and can only clear an existing-cart reference.
 */
export interface AcceleratedCheckoutBuyNowConfiguration extends AcceleratedCheckoutCommonConfiguration {
  cartId?: null | undefined;
  variantId?: Clearable<string>;
  sellingPlanId?: Clearable<string>;
  onCartRequest?: Clearable<AcceleratedCheckoutCartRequestHandler>;
}

/**
 * A replay-safe existing-cart patch accepted by `configure()`. It can set the
 * cart reference and can only clear Buy now inputs.
 */
export interface AcceleratedCheckoutCartConfiguration extends AcceleratedCheckoutCommonConfiguration {
  cartId?: Clearable<CartIdentifier>;
  variantId?: null | undefined;
  sellingPlanId?: null | undefined;
  onCartRequest?: null | undefined;
}

/**
 * A replay-safe patch accepted by `configure()`. Omitted members preserve
 * their current values; an explicitly supplied `null` or `undefined` clears a
 * member. Cart and Buy now inputs are mutually exclusive. To switch between
 * cart and Buy now, clear one's inputs in the patch that sets the other's.
 */
export type AcceleratedCheckoutConfiguration =
  | AcceleratedCheckoutBuyNowConfiguration
  | AcceleratedCheckoutCartConfiguration;

export interface AcceleratedCheckoutAttributes {
  "store-domain"?: string;
  country?: string;
  language?: string;
  "storefront-access-token"?: string;
  "cart-id"?: CartIdentifier;
  "variant-id"?: string;
  "selling-plan-id"?: string;
  "wallet-count"?: number;
  layout?: AcceleratedCheckoutLayout;
  disabled?: boolean;
  "hide-more-payment-options"?: boolean;
  telemetry?: boolean | "true" | "false";
  "log-level"?: LogLevel;
}

export interface AcceleratedCheckoutMethods {
  configure(configuration: AcceleratedCheckoutConfiguration): void;
  cartUpdated(): void;
}

export interface AcceleratedCheckoutProperties {
  storeDomain?: string;
  country?: string;
  language?: string;
  storefrontAccessToken?: string;
  cartId?: CartIdentifier;
  variantId?: string;
  sellingPlanId?: string;
  walletCount: number | undefined;
  layout: AcceleratedCheckoutLayout;
  disabled: boolean;
  hideMorePaymentOptions: boolean;
  onCartRequest: AcceleratedCheckoutCartRequestHandler | undefined;
  telemetry?: boolean;
  logLevel: LogLevel;
  readonly availability: AcceleratedCheckoutAvailability;
  readonly error: AcceleratedCheckoutError | undefined;
}
