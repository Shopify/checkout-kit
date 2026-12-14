/**
 * Console logging verbosity, ordered as a threshold: `debug` is the most
 * verbose and `none` silences everything. Selecting a level emits that level
 * and every more-severe level (e.g. `warn` also emits `error`).
 */
type LogLevel = "debug" | "warn" | "error" | "none";
declare global {
  interface HTMLElementTagNameMap {
    "shopify-accelerated-checkout-buttons": ShopifyAcceleratedCheckoutButtons;
  }
}
type AcceleratedCheckoutLayout = "horizontal" | "vertical";
/**
 * What a buyer picked. `buy_it_now` is the unbranded Buy it now button, and
 * `more_payment_options` the "More payment options" link Buy Now shows under the wallets. New
 * wallets can be added, so handle other names too.
 */
type WalletName = "shop_pay" | "apple_pay" | "google_pay" | "paypal" | "amazon_pay" | "buy_with_prime" | "buy_it_now" | "more_payment_options" | (string & {});
/**
 * Opaque existing-cart reference. It includes the cart's key, so render it only into pages for
 * that buyer, and keep it out of URLs, logs, events and telemetry. Its transport-specific
 * representation is not part of this API.
 */
type CartIdentifier = string;
/** Documented error codes. New codes can be added, so handle unknown codes too. */
type AcceleratedCheckoutErrorCode =
/** No longer purchasable, e.g. out of stock. */
"merchandise_unavailable" |
/**
 * The cart failed validation, such as a merchant rule (Shopify Function) or an invalid
 * gift card recipient; may include `message` with its text.
 */
"cart_validation_rejected" |
/**
 * An input is missing or invalid, such as both `cartId` and `variantId`, a missing
 * `country`, or an invalid `layout`. With `log-level` at `warn`, the console names the input.
 */
"configuration_invalid" |
/** The wallet provider failed to load or launch. */
"wallet_provider_unavailable" |
/**
 * A local Checkout Kit failure: the wallets couldn't set up, a cart update failed, or
 * `onCartRequest` rejected (other than with an `AbortError`) or resolved without a valid
 * `cartId`.
 */
"sdk_error" |
/** The wallet buttons reported an error Checkout Kit doesn't recognize. */
"unknown";
interface AcceleratedCheckoutError {
  code: AcceleratedCheckoutErrorCode | (string & {});
  /** Optional localized text to show the buyer. Render it as plain text. */
  message?: string;
}
/**
 * Whether the wallet buttons are showing. Read it from `availability`, or from the `render` event,
 * which carries it whenever setup settles.
 */
type AcceleratedCheckoutAvailability =
/** Setting up: the element shows a loading skeleton. */
{
  state: "loading";
} |
/** Wallet buttons are showing. */
{
  state: "ready";
  /** The wallets showing, in order. */
  wallets: ReadonlyArray<string>;
  /** Wallets that couldn't load on this device. The others still show. */
  failed: ReadonlyArray<string>;
} |
/**
 * No wallet buttons are showing, and the element renders nothing. `no_wallet`: no wallet applies
 * to this buyer or device, or `wallet-count` is 0. `setup_error`: setup failed; `error` says why.
 */
{
  state: "unavailable";
  reason: "no_wallet" | "setup_error";
};
/** The `render` event's detail: the outcome when setup settles, never `loading`. */
interface AcceleratedCheckoutRenderEventDetail {
  availability: Exclude<AcceleratedCheckoutAvailability, {
    state: "loading";
  }>;
}
/** The `error` event's detail: a new error. The event never reports that an error went away. */
interface AcceleratedCheckoutErrorEventDetail {
  error: AcceleratedCheckoutError;
}
/**
 * What `onCartRequest` receives when a buyer picks a wallet in Buy Now: the element's store
 * context, variant and selling plan at that moment, the wallet, and a signal for the attempt.
 * Quantity isn't an element input, so read it from your own state.
 */
