import type {
  BuyNowInputsSnapshot,
  GetCartRequest,
  WalletInputsSnapshot,
} from "./shopify-accelerated-checkout-buttons.types";
import type { WalletAdapterRequest } from "./wallets-adapter";
import type { WalletCredentials } from "./wallets-configuration";
import type { TelemetryWalletName } from "./wallets-metrics";
import { isAbortError, isAbortSignal } from "./wallets-abort";
import {
  listsVariant,
  parseWalletBootstrapResponse,
  portableWalletsContext,
} from "./wallets-bootstrap-response";
import type {
  PortableWalletsBootstrapInput,
  PortableWalletsContext,
} from "./wallets-portable-adapter";

// The slice of PW's DataSource contract Checkout Kit implements. PW's types are private,
// so these are structural.
// TODO: Temporary. Replace this with a PW-owned headless DataSource, or one that returns a cart
// ID and lets PW fetch the cart.

/** PW's own Storefront API client, the same one Online Store uses, injected by the container. */
interface PortableWalletsApiClient {
  /** Builds without the signal parameter ignore it. */
  fetchCart(
    request: {
      readonly id: string;
      readonly instrumentName: string;
      readonly startingCheckout: boolean;
    },
    signal?: AbortSignal,
  ): Promise<unknown>;
  /** The cart's lines reduced to PW's two context flags; throws when the cart is gone. */
  fetchLimitedCart(request: {
    readonly id: string;
    readonly instrumentName: string;
  }): Promise<unknown>;
}

interface PortableWalletsDataSourceDependencies {
  getApiClient(): PortableWalletsApiClient;
}

/** PW's `CartResult`: a parsed cart, or none plus PW error codes. */
interface PortableWalletsCartResult {
  readonly cart: unknown;
  readonly errors: ReadonlyArray<{ readonly code: string }>;
  /**
   * PW ends the attempt. `data_source_failed` reports `wallet_data_source_error`; `cancelled`
   * ends it as a buyer cancel would, reporting no error. It wins over `errors`.
   */
  readonly abortReason?: "data_source_failed" | "cancelled";
}

/** PW maps this code to its no-response handling; used when no cart comes back. */
const NO_CART: PortableWalletsCartResult = Object.freeze({
  cart: null,
  errors: Object.freeze([Object.freeze({ code: "NO_RESPONSE" })]),
});

/**
 * The merchant's `onCartRequest` failed, so PW reports `wallet_data_source_error`, which the
 * element reports as `sdk_error`. PW builds without `data_source_failed` ignore it and report
 * `NO_RESPONSE`, as for `NO_CART`, which the element reports as `unknown`.
 */
const DATA_SOURCE_FAILED: PortableWalletsCartResult = Object.freeze({
  ...NO_CART,
  abortReason: "data_source_failed",
});

/**
 * The merchant's `onCartRequest` rejected with an `AbortError`, having told the buyer why there's
 * no cart. PW builds without `cancelled` ignore it and report `NO_RESPONSE`, as for `NO_CART`.
 */
const MERCHANT_ENDED: PortableWalletsCartResult = Object.freeze({
  ...NO_CART,
  abortReason: "cancelled",
});

// The wallet name the merchant's `onCartRequest` receives, for each of PW's instrument names. An
// instrument missing here gets no cart, so PW reports that checkout is unavailable.
// Typed with the metrics' wallet names, which `test/wallets-metrics.types.ts` checks are the named
// options of the public `WalletName`, so a wallet added here is listed there.
const INSTRUMENT_WALLET_NAMES: Readonly<Record<string, TelemetryWalletName>> = {
  ShopPay: "shop_pay",
  PayPal: "paypal",
  ApplePay: "apple_pay",
  GooglePay: "google_pay",
  AmazonPay: "amazon_pay",
  BuyWithPrime: "buy_with_prime",
  BuyItNow: "buy_it_now",
  // The "More payment options" link Buy Now shows under the wallets.
  MoreOptions: "more_payment_options",
};

// PW's `InstrumentName.Unknown`, which its `CartDataSource` uses for the same query.
const UNKNOWN_INSTRUMENT = "Unknown";

/** How long one cart update may take: the limited cart query, then PW applying the context. */
export const CART_REFRESH_DEADLINE_MS = 10_000;

function withDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new DOMException("The cart update took too long.", "TimeoutError")),
      CART_REFRESH_DEADLINE_MS,
    );
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

function limitedCartContext(cart: unknown): PortableWalletsContext {
  const { shippingRequired, sellingPlan } = (cart ?? {}) as {
    readonly shippingRequired?: unknown;
    readonly sellingPlan?: unknown;
  };
  if (typeof shippingRequired !== "boolean" || typeof sellingPlan !== "boolean") {
    throw new Error("PW's limited cart has no context flags.");
  }
  return { requiresShipping: shippingRequired, hasSellingPlan: sellingPlan };
}

// Resolves with the cart ID, or `null` when the merchant ended the attempt quietly, or rejects.
// The adapter's wrapper validates the merchant's result.
type MerchantGetCart = (request: GetCartRequest) => Promise<string | null>;

class HeadlessDataSource {
  readonly #dependencies: PortableWalletsDataSourceDependencies;
  #inputs: WalletInputsSnapshot;
  #context: PortableWalletsContext;
  #onChange: ((context?: PortableWalletsContext) => unknown) | undefined;
  readonly #signal: AbortSignal;
  readonly #getCart: MerchantGetCart | undefined;

  constructor(options: {
    readonly dependencies: PortableWalletsDataSourceDependencies;
    readonly inputs: WalletInputsSnapshot;
    readonly context: PortableWalletsContext;
    readonly signal: AbortSignal;
    readonly getCart?: MerchantGetCart | undefined;
  }) {
    this.#dependencies = options.dependencies;
    this.#inputs = options.inputs;
    this.#context = options.context;
    this.#signal = options.signal;
    this.#getCart = options.getCart;
  }

  getReadiness(): "ready" {
    return "ready";
  }

  /**
   * PW's arguments are positional. Apple Pay, Google Pay and PayPal pass the sheet's signal
   * fourth: it aborts when the buyer closes the sheet. Other wallets pass nothing there.
   */
  async getInitialCart(
    instrumentName: string,
    _supportsSubscriptions: boolean,
    _supportsDeferredPurchaseOptions: boolean,
    sheetSignal?: unknown,
  ): Promise<PortableWalletsCartResult> {
    const signal = isAbortSignal(sheetSignal) ? sheetSignal : undefined;
    let cartId: string | null | undefined;
    try {
      cartId = await this.#resolveCartId(
        Object.hasOwn(INSTRUMENT_WALLET_NAMES, instrumentName)
          ? INSTRUMENT_WALLET_NAMES[instrumentName]
          : undefined,
        signal,
      );
    } catch (error) {
      // An abort means the attempt or the buttons stopped, which PW already knows.
      if (isAbortError(error)) throw error;
      return DATA_SOURCE_FAILED;
    }
    if (cartId === null) return MERCHANT_ENDED;
    if (!cartId) return NO_CART;

