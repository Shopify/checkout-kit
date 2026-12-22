import { getUnsupportedBrowserCapabilities } from "@shopify/checkout-kit-core/checkout/browser-capabilities";

import { EmbeddedCheckoutProtocol } from "@shopify/embedded-checkout-protocol";

import type {
  CheckoutBlockedDetail,
  CheckoutMethods,
  CheckoutTarget,
  LogLevel,
  MessageRejectedDetail,
  TypedEventListener,
} from "@shopify/checkout-kit-core/checkout/types";
import {
  attachCheckoutShadow,
  changeCheckout,
  checkoutSourceURL,
  handleWindowOpenRequest,
  isCheckoutMessageFromPresentation,
  openCheckoutPresentation,
  rejectCheckoutMessage,
  setCheckoutAttribute,
  setCheckoutTelemetry,
  updateCheckoutTargetClass,
  validateCheckoutMessageOrigin,
  type CheckoutPresentation,
  type ScreenFittedPopupDefaults,
} from "@shopify/checkout-kit-core/checkout/presentation";
import { coerceLogLevel, Logger } from "@shopify/checkout-kit-core/checkout/logger";
import {
  createTelemetry,
  telemetryProtocolMethod,
  type CheckoutKitTelemetry,
} from "@shopify/checkout-kit-core/checkout/telemetry";
import { embeddedProtocol, sessionIdFromUrl } from "@shopify/checkout-kit-embedded-host";
import {
  isEmbeddedProtocolFrame,
  url as embeddedProtocolUrl,
} from "@shopify/embedded-protocol/launch";
import { UNIVERSAL_CHECKOUT_PROTOCOL_VERSION } from "./protocol";
import {
  UniversalCheckoutSession,
  type ShopifyUniversalCheckoutCompleteEvent,
  type ShopifyUniversalCheckoutStartEvent,
  type ShopifyUniversalCheckoutUpdateEvent,
  ShopifyUniversalCheckoutErrorEvent,
} from "./session";
import type { UniversalCheckoutFailure } from "./universal.types";

import {
  HTMLElementBase,
  registerCustomElement,
  upgradeProperties,
} from "@shopify/checkout-kit-core/checkout/custom-element";
import { CK_VERSION } from "@shopify/checkout-kit-core/checkout/version";

declare global {
  interface HTMLElementTagNameMap {
    "shopify-universal-checkout": ShopifyUniversalCheckout;
  }
}

// Universal checkout lays out as a single column, so its popup takes that column's width and is
// tall enough for a vaulted single-store checkout to fit without scrolling.
const POPUP_DEFAULTS: ScreenFittedPopupDefaults = { width: 480, height: 820 };

// Properties a page set before the element was defined. `src` goes last, after the inputs
// that shape how it opens.
const UPGRADED_PROPERTIES: ReadonlyArray<keyof ShopifyUniversalCheckout & string> = [
  "target",
  "logLevel",
  "telemetry",
  "src",
];

/**
 * A Universal Checkout element. Checkout Kit answers the batched `ec.ready`
 * handshake, validates every entry of each JSON-RPC batch, commits the batch to
 * the session state, then dispatches ordered arrays of accepted notifications.
 *
 * @tagname shopify-universal-checkout
 *
 * @attribute src - A Universal Checkout continuation URL.
 * @attribute target - Where checkout is presented (auto, popup, new tab, or a named window).
 * @attribute log-level - Console logging verbosity (debug, warn, error, or none).
 * @attribute telemetry - Set to false to disable anonymous diagnostic metrics.
 *
 * @event start - One or more child checkouts became interactive.
 * @event update - One or more child snapshots or resource statuses changed.
 * @event complete - One or more shops completed; sibling checkouts may continue.
 * @event error - One or more resource or session failures.
 * @event close - The presentation closed, including after `complete` or `error`; closing alone
 * says nothing about the outcome. Detail is null.
 * @event blocked - The browser blocked the checkout window. The overlay offers a retry, and
 * dismissing it dispatches `close`.
 *
 * @slot overlay - Replaces the overlay contents shown while checkout is open.
 * @slot overlay-blocked - Replaces the overlay contents shown when the window was blocked.
 * @csspart overlay - The overlay scrim shown over the page while checkout is open.
 * @cssprop --shopify-checkout-dialog-width - Popup width in pixels, within the screen. Defaults to 480.
 * @cssprop --shopify-checkout-dialog-height - Popup height in pixels, within 90% of the screen. Defaults to 820.
 */
export class ShopifyUniversalCheckout extends HTMLElementBase implements CheckoutMethods {
  static observedAttributes = ["src", "target", "telemetry"] as const;

