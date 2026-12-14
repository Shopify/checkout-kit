import type { BuyNowInputsSnapshot } from "./shopify-accelerated-checkout-buttons.types";
import type {
  WalletAdapter,
  WalletAdapterCartContext,
  WalletAdapterFactory,
  WalletAdapterOutcome,
  WalletAdapterRequest,
} from "./wallets-adapter";
import {
  WalletBootstrapError,
  type WalletBootstrapClient,
  type WalletBootstrapFailureCode,
} from "./wallets-bootstrap-client";
import {
  portableWalletsRuntimeLoader,
  PortableWalletsRuntimeError,
  type PortableWalletsCartElement,
  type PortableWalletsDataSourceFactory,
  type PortableWalletsRuntimeFailureCode,
  type PortableWalletsRuntimeLoader,
} from "./wallets-runtime-loader";
import type { WalletCredentials } from "./wallets-configuration";
import type { WalletBuyerConsent } from "./wallets-buyer-consent";
import { mapPortableWalletsError } from "./wallets-error-mapping";
import { abortError, combineAbortSignals, isAbortError, raceAbort } from "./wallets-abort";
import { TELEMETRY_WALLETS_SURFACE } from "./wallets-metrics";
import {
  readPortableWalletsRenderOutcome,
  type PortableWalletsRenderOutcome,
  type PortableWalletsRenderOutcomeReader,
} from "./wallets-render-outcome";
import type { GetCartRequest, WalletName } from "./shopify-accelerated-checkout-buttons.types";

// Portable Wallets owns its checkout client, transport, and provider lifecycle.
// Checkout Kit overrides only the Headless datasource built from bootstrap data.
interface PortableWalletsDatasourceLease {
  /** Handed to the cart container's `setDataSource` before it connects. */
  readonly datasource: PortableWalletsDataSourceFactory;
  readonly release?: () => void;
  /**
   * Refreshes the cart context after the merchant's `cartUpdated()`, resolving with the new
   * context; rejects if it can't.
   */
  readonly cartUpdated?: () => Promise<PortableWalletsContext | undefined | void>;
  /** Applies another variant or selling plan in place; `false` when it can't. */
  readonly updateBuyNow?: (inputs: BuyNowInputsSnapshot) => boolean;
}

export interface PortableWalletsAdapterServices {
  /** Defaults to the bundled production runtime. */
  readonly runtimeLoader?: PortableWalletsRuntimeLoader;
  readonly bootstrapClient: WalletBootstrapClient;
  readonly createBootstrapInput: (request: {
    readonly response: unknown;
    readonly inputs: WalletAdapterRequest["inputs"];
    readonly credentials: Readonly<WalletCredentials>;
  }) => PortableWalletsBootstrapInput;
  readonly createDatasource: (request: {
    readonly bootstrapResponse: unknown;
    readonly inputs: WalletAdapterRequest["inputs"];
    readonly signal: AbortSignal;
    /**
     * Resolves with the cart ID, or `null` when the merchant ended the attempt quietly. Rejects
     * with an `AbortError` once the attempt or the buttons stop, and with any other error when
     * the merchant's request failed.
     */
    readonly getCart?: (request: GetCartRequest) => Promise<string | null>;
  }) => PortableWalletsDatasourceLease | Promise<PortableWalletsDatasourceLease>;
  /**
   * Defaults to `readPortableWalletsRenderOutcome`: PW's `wallets-rendered` report, or for PW
   * builds without it, a stopgap that counts every configured wallet as rendered.
   */
  readonly readRenderOutcome?: PortableWalletsRenderOutcomeReader;
}

export type PortableWalletsAdapterFailureCode = PortableWalletsAdapterError["code"];

class PortableWalletsAdapterError extends Error {
  readonly code = "runtime_initialization_failed";

  constructor() {
    super("Portable Wallets could not be initialized.");
    this.name = "PortableWalletsAdapterError";
  }
}

/** PW's cart container attributes, mapped from the wallet bootstrap. */
export interface PortableWalletsConfiguration {
  /** `wallet-configs`: the wallets to render, in display order. */
  readonly walletConfigs: ReadonlyArray<unknown>;
  readonly buyerCountry: string;
  readonly buyerCurrency: string;
  /** The Storefront API token PW's own Storefront API client sends. */
  readonly accessToken: string;
  readonly variantParams?: ReadonlyArray<unknown>;
  readonly enabledFlags?: ReadonlyArray<string>;
  /** `shop-id`: the shop's numeric ID, which PW's telemetry reports. */
  readonly shopId?: string;
}