    const cart = await this.#dependencies
      .getApiClient()
      .fetchCart({ id: cartId, instrumentName, startingCheckout: true }, signal);
    return { cart, errors: [] };
  }

  async getContext(): Promise<PortableWalletsContext> {
    return this.#context;
  }

  // PW's cart container subscribes when it connects and applies a context passed to the
  // callback in place.
  onChange(callback: (context?: PortableWalletsContext) => unknown): void {
    this.#onChange = callback;
  }

  disconnect(): void {
    this.#onChange = undefined;
  }

  /**
   * Re-reads the cart's flags after the merchant's `cartUpdated()`, as PW's Online Store
   * `CartDataSource.getContext` does, and hands them to PW. The flags are fetched here, not
   * through PW's `getContext()`, so a failure rejects to the session controller instead of
   * reaching PW, which clears its buttons when a context read fails.
   */
  async refresh(): Promise<PortableWalletsContext | undefined> {
    const cartId = this.#inputs.cartId;
    if (cartId === undefined || this.#signal.aborted) return undefined;

    // The session controller runs one refresh at a time, so a refresh that never settles
    // would hold every later one. Past the deadline it rejects, which the element reports
    // as a failed cart update, and the next one runs. A late answer is dropped: nothing
    // after the deadline's rejection runs for it.
    const cart = await withDeadline(
      this.#dependencies
        .getApiClient()
        .fetchLimitedCart({ id: cartId, instrumentName: UNKNOWN_INSTRUMENT }),
    );
    const context = limitedCartContext(cart);
    if (this.#signal.aborted) return undefined;

    this.#context = context;
    await withDeadline(Promise.resolve(this.#onChange?.(context)));
    return context;
  }

  /**
   * Applies another variant or selling plan of the same product in place, as PW's Online Store
   * `ProductFormDataSource` does when the product form changes: the next `getCart` receives
   * the new inputs, and PW gets the new context. An activation already running keeps the
   * inputs it read when it started.
   */
  update(inputs: WalletInputsSnapshot, context: PortableWalletsContext): void {
    this.#inputs = inputs;
    this.#context = context;
    // PW's handler settles its own failures, and nothing waits for it.
    void Promise.resolve(this.#onChange?.(context)).catch(() => {});
  }

  async #resolveCartId(
    walletName: string | undefined,
    sheetSignal: AbortSignal | undefined,
  ): Promise<string | null | undefined> {
    // Read once, when the activation starts, so a later update doesn't change its inputs.
    const inputs = this.#inputs;
    if (inputs.cartId !== undefined) return inputs.cartId;
    // `undefined`, not the merchant's `null`: nothing can create a cart, so PW reports none.
    if (!this.#getCart || !walletName) return undefined;

    // The adapter's wrapper also aborts the merchant's request when the buttons stop, reports
    // the outcome, and throws on merchant failures.
    const result = await this.#getCart({
      inputs,
      wallet: walletName,
      signal: sheetSignal ?? this.#signal,
    });
    return result;
  }
}

/** PW's cart container attributes and initial context, from the validated bootstrap. */
export function createWalletBootstrapInput({
  response,
  inputs,
  credentials,
}: {
  readonly response: unknown;
  readonly inputs: WalletAdapterRequest["inputs"];
  readonly credentials: Readonly<WalletCredentials>;
}): PortableWalletsBootstrapInput {
  // The transport validated this already; the adapter also accepts a custom bootstrap client.
  const bootstrap = parseWalletBootstrapResponse(response);

  return {
    configuration: {
      walletConfigs: bootstrap.walletConfigs,
      buyerCountry: bootstrap.buyerCountry,
      buyerCurrency: bootstrap.buyerCurrency,
      accessToken: credentials.storefrontAccessToken,
      variantParams: bootstrap.variantConfigs,
      enabledFlags: bootstrap.flags,
      ...(bootstrap.shopId === undefined ? {} : { shopId: bootstrap.shopId }),
    },
    context: portableWalletsContext(bootstrap, inputs),
    expectedWalletCount: bootstrap.walletConfigs.length,
    buyerConsent: bootstrap.buyerConsent,
  };
}

/** The headless DataSource factory PW's cart container calls when it connects. */
export function createWalletDatasource({
  bootstrapResponse: response,
  inputs,
  signal,
  getCart,
}: {
  readonly bootstrapResponse: unknown;
  readonly inputs: WalletAdapterRequest["inputs"];
  readonly signal: AbortSignal;
  readonly getCart?: MerchantGetCart;
}): {
  readonly datasource: (dependencies: unknown) => unknown;
  readonly cartUpdated: () => Promise<PortableWalletsContext | undefined>;
  readonly updateBuyNow: (inputs: BuyNowInputsSnapshot) => boolean;
} {
  const bootstrap = parseWalletBootstrapResponse(response);
  const context = portableWalletsContext(bootstrap, inputs);
  // PW builds the DataSource when its container connects, so there is none to refresh before.
  let source: HeadlessDataSource | undefined;
  return {
    datasource: (dependencies) => {
      source = new HeadlessDataSource({
        dependencies: dependencies as PortableWalletsDataSourceDependencies,
        inputs,
        context,
        signal,
        getCart,
      });
      return source;
    },
    cartUpdated: async () => source?.refresh(),
    // Another product's variant isn't in this bootstrap, so its wallets need a new setup.
    updateBuyNow: (next) => {
      if (!source || signal.aborted || !listsVariant(bootstrap, next.variantId)) return false;
      source.update(next, portableWalletsContext(bootstrap, next));
      return true;
    },
  };
}