interface AcceleratedCheckoutCartRequestContext {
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
type AcceleratedCheckoutCartRequestHandler = (context: AcceleratedCheckoutCartRequestContext) => Promise<{
  readonly cartId: CartIdentifier;
}>;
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
 * A replay-safe Buy Now patch accepted by `configure()`. It can set Buy Now
 * inputs and can only clear an existing-cart reference.
 */
interface AcceleratedCheckoutBuyNowConfiguration extends AcceleratedCheckoutCommonConfiguration {
  cartId?: null | undefined;
  variantId?: Clearable<string>;
  sellingPlanId?: Clearable<string>;
  onCartRequest?: Clearable<AcceleratedCheckoutCartRequestHandler>;
}
/**
 * A replay-safe existing-cart patch accepted by `configure()`. It can set the
 * cart reference and can only clear Buy Now inputs.
 */
interface AcceleratedCheckoutCartConfiguration extends AcceleratedCheckoutCommonConfiguration {
  cartId?: Clearable<CartIdentifier>;
  variantId?: null | undefined;
  sellingPlanId?: null | undefined;
  onCartRequest?: null | undefined;
}
/**
 * A replay-safe patch accepted by `configure()`. Omitted members preserve
 * their current values; an explicitly supplied `null` or `undefined` clears a
 * member. Cart and Buy Now inputs are mutually exclusive. To switch between
 * cart and Buy Now, clear one's inputs in the patch that sets the other's.
 */
type AcceleratedCheckoutConfiguration = AcceleratedCheckoutBuyNowConfiguration | AcceleratedCheckoutCartConfiguration;
interface AcceleratedCheckoutAttributes {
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
interface AcceleratedCheckoutMethods {
  configure(configuration: AcceleratedCheckoutConfiguration): void;
  cartUpdated(): void;
}
interface AcceleratedCheckoutProperties {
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
type TypedEventListener<Event> = ((event: Event) => void) | {
  handleEvent(event: Event): void;
};
declare class ShopifyAcceleratedCheckoutRenderEvent extends CustomEvent<AcceleratedCheckoutRenderEventDetail> {
  type: "render";
  constructor(detail: AcceleratedCheckoutRenderEventDetail);
}
declare class ShopifyAcceleratedCheckoutErrorEvent extends CustomEvent<AcceleratedCheckoutErrorEventDetail> {
  type: "error";
  constructor(detail: AcceleratedCheckoutErrorEventDetail);
}
interface ShopifyAcceleratedCheckoutEventMap {
  render: ShopifyAcceleratedCheckoutRenderEvent;
  error: ShopifyAcceleratedCheckoutErrorEvent;
}
declare const HTMLElementBase: typeof HTMLElement;
/**
 * Checkout Kit's merchant-facing accelerated checkout wallet element.
 *
 * `storefrontAccessToken` is required: use the storefront's public Storefront API access token,
 * not a private one. Without it the element renders no wallets and reports
 * `configuration_invalid`.
 *
 * `customerAccessToken` is property-only and write-only: it is never reflected into markup, and
 * the element never hands it back. It's a bearer token for the buyer's account, so keep it out
 * of HTML, where a cached page or a session recording could expose it.
 *
 * Wallet styling uses inherited CSS custom properties. Set these on the
 * element or one of its ancestors so the wallet presentation inherits them
 * without a JavaScript styling bridge.
 *
 * An empty attribute or string property is the same as leaving it unset, and a string property
 * reads an empty string while unset, as built-in reflected attributes do. Every
 * property takes only its declared type: a string for the store context and IDs,
 * a number for `walletCount`, and a function for `onCartRequest`. So `walletCount = "2"`, `walletCount = ""` and `country = 124` are
 * invalid, while the `wallet-count="2"` attribute is fine. Invalid input renders
 * no wallets and reports `configuration_invalid`; with `log-level` at `warn`, the console names
 * the input.
 *
 * @attribute store-domain - Shopify domain used for this integration.
 * @attribute country - Current buyer country, such as `CA`.
 * @attribute language - Current buyer language, as a BCP 47 tag (`en`, `pt-BR`) or a Storefront API `LanguageCode` (`EN`, `PT_BR`). Use one of the shop's published languages. It sets the language of the wallet text; languages without translations show English. The first language on a page stays until the page reloads.
 * @attribute storefront-access-token - The storefront's public Storefront API access token. Required.
 * @attribute cart-id - The existing cart for cart mode, as a Storefront API ID. It includes the cart's key, so render it only into pages for that buyer.
 * @attribute variant-id - Selected product variant for Buy Now, as a Storefront API ID such as `gid://shopify/ProductVariant/1`.
 * @attribute selling-plan-id - Optional selling plan for Buy Now, as a Storefront API ID such as `gid://shopify/SellingPlan/1`.
 * @attribute wallet-count - Maximum number of wallets to render, as a non-negative integer. Leave it out (or empty) to show every eligible wallet. On a product page, `1` shows one wallet, as on an Online Store product page. `0` shows none and logs a warning.
 * @attribute layout - Requested `horizontal` (the default) or `vertical` wallet layout.
 * @attribute disabled - Disables the wallet buttons without removing them, for example while the selected variant can't be bought. Changing it updates the buttons in place.
 * @attribute hide-more-payment-options - Hides the "More payment options" link that Buy Now shows under the wallet buttons by default. Cart mode never shows it. Changing it rebuilds the buttons.
 * @attribute log-level - Console logging verbosity: `debug`, `warn`, `error` (the default) or `none`.
 * @attribute telemetry - Set to `false` to turn off the element's anonymous diagnostic metrics. The wallet buttons it loads from Shopify still send their own metrics, logs, error reports and analytics events.
 *
 * @cssprop --shopify-accelerated-checkout-button-block-size - Wallet button height, clamped to 25–55px. Defaults to 42px horizontal or 54px vertical.
 * @cssprop --shopify-accelerated-checkout-button-inline-size - Wallet button height in the horizontal layout (the default); takes precedence over `button-block-size` there. Clamped to 25–55px.
 * @cssprop --shopify-accelerated-checkout-button-border-radius - Wallet button corner radius, as a length such as `8px`, or `9999px` for pill-shaped buttons. Defaults to 4px.
 * @cssprop --shopify-accelerated-checkout-button-box-shadow - Wallet button box shadow. No default.
 * @cssprop --shopify-accelerated-checkout-row-gap - Gap between wallet button rows. Defaults to 8px.
 * @cssprop --shopify-accelerated-checkout-inline-alignment - Alignment of a lone last wallet button in a wrapped row. Defaults to `center`.
 * @cssprop --shopify-accelerated-checkout-skeleton-background-color - Loading skeleton color. Defaults to `#dedede`.
 * @cssprop --shopify-accelerated-checkout-skeleton-animation-duration - Loading skeleton pulse duration. Defaults to `4s`.
 * @cssprop --shopify-accelerated-checkout-skeleton-animation-timing-function - Loading skeleton pulse timing function. Defaults to `ease`.
 * @cssprop --shopify-accelerated-checkout-skeleton-animation-opacity-start - Loading skeleton opacity at rest. Defaults to `1`.
 * @cssprop --shopify-accelerated-checkout-skeleton-animation-opacity-end - Loading skeleton opacity at the pulse's lowest point. Defaults to `0.5`.
 *
 * @csspart buyer-consent - The consent notice shown under the wallet buttons while the cart or the Buy Now variant has a selling plan (a subscription or deferred purchase). It uses the page's font and color at a smaller size. Restyle it, but keep it visible: buyers must see it before paying with a wallet.
 * @csspart buyer-consent-link - A link inside the consent notice, such as the cancellation policy. It opens in a dialog over the page; a modified or middle click opens it in a new tab.
 *
 * @event {ShopifyAcceleratedCheckoutRenderEvent} render - Dispatched when the element publishes a ready or unavailable render outcome. Once the element is unavailable with a setup error, a new setup error dispatches only `error`.
 * @event {ShopifyAcceleratedCheckoutErrorEvent} error - Dispatched for each new error, including the same interaction error in a new wallet attempt. It never reports that an error went away; `error` resets to `undefined` instead.
 *
 * @tagname shopify-accelerated-checkout-buttons
 */
export declare class ShopifyAcceleratedCheckoutButtons extends HTMLElementBase implements AcceleratedCheckoutAttributes, AcceleratedCheckoutMethods, AcceleratedCheckoutProperties {
  #private;
  static observedAttributes: readonly ["store-domain", "country", "language", "storefront-access-token", "cart-id", "variant-id", "selling-plan-id", "wallet-count", "layout", "disabled", "hide-more-payment-options", "telemetry"];
  /**
   * Registers the element and returns the class registered for `name`.
   *
   * Loading the element from the Checkout Kit CDN, with
   * `loadComponents(["shopify-accelerated-checkout-buttons"])`, registers
   * `<shopify-accelerated-checkout-buttons>` for you. Call this to also register it under a
   * custom tag name, such as
   * `customElements.get("shopify-accelerated-checkout-buttons").register("my-checkout-buttons")`.
   * A registry accepts each constructor only once, so every custom name gets its own subclass.
   *
   * Registering a name this class (or a subclass) already owns returns that class.
   *
   * @param name - The tag name. Defaults to `shopify-accelerated-checkout-buttons`.
   * @param registry - The registry to define the element in. Defaults to `customElements`.
   * @throws {Error} If another element already owns `name`.
   */
  static register<T extends typeof ShopifyAcceleratedCheckoutButtons>(this: T, name?: string, registry?: CustomElementRegistry): T;
  constructor();
  connectedCallback(): void;
  disconnectedCallback(): void;
  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void;
  get storeDomain(): string;
  set storeDomain(value: string | null | undefined);
  get country(): string;
  set country(value: string | null | undefined);
  get language(): string;
  set language(value: string | null | undefined);
  /** The existing cart for cart mode. Reads an empty string while unset or invalid. */
  get cartId(): CartIdentifier;
  set cartId(value: CartIdentifier | null | undefined);
  /** The public Storefront API access token. Reads an empty string while unset or invalid. */
  get storefrontAccessToken(): string;
  set storefrontAccessToken(value: string | null | undefined);
  /**
   * Write-only: set it, or clear it with `null`; reading it returns `undefined`. Never reflected
   * into markup: it's a bearer token for the buyer's account.
   */
  set customerAccessToken(value: string | null | undefined);
  get variantId(): string;
  set variantId(value: string | null | undefined);
  get sellingPlanId(): string;
  set sellingPlanId(value: string | null | undefined);
  /**
   * The most wallets to show, or `undefined` for every wallet. Reads `undefined` while invalid.
   */
  get walletCount(): number | undefined;
  set walletCount(value: number | null | undefined);
  /** `horizontal`, the default, is also read while the current input is invalid. */
  get layout(): AcceleratedCheckoutLayout;
  set layout(value: AcceleratedCheckoutLayout | null | undefined);
  /** Whether the wallet buttons are disabled. Reads `false` while the current input is invalid. */
  get disabled(): boolean;
  set disabled(value: boolean | null | undefined);
  /**
   * Whether Buy Now hides its "More payment options" link. Cart mode never shows it. Reads
   * `false` while the current input is invalid.
   */
  get hideMorePaymentOptions(): boolean;
  set hideMorePaymentOptions(value: boolean | null | undefined);
  /**
   * Buy Now only: a function, not an event handler. It creates a cart when a buyer picks a
   * wallet, and resolves with `{ cartId }`. Reads `undefined` while unset or not a function.
   */
  get onCartRequest(): AcceleratedCheckoutCartRequestHandler | undefined;
  set onCartRequest(value: AcceleratedCheckoutCartRequestHandler | null | undefined);
  /**
   * Console logging verbosity: `debug`, `warn`, `error` (the default) or `none`. Each level also
   * logs the more severe ones. Warnings cover a failed setup, a `wallet-count` of 0, and wallet
   * text shown in another language than the one requested.
   */
  get logLevel(): LogLevel;
  set logLevel(value: LogLevel | null | undefined);
  /**
   * Whether the element sends anonymous diagnostic metrics to Shopify. Defaults to `true`. Only
   * `false`, in any letter case, turns them off. Turning them off also discards the measurements
   * that the element has not sent yet. The wallet buttons that the element loads from Shopify
   * send their own diagnostics, and this property does not turn those off.
   */
  get telemetry(): boolean;
  set telemetry(value: boolean | null | undefined);
  get availability(): AcceleratedCheckoutAvailability;
  /**
   * The latest error, or `undefined`. It resets to `undefined` when a cart update or a
   * configuration change starts, and in Buy Now when a new wallet attempt starts. In cart mode, a
   * retry keeps the error until one of those. Each new error dispatches an `error` event.
   */
  get error(): AcceleratedCheckoutError | undefined;
  configure(configuration: AcceleratedCheckoutConfiguration): void;
  /**
   * Call after each change to the cart that `cartId` names, such as an added line or a new
   * quantity. Lines, quantities and totals are read from the cart when a buyer picks a
   * wallet; this refreshes whether the cart requires shipping and has a selling plan,
   * without rebuilding the buttons. Which wallets show is decided when the buttons are set
   * up and is not refreshed. For a different cart, set `cartId` instead. Ignored in Buy Now;
   * before the buttons are ready, the refresh runs once they are. The buttons don't check
   * for an empty cart: hide or remove the element while the cart is empty.
   */
  cartUpdated(): void;
  addEventListener<K extends keyof ShopifyAcceleratedCheckoutEventMap>(type: K, listener: TypedEventListener<ShopifyAcceleratedCheckoutEventMap[K]> | null, options?: boolean | AddEventListenerOptions): void;
  addEventListener<EventType extends keyof HTMLElementEventMap>(type: EventType, listener: (this: HTMLElement, event: HTMLElementEventMap[EventType]) => unknown, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void;
  removeEventListener<K extends keyof ShopifyAcceleratedCheckoutEventMap>(type: K, listener: TypedEventListener<ShopifyAcceleratedCheckoutEventMap[K]> | null, options?: boolean | EventListenerOptions): void;
  removeEventListener<EventType extends keyof HTMLElementEventMap>(type: EventType, listener: (this: HTMLElement, event: HTMLElementEventMap[EventType]) => unknown, options?: boolean | EventListenerOptions): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void;
}
export type { AcceleratedCheckoutAvailability as ShopifyAcceleratedCheckoutAvailability, CartIdentifier as ShopifyAcceleratedCheckoutCartIdentifier, AcceleratedCheckoutCartRequestContext as ShopifyAcceleratedCheckoutCartRequestContext, AcceleratedCheckoutCartRequestHandler as ShopifyAcceleratedCheckoutCartRequestHandler, AcceleratedCheckoutConfiguration as ShopifyAcceleratedCheckoutConfiguration, AcceleratedCheckoutError as ShopifyAcceleratedCheckoutError, AcceleratedCheckoutErrorCode as ShopifyAcceleratedCheckoutErrorCode, ShopifyAcceleratedCheckoutEventMap, AcceleratedCheckoutLayout as ShopifyAcceleratedCheckoutLayout, WalletName as ShopifyAcceleratedCheckoutWalletName, LogLevel as ShopifyCheckoutLogLevel };