/** The cart flags PW's cart container reads from its attributes. */
export interface PortableWalletsContext {
  readonly requiresShipping: boolean;
  readonly hasSellingPlan: boolean;
}

export interface PortableWalletsBootstrapInput {
  readonly configuration: PortableWalletsConfiguration;
  readonly context: PortableWalletsContext;
  readonly expectedWalletCount?: number;
  /** For Checkout Kit's own consent notice; PW never reads it. */
  readonly buyerConsent?: WalletBuyerConsent;
}

interface ActiveSession {
  readonly controller: AbortController;
  readonly sourceSignal: AbortSignal;
  readonly onSourceAbort: () => void;
  /** The latest `disabled`, applied to the container before it connects and in place after. */
  disabled: boolean;
  child?: PortableWalletsCartElement;
  lease?: PortableWalletsDatasourceLease;
}

export function createPortableWalletsAdapter(
  services: PortableWalletsAdapterServices,
): WalletAdapter {
  return new PortableWalletsAdapter(services);
}

export function createPortableWalletsAdapterFactory(
  services: PortableWalletsAdapterServices,
): WalletAdapterFactory {
  const sharedServices = Object.freeze({ ...services });
  return () => createPortableWalletsAdapter(sharedServices);
}

class PortableWalletsAdapter implements WalletAdapter {
  readonly #services: PortableWalletsAdapterServices;
  #active: ActiveSession | undefined;

  constructor(services: PortableWalletsAdapterServices) {
    this.#services = services;
  }

