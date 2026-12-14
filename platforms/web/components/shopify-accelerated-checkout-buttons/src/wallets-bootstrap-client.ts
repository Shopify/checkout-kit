import type {
  CartIdentifier,
  WalletInputsSnapshot,
} from "./shopify-accelerated-checkout-buttons.types";
import type { WalletCredentials } from "./wallets-configuration";
import { abortError, isAbortSignal } from "./wallets-abort";

export type WalletBootstrapFailureCode = "bootstrap_request_invalid" | "bootstrap_transport_failed";

export class WalletBootstrapError extends Error {
  readonly code: WalletBootstrapFailureCode;

  constructor(code: WalletBootstrapFailureCode) {
    super("Wallet configuration is unavailable.");
    this.name = "WalletBootstrapError";
    this.code = code;
  }
}

interface CommonWalletBootstrapDescriptor {
  readonly storeDomain: string;
  readonly country: string;
  readonly language: string;
  readonly walletCount?: number;
  /**
   * Sensitive storefront access token. The transport is responsible for
   * carrying it as auth (e.g. a header) rather than in the request body.
   */
  readonly storefrontAccessToken: string;
  /** Sensitive Customer Account access token, set only for a logged-in buyer. */
  readonly customerAccessToken?: string;
}

/**
 * Provisional private descriptor matching the draft product/cart payload semantics.
 * The transport owns the final wire names. A cart is identified by `cartId` and
 * supplies its own currency; for a product request the server uses the country's market currency.
 */
type WalletBootstrapDescriptor = CommonWalletBootstrapDescriptor &
  (
    | {
        readonly cartId: CartIdentifier;
      }
    | {
        readonly variantId: string;
        readonly sellingPlanId?: string;
      }
  );

export type WalletBootstrapTransportRequest = WalletBootstrapDescriptor & {
  readonly signal: AbortSignal;
};

/**
 * Private endpoint selection and authentication belong to the transport. Its
 * response stays opaque until the production response contract is approved.
 * The request signal is the only cancellation authority; a transport rejection
 * while that signal is active is normalized as a transport failure, even when
 * the rejection happens to be named `AbortError`.
 */
export type WalletBootstrapTransport = (
  request: WalletBootstrapTransportRequest,
) => Promise<unknown>;

export interface WalletBootstrapRequest {
  readonly inputs: Readonly<WalletInputsSnapshot>;
  readonly credentials: Readonly<WalletCredentials>;
  readonly walletCount?: number;
  readonly signal: AbortSignal;
}

export interface WalletBootstrapClient {
  load(request: WalletBootstrapRequest): Promise<unknown>;
}

export function createWalletBootstrapClient(
  transport: WalletBootstrapTransport,
): WalletBootstrapClient {
  return {
    load(request: WalletBootstrapRequest): Promise<unknown> {
      try {
        const signal: unknown = request.signal;
        if (!isAbortSignal(signal)) {
          throw new WalletBootstrapError("bootstrap_request_invalid");
        }
        if (signal.aborted) return Promise.reject(abortError());

        const descriptor = createDescriptor(request);
        const controller = new AbortController();
        const response = requestBootstrap(transport, descriptor, controller.signal);
        return bindAbortSignal(signal, controller, response);
      } catch (error) {
        return Promise.reject(
          error instanceof WalletBootstrapError
            ? error
            : new WalletBootstrapError("bootstrap_request_invalid"),
        );
      }
    },
  };
}

function createDescriptor(request: WalletBootstrapRequest): WalletBootstrapDescriptor {
  const { inputs, credentials } = request;
  const walletCount = optionalWalletCount(request.walletCount);
  const common = {
    storeDomain: requiredString(inputs.storeDomain),
    country: requiredString(inputs.country),
    language: requiredString(inputs.language),
    ...(walletCount === undefined ? {} : { walletCount }),
    storefrontAccessToken: requiredString(credentials?.storefrontAccessToken),
    ...(credentials?.customerAccessToken === undefined
      ? {}
      : { customerAccessToken: requiredString(credentials.customerAccessToken) }),
  };

  if (inputs.cartId !== undefined) {
    if (inputs.variantId !== undefined || inputs.sellingPlanId !== undefined) {
      throw new WalletBootstrapError("bootstrap_request_invalid");
    }
    return {
      ...common,
      cartId: requiredString(inputs.cartId),
    };
  }

  return {
    ...common,
    variantId: requiredString(inputs.variantId),
    ...(inputs.sellingPlanId === undefined
      ? {}
      : { sellingPlanId: requiredString(inputs.sellingPlanId) }),
  };
}

async function requestBootstrap(
  transport: WalletBootstrapTransport,
  descriptor: WalletBootstrapDescriptor,
  signal: AbortSignal,
): Promise<unknown> {
  try {
    // The microtask lets bindAbortSignal attach before a synchronous transport
    // starts and prevents transport invocation if cancellation wins that race.
    return await Promise.resolve().then(() => {
      if (signal.aborted) throw abortError();
      return transport({ ...descriptor, signal });
    });
  } catch {
    if (signal.aborted) throw abortError();
    throw new WalletBootstrapError("bootstrap_transport_failed");
  }
}

function bindAbortSignal<T>(
  signal: AbortSignal,
  controller: AbortController,
  promise: Promise<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const remove = (): void => signal.removeEventListener("abort", abort);
    const abort = (): void => {
      controller.abort();
      remove();
      reject(abortError());
    };
    const resolveResult = (value: T): void => {
      remove();
      resolve(value);
    };
    const rejectResult = (error: unknown): void => {
      remove();
      reject(error);
    };

    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    void promise.then(resolveResult, rejectResult);
  });
}

function requiredString(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.trim() !== value) {
    throw new WalletBootstrapError("bootstrap_request_invalid");
  }
  return value;
}

// `undefined` asks for every wallet. Zero never reaches the bootstrap: the element shows no
// wallets without one.
function optionalWalletCount(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new WalletBootstrapError("bootstrap_request_invalid");
  }
  return value;
}
