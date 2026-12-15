import { isWalletName } from "./wallets-metrics";
import type { TelemetryWalletName } from "./wallets-metrics.types";

import type { WalletAdapterError } from "./wallets-adapter";
import type { AcceleratedCheckoutErrorCode } from "./shopify-accelerated-checkout-buttons.types";

type PortableWalletsTerminalErrorCode =
  | "wallet_out_of_stock_error"
  | "wallet_custom_validation_error"
  | "wallet_gift_card_recipient_invalid_error"
  | "wallet_generic_error"
  | "wallet_eligibility_error"
  | "wallet_data_source_error";

const TERMINAL_ERROR_CODES: Readonly<
  Record<PortableWalletsTerminalErrorCode, AcceleratedCheckoutErrorCode>
> = {
  wallet_out_of_stock_error: "merchandise_unavailable",
  wallet_custom_validation_error: "cart_validation_rejected",
  wallet_gift_card_recipient_invalid_error: "cart_validation_rejected",
  wallet_generic_error: "unknown",
  wallet_eligibility_error: "unknown",
  // The merchant's `onCartRequest` failed: the data source's `data_source_failed`.
  wallet_data_source_error: "sdk_error",
};

// PW's `InstrumentName` values for the wallets telemetry names.
const INSTRUMENT_WALLET_NAMES: Readonly<Record<string, TelemetryWalletName>> = {
  ApplePay: "apple_pay",
  ShopPay: "shop_pay",
  PayPal: "paypal",
  GooglePay: "google_pay",
  AmazonPay: "amazon_pay",
  BuyWithPrime: "buy_with_prime",
  BuyItNow: "buy_it_now",
  MoreOptions: "more_payment_options",
};

/** PW's `TerminalErrorContext`, as its cart container's top-level error handler receives it. */
export interface PortableWalletsTerminalErrorContext {
  readonly code?: string;
  readonly localizedMessage?: string;
  /** PW's `InstrumentName`, such as `ApplePay`. */
  readonly wallet?: string;
}

export function mapPortableWalletsError(
  context: PortableWalletsTerminalErrorContext | undefined,
): WalletAdapterError {
  const code = lookup(TERMINAL_ERROR_CODES, context?.code);
  const message = displayMessage(context?.localizedMessage);
  const wallet = walletName(context?.wallet);
  return {
    code: code ?? "unknown",
    ...(message === undefined ? {} : { message }),
    ...(wallet === undefined ? {} : { wallet }),
  };
}

function walletName(wallet: unknown): TelemetryWalletName | undefined {
  if (isWalletName(wallet)) return wallet;
  return typeof wallet === "string" && Object.hasOwn(INSTRUMENT_WALLET_NAMES, wallet)
    ? INSTRUMENT_WALLET_NAMES[wallet]
    : undefined;
}

function lookup<Key extends string>(
  table: Readonly<Record<Key, AcceleratedCheckoutErrorCode>>,
  key: unknown,
): AcceleratedCheckoutErrorCode | undefined {
  return typeof key === "string" && Object.hasOwn(table, key) ? table[key as Key] : undefined;
}

function displayMessage(message: unknown): string | undefined {
  return typeof message === "string" && message.trim().length > 0 ? message : undefined;
}