  async start(request: WalletAdapterRequest): Promise<WalletAdapterOutcome> {
    this.stop();
    if (request.signal.aborted) throw abortError();

    // `toggleAttribute` toggles on `undefined`, so anything but `true` is not disabled.
    const active = this.#createActiveSession(request.signal, request.disabled === true);

    let inInitialLoads = true;
    try {
      const [elements, bootstrapResponse] = await raceAbort(
        active.controller.signal,
        Promise.all([
          (this.#services.runtimeLoader ?? portableWalletsRuntimeLoader).load(
            request.inputs.language,
            request.warn,
          ),
          this.#loadBootstrap(request, active.controller.signal),
        ]),
      );
      this.#assertCurrent(active);

      const bootstrapInput = this.#services.createBootstrapInput({
        response: bootstrapResponse,
        inputs: request.inputs,
        credentials: request.credentials,
      });
      const expectedWalletCount = parseExpectedWalletCount(bootstrapInput.expectedWalletCount);
      if (expectedWalletCount !== undefined) {
        notify(request.reportExpectedWalletCount, expectedWalletCount);
        this.#assertCurrent(active);
      }
      // Before PW's container exists: a `setDisabled` from this report applies to its first render.
      notify(request.reportBuyerConsent, {
        buyerConsent: bootstrapInput.buyerConsent ?? {},
        ...(request.mode === "cart"
          ? { hasSellingPlan: bootstrapInput.context.hasSellingPlan === true }
          : {}),
      });
      this.#assertCurrent(active);
      inInitialLoads = false;
      const datasource = await raceAbort(
        active.controller.signal,
        Promise.resolve(
          this.#services.createDatasource({
            bootstrapResponse,
            inputs: request.inputs,
            signal: active.controller.signal,
            ...(request.mode === "buy_now"
              ? {
                  getCart: async (cartRequest) => {
                    const cancelled = (): boolean =>
                      active.controller.signal.aborted || cartRequest.signal.aborted;
                    if (cancelled()) throw abortError();
                    const { signal, cleanup } = combineAbortSignals(
                      cartRequest.signal,
                      active.controller.signal,
                    );
                    let result: unknown;
                    try {
                      result = await request.getCart({ ...cartRequest, signal });
                    } catch (error) {
                      if (cancelled()) throw abortError();
                      // An `AbortError` is the merchant's own stop, after telling the buyer why:
                      // the attempt ends quietly. Anything else is a failure.
                      if (isAbortError(error)) {
                        notify(request.reportGetCart, {
                          outcome: "cancelled",
                          wallet: cartRequest.wallet,
                        });
                        request.warn?.(
                          "onCartRequest rejected with an AbortError, so the attempt ended without an error event.",
                        );
                        return null;
                      }
                      notify(request.reportGetCart, {
                        outcome: "threw",
                        wallet: cartRequest.wallet,
                      });
                      // oxlint-disable-next-line preserve-caught-error -- The merchant's error stays out of PW's reports.
                      throw new Error("The merchant's onCartRequest failed.");
                    } finally {
                      cleanup();
                    }
                    if (cancelled()) throw abortError();
                    // This classifies the merchant's cart ID, not private runtime data. Keep the
                    // diagnostic fixed, without merchant values.
                    if (!isCartIdentifier(result)) {
                      notify(request.reportGetCart, {
                        outcome: "invalid_cart_id",
                        wallet: cartRequest.wallet,
                      });
                      throw new Error("Private wallet adapter data is invalid.");
                    }
                    notify(request.reportGetCart, { outcome: "cart", wallet: cartRequest.wallet });
                    return result;
                  },
                }
              : {}),
          }),
        ),
        releaseDatasource,
      );
      if (!this.#isCurrent(active)) {
        releaseDatasource(datasource);
        throw abortError();
      }
      active.lease = datasource;

      const child = elements.createCartElement();
      active.child = child;
      this.#assertCurrent(active);
      const outcome = this.#waitForOutcome(active, child, bootstrapInput);
      try {
        child.setTopLevelErrorHandler({
          onTerminalError: (context) => {
            if (!this.#isCurrent(active)) return;
            const mappedError = mapPortableWalletsError(context);
            notify(request.onError, mappedError);
          },
        });
        this.#assertCurrent(active);
        setCartAttributes(child, bootstrapInput, request, active.disabled);
        setLayoutClass(request);
        this.#assertCurrent(active);
        // PW reads its attributes and builds its DataSource when it connects, so both
        // come before mounting.
        child.setDataSource(datasource.datasource);
        this.#assertCurrent(active);
        request.mount.replaceChildren(child);
      } catch (error) {
        // Setup can fail after the outcome handler is installed but before this
        // method awaits it. Mark its abort rejection handled before unwinding.
        void outcome.catch(() => {});
        throw error;
      }

      // For PW builds without `wallets-rendered`, the default reader assumes every configured
      // wallet rendered; see `assumeConfiguredWalletsRendered`.
      const settled = await outcome;
      if (settled.status !== "ready") return settled;
      return {
        ...settled,
        ...(bootstrapInput.buyerConsent ? { buyerConsent: bootstrapInput.buyerConsent } : {}),
        ...(request.mode === "cart"
          ? { hasSellingPlan: bootstrapInput.context.hasSellingPlan === true }
          : {}),
      };
    } catch (error) {
      const aborted = active.controller.signal.aborted;
      if (!aborted) {
        notify(request.reportSetupError, { code: setupErrorCode(error, inInitialLoads) });
      }
      this.#stopIfCurrent(active);
      if (aborted) throw abortError();
      throw new PortableWalletsAdapterError();
    }
  }

  stop(): void {
    const active = this.#active;
    if (active) this.#stopIfCurrent(active);
  }

  /**
   * The session controller calls this once wallets are ready, one update at a time, and from
   * `reportBuyerConsent` before PW's container exists, so the container starts disabled.
   */
  setDisabled(disabled: boolean): void {
    const active = this.#active;
    if (!active || !this.#isCurrent(active)) return;
    active.disabled = disabled === true;
    try {
      active.child?.toggleAttribute("disabled", active.disabled);
    } catch {
      // Private child updates cannot interrupt the element.
    }
  }

  /** The session controller calls this only once Buy Now wallets are ready. */
  updateBuyNow(inputs: BuyNowInputsSnapshot): boolean {
    const active = this.#active;
    const update = active?.lease?.updateBuyNow;
    if (!active || !update || !this.#isCurrent(active)) return false;
    try {
      return update(inputs) === true;
    } catch {
      // A failed update sets the buttons up again rather than interrupting the element.
      return false;
    }
  }

  async cartUpdated(): Promise<WalletAdapterCartContext | undefined> {
    const active = this.#active;
    const refresh = active?.lease?.cartUpdated;
    if (!active || !refresh || !this.#isCurrent(active)) return undefined;
    try {
      const context = await refresh();
      return context ? { hasSellingPlan: context.hasSellingPlan === true } : undefined;
    } catch (error) {
      // The data source's failure stays private; the controller reports a cart update error.
      // The deadline's `TimeoutError` says nothing private, so it passes through to be counted.
      if (this.#isCurrent(active)) {
        throw error instanceof DOMException && error.name === "TimeoutError"
          ? error
          : new Error("The cart update could not be applied.");
      }
      // A replaced session's failure is dropped.
      return undefined;
    }
  }

  async #loadBootstrap(request: WalletAdapterRequest, signal: AbortSignal): Promise<unknown> {
    const startedAt = performance.now();
    const report = (result: "success" | "failure"): void => {
      notify(request.reportBootstrap, { result, milliseconds: performance.now() - startedAt });
    };
    try {
      const bootstrap = await this.#services.bootstrapClient.load({
        inputs: request.inputs,
        credentials: request.credentials,
        ...(request.walletCount === undefined ? {} : { walletCount: request.walletCount }),
        signal,
      });
      if (!signal.aborted) report("success");
      return bootstrap;
    } catch (error) {
      if (!signal.aborted) report("failure");
      throw error;
    }
  }

  #createActiveSession(sourceSignal: AbortSignal, disabled: boolean): ActiveSession {
    const controller = new AbortController();
    const active: ActiveSession = {
      controller,
      sourceSignal,
      onSourceAbort: () => this.#stopIfCurrent(active),
      disabled,
    };
    this.#active = active;
    sourceSignal.addEventListener("abort", active.onSourceAbort, { once: true });
    if (sourceSignal.aborted) this.#stopIfCurrent(active);
    return active;
  }

  #stopIfCurrent(active: ActiveSession): void {
    if (this.#active !== active) return;
    this.#active = undefined;
    active.sourceSignal.removeEventListener("abort", active.onSourceAbort);
    active.controller.abort();

    const child = active.child;
    active.child = undefined;
    try {
      child?.remove();
    } catch {
      try {
        child?.parentNode?.removeChild(child);
      } catch {
        // Private child cleanup cannot interrupt component teardown.
      }
    }

    const lease = active.lease;
    active.lease = undefined;
    releaseDatasource(lease);
  }

  #assertCurrent(active: ActiveSession): void {
    if (!this.#isCurrent(active)) throw abortError();
  }

  #isCurrent(active: ActiveSession): boolean {
    return this.#active === active && !active.controller.signal.aborted;
  }

  /** Starts reading PW's render outcome before the container is set up and mounted. */
  #waitForOutcome(
    active: ActiveSession,
    child: PortableWalletsCartElement,
    { configuration }: PortableWalletsBootstrapInput,
  ): Promise<WalletAdapterOutcome> {
    const readRenderOutcome = this.#services.readRenderOutcome ?? readPortableWalletsRenderOutcome;
    const signal = active.controller.signal;
    const reading = readRenderOutcome({
      element: child,
      walletConfigs: configuration.walletConfigs,
      signal,
    });
    return raceAbort(signal, Promise.resolve(reading)).then(normalizeRenderOutcome, () => {
      if (signal.aborted) throw abortError();
      throw new PortableWalletsAdapterError();
    });
  }
}

