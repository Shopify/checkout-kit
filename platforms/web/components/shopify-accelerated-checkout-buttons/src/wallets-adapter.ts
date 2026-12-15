import { createProductionWalletAdapterFactory } from "./wallets-production-adapter";
import type { TelemetryWalletName, TelemetryWalletsGetCartOutcome } from "./wallets-metrics";

import type {
  BuyNowInputsSnapshot,
  CartInputsSnapshot,
  GetCart,
  AcceleratedCheckoutError,
  AcceleratedCheckoutLayout,
} from "./shopify-accelerated-checkout-buttons.types";
import type { WalletCredentials } from "./wallets-configuration";
import type { WalletBuyerConsent } from "./wallets-buyer-consent";

/** A mapped failure the adapter reports. The element decides its phase. */
export interface WalletAdapterError {
  code: AcceleratedCheckoutError["code"];
  message?: string;
  /** For telemetry only; the element never publishes it in the public `error` event. */
  wallet?: TelemetryWalletName;
}

/** How the wallet configuration request finished. */
export interface WalletAdapterBootstrapReport {
  result: "success" | "failure";
  milliseconds: number;
}

/** A setup failure's code, before it is reduced to a public error. Telemetry derives the failed stage from the code. */
export interface WalletAdapterSetupErrorReport {
  code: string;
}

/** The bootstrap's consent notices and, in cart mode, whether the cart has a selling plan. */
export interface WalletAdapterBuyerConsentReport {
  readonly buyerConsent: WalletBuyerConsent;
  readonly hasSellingPlan?: boolean;
}

/** How a merchant's Buy Now `onCartRequest` settled, for telemetry. */
export interface WalletAdapterGetCartReport {
  outcome: TelemetryWalletsGetCartOutcome;
  wallet: string;
}

interface CommonWalletAdapterRequest {
  /** For the wallet bootstrap request only; never pass them to the merchant's `onCartRequest`. */
  readonly credentials: Readonly<WalletCredentials>;
  /** The most wallets to show, or `undefined` for every wallet. Never 0: the element shows none itself. */
  readonly walletCount: number | undefined;
  readonly layout: AcceleratedCheckoutLayout;
  /** Whether the buttons start disabled; later changes arrive through `setDisabled`. */
  readonly disabled: boolean;
  /**
   * Private mount owned by Checkout Kit. While the session runs, it is in the page's document (the
   * element's light DOM, shown through its shadow root), so content in it can be found with
   * `document.querySelector`. Stopping the session detaches it.
   */
  readonly mount: HTMLElement;
  readonly signal: AbortSignal;
  /**
   * Optional: logs a warning for the merchant, subject to the element's `log-level`. Returns
   * whether it logged.
   */
  warn?(message: string): boolean;
  /** Call once the expected wallet count is known so Checkout Kit can size its loading skeleton. */
  reportExpectedWalletCount?(count: number): void;
  /**
   * Optional: call each time a wallet flow fails after the wallets render; a repeat of the same
   * error publishes again. Calls before the wallets render are ignored.
   */
  onError?(error: WalletAdapterError): void;
  /**
   * Optional: call when the wallet configuration request finishes, before `start` settles.
   * Calls after settlement or from replaced or aborted setups are ignored.
   */
  reportBootstrap?(report: WalletAdapterBootstrapReport): void;
  /**
   * Optional: call when setup fails, before `start` settles.
   * Calls after settlement or from replaced or aborted setups are ignored.
   */
  reportSetupError?(report: WalletAdapterSetupErrorReport): void;
  /** Optional, Buy Now only: call when the merchant's `onCartRequest` settles. Not for cancelled attempts. */
  reportGetCart?(report: WalletAdapterGetCartReport): void;
  /**
   * Optional: call once the bootstrap is known and before any wallet can render, so Checkout Kit
   * shows the consent notice, or keeps the wallets disabled, before a buyer can activate one.
   */
  reportBuyerConsent?(report: WalletAdapterBuyerConsentReport): void;
}

export type WalletAdapterRequest =
  | (CommonWalletAdapterRequest & {
      readonly mode: "cart";
      readonly inputs: Readonly<CartInputsSnapshot>;
      readonly getCart?: undefined;
      /** Cart mode never shows the "More payment options" link. */
      readonly hideMorePaymentOptions?: undefined;
    })
  | (CommonWalletAdapterRequest & {
      readonly mode: "buy_now";
      readonly inputs: BuyNowInputsSnapshot;
      readonly getCart: GetCart;
      /** Whether to hide the "More payment options" link Buy Now shows by default. */
      readonly hideMorePaymentOptions: boolean;
    });

// Untyped adapters omitting `error` for `setup_error` publish an `sdk_error` fallback.
// `no_wallet` publishes no error.
export type WalletAdapterOutcome =
  | {
      status: "ready";
      wallets: ReadonlyArray<string>;
      failed?: ReadonlyArray<string>;
      /** The bootstrap's consent notices. Without them, a cart or Buy Now variant with a selling plan shows no wallets. */
      buyerConsent?: WalletBuyerConsent;
      /** Cart mode: whether the cart has a selling plan. Buy Now reads its `sellingPlanId`. */
      hasSellingPlan?: boolean;
    }
  | { status: "unavailable"; reason: "no_wallet"; error?: undefined }
  | { status: "unavailable"; reason: "setup_error"; error: WalletAdapterError };

export interface WalletAdapter {
  start(request: WalletAdapterRequest): Promise<WalletAdapterOutcome>;
  /**
   * Refreshes the cart after the merchant's `cartUpdated()`, resolving with the cart's new context
   * when it has one. Rejects when the update fails: with a `TimeoutError` `DOMException` when it
   * passed its deadline.
   */
  cartUpdated?(): void | Promise<void | WalletAdapterCartContext>;
  /**
   * Optional: disables or re-enables the active presentation in place, also during setup (from
   * `reportBuyerConsent`, before any wallet renders). Must not throw.
   */
  setDisabled?(disabled: boolean): void;
  /**
   * Optional, Buy Now only: applies another variant or selling plan to the ready buttons in
   * place, so the next `getCart` receives `inputs`. Returns `false` when it can't, such as
   * for another product's variant, and the controller then sets the buttons up again. Must
   * not throw.
   */
  updateBuyNow?(inputs: BuyNowInputsSnapshot): boolean;

  /**
   * Synchronously releases the active presentation. Implementations must make
   * this operation idempotent and no-throw, detach adapter-owned content, and
   * prevent later asynchronous work from mutating the request mount.
   */
  stop(): void;
}

/** The cart's state after a cart update, as far as Checkout Kit's own UI needs it. */
export interface WalletAdapterCartContext {
  readonly hasSellingPlan: boolean;
}

/** Returns a fresh adapter for each accelerated checkout element. */
export type WalletAdapterFactory = () => WalletAdapter;

let walletAdapterFactory: WalletAdapterFactory | undefined;

export function createWalletAdapter(): WalletAdapter {
  // Created on first use, so importing this module has no side effects.
  walletAdapterFactory ??= createProductionWalletAdapterFactory();
  return walletAdapterFactory();
}

/** Replaces the production adapter factory; `undefined` restores it. */
export function overrideWalletAdapterFactoryForTesting(
  factory: WalletAdapterFactory | undefined,
): void {
  walletAdapterFactory = factory;
}
