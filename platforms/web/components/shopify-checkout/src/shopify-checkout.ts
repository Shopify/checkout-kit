import {
  EmbeddedCheckoutProtocol,
  decodeProtocolMessage,
  INVALID_PARAMS_CODE,
  type Checkout as ProtocolCheckout,
} from "@shopify/embedded-checkout-protocol";

import { getUnsupportedBrowserCapabilities } from "@shopify/checkout-kit-core/checkout/browser-capabilities";
import {
  toCheckout,
  checkoutComparisonKey,
} from "@shopify/checkout-kit-core/checkout/models/checkout";
import { classifyTerminalError } from "@shopify/checkout-kit-core/checkout/models/error";
import {
  ShopifyCheckoutStartEvent,
  ShopifyCheckoutUpdateEvent,
  ShopifyCheckoutCompleteEvent,
  ShopifyCheckoutErrorEvent,
  ShopifyCheckoutCloseEvent,
  ShopifyCheckoutBlockedEvent,
  type ShopifyCheckoutEventMap,
} from "./checkout-events";

import {
  applyCheckoutAppearance,
  attachCheckoutShadow,
  changeCheckout,
  checkoutAllowedOrigins,
  checkoutSourceURL,
  handleWindowOpenRequest,
  isCheckoutMessageFromPresentation,
  openCheckoutPresentation,
  rejectCheckoutMessage,
  setCheckoutAttribute,
  setCheckoutTelemetry,
  updateCheckoutTargetClass,
  validateCheckoutMessageOrigin,
  WINDOW_OPEN_INVALID_URL_WARNING,
  type CheckoutPresentation,
} from "@shopify/checkout-kit-core/checkout/presentation";

import {
  HTMLElementBase,
  registerCustomElement,
  upgradeProperties,
} from "@shopify/checkout-kit-core/checkout/custom-element";
import { Logger, coerceLogLevel } from "@shopify/checkout-kit-core/checkout/logger";
import {
  createTelemetry,
  telemetryProtocolMethod,
  type CheckoutKitTelemetry,
  type TelemetryPresentation,
} from "@shopify/checkout-kit-core/checkout/telemetry";
import { CK_VERSION } from "@shopify/checkout-kit-core/checkout/version";
import {
  clearInlineReadyTimeout,
  openInlineCheckoutPresentation,
  startInlineReadyTimeout,
} from "./experiments/inline";
import type {
  CheckoutAttributes,
  CheckoutMethods,
  CheckoutProperties,
  CheckoutTarget,
  TypedEventListener,
  Checkout,
  CheckoutAppearance,
  CheckoutError,
  LogLevel,
  MessageRejectedDetail,
} from "@shopify/checkout-kit-core/checkout/types";

declare const __CHECKOUT_EXPERIMENT_INLINE__: boolean;

export {
  DEFAULT_POPUP_WIDTH,
  DEFAULT_POPUP_HEIGHT,
  SHOP_APP_ORIGIN,
} from "@shopify/checkout-kit-core/checkout/presentation";
export { CK_VERSION } from "@shopify/checkout-kit-core/checkout/version";

declare global {
  interface HTMLElementTagNameMap {
    "shopify-checkout": ShopifyCheckout;
  }
}

const EMBED_DELEGATIONS = [EmbeddedCheckoutProtocol.Delegations.windowOpen] as const;

// Properties a page set before the element was defined. `src` goes last, after the inputs
// that shape how it opens.
const UPGRADED_PROPERTIES: ReadonlyArray<keyof ShopifyCheckout & string> = [
  "target",
  "appearance",
  "allowedOrigins",
  "logLevel",
  "telemetry",
  "src",
];