/** Sets the inputs PW's cart container reads when it connects. */
function setCartAttributes(
  child: PortableWalletsCartElement,
  { configuration, context }: PortableWalletsBootstrapInput,
  request: WalletAdapterRequest,
  disabled: boolean,
): void {
  child.setAttribute("wallet-configs", JSON.stringify(configuration.walletConfigs));
  child.setAttribute("buyer-country", configuration.buyerCountry);
  child.setAttribute("buyer-currency", configuration.buyerCurrency);
  child.setAttribute("buyer-locale", request.inputs.language);
  child.setAttribute("access-token", configuration.accessToken);
  if (configuration.variantParams !== undefined) {
    child.setAttribute("variant-params", JSON.stringify(configuration.variantParams));
  }
  if (configuration.enabledFlags !== undefined) {
    child.setAttribute("enabled-flags", JSON.stringify(configuration.enabledFlags));
  }
  // PW labels the container's metrics and error reports with it, as the buttons label theirs.
  child.setAttribute("surface", TELEMETRY_WALLETS_SURFACE);
  // PW's telemetry reports the shop, as the Online Store's container sets it.
  if (configuration.shopId !== undefined) child.setAttribute("shop-id", configuration.shopId);
  // The initial context. After a cart update or an in-place Buy Now update, the DataSource
  // sends PW the new one.
  child.toggleAttribute("requires-shipping", context.requiresShipping);
  child.toggleAttribute("has-selling-plan", context.hasSellingPlan);
  // PW's cart container sends its shop requests to `store-domain`, not the page's origin.
  child.setAttribute("store-domain", request.inputs.storeDomain);
  // Buy now runs PW's cart container as a product page; without `page-type` it runs as a cart page.
  if (request.mode === "buy_now") {
    child.setAttribute("page-type", "product");
    // PW's container shows "More payment options" only when asked, since Liquid carts have
    // their own checkout button. Buy Now asks unless the merchant hid it; cart mode never
    // does. PW still leaves it out when Buy it now is the only wallet.
    child.toggleAttribute("more-payment-options", request.hideMorePaymentOptions !== true);
  }
  // Set before the container connects, so its first render starts disabled. PW's cart
  // container observes it and passes it to every wallet button.
  child.toggleAttribute("disabled", disabled);
}

