import {
  createWalletsTelemetry,
  TELEMETRY_WALLETS_SURFACE,
  type TelemetryExceptionBoundary,
  type TelemetryWalletsCartUpdateReason,
  type TelemetryWalletsContext,
  type TelemetryWalletsErrorPhase,
  type WalletsTelemetry,
} from "./wallets-metrics";
import { coerceLogLevel, Logger } from "@shopify/checkout-kit-core/checkout/logger";
import type { CheckoutKitTelemetry } from "@shopify/checkout-kit-telemetry";
import { createTelemetry } from "./telemetry";
import {
  createWalletAdapter,
  type WalletAdapterBootstrapReport,
  type WalletAdapterError,
  type WalletAdapterGetCartReport,
  type WalletAdapterSetupErrorReport,
} from "./wallets-adapter";
import stylesText from "./shopify-accelerated-checkout-buttons.css?inline";
import {
  DEFAULT_WALLET_LAYOUT,
  INVALID_INPUT,
  parseBooleanInput,
  parseIdentifier,
  parseWalletCount,
  parseWalletLayout,
  resolveWalletConfiguration,
  type ResolvedWalletConfiguration,
  type WalletConfigurationErrorCode,
  type WalletConfigurationInput,
  type WalletConfigurationInputGroup,
} from "./wallets-configuration";
import {
  ShopifyAcceleratedCheckoutErrorEvent,
  ShopifyAcceleratedCheckoutRenderEvent,
  type ShopifyAcceleratedCheckoutEventMap,
  type TypedEventListener,
} from "./wallets-events";
import { WalletSessionController } from "./wallets-session-controller";
import type {
  CartIdentifier,
  GetCart,
  AcceleratedCheckoutCartRequestHandler,
  AcceleratedCheckoutAvailability,
  AcceleratedCheckoutConfiguration,
  AcceleratedCheckoutError,
  AcceleratedCheckoutLayout,
  LogLevel,
  WalletName,
  AcceleratedCheckoutRenderEventDetail,
  AcceleratedCheckoutAttributes,
  AcceleratedCheckoutMethods,
  AcceleratedCheckoutProperties,
} from "./shopify-accelerated-checkout-buttons.types";

/**
 * Most bootstrap attempts for one bootstrap request that keeps failing setup.
 * A failing session aborts, so without a cap each reconcile (driven by the
 * published error re-entering the host) would re-bootstrap forever and hammer
 * the endpoint. A changed bootstrap request or a start that settles without a
 * setup error resets the budget.
 */
const MAX_BOOTSTRAP_ATTEMPTS = 3;
const HTMLElementBase: typeof HTMLElement =
  globalThis.HTMLElement ?? (Object as unknown as typeof HTMLElement);

// Telemetry first: a configure() patch that turns it off records nothing for its other changes.
const scalarProperties = [
  "telemetry",
  "storeDomain",
  "country",
  "language",
  "storefrontAccessToken",
  "customerAccessToken",
  "cartId",
  "variantId",
  "sellingPlanId",
  "walletCount",
  "layout",
  "disabled",
  "hideMorePaymentOptions",
] as const satisfies ReadonlyArray<keyof AcceleratedCheckoutConfiguration>;

// `logLevel` is not configuration, so `configure()` doesn't take it.
const upgradableProperties = [...scalarProperties, "onCartRequest", "logLevel"] as const;

function toDisplayError({ code, message }: WalletAdapterError): AcceleratedCheckoutError {
  return message === undefined ? { code } : { code, message };
}