/**
 * An element that renders a Shopify Checkout. Checkout opens in a popup or browser tab/window
 * (see `target`). To use, create a `shopify-checkout` element, set the `src` attribute to the
 * checkout URL (typically retrieved from the `cart.checkoutUrl` field), and then call `open()`.
 *
 * @attribute src - The URL of the checkout to load.
 * @attribute target - Where the checkout is presented (auto, popup, new tab, or a named window).
 * @attribute appearance - Checkout appearance preference (app:light, app:dark, app:automatic, storefront).
 * @attribute log-level - Console logging verbosity (debug, warn, error, or none).
 * @attribute allowed-origins - Extra trusted message origins, separated by spaces or commas.
 * @attribute telemetry - Set to false to disable anonymous diagnostic metrics.
 *
 * @event {ShopifyCheckoutStartEvent} start - Checkout has started.
 * @event {ShopifyCheckoutUpdateEvent} update - The checkout snapshot changed.
 * @event {ShopifyCheckoutCompleteEvent} complete - Checkout completed successfully.
 * @event {ShopifyCheckoutErrorEvent} error - Checkout could not open or reported a terminal error. Opening failures close a previous presentation first; protocol errors close it after this event.
 * @event {ShopifyCheckoutCloseEvent} close - The session ended through `close()`, overlay dismissal, or the buyer closing the window; detail is null.
 * @event {ShopifyCheckoutBlockedEvent} blocked - The browser blocked the checkout window.
 *
 * @slot overlay - Replaces the overlay contents shown while checkout is open.
 * @slot overlay-blocked - Replaces the overlay contents shown when the window was blocked.
 * @csspart overlay - The overlay scrim shown over the page while checkout is open.
 * @cssprop --shopify-checkout-dialog-width - Popup width in pixels. Defaults to 600.
 * @cssprop --shopify-checkout-dialog-height - Popup height in pixels. Defaults to 600.
 *
 * @example
 * ```js
 * // Opens in a new tab by default; set `target` to "popup" for a popup window.
 * const cart = await fetchCart();
 * const checkout = document.createElement("shopify-checkout");
 * checkout.setAttribute("src", cart.checkoutUrl);
 * document.body.append(checkout);
 * checkout.open();
 * ```
 *
 * @tagname shopify-checkout
 */