/**
 * PW's cart container takes its layout from a Liquid theme class on an ancestor, so the class goes
 * on the mount. `horizontal` sets none: like a theme without the class, PW then uses its default
 * grid, which wraps. PW's `--horizontal` class would force one row that doesn't wrap.
 */
function setLayoutClass({ mount, layout }: WalletAdapterRequest): void {
  mount.classList.toggle("additional-checkout-buttons--vertical", layout === "vertical");
}

function normalizeRenderOutcome(outcome: PortableWalletsRenderOutcome): WalletAdapterOutcome {
  const rendered = walletNames(outcome?.rendered);
  const failed = walletNames(outcome?.failed);
  if (rendered.length > 0) return { status: "ready", wallets: rendered, failed };
  return failed.length > 0
    ? {
        status: "unavailable",
        reason: "setup_error",
        error: { code: "wallet_provider_unavailable" },
      }
    : { status: "unavailable", reason: "no_wallet" };
}

// The wallets Checkout Kit supports. A wallet missing here is dropped from the outcome, so a
// render of only that wallet would report `no_wallet` and remove the buttons PW drew.
const supportedWalletNames: ReadonlySet<string> = new Set([
  "apple_pay",
  "google_pay",
  "shop_pay",
  "paypal",
  "amazon_pay",
  "buy_with_prime",
  // PW's unbranded Buy it now button, the product page's fallback wallet. It creates a cart
  // like the other wallets, then sends the buyer to checkout.
  "buy_it_now",
]);

function walletNames(value: unknown): ReadonlyArray<WalletName> {
  if (!Array.isArray(value)) throw new PortableWalletsAdapterError();
  return value.filter((name): name is WalletName => {
    if (typeof name !== "string" || name.length === 0) {
      throw new PortableWalletsAdapterError();
    }
    return supportedWalletNames.has(name);
  });
}

function parseExpectedWalletCount(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new PortableWalletsAdapterError();
  }
  return value;
}

function releaseDatasource(lease: PortableWalletsDatasourceLease | undefined): void {
  try {
    lease?.release?.();
  } catch {
    // Private datasource cleanup cannot interrupt component teardown.
  }
}

function isCartIdentifier(value: unknown): value is string {
  return typeof value === "string" && Boolean(value) && value.trim() === value;
}

function setupErrorCode(
  error: unknown,
  inInitialLoads: boolean,
):
  | WalletBootstrapFailureCode
  | PortableWalletsRuntimeFailureCode
  | PortableWalletsAdapterFailureCode {
  if (
    inInitialLoads &&
    (error instanceof WalletBootstrapError || error instanceof PortableWalletsRuntimeError)
  )
    return error.code;
  return "runtime_initialization_failed";
}

function notify<T>(report: ((value: T) => void) | undefined, value: T): void {
  try {
    report?.(value);
  } catch {
    // Private observers cannot break wallet behavior.
  }
}