  /**
   * Registers the element and returns the class registered for `name`.
   *
   * `import "@shopify/checkout-kit/shopify-universal-checkout"` registers `<shopify-universal-checkout>` for you.
   * Call this when importing from `@shopify/checkout-kit`, which registers nothing, or to use
   * a custom tag name. A registry accepts each constructor only once, so every custom name gets
   * its own subclass.
   *
   * Registering a name this class (or a subclass) already owns returns that class.
   *
   * @param name - The tag name. Defaults to `shopify-universal-checkout`.
   * @param registry - The registry to define the element in. Defaults to `customElements`.
   * @throws {Error} If another element already owns `name`.
   */
  static register<T extends typeof ShopifyUniversalCheckout>(
    this: T,
    name: string = "shopify-universal-checkout",
    registry: CustomElementRegistry = customElements,
  ): T {
    return registerCustomElement(this, name, "shopify-universal-checkout", registry);
  }

  constructor() {
    super();
    attachCheckoutShadow(this, this.#logger);
    // After construction, so a subclass's fields exist when its setters run.
    queueMicrotask(() => upgradeProperties(this, UPGRADED_PROPERTIES));
  }

  #session?: UniversalCheckoutSession;
  #presentation?: CheckoutPresentation;
  #opens = 0;
  #checkoutProtocolController?: AbortController;
  #logger = new Logger("<shopify-universal-checkout>", () => this.logLevel);
  #telemetryClient?: CheckoutKitTelemetry;
  #navigationStartedAt?: number;
  #dispatchingBlocked = false;
  /** True while the events from one checkout message are being dispatched. */
  #handlingMessage = false;
  /** A presentation that a listener closed while those events were being dispatched. */
  #closeAfterMessage?: CheckoutPresentation;

  get #recorder(): CheckoutKitTelemetry | undefined {
    if (!this.telemetry) return undefined;
    return (this.#telemetryClient ??= createTelemetry(["ec.update"], "universal_checkout"));
  }

  get src(): string {
    return this.getAttribute("src") ?? "";
  }

  set src(value: string | undefined) {
    setCheckoutAttribute(this, "src", value);
  }

  get target(): CheckoutTarget | string {
    return this.getAttribute("target") ?? "auto";
  }

  set target(value: CheckoutTarget | string | undefined) {
    setCheckoutAttribute(this, "target", value);
  }

  get logLevel(): LogLevel {
    return coerceLogLevel(this.getAttribute("log-level"));
  }

  set logLevel(value: LogLevel | undefined) {
    setCheckoutAttribute(this, "log-level", value);
  }

  get telemetry(): boolean {
    return this.getAttribute("telemetry")?.toLowerCase() !== "false";
  }

  set telemetry(value: boolean | undefined) {
    setCheckoutTelemetry(this, value);
  }

  // `declare`: a class field would replace a value set before the element was defined.
  declare onMessageRejected?: (detail: MessageRejectedDetail) => void;

  open(): void {
    if (this.#dispatchingBlocked) {
      this.#logger.warn("open() is ignored in a blocked listener; use a user action");
      return;
    }

    const unsupportedCapabilities = getUnsupportedBrowserCapabilities();
    if (unsupportedCapabilities.length > 0) {
      this.#emitLocalFailure({
        code: "unsupported_browser",
        message: `This browser does not support: ${unsupportedCapabilities.join(", ")}.`,
      });
      return;
    }