function telemetryOutcome(availability: AcceleratedCheckoutRenderEventDetail["availability"]) {
  if (availability.state === "unavailable") {
    return { state: "unavailable", reason: availability.reason } as const;
  }
  return { state: availability.failed.length > 0 ? "partial" : "ready", reason: "none" } as const;
}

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
export class ShopifyAcceleratedCheckoutButtons
  extends HTMLElementBase
  implements
    AcceleratedCheckoutAttributes,
    AcceleratedCheckoutMethods,
    AcceleratedCheckoutProperties
{
  static observedAttributes = [
    "store-domain",
    "country",
    "language",
    "storefront-access-token",
    "cart-id",
    "variant-id",
    "selling-plan-id",
    "wallet-count",
    "layout",
    "disabled",
    "hide-more-payment-options",
    "telemetry",
  ] as const;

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
  static register<T extends typeof ShopifyAcceleratedCheckoutButtons>(
    this: T,
    name: string = "shopify-accelerated-checkout-buttons",
    registry: CustomElementRegistry = customElements,
  ): T {
    const existing = registry.get(name);
    if (existing !== undefined) {
      if (existing === this || existing.prototype instanceof this) return existing as T;
      throw new Error(`Cannot register <${name}>: another element already uses that name.`);
    }
    const element =
      name === "shopify-accelerated-checkout-buttons"
        ? this
        : class extends (this as typeof ShopifyAcceleratedCheckoutButtons) {};
    registry.define(name, element);
    return element as T;
  }

  // Raw values, so the resolver sees exactly what was assigned.
  // Logged-in buyer's Customer Account access token; property-only, never reflected.
  #customerAccessToken: unknown;
  #onCartRequest: unknown;
  // What the buttons call: always the current `onCartRequest`, so replacing one function with
  // another, as a re-rendering host does, needs no new buttons. See the `onCartRequest` setter.
  // Hands the merchant a flat context, and the adapter the `cartId` it resolves with, which the
  // adapter validates.
  readonly #currentGetCart: GetCart = async ({ inputs, wallet, signal }) => {
    const onCartRequest = this.#onCartRequest;
    if (typeof onCartRequest !== "function") throw new TypeError("onCartRequest is not set");
    const result: unknown = await (onCartRequest as AcceleratedCheckoutCartRequestHandler)(
      Object.freeze({
        storeDomain: inputs.storeDomain,
        country: inputs.country,
        language: inputs.language,
        variantId: inputs.variantId,
        // Left out without a plan, as an error leaves out `message`.
        ...(inputs.sellingPlanId === undefined ? {} : { sellingPlanId: inputs.sellingPlanId }),
        wallet,
        signal,
      }),
    );
    return typeof result === "object" && result !== null
      ? (result as { readonly cartId?: unknown }).cartId
      : undefined;
  };
  // Attribute names whose last property value could not be reflected, and is therefore invalid.
  readonly #invalidPropertyValues = new Set<string>();
  #availability: AcceleratedCheckoutAvailability = { state: "loading" };
  // Whether the element has warned about the current `wallet-count` of 0, so it warns once.
  #warnedNoWallets = false;
  #error: AcceleratedCheckoutError | undefined;
  // Whether the current error came while the wallets set up, or after they rendered. Internal,
  // and telemetry's own phase: it decides logging and how often the error is counted.
  #errorPhase: TelemetryWalletsErrorPhase | undefined;
  // What the last setup error log said to fix, so a new input to fix is logged.
  #loggedProblems: ReadonlyArray<string> = [];
  readonly #root: HTMLDivElement;
  readonly #sessions: WalletSessionController;
  #connected = false;
  // Coalesces synchronous configuration changes into one microtask.
  #reconcileScheduled = false;
  // The interaction error published before a Buy Now update applied in place. The reconcile
  // resets it if it is still current.
  #errorBeforeBuyNowUpdate: AcceleratedCheckoutError | undefined;
  #telemetryClient: CheckoutKitTelemetry | undefined;
  #walletsTelemetry: WalletsTelemetry | undefined;
  #pageHideController: AbortController | undefined;
  // Without `startedAt`, no setup ran, so the outcome has no duration.
  #telemetrySetup: { readonly mode: "cart" | "buy_now"; readonly startedAt?: number } | undefined;
  // The running setup until it settles, is replaced, or is counted as unsettled.
  #unsettledSetup: { readonly mode: "cart" | "buy_now"; readonly startedAt: number } | undefined;
  // The invalid configuration the element reports, until the input changes to a valid or
  // incomplete one. It's counted once, the first time the page hides or the element disconnects,
  // so input that the page's script completes in a later task isn't counted as a failure.
  #invalidConfiguration:
    | {
        readonly code: WalletConfigurationErrorCode;
        readonly input: WalletConfigurationInputGroup;
        // Whether the element reported a new unavailable outcome for it, not one it had already.
        readonly outcome: boolean;
        readonly counted: boolean;
      }
    | undefined;
  // Bootstrap-attempt budget for a bootstrap request that keeps failing setup.
  #failedBootstrapSignature: string | undefined;
  #failedBootstrapError: WalletAdapterError | undefined;
  #bootstrapAttempts = 0;

  constructor() {
    super();

    this.#root = document.createElement("div");
    this.#root.className = "wallets";
    this.#root.setAttribute("role", "group");
    this.#root.setAttribute("aria-label", "Accelerated checkout");
    this.#root.setAttribute("data-state", "loading");
    const adapter = createWalletAdapter();
    // Sessions render the wallets in this element's light DOM; see `WalletSessionController`.
    // A custom element's constructor must not add children, so nothing is added until a session
    // starts.
    this.#sessions = new WalletSessionController(adapter, this.#root, this);

    const style = document.createElement("style");
    style.textContent = stylesText;
    // Manual slot assignment, so only the wallets' mount shows; see `WalletSessionController`.
    this.attachShadow({ mode: "open", slotAssignment: "manual" }).append(style, this.#root);
    for (const property of upgradableProperties) this.#upgradeProperty(property);
  }

  connectedCallback(): void {
    for (const property of upgradableProperties) this.#upgradeProperty(property);
    this.#connected = true;
    this.#client?.start();
    this.#listenForPageHide();
    this.#scheduleReconcile();
  }

  disconnectedCallback(): void {
    // Before the shutdown below, which sends what the client holds at once.
    this.#recordUnsettledSetup();
    this.#recordInvalidConfiguration();
    this.#invalidConfiguration = undefined;
    this.#connected = false;
    this.#sessions.stop();
    this.#clearError();
    this.#setAvailability({ state: "loading" }, false);
    this.#pageHideController?.abort();
    this.#pageHideController = undefined;
    this.#stopTelemetry({ keepalive: true });
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    // An attribute value replaces an invalid property value. Check the live attribute, not
    // newValue: an upgrade queues callbacks for markup attributes that a replayed property
    // may already have removed.
    const wasInvalid = this.#invalidPropertyValues.has(name);
    if (this.hasAttribute(name)) this.#invalidPropertyValues.delete(name);
    if (oldValue === newValue) return;
    // `disabled` changes the running buttons in place. Replacing an invalid value is a
    // configuration change, since the element reported it as invalid.
    if (name === "disabled" && !wasInvalid) {
      this.#sessions.setDisabled(this.disabled);
      return;
    }
    // A new variant or selling plan of the same product changes the running buttons in place
    // too. Anything else, such as another product's variant, sets them up again.
    if (
      (name === "variant-id" || name === "selling-plan-id") &&
      !wasInvalid &&
      this.#updateBuyNowInPlace()
    ) {
      return;
    }
    // Cart mode ignores `hide-more-payment-options`, so leave the running buttons to the
    // reconcile, which rebuilds them only when the resolved configuration changes.
    if (name === "hide-more-payment-options") {
      this.#scheduleReconcile();
      return;
    }
    if (name !== "telemetry") {
      this.#configurationChanged();
      return;
    }
    // Telemetry is not wallet configuration, so the running setup goes on, but it records no
    // duration or unsettled count across the change, whose elapsed time would start while
    // telemetry was off. Turning telemetry off discards what the client holds, as
    // <shopify-checkout> does, and the invalid configuration that the element holds.
    if (this.#telemetrySetup) {
      this.#telemetrySetup = { mode: this.#telemetrySetup.mode };
    }
    this.#unsettledSetup = undefined;
    if (!this.telemetry) {
      if (this.#invalidConfiguration) {
        this.#invalidConfiguration = { ...this.#invalidConfiguration, counted: true };
      }
      this.#stopTelemetry({ discardPending: true });
    } else if (this.#connected) this.#client?.start();
  }

  get storeDomain(): string {
    return this.#getString("store-domain");
  }

  set storeDomain(value: string | null | undefined) {
    this.#set("store-domain", value);
  }

  get country(): string {
    return this.#getString("country");
  }

  set country(value: string | null | undefined) {
    this.#set("country", value);
  }

  get language(): string {
    return this.#getString("language");
  }

  set language(value: string | null | undefined) {
    this.#set("language", value);
  }

  /** The existing cart for cart mode. Reads an empty string while unset or invalid. */
  get cartId(): CartIdentifier {
    return this.#getString("cart-id");
  }

  set cartId(value: CartIdentifier | null | undefined) {
    this.#set("cart-id", value);
  }

  /** The public Storefront API access token. Reads an empty string while unset or invalid. */
  get storefrontAccessToken(): string {
    return this.#getString("storefront-access-token");
  }

  set storefrontAccessToken(value: string | null | undefined) {
    this.#set("storefront-access-token", value);
  }

  /**
   * Write-only: set it, or clear it with `null`; reading it returns `undefined`. Never reflected
   * into markup: it's a bearer token for the buyer's account.
   */
  set customerAccessToken(value: string | null | undefined) {
    const normalized = value ?? undefined;
    if (this.#customerAccessToken === normalized) return;
    this.#customerAccessToken = normalized;
    this.#configurationChanged();
  }

  get variantId(): string {
    return this.#getString("variant-id");
  }

  set variantId(value: string | null | undefined) {
    this.#set("variant-id", value);
  }

  get sellingPlanId(): string {
    return this.#getString("selling-plan-id");
  }

  set sellingPlanId(value: string | null | undefined) {
    this.#set("selling-plan-id", value);
  }

  /**
   * The most wallets to show, or `undefined` for every wallet. Reads `undefined` while invalid.
   */
  get walletCount(): number | undefined {
    return orDefault(parseWalletCount(this.#get("wallet-count")), undefined);
  }

  set walletCount(value: number | null | undefined) {
    // A number, or null or undefined for unset; a string, as untyped React 19 JSX or a Vue or
    // Svelte template passes, is invalid. Any number is representable, and the attribute parser
    // rejects the same invalid ones.
    const input: unknown = value;
    if (input == null) this.#set("wallet-count", undefined);
    else this.#set("wallet-count", typeof input === "number" ? String(input) : INVALID_INPUT);
  }

  /** `horizontal`, the default, is also read while the current input is invalid. */
  get layout(): AcceleratedCheckoutLayout {
    return orDefault(parseWalletLayout(this.#get("layout")), DEFAULT_WALLET_LAYOUT);
  }

  set layout(value: AcceleratedCheckoutLayout | null | undefined) {
    this.#set("layout", value);
  }

  /** Whether the wallet buttons are disabled. Reads `false` while the current input is invalid. */
  get disabled(): boolean {
    return orDefault(parseBooleanInput(this.#booleanInput("disabled")), false);
  }

  set disabled(value: boolean | null | undefined) {
    this.#setBoolean("disabled", value);
  }

  /**
   * Whether Buy Now hides its "More payment options" link. Cart mode never shows it. Reads
   * `false` while the current input is invalid.
   */
  get hideMorePaymentOptions(): boolean {
    return orDefault(parseBooleanInput(this.#booleanInput("hide-more-payment-options")), false);
  }

  set hideMorePaymentOptions(value: boolean | null | undefined) {
    this.#setBoolean("hide-more-payment-options", value);
  }

  /**
   * Buy Now only: a function, not an event handler. It creates a cart when a buyer picks a
   * wallet, and resolves with `{ cartId }`. Reads `undefined` while unset or not a function.
   */
  get onCartRequest(): AcceleratedCheckoutCartRequestHandler | undefined {
    const value = this.#onCartRequest;
    return typeof value === "function"
      ? (value as AcceleratedCheckoutCartRequestHandler)
      : undefined;
  }

  set onCartRequest(value: AcceleratedCheckoutCartRequestHandler | null | undefined) {
    const normalized = value ?? undefined;
    if (this.#onCartRequest === normalized) return;
    const replacesFunction =
      typeof this.#onCartRequest === "function" && typeof normalized === "function";
    this.#onCartRequest = normalized;
    // The buttons call it only when a buyer picks a wallet, through `#currentGetCart`, so
    // the next attempt calls the new function. Setting, clearing or invalidating it changes the
    // configuration.
    if (replacesFunction) return;
    this.#configurationChanged();
  }

  /**
   * Console logging verbosity: `debug`, `warn`, `error` (the default) or `none`. Each level also
   * logs the more severe ones. Warnings cover a failed setup, a `wallet-count` of 0, and wallet
   * text shown in another language than the one requested.
   */
  get logLevel(): LogLevel {
    return coerceLogLevel(this.getAttribute("log-level"));
  }

  set logLevel(value: LogLevel | null | undefined) {
    this.#set("log-level", value);
  }

  #logger = new Logger("<shopify-accelerated-checkout-buttons>", () => this.logLevel);

  /**
   * Whether the element sends anonymous diagnostic metrics to Shopify. Defaults to `true`. Only
   * `false`, in any letter case, turns them off. Turning them off also discards the measurements
   * that the element has not sent yet. The wallet buttons that the element loads from Shopify
   * send their own diagnostics, and this property does not turn those off.
   */
  get telemetry(): boolean {
    return this.getAttribute("telemetry")?.toLowerCase() !== "false";
  }

  set telemetry(value: boolean | null | undefined) {
    // Untyped callers, such as React with JSX `telemetry="false"`, can pass a string: strings
    // follow the attribute, and other values coerce as booleans, as in the other elements.
    const input: unknown = value;
    this.#set(
      "telemetry",
      input == null
        ? input
        : String(typeof input === "string" ? input.toLowerCase() !== "false" : Boolean(input)),
    );
  }

  // No client while telemetry is off, so nothing records, flushes or exports.
  get #client(): CheckoutKitTelemetry | undefined {
    if (!this.telemetry) return undefined;
    return (this.#telemetryClient ??= createTelemetry("accelerated_checkouts"));
  }

  // Record before calling merchant code: a listener can remove the element, which shuts the
  // client down. Adapter reports after removal are dropped by the session controller.
  get #recorder(): WalletsTelemetry | undefined {
    const client = this.#client;
    return client && (this.#walletsTelemetry ??= createWalletsTelemetry(client));
  }

  // A shut-down client sends nothing more, so a later `telemetry="false"` holds.
  #stopTelemetry(options: Parameters<CheckoutKitTelemetry["shutdown"]>[0]): void {
    const client = this.#telemetryClient;
    this.#telemetryClient = undefined;
    this.#walletsTelemetry = undefined;
    if (client) void client.shutdown(options);
  }

  #listenForPageHide(): void {
    this.#pageHideController?.abort();
    this.#pageHideController = new AbortController();
    flushTelemetryWhenPageHides(() => this.#flushTelemetry(), this.#pageHideController.signal);
  }

  // Counts the running setup once, the first time the page hides or the element disconnects
  // before it settles, then starts a keepalive export at once, beside any export in flight.
  // The setup goes on, and still records its outcome if it settles.
  #flushTelemetry(): void {
    this.#recordUnsettledSetup();
    this.#recordInvalidConfiguration();
    void this.#telemetryClient?.flush({ keepalive: true });
  }

  // Counts the invalid configuration once, with the error the element reports now. An invalid
  // configuration never starts setup, so no flow is known.
  #recordInvalidConfiguration(): void {
    const invalid = this.#invalidConfiguration;
    if (!invalid || invalid.counted) return;
    this.#invalidConfiguration = { ...invalid, counted: true };
    const context = { surface: TELEMETRY_WALLETS_SURFACE, mode: "unknown" } as const;
    if (invalid.outcome) {
      this.#recorder?.recordWalletsAvailability({
        ...context,
        state: "unavailable",
        reason: "setup_error",
      });
    }
    this.#recorder?.recordWalletsError({
      ...context,
      code: invalid.code,
      phase: "initialization",
      input: invalid.input,
    });
  }

  // Counts the running setup as unsettled, once.
  #recordUnsettledSetup(): void {
    const setup = this.#unsettledSetup;
    if (!setup) return;
    this.#unsettledSetup = undefined;
    this.#recorder?.recordWalletsSetupUnsettled({
      surface: TELEMETRY_WALLETS_SURFACE,
      mode: setup.mode,
      milliseconds: performance.now() - setup.startedAt,
    });
  }

  get availability(): AcceleratedCheckoutAvailability {
    return this.#availability;
  }

  /**
   * The latest error, or `undefined`. It resets to `undefined` when a cart update or a
   * configuration change starts, and in Buy Now when a new wallet attempt starts. In cart mode, a
   * retry keeps the error until one of those. Each new error dispatches an `error` event.
   */
  get error(): AcceleratedCheckoutError | undefined {
    return this.#error;
  }

  configure(configuration: AcceleratedCheckoutConfiguration): void {
    const values = configuration as Record<string, unknown>;

    for (const property of scalarProperties) {
      if (!Object.hasOwn(configuration, property)) continue;
      Object.assign(this, { [property]: values[property] });
    }

    if (Object.hasOwn(configuration, "onCartRequest")) {
      this.onCartRequest = configuration.onCartRequest;
    }
    // Each setter schedules the work its change needs, so a patch behaves exactly like the same
    // property writes: one that changes nothing, or only replaces `onCartRequest`, retries nothing.
  }

  /**
   * Call after each change to the cart that `cartId` names, such as an added line or a new
   * quantity. Lines, quantities and totals are read from the cart when a buyer picks a
   * wallet; this refreshes whether the cart requires shipping and has a selling plan,
   * without rebuilding the buttons. Which wallets show is decided when the buttons are set
   * up and is not refreshed. For a different cart, set `cartId` instead. Ignored in Buy Now;
   * before the buttons are ready, the refresh runs once they are. The buttons don't check
   * for an empty cart: hide or remove the element while the cart is empty.
   */
  cartUpdated(): void {
    this.#sessions.cartUpdated(orDefault(parseIdentifier(this.#get("cart-id")), undefined));
  }

  override addEventListener<K extends keyof ShopifyAcceleratedCheckoutEventMap>(
    type: K,
    listener: TypedEventListener<ShopifyAcceleratedCheckoutEventMap[K]> | null,
    options?: boolean | AddEventListenerOptions,
  ): void;

  override addEventListener<EventType extends keyof HTMLElementEventMap>(
    type: EventType,
    listener: (this: HTMLElement, event: HTMLElementEventMap[EventType]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;

  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;

  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void {
    if (listener === null) return;
    super.addEventListener(type, listener, options);
  }

  override removeEventListener<K extends keyof ShopifyAcceleratedCheckoutEventMap>(
    type: K,
    listener: TypedEventListener<ShopifyAcceleratedCheckoutEventMap[K]> | null,
    options?: boolean | EventListenerOptions,
  ): void;

  override removeEventListener<EventType extends keyof HTMLElementEventMap>(
    type: EventType,
    listener: (this: HTMLElement, event: HTMLElementEventMap[EventType]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;

  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;

  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void {
    if (listener === null) return;
    super.removeEventListener(type, listener, options);
  }

  #configurationChanged(): void {
    this.#sessions.invalidate();
    this.#unsettledSetup = undefined;
    this.#scheduleReconcile();
  }

  #updateBuyNowInPlace(): boolean {
    const resolution = resolveWalletConfiguration(this.#configurationInput());
    if (resolution.status !== "ready" || !this.#sessions.updateBuyNow(resolution.configuration)) {
      return false;
    }
    // A configuration change resets an interaction error, as a rebuild does. PW's error modal
    // on Online Store blocks the page, so it's always closed before the buyer picks another
    // variant. The reconcile resets it, as a rebuild's does, so an `error` listener that picks
    // another variant still reads the error while its event is dispatched.
    this.#errorBeforeBuyNowUpdate = this.#error;
    this.#scheduleReconcile();
    return true;
  }

  #scheduleReconcile(): void {
    if (!this.#connected || this.#reconcileScheduled) return;
    this.#reconcileScheduled = true;

    queueMicrotask(() => {
      this.#reconcileScheduled = false;
      try {
        this.#reconcile();
      } catch (error) {
        this.#recordException("task");
        globalThis.reportError?.(error);
      }
    });
  }

  #reconcile(): void {
    const errorBeforeBuyNowUpdate = this.#errorBeforeBuyNowUpdate;
    this.#errorBeforeBuyNowUpdate = undefined;
    if (!this.#connected) return;

    const resolution = resolveWalletConfiguration(this.#configurationInput());
    if (resolution.status !== "invalid") this.#invalidConfiguration = undefined;
    if (resolution.status === "incomplete") {
      this.#sessions.stop();
      this.#clearError();
      this.#setAvailability({ state: "loading" }, false);
      return;
    }
    if (resolution.status === "invalid") {
      this.#sessions.stop();
      this.#telemetrySetup = undefined;
      // Held before publishing, since an error listener may remove the element, which counts it.
      const held = this.#invalidConfiguration;
      this.#invalidConfiguration = {
        code: resolution.code,
        input: resolution.input,
        outcome: held ? held.outcome : !isSetupError(this.#availability),
        counted: held?.counted ?? false,
      };
      this.#publishSetupError({ code: resolution.code }, undefined, false, resolution.problems);
      return;
    }
    if (resolution.configuration.walletCount === 0) {
      this.#showNoWallets();
      return;
    }
    this.#warnedNoWallets = false;
    if (this.#sessions.matches(resolution.configuration)) {
      // A newer interaction error, published after the Buy Now inputs changed, stays.
      if (errorBeforeBuyNowUpdate && this.#error === errorBeforeBuyNowUpdate) {
        this.#clearError();
      }
      return;
    }

    const bootstrapSignature = this.#bootstrapSignature(resolution.configuration);
    if (this.#failedBootstrapSignature === bootstrapSignature) {
      // Same bootstrap request that already failed setup: stop re-bootstrapping
      // once the budget of failed attempts is spent, keeping its setup error
      // published so the host keeps ordinary checkout available instead of
      // looping on the endpoint. Only settled failures count, so an attempt the
      // host aborts by reconfiguring neither spends the budget nor strands the
      // element in `loading`.
      if (this.#bootstrapAttempts >= MAX_BOOTSTRAP_ATTEMPTS) {
        // Disconnecting, or an incomplete or invalid input, may have replaced its
        // error. No setup runs, so the mode is known but there is no duration.
        this.#telemetrySetup = { mode: resolution.configuration.mode };
        const error = this.#failedBootstrapError;
        this.#publishSetupError(toDisplayError(error ?? { code: "sdk_error" }), error?.wallet);
        return;
      }
    } else {
      this.#resetBootstrapBudget();
    }

    const setup = { mode: resolution.configuration.mode, startedAt: performance.now() };
    this.#telemetrySetup = setup;
    this.#unsettledSetup = setup;
    this.#sessions.start(resolution.configuration, {
      loading: () => {
        this.#clearError();
        this.#setAvailability({ state: "loading" }, false);
      },
      ready: (wallets, failed) => {
        this.#resetBootstrapBudget();
        this.#publishReady(wallets, failed);
      },
      unavailable: (reason, error) => {
        if (reason === "setup_error") this.#recordFailedBootstrap(bootstrapSignature, error);
        else this.#resetBootstrapBudget();
        this.#publishUnavailable(reason, error);
      },
      startRejected: () => {
        this.#recordFailedBootstrap(bootstrapSignature);
        this.#publishUnavailable("setup_error");
      },
      interactionError: (error) => {
        // Each failed wallet attempt publishes, even when it repeats the current error.
        this.#clearError();
        this.#setError("interaction", toDisplayError(error), error.wallet);
      },
      bootstrapFinished: (report) => this.#recordBootstrap(report),
      setupFailed: (report) => this.#recordSetupError(report),
      getCartSettled: (report) => this.#recordGetCart(report),
      clearInteractionError: () => this.#clearError(),
      cartUpdateStarting: () => this.#clearError(),
      cartUpdateSettled: (reason) => {
        this.#recordCartUpdate(reason);
        if (reason !== "none") {
          this.#setError("interaction", { code: "sdk_error" });
        }
      },
      exception: (boundary) => this.#recordException(boundary),
      warn: (message) => this.#warn(message),
      consentUnavailable: (phase) =>
        this.#recorder?.recordWalletsError({
          ...this.#telemetryContext,
          code: "consent_unavailable",
          phase,
        }),
    });
  }

  #recordFailedBootstrap(bootstrapSignature: string, error?: WalletAdapterError): void {
    this.#bootstrapAttempts =
      this.#failedBootstrapSignature === bootstrapSignature ? this.#bootstrapAttempts + 1 : 1;
    this.#failedBootstrapSignature = bootstrapSignature;
    this.#failedBootstrapError = error;
  }

  #resetBootstrapBudget(): void {
    this.#failedBootstrapSignature = undefined;
    this.#failedBootstrapError = undefined;
    this.#bootstrapAttempts = 0;
  }

  // A setup error no running setup reports: an invalid configuration or a spent bootstrap.
  // Already unavailable with a setup error, from either or from an adapter failure: publish the
  // new error, but not the same outcome or error again. An invalid configuration is counted only
  // if it lasts (`#recordInvalidConfiguration`), so it passes `record = false`.
  #publishSetupError(
    error: AcceleratedCheckoutError,
    wallet?: WalletName,
    record = true,
    problems: ReadonlyArray<string> = [],
  ): void {
    const availability: AcceleratedCheckoutAvailability = {
      state: "unavailable",
      reason: "setup_error",
    };
    const outcomeChanged = !isSetupError(this.#availability);
    this.#setAvailability(availability, false);
    // Record the outcome first, since the error listener may remove the element.
    if (outcomeChanged && record) this.#recordSettled(availability);
    this.#setError("initialization", error, wallet, record, problems);
    if (outcomeChanged) this.#dispatchRender(availability);
  }

  #configurationInput(): WalletConfigurationInput {
    return {
      storeDomain: this.#get("store-domain"),
      country: this.#get("country"),
      language: this.#get("language"),
      storefrontAccessToken: this.#get("storefront-access-token"),
      customerAccessToken: this.#customerAccessToken,
      cartId: this.#get("cart-id"),
      variantId: this.#get("variant-id"),
      sellingPlanId: this.#get("selling-plan-id"),
      walletCount: this.#get("wallet-count"),
      layout: this.#get("layout"),
      disabled: this.#booleanInput("disabled"),
      hideMorePaymentOptions: this.#booleanInput("hide-more-payment-options"),
      getCart:
        typeof this.#onCartRequest === "function" ? this.#currentGetCart : this.#onCartRequest,
    };
  }

  /**
   * Identity of the bootstrap request this configuration would send. Excludes
   * `onCartRequest` and `layout`, which don't change what we ask the endpoint, so a
   * re-rendering host passing a fresh `onCartRequest` each time can't reset the
   * attempt budget.
   */
  #bootstrapSignature(configuration: ResolvedWalletConfiguration): string {
    const { inputs, credentials } = configuration;
    return JSON.stringify([
      configuration.mode,
      inputs.storeDomain,
      inputs.country,
      inputs.language,
      inputs.cartId ?? null,
      inputs.variantId ?? null,
      inputs.sellingPlanId ?? null,
      credentials.storefrontAccessToken ?? null,
      credentials.customerAccessToken ?? null,
      configuration.walletCount,
    ]);
  }

  #publishReady(wallets: ReadonlyArray<string>, failed: ReadonlyArray<string>): void {
    const availability: AcceleratedCheckoutAvailability = {
      state: "ready",
      wallets: Object.freeze([...wallets]),
      failed: Object.freeze([...failed]),
    };
    this.#setAvailability(availability, false);
    this.#recordSettled(availability);
    this.#dispatchRender(availability);
  }

  /** Logs a warning if `log-level` allows it, and returns whether it logged. */
  #warn(message: string): boolean {
    const level = this.logLevel;
    if (level !== "warn" && level !== "debug") return false;
    this.#logger.warn(message);
    return true;
  }

  // `wallet-count` of 0: no setup, no bootstrap request, and no availability metric, since the
  // merchant asked for no wallets rather than no wallet applying.
  #showNoWallets(): void {
    this.#sessions.stop();
    this.#telemetrySetup = undefined;
    this.#unsettledSetup = undefined;
    this.#clearError();
    // Only a warning that logged counts as given: `log-level` can hide it.
    if (!this.#warnedNoWallets) {
      this.#warnedNoWallets = this.#warn(
        "wallet-count is 0, so no wallets show. Leave it out to show every wallet, or set how many to show.",
      );
    }
    const unchanged =
      this.#availability.state === "unavailable" && this.#availability.reason === "no_wallet";
    if (!unchanged) this.#setAvailability({ state: "unavailable", reason: "no_wallet" });
  }

  #publishUnavailable(reason: "no_wallet" | "setup_error", error?: WalletAdapterError): void {
    const availability: AcceleratedCheckoutAvailability = { state: "unavailable", reason };
    if (reason === "no_wallet") {
      this.#recordSettled(availability);
      this.#setAvailability(availability);
      return;
    }
    this.#setAvailability(availability, false);
    this.#recordSettled(availability);
    this.#setError("initialization", toDisplayError(error ?? { code: "sdk_error" }), error?.wallet);
    this.#dispatchRender(availability);
  }

  #setAvailability(availability: AcceleratedCheckoutAvailability, notify = true): void {
    this.#availability = Object.freeze(availability);
    this.#root.setAttribute("data-state", availability.state);
    this.#root.setAttribute("aria-busy", String(availability.state === "loading"));
    if (notify && availability.state !== "loading") this.#dispatchRender(availability);
  }

  #dispatchRender(availability: AcceleratedCheckoutRenderEventDetail["availability"]): void {
    this.#dispatch(new ShopifyAcceleratedCheckoutRenderEvent({ availability }));
  }

  get #telemetryContext(): TelemetryWalletsContext {
    return { surface: TELEMETRY_WALLETS_SURFACE, mode: this.#telemetrySetup?.mode ?? "unknown" };
  }

  #recordSettled(availability: AcceleratedCheckoutRenderEventDetail["availability"]): void {
    this.#unsettledSetup = undefined;
    const metric = { ...this.#telemetryContext, ...telemetryOutcome(availability) };
    this.#recorder?.recordWalletsAvailability(metric);

    const setup = this.#telemetrySetup;
    if (setup?.startedAt === undefined) return;
    const milliseconds = performance.now() - setup.startedAt;
    this.#recorder?.recordWalletsSetupDuration({ ...metric, milliseconds });
  }

  #isCurrentError(phase: TelemetryWalletsErrorPhase, error: AcceleratedCheckoutError): boolean {
    return (
      this.#errorPhase === phase &&
      this.#error?.code === error.code &&
      this.#error.message === error.message
    );
  }

  #setError(
    phase: TelemetryWalletsErrorPhase,
    error: AcceleratedCheckoutError,
    wallet?: WalletName,
    record = true,
    problems: ReadonlyArray<string> = [],
  ): void {
    // Interaction errors count every failure, even a repeat;
    // setup errors count once, like the error event.
    if (phase === "interaction") this.#recordError(phase, error, wallet);
    if (this.#isCurrentError(phase, error)) {
      // The same `configuration_invalid`, but another input to fix: log it, without an event
      // that would repeat the same error.
      if (phase === "initialization" && !sameProblems(problems, this.#loggedProblems)) {
        this.#logSetupError(error, wallet, problems);
      }
      return;
    }

    if (phase === "initialization" && record) this.#recordError(phase, error, wallet);
    const publishedError = Object.freeze(error);
    this.#error = publishedError;
    this.#errorPhase = phase;
    if (phase === "initialization") this.#logSetupError(error, wallet, problems);
    this.#dispatchError(publishedError);
  }

  // Before the error event, so the log reads in order with what a listener logs.
  // A configuration error lists what to fix, by input name; other errors give their message.
  #logSetupError(
    error: AcceleratedCheckoutError,
    wallet: WalletName | undefined,
    problems: ReadonlyArray<string>,
  ): void {
    this.#loggedProblems = problems;
    const source = wallet === undefined ? "" : ` (${wallet})`;
    const reason = problems.length > 0 ? problems.join("; ") : error.message;
    const detail = reason === undefined ? "" : `: ${reason}`;
    this.#logger.warn(
      `Wallet buttons are unavailable${source}. Setup failed with ${error.code}${detail}`,
    );
  }

  #recordError(
    phase: TelemetryWalletsErrorPhase,
    error: AcceleratedCheckoutError,
    wallet?: WalletName,
  ): void {
    this.#recorder?.recordWalletsError({
      ...this.#telemetryContext,
      code: error.code,
      phase,
      ...(wallet === undefined ? {} : { wallet }),
    });
  }

  #recordBootstrap({ result, milliseconds }: WalletAdapterBootstrapReport): void {
    this.#recorder?.recordWalletsBootstrapDuration({
      ...this.#telemetryContext,
      result,
      milliseconds,
    });
  }

  #recordSetupError({ code }: WalletAdapterSetupErrorReport): void {
    this.#recorder?.recordWalletsSetupError({
      ...this.#telemetryContext,
      code,
    });
  }

  #recordGetCart({ outcome, wallet }: WalletAdapterGetCartReport): void {
    this.#recorder?.recordWalletsGetCartResult({
      ...this.#telemetryContext,
      outcome,
      wallet,
    });
  }

  #recordCartUpdate(reason: TelemetryWalletsCartUpdateReason): void {
    this.#recorder?.recordWalletsCartUpdateResult({ ...this.#telemetryContext, reason });
  }

  // Runs while another exception is handled, so it never throws. It records only on a running
  // client: one created after disconnect would never be shut down.
  #recordException(boundary: TelemetryExceptionBoundary): void {
    if (!this.#telemetryClient) return;
    try {
      this.#recorder?.recordException({
        ...this.#telemetryContext,
        boundary,
      });
    } catch {
      // Counting must not replace the exception it counts.
    }
  }

  // Resets the latest error. As in `<shopify-checkout>`, no event announces it.
  #clearError(): void {
    this.#error = undefined;
    this.#errorPhase = undefined;
  }

  #dispatchError(error: AcceleratedCheckoutError): void {
    this.#dispatch(new ShopifyAcceleratedCheckoutErrorEvent({ error }));
  }

  // Browsers report a listener's exception to the page and return from `dispatchEvent`; some
  // environments rethrow it instead. Either way, a merchant listener's exception goes to the
  // page and never reaches Checkout Kit's own exception counting.
  #dispatch(event: Event): void {
    try {
      this.dispatchEvent(event);
    } catch (error) {
      try {
        globalThis.reportError?.(error);
      } catch {
        // Platform error reporting must not break Checkout Kit either.
      }
    }
  }

  #upgradeProperty(property: (typeof upgradableProperties)[number]): void {
    if (!Object.hasOwn(this, property)) return;

    const instance = this as unknown as Record<string, unknown>;
    const value = instance[property];
    delete instance[property];
    Object.assign(this, { [property]: value });
  }

  /** `true` while the attribute is present, or `INVALID_INPUT` for an invalid property value. */
  #booleanInput(name: string): boolean | typeof INVALID_INPUT | undefined {
    if (this.#invalidPropertyValues.has(name)) return INVALID_INPUT;
    return this.hasAttribute(name) ? true : undefined;
  }

  /**
   * Reflects a boolean property: `true` sets the attribute, and `false`, `null` or `undefined`
   * removes it. Anything else, such as the string "false", is invalid rather than coerced.
   */
  #setBoolean(name: string, value: unknown): void {
    if (value == null || value === false) this.#set(name, undefined);
    else this.#set(name, value === true ? "" : INVALID_INPUT);
  }

  /** Raw input for the resolver, or `INVALID_INPUT` while a property value could not be reflected. */
  // A reflected string property's value: an empty string while unset or invalid, as the Web SDK's
  // components and built-in reflected attributes read.
  #getString(name: string): string {
    return orDefault(parseIdentifier(this.#get(name)), undefined) ?? "";
  }

  #get(name: string): string | undefined | typeof INVALID_INPUT {
    if (this.#invalidPropertyValues.has(name)) return INVALID_INPUT;
    return this.getAttribute(name) ?? undefined;
  }

  /**
   * Reflects a property value: `null` or `undefined` removes the attribute and a string sets it.
   * Anything else, such as `INVALID_INPUT`, removes the attribute and stays invalid until the
   * property or attribute is set again.
   */
  #set(name: string, value: unknown): void {
    const wasInvalid = this.#invalidPropertyValues.has(name);
    const invalid = value != null && typeof value !== "string";
    if (invalid) this.#invalidPropertyValues.add(name);
    else this.#invalidPropertyValues.delete(name);

    // Attribute changes notify through attributeChangedCallback; a changed mark alone does not.
    if (typeof value === "string") this.setAttribute(name, value);
    else this.removeAttribute(name);
    if (invalid !== wasInvalid) this.#configurationChanged();
  }
}

/**
 * Calls `flush` when the page may not come back. Mobile browsers can discard a hidden page
 * without `pagehide`, so the page becoming hidden flushes too.
 */
function flushTelemetryWhenPageHides(flush: () => void, signal: AbortSignal): void {
  window.addEventListener("pagehide", flush, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") flush();
    },
    { signal },
  );
}

function isSetupError(availability: AcceleratedCheckoutAvailability): boolean {
  return availability.state === "unavailable" && availability.reason === "setup_error";
}

function sameProblems(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  return left.length === right.length && left.every((problem, index) => problem === right[index]);
}

function orDefault<T>(value: T | typeof INVALID_INPUT, fallback: T): T {
  return value === INVALID_INPUT ? fallback : value;
}