export class ShopifyCheckout
  extends HTMLElementBase
  implements CheckoutAttributes, CheckoutMethods, CheckoutProperties
{
  static observedAttributes = ["src", "target", "appearance", "telemetry"] as const;

  /**
   * Registers the element and returns the class registered for `name`.
   *
   * `import "@shopify/checkout-kit/shopify-checkout"` registers `<shopify-checkout>` for you.
   * Call this when importing from `@shopify/checkout-kit`, which registers nothing, or to use
   * a custom tag name. A registry accepts each constructor only once, so every custom name gets
   * its own subclass.
   *
   * Registering a name this class (or a subclass) already owns returns that class.
   *
   * @param name - The tag name. Defaults to `shopify-checkout`.
   * @param registry - The registry to define the element in. Defaults to `customElements`.
   * @throws {Error} If another element already owns `name`.
   */
  static register<T extends typeof ShopifyCheckout>(
    this: T,
    name: string = "shopify-checkout",
    registry: CustomElementRegistry = customElements,
  ): T {
    return registerCustomElement(this, name, "shopify-checkout", registry);
  }

  constructor() {
    super();

    attachCheckoutShadow(this, this.#logger);
    // After construction, so a subclass's fields exist when its setters run.
    queueMicrotask(() => upgradeProperties(this, UPGRADED_PROPERTIES));
  }

  #checkout?: Checkout;
  #error?: CheckoutError;
  #errorIsSourceSpecific = false;
  #checkoutComparisonKey?: string;

  #presentation?: CheckoutPresentation;
  #presentationKind?: TelemetryPresentation;
  #opens = 0;
  #dispatchingBlocked = false;
  // Manages the global message event listener for checkout protocol communication
  #checkoutProtocolController: { controller: AbortController } | null = null;
  // Shared protocol client that decodes messages and dispatches to handlers
  #client!: EmbeddedCheckoutProtocol.Client;
  #telemetryClient?: CheckoutKitTelemetry;
  #navigationStartedAt?: number;
  // Separate from `#navigationStartedAt` so each metric records once on its own lifecycle.
  #readyStartedAt?: number;

  /* ------------------------------------------------------------
   * Read/write properties (reflected with attributes)
   * ------------------------------------------------------------
   */

  get src(): string {
    return this.getAttribute("src") ?? "";
  }

  set src(value: string | undefined) {
    this.#setAttribute("src", value);
  }

  /**
   * Parses `src` as a URL, validates the scheme, and appends the `ec_*`
   * query parameters used for embedded checkout protocol negotiation.
   * Returns `undefined` if `src` is unset, malformed, or uses a non-
   * `https:` scheme.
   */
  #srcAsURL({ warnInvalidAppearance = false } = {}) {
    const url = checkoutSourceURL(this.src);
    if (!url) return undefined;

    const negotiatedUrl = EmbeddedCheckoutProtocol.url(url.toString(), {
      delegations: EMBED_DELEGATIONS,
    });
    const finalUrl = new URL(negotiatedUrl);
    applyCheckoutAppearance(finalUrl, this.appearance, this.#logger, warnInvalidAppearance);
    finalUrl.searchParams.set("ck_version", CK_VERSION);
    return finalUrl;
  }

  /**
   * Console logging verbosity. Ordered as a threshold — `debug` is the most
   * verbose and `none` silences everything. Defaults to `'error'`.
   */
  get logLevel(): LogLevel {
    return coerceLogLevel(this.getAttribute("log-level"));
  }

  set logLevel(value: LogLevel | undefined) {
    this.#setAttribute("log-level", value);
  }

  #logger = new Logger("<shopify-checkout>", () => this.logLevel);

  get telemetry(): boolean {
    return this.getAttribute("telemetry")?.toLowerCase() !== "false";
  }

  set telemetry(value: boolean | undefined) {
    setCheckoutTelemetry(this, value);
  }

  get #recorder() {
    if (!this.telemetry) return undefined;
    return (this.#telemetryClient ??= createTelemetry());
  }

  get target(): CheckoutTarget | string {
    return this.getAttribute("target") ?? "auto";
  }

  set target(value: CheckoutTarget | string | undefined) {
    this.#setAttribute("target", value);
  }

  get appearance(): CheckoutAppearance | string {
    return this.getAttribute("appearance") ?? "storefront";
  }

  set appearance(value: CheckoutAppearance | string | undefined) {
    this.#setAttribute("appearance", value);
  }

  /**
   * Extra origins allowed to post incoming checkout-protocol messages, on top
   * of the always-trusted cart URL origin (from `src`) and Shopify-owned
   * `shop.app` and `shop.com` domains.
   *
   * Checkout on web is closed by default: with no configured origins, only the
   * cart URL origin and Shopify-owned `shop.app` and `shop.com` domains
   * (including their subdomains) are trusted. Add
   * origins here to widen the allowlist. Entries may be exact origins
   * (`https://example.com`), wildcard subdomains (`https://*.example.com`), or
   * `"*"` to disable origin validation entirely.
   *
   * Reflected to the space/comma-separated `allowed-origins` attribute, so the
   * attribute and property can be used interchangeably.
   */
  get allowedOrigins(): string[] {
    return checkoutAllowedOrigins(this);
  }

  set allowedOrigins(value: string[] | string | undefined) {
    if (value == null) {
      this.removeAttribute("allowed-origins");
      return;
    }
    const serialized = Array.isArray(value) ? value.join(" ") : value;
    this.#setAttribute("allowed-origins", serialized);
  }

  /**
   * Invoked when an incoming message is dropped by origin validation. The
   * smart default logs a warning; assign a function to observe rejected
   * messages instead (for example, to report them). Beware treating rejected
   * messages as trusted — they were dropped precisely because their origin was
   * not in the allowlist.
   */
  // `declare`: a class field would replace a value set before the element was defined.
  declare onMessageRejected?: (detail: MessageRejectedDetail) => void;

  #setAttribute(name: string, value: string | boolean | undefined) {
    setCheckoutAttribute(this, name, value);
  }

  /* ------------------------------------------------------------
   * Read-only properties (populated by checkout protocol events)
   * ------------------------------------------------------------
   */

  /**
   * The latest checkout snapshot, excluding protocol metadata.
   * Updated before start, update, and complete events are dispatched.
   *
   * @returns The current Checkout, or undefined before the first notification.
   * @example
   * checkout.addEventListener('start', (event) => {
   *   const {lineItems, totals, buyer} = event.detail.checkout;
   * });
   */
  get checkout(): Checkout | undefined {
    return this.#checkout;
  }

  /**
   * The latest checkout error, with a stable recovery code and diagnostic message.
   *
   * @returns The checkout error, or undefined.
   * @example
   * checkout.addEventListener('error', (event) => {
   *   console.error(event.detail.error.code, event.detail.error.message);
   * });
   */
  get error(): CheckoutError | undefined {
    return this.#error;
  }

  /* ------------------------------------------------------------
   * Methods
   * ------------------------------------------------------------
   */

  /**
   * Reveals checkout in the target.
   */
  open(): void {
    if (this.#dispatchingBlocked) {
      this.#logger.warn("open() is ignored in a blocked listener; use a user action");
      return;
    }

    const unsupportedCapabilities = getUnsupportedBrowserCapabilities();
    if (unsupportedCapabilities.length > 0) {
      this.#emitLocalFailure(
        {
          code: "unsupported_browser",
          message: `This browser does not support: ${unsupportedCapabilities.join(", ")}.`,
        },
        false,
      );
      return;
    }

    const isRetry = this.#presentation?.isActive() === true && !this.#presentation.checkoutWindow;
    const navigationStartedAt = performance.now();
    let presentation: CheckoutPresentation | undefined;
    let presentationKind: TelemetryPresentation = "window";
    let src: string | undefined;
    const opens = ++this.#opens;
    // The checkout it replaces closes in the step that shows this one, so the overlay stays up
    // and a window both use stays open.
    changeCheckout(this, () => {
      // Close any existing session before opening another one.
      this.#presentation?.close(isRetry ? "retry" : undefined);
      // A listener for its `close` may have called open() itself, the call that counts. Otherwise
      // it opens what the element points to now, if it's still on the page.
      if (this.#opens !== opens) return;
      const { target } = this;
      const isInline = __CHECKOUT_EXPERIMENT_INLINE__ && target === "inline";
      const currentPresentationKind: TelemetryPresentation = isInline ? "inline" : "window";
      presentationKind = currentPresentationKind;
      src = this.#srcAsURL({ warnInvalidAppearance: true })?.href;
      if (!src || !this.isConnected) return;
      this.#checkout = undefined;
      this.#error = undefined;
      this.#errorIsSourceSpecific = false;
      this.#checkoutComparisonKey = undefined;
      try {
        const openPresentation = isInline
          ? openInlineCheckoutPresentation
          : openCheckoutPresentation;
        presentation = openPresentation({
          element: this,
          src,
          target,
          onRetry: () => this.open(),
          onUnsafeTarget: (unsafeTarget) => {
            this.#logger.warn(
              `target="${unsafeTarget}" would navigate the current page; falling back to "auto"`,
            );
          },
          onClose: (error) => {
            // The page may have opened checkout again as the overlay came down for this one.
            if (this.#presentation === presentation) {
              if (__CHECKOUT_EXPERIMENT_INLINE__) clearInlineReadyTimeout(this);
              this.#navigationStartedAt = undefined;
              this.#recordReadyDuration("not_ready");
              this.#presentation = undefined;
              this.#presentationKind = undefined;
              if (error) return this.#failToOpen(currentPresentationKind);
            }
            /** @ignore - Events are documented by the class @event tags. */
            if (!error) this.dispatchEvent(new ShopifyCheckoutCloseEvent());
          },
        });
      } catch {
        return;
      }
      this.#presentation = presentation;
      this.#presentationKind = currentPresentationKind;
      presentation.show();
    });
    // The page hears what kept checkout from opening once the checkout it replaced has closed and
    // the overlay has settled.
    if (this.#opens !== opens) return;
    if (!src) {
      this.#logger.warn("src property is empty or invalid, cannot open checkout");
      this.#recorder?.recordError({
        category: "navigation",
        stage: "initialization",
        code: "invalid_url",
        retryable: false,
        isRetry: false,
        presentation: presentationKind,
      });
      this.#emitLocalFailure({ code: "sdk_error", message: "Checkout URL is invalid." });
      return;
    }
    if (!presentation) return this.#failToOpen(presentationKind);
    if (!presentation.isActive()) return;

    const { checkoutWindow } = presentation;
    this.#navigationStartedAt = checkoutWindow && this.telemetry ? navigationStartedAt : undefined;
    this.#readyStartedAt = this.#navigationStartedAt;

    if (
      __CHECKOUT_EXPERIMENT_INLINE__ &&
      this.#presentationKind === "inline" &&
      checkoutWindow &&
      this.telemetry
    ) {
      const activePresentation = presentation;
      startInlineReadyTimeout(this, () => {
        if (this.#presentation !== activePresentation || !activePresentation.isActive()) return;
        this.#recorder?.recordError({
          category: "navigation",
          stage: "load",
          code: "timeout",
          retryable: true,
          isRetry: false,
          presentation: "inline",
        });
      });
    }

    if (!checkoutWindow) {
      this.#logger.warn("checkout window could not be opened; the browser may have blocked it");
      this.#recorder?.recordError({
        category: "navigation",
        stage: "presentation",
        code: "blocked",
        retryable: true,
        isRetry,
        presentation: presentationKind,
      });
      this.#dispatchingBlocked = true;
      this.dispatchEvent(new ShopifyCheckoutBlockedEvent({ code: "popup_blocked" }));
      this.#dispatchingBlocked = false;
    }
  }

  close(): void {
    this.#presentation?.close();
  }

  #recordNavigationDuration(result: "success" | "failure"): void {
    const startedAt = this.#navigationStartedAt;
    if (startedAt === undefined) return;
    this.#navigationStartedAt = undefined;
    this.#recorder?.recordNavigationDuration({
      milliseconds: performance.now() - startedAt,
      result,
      preloaded: false,
      presentation: this.#presentationKind,
    });
  }

  #recordReadyDuration(result: "ready" | "not_ready"): void {
    const startedAt = this.#readyStartedAt;
    if (startedAt === undefined) return;
    this.#readyStartedAt = undefined;
    this.#recorder?.recordReadyDuration({
      milliseconds: performance.now() - startedAt,
      result,
      preloaded: false,
      presentation: this.#presentationKind,
    });
  }

  override focus(): void {
    this.#presentation?.focus();
  }

  /* ------------------------------------------------------------
   * Events
   * ------------------------------------------------------------
   */

  #validateMessageOrigin(event: MessageEvent): void {
    validateCheckoutMessageOrigin(event, this.#srcAsURL(), this.allowedOrigins, (message) => {
      this.#logger.warn(message);
    });
  }

  #rejectMessage(event: MessageEvent, error: unknown): void {
    rejectCheckoutMessage(this, event, error, this.#logger);
  }

  #initCheckoutProtocol() {
    // Clean up any existing checkout protocol controller to prevent memory leaks
    // Necessary because connectedCallback() can be called multiple times
    // if the element is moved within the DOM, but disconnectedCallback() is not called
    // during DOM moves, leading to potentially accumulated event listeners.
    this.#checkoutProtocolController?.controller.abort();

    this.#client = this.#buildProtocolClient();
    this.#checkoutProtocolController = { controller: new AbortController() };
    window.addEventListener("message", this.#handleMessage, {
      signal: this.#checkoutProtocolController.controller.signal,
    });
    window.addEventListener(
      "pagehide",
      () => void this.#telemetryClient?.flush({ keepalive: true }),
      {
        signal: this.#checkoutProtocolController.controller.signal,
      },
    );
  }

  #handleMessage = (event: MessageEvent) => {
    // Source check: messages must come from the embedded checkout window
    // we opened. Unrelated postMessage traffic on the host page (other
    // SDKs, browser extensions, etc.) is dropped silently.
    const presentation = this.#presentation;
    if (!isCheckoutMessageFromPresentation(event, presentation)) return;

    try {
      this.#validateMessageOrigin(event);
    } catch (error) {
      this.#rejectMessage(event, error);
      return;
    }

    let serialized: string;
    try {
      serialized = JSON.stringify(event.data);
    } catch (error) {
      this.#logger.warn(
        `Dropped message because it could not be serialized: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      this.#recorder?.recordProtocolDecodeError({
        method: "unknown",
        failureType: "serialization",
        presentation: this.#presentationKind,
      });
      return;
    }

    void this.#dispatchProtocolMessage(serialized, event, presentation);
  };

  /**
   * Builds the shared protocol client with a handler per embedded checkout
   * notification/request. Handlers receive already-decoded payloads and map
   * them onto the component's cached state and DOM events.
   *
   * @see https://ucp.dev/2026-08-25/specification/shopping/checkout/embedded/
   */
  #buildProtocolClient(): EmbeddedCheckoutProtocol.Client {
    const { Event } = EmbeddedCheckoutProtocol;

    return new EmbeddedCheckoutProtocol.Client()
      .onDecodeError(({ method, error }) => {
        this.#logger.error(
          `dropped ${method}: failed to decode payload`,
          error instanceof Error ? error.message : String(error),
        );
        this.#recorder?.recordProtocolDecodeError({
          method: telemetryProtocolMethod(method),
          failureType: "params",
          presentation: this.#presentationKind,
        });
      })
      .on(Event.ready, () => {
        if (__CHECKOUT_EXPERIMENT_INLINE__) clearInlineReadyTimeout(this);
        this.#recordReadyDuration("ready");
        return {
          ucp: {
            status: "success",
            version: EmbeddedCheckoutProtocol.specVersion,
          },
        };
      })
      .on(Event.start, ({ params: { checkout } }) => {
        if (__CHECKOUT_EXPERIMENT_INLINE__) clearInlineReadyTimeout(this);
        // Web cannot reliably observe cross-origin popup page-finish, so the
        // success duration ends at `ec.start`: checkout is loaded and interactive.
        this.#recordNavigationDuration("success");
        const snapshot = this.#recordCheckout(checkout);
        /** @ignore - Events are documented by the class @event tags. */
        this.dispatchEvent(new ShopifyCheckoutStartEvent({ checkout: snapshot }));
      })
      .on(Event.complete, ({ params: { checkout } }) => {
        const snapshot = this.#recordCheckout(checkout);
        /** @ignore - Events are documented by the class @event tags. */
        this.dispatchEvent(new ShopifyCheckoutCompleteEvent({ checkout: snapshot }));
      })
      .on(Event.error, ({ params: { error } }) => {
        const failure = classifyTerminalError(error);
        if (__CHECKOUT_EXPERIMENT_INLINE__) clearInlineReadyTimeout(this);
        this.#recorder?.recordError({
          category: "protocol",
          stage: "message",
          code: "terminal_error",
          reason: failure.reason,
          retryable: false,
          isRetry: false,
          presentation: this.#presentationKind,
        });
        const failedPresentation = this.#presentation;
        this.#recordNavigationDuration("failure");
        this.#recordReadyDuration("not_ready");
        this.#error = failure.error;
        this.#errorIsSourceSpecific = true;
        /** @ignore - Events are documented by the class @event tags. */
        this.dispatchEvent(new ShopifyCheckoutErrorEvent({ error: this.#error }));
        // An error listener can synchronously open another checkout.
        failedPresentation?.close();
      })
      .on(Event.fulfillmentChange, ({ params: { checkout } }) => {
        this.#updateCheckout(checkout);
      })
      .on(Event.lineItemsChange, ({ params: { checkout } }) => {
        this.#updateCheckout(checkout);
      })
      .on(Event.totalsChange, ({ params: { checkout } }) => {
        this.#updateCheckout(checkout);
      })
      .on(Event.messagesChange, ({ params: { checkout } }) => {
        this.#updateCheckout(checkout);
      })
      .on(Event.windowOpen, ({ params }) =>
        handleWindowOpenRequest(params, EmbeddedCheckoutProtocol.specVersion, this.#logger),
      );
  }

  // Checkout couldn't open in its window or show in the overlay, or the element left the page.
  #failToOpen(presentation: TelemetryPresentation): void {
    this.#recorder?.recordError({
      category: "navigation",
      stage: "presentation",
      code: "blocked",
      retryable: false,
      isRetry: false,
      presentation,
    });
    this.#emitLocalFailure({ code: "sdk_error", message: "Checkout could not open." });
  }

  #emitLocalFailure(error: CheckoutError, sourceSpecific = true): void {
    this.#checkout = undefined;
    this.#error = error;
    this.#errorIsSourceSpecific = sourceSpecific;
    this.#checkoutComparisonKey = undefined;
    this.close();
    this.dispatchEvent(new ShopifyCheckoutErrorEvent({ error }));
  }

  #recordCheckout(checkout: ProtocolCheckout): Checkout {
    const snapshot = toCheckout(checkout);
    this.#checkout = snapshot;
    // Keep the comparison independent of mutations made by event listeners.
    this.#checkoutComparisonKey = checkoutComparisonKey(snapshot);
    return snapshot;
  }

  #updateCheckout(checkout: ProtocolCheckout): void {
    const previous = this.#checkoutComparisonKey;
    const snapshot = this.#recordCheckout(checkout);
    if (this.#checkoutComparisonKey === previous) return;
    /** @ignore - Events are documented by the class @event tags. */
    this.dispatchEvent(new ShopifyCheckoutUpdateEvent({ checkout: snapshot }));
  }

  /**
   * Feeds a serialized JSON-RPC message through the protocol client and posts
   * any response back to the checkout window. Responses only exist for
   * requests (`ec.ready`, `ec.window.open_request`, unknown methods);
   * notifications resolve to `undefined` and post nothing.
   */
  async #dispatchProtocolMessage(
    serialized: string,
    event: MessageEvent,
    presentation: CheckoutPresentation,
  ) {
    // The source and origin were authenticated before the async protocol handler.
    // A later presentation must never receive this response.
    const source = event.source as WindowProxy;
    const origin = event.origin;
    const response = await this.#client.process(serialized);
    if (response === undefined || this.#presentation !== presentation || !presentation.isActive()) {
      return;
    }

    const parsed = JSON.parse(response) as {
      error?: { code?: number };
    } & Record<string, unknown>;

    // The client returns -32602 for a window.open request whose url is missing
    // or not a string (the handler never runs). Preserve the host-side warning.
    if (
      parsed.error?.code === INVALID_PARAMS_CODE &&
      decodeProtocolMessage(serialized)?.method === EmbeddedCheckoutProtocol.Event.windowOpen.method
    ) {
      this.#logger.warn(WINDOW_OPEN_INVALID_URL_WARNING);
    }

    source.postMessage(parsed, origin);
  }

  /* ------------------------------------------------------------
   * Lifecycle
   * ------------------------------------------------------------
   */

  connectedCallback(): void {
    // Also here, so an upgrade applies them before page code can use the element.
    upgradeProperties(this, UPGRADED_PROPERTIES);
    this.#recorder?.start();
    updateCheckoutTargetClass(this, this.target);

    this.#initCheckoutProtocol();
  }

  disconnectedCallback(): void {
    if (__CHECKOUT_EXPERIMENT_INLINE__) clearInlineReadyTimeout(this);
    this.#checkoutProtocolController?.controller.abort();
    this.#checkoutProtocolController = null;
    this.close();
    const telemetryClient = this.#telemetryClient;
    this.#telemetryClient = undefined;
    if (telemetryClient) void telemetryClient.shutdown({ keepalive: true });
  }

  attributeChangedCallback(
    name: (typeof ShopifyCheckout.observedAttributes)[number],
    oldValue: string | null,
    newValue: string | null,
  ): void {
    if (oldValue === newValue) return;

    switch (name) {
      case "src": {
        this.#checkout = undefined;
        this.#checkoutComparisonKey = undefined;
        if (this.#errorIsSourceSpecific) {
          this.#error = undefined;
          this.#errorIsSourceSpecific = false;
        }
        if (this.#presentation) this.close();
        break;
      }
      case "target": {
        if (this.#presentation) {
          this.close();
        }

        updateCheckoutTargetClass(this, this.target, oldValue);

        break;
      }
      case "telemetry": {
        if (this.telemetry) {
          if (this.isConnected) this.#recorder?.start();
        } else {
          if (__CHECKOUT_EXPERIMENT_INLINE__) clearInlineReadyTimeout(this);
          this.#navigationStartedAt = undefined;
          this.#readyStartedAt = undefined;
          const telemetryClient = this.#telemetryClient;
          this.#telemetryClient = undefined;
          if (telemetryClient) void telemetryClient.shutdown({ discardPending: true });
        }
        break;
      }
    }
  }

  /* ------------------------------------------------------------
   * Custom Events
   * ------------------------------------------------------------
   */
  // Typed overloads provide event-specific payloads and preserve native listeners.
  override addEventListener<K extends keyof ShopifyCheckoutEventMap>(
    type: K,
    listener: TypedEventListener<ShopifyCheckoutEventMap[K]> | null,
    options?: boolean | AddEventListenerOptions,
  ): void;

  override addEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: TypedEventListener<HTMLElementEventMap[K]> | null,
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
}