    // Opening from the blocked overlay replaces its presentation without a `close`.
    const isRetry = this.#presentation?.isActive() === true && !this.#presentation.checkoutWindow;
    let presentation: CheckoutPresentation | undefined;
    let src: string | undefined;
    const opens = ++this.#opens;
    // The checkout it replaces closes in the step that shows this one, so the overlay stays up
    // and a window both use stays open.
    changeCheckout(this, () => {
      // Close now, not through close(): a deferred close would run after the new
      // presentation opens, and could close the window it reuses.
      this.#presentation?.close(isRetry ? "retry" : undefined);
      // A listener for its `close` may have called open() itself, the call that counts. Otherwise
      // it opens what the element points to now, if it's still on the page.
      if (this.#opens !== opens) return;
      src = this.#srcAsURL()?.href;
      if (!src || !this.isConnected) return;
      const session: UniversalCheckoutSession = new UniversalCheckoutSession({
        target: this,
        logger: this.#logger,
        sessionId: sessionIdFromUrl(new URL(src)),
        close: () => this.close(),
        openWindow: (request) =>
          handleWindowOpenRequest(request, UNIVERSAL_CHECKOUT_PROTOCOL_VERSION, this.#logger),
        isActive: (): boolean =>
          this.#session === session &&
          this.#presentation === presentation &&
          presentation?.isActive() === true,
        recordDecodeError: (method, failureType) =>
          this.#recorder?.recordProtocolDecodeError({
            method: telemetryProtocolMethod(method, ["ec.update"]),
            failureType,
          }),
        recordTerminalError: (reason) =>
          this.#recorder?.recordError({
            category: "protocol",
            stage: "message",
            code: "terminal_error",
            reason,
            retryable: false,
            isRetry: false,
          }),
        recordStart: () => this.#recordNavigationDuration("success"),
        recordNavigationFailure: () => this.#recordNavigationDuration("failure"),
      });
      this.#session = session;
      // The page may speak Embedded Protocol; its handshake waits only 10s for an answer.
      embeddedProtocol.load().catch(() => {});
      this.#navigationStartedAt = performance.now();
      try {
        presentation = openCheckoutPresentation({
          element: this,
          src,
          target: this.target,
          screenFittedPopup: POPUP_DEFAULTS,
          onRetry: () => this.open(),
          onUnsafeTarget: (unsafeTarget) => {
            this.#logger.warn(
              `target="${unsafeTarget}" would navigate the current page; falling back to "auto"`,
            );
          },
          onClose: (error) => {
            session.close();
            // The page may have opened checkout again as the overlay came down for this one.
            if (this.#presentation === presentation) {
              this.#presentation = undefined;
              this.#session = undefined;
              this.#navigationStartedAt = undefined;
              if (error) return this.#failToOpen();
            }
            if (!error) this.dispatchEvent(new ShopifyUniversalCheckoutCloseEvent());
          },
        });
      } catch {
        return;
      }
      this.#presentation = presentation;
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
      });
      this.#emitLocalFailure({ code: "sdk_error", message: "Checkout URL is invalid." });
      return;
    }
    if (!presentation) return this.#failToOpen();
    if (!presentation.isActive()) return;
    if (!presentation.checkoutWindow) {
      this.#navigationStartedAt = undefined;
      this.#logger.warn("checkout window could not be opened; the browser may have blocked it");
      this.#recorder?.recordError({
        category: "navigation",
        stage: "presentation",
        code: "blocked",
        retryable: true,
        isRetry,
      });
      this.#dispatchingBlocked = true;
      this.dispatchEvent(new ShopifyUniversalCheckoutBlockedEvent({ code: "popup_blocked" }));
      this.#dispatchingBlocked = false;
    }
  }

  /**
   * Closes checkout and its overlay. Safe to call from any event listener: when one
   * checkout message produces several events, the element dispatches all of them
   * before it closes.
   */
  close(): void {
    if (this.#handlingMessage) {
      this.#closeAfterMessage = this.#presentation;
      return;
    }
    this.#presentation?.close();
  }

  override focus(): void {
    this.#presentation?.focus();
  }

  connectedCallback(): void {
    // Also here, so an upgrade applies them before page code can use the element.
    upgradeProperties(this, UPGRADED_PROPERTIES);
    this.#recorder?.start();
    updateCheckoutTargetClass(this, this.target);
    this.#initCheckoutProtocol();
  }

  disconnectedCallback(): void {
    this.#checkoutProtocolController?.abort();
    this.#checkoutProtocolController = undefined;
    this.#presentation?.close();
    const telemetryClient = this.#telemetryClient;
    this.#telemetryClient = undefined;
    if (telemetryClient) void telemetryClient.shutdown({ keepalive: true });
  }

  attributeChangedCallback(
    name: (typeof ShopifyUniversalCheckout.observedAttributes)[number],
    oldValue: string | null,
    newValue: string | null,
  ): void {
    if (oldValue === newValue) return;

    if (name === "target") {
      if (this.#presentation) this.close();
      updateCheckoutTargetClass(this, this.target, oldValue);
    } else if (name === "src") {
      if (this.#presentation) this.close();
    } else if (name === "telemetry") {
      if (this.telemetry) {
        if (this.isConnected) this.#recorder?.start();
      } else {
        this.#navigationStartedAt = undefined;
        const telemetryClient = this.#telemetryClient;
        this.#telemetryClient = undefined;
        if (telemetryClient) void telemetryClient.shutdown({ discardPending: true });
      }
    }
  }

  override addEventListener<K extends keyof ShopifyUniversalCheckoutEventMap>(
    type: K,
    listener: TypedEventListener<ShopifyUniversalCheckoutEventMap[K]> | null,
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

  #srcAsURL(): URL | undefined {
    const url = checkoutSourceURL(this.src);
    if (!url) return;

    const negotiatedUrl = EmbeddedCheckoutProtocol.url(url.toString(), {
      delegations: [EmbeddedCheckoutProtocol.Delegations.windowOpen],
    });
    const finalUrl = new URL(embeddedProtocolUrl(negotiatedUrl));
    finalUrl.searchParams.set("ck_version", CK_VERSION);
    return finalUrl;
  }

  #recordNavigationDuration(result: "success" | "failure"): void {
    const startedAt = this.#navigationStartedAt;
    if (startedAt === undefined) return;
    this.#navigationStartedAt = undefined;
    this.#recorder?.recordNavigationDuration({
      milliseconds: performance.now() - startedAt,
      result,
      preloaded: false,
    });
  }

  // Checkout couldn't open in its window or show in the overlay, or the element left the page.
  #failToOpen(): void {
    this.#recorder?.recordError({
      category: "navigation",
      stage: "presentation",
      code: "blocked",
      retryable: false,
      isRetry: false,
    });
    this.#emitLocalFailure({ code: "sdk_error", message: "Checkout could not open." });
  }

  #emitLocalFailure(failure: UniversalCheckoutFailure): void {
    this.#session = undefined;
    this.#navigationStartedAt = undefined;
    this.#presentation?.close();
    const entry = Object.freeze({ error: Object.freeze(failure) });
    const detail = Object.freeze([entry]);
    this.dispatchEvent(new ShopifyUniversalCheckoutErrorEvent(detail));
  }

  #initCheckoutProtocol(): void {
    this.#checkoutProtocolController?.abort();
    this.#checkoutProtocolController = new AbortController();
    window.addEventListener("message", this.#handleMessage, {
      signal: this.#checkoutProtocolController.signal,
    });
    window.addEventListener(
      "pagehide",
      () => void this.#telemetryClient?.flush({ keepalive: true }),
      { signal: this.#checkoutProtocolController.signal },
    );
  }

  #handleMessage = (event: MessageEvent): void => {
    if (!isCheckoutMessageFromPresentation(event, this.#presentation)) return;

    try {
      // Only the session URL's origin and Shop's own origins may message the element.
      validateCheckoutMessageOrigin(event, this.#srcAsURL(), [], () => {});
    } catch (error) {
      rejectCheckoutMessage(this, event, error, this.#logger);
      return;
    }

    if (!embeddedProtocol.loaded && isEmbeddedProtocolFrame(event.data)) {
      const session = this.#session;
      const presentation = this.#presentation;
      // A new checkout can reuse the same named window while the module loads.
      const isCurrent = () => this.#session === session && presentation.isActive();
      embeddedProtocol.load().then(
        () => {
          if (!isCurrent()) return;
          return this.#handleMessage(event);
        },
        () => {
          if (!isCurrent()) return;
          this.#emitLocalFailure({
            code: "sdk_error",
            message: "Checkout Kit could not load its Embedded Protocol support.",
          });
        },
      );
      return;
    }

    // One message can dispatch several events. A close() from any of their
    // listeners waits until all of them have been dispatched.
    this.#handlingMessage = true;
    try {
      this.#session?.handleMessage(event);
    } finally {
      this.#handlingMessage = false;
      const presentation = this.#closeAfterMessage;
      this.#closeAfterMessage = undefined;
      presentation?.close();
    }
  };
}

/** Public lifecycle events dispatched by the element. */
export interface ShopifyUniversalCheckoutEventMap {
  start: ShopifyUniversalCheckoutStartEvent;
  update: ShopifyUniversalCheckoutUpdateEvent;
  complete: ShopifyUniversalCheckoutCompleteEvent;
  error: ShopifyUniversalCheckoutErrorEvent;
  close: ShopifyUniversalCheckoutCloseEvent;
  blocked: ShopifyUniversalCheckoutBlockedEvent;
}

export class ShopifyUniversalCheckoutCloseEvent extends CustomEvent<null> {
  declare type: "close";

  constructor() {
    super("close", { bubbles: false });
  }
}

export class ShopifyUniversalCheckoutBlockedEvent extends CustomEvent<CheckoutBlockedDetail> {
  declare type: "blocked";

  constructor(detail: CheckoutBlockedDetail) {
    super("blocked", { detail, bubbles: false });
  }
}

export {
  ShopifyUniversalCheckoutCompleteEvent,
  ShopifyUniversalCheckoutErrorEvent,
  ShopifyUniversalCheckoutStartEvent,
  ShopifyUniversalCheckoutUpdateEvent,
} from "./session";

// Public configuration types shared with the standard Web entry.
export type {
  CheckoutBlockedCode,
  CheckoutBlockedDetail,
  CheckoutTarget,
  LogLevel,
  MessageRejectedDetail,
} from "@shopify/checkout-kit-core/checkout/types";

export type {
  UniversalCheckoutContext,
  UniversalCheckoutErrorCode,
  UniversalCheckoutErrorContext,
  UniversalCheckoutErrorEventDetail,
  UniversalCheckoutFailure,
  UniversalCheckoutResourceEventEntry,
  UniversalCheckoutErrorEventEntry,
  UniversalCheckoutResourceStatus,
  UniversalCheckoutResourceEventDetail,
  UniversalCheckoutSnapshot,
} from "./universal.types";
