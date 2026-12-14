// Checked by `pnpm typecheck` only. Never invoke these or record invalid measurements.
import type { CheckoutKitTelemetry } from "@shopify/checkout-kit-telemetry";

import { createWalletsTelemetry, isWalletName } from "../src/wallets-metrics";
import type {
  TelemetryWalletName,
  TelemetryWalletsAvailabilityMetric,
  TelemetryWalletsSetupDurationMetric,
} from "../src/wallets-metrics";
import type { WalletName } from "../src/shopify-accelerated-checkout-buttons.types";

const context = { surface: "headless", mode: "cart" } as const;
const walletName = (_name: TelemetryWalletName): void => {};
const availability = (_metric: TelemetryWalletsAvailabilityMetric): void => {};
const duration = (_metric: TelemetryWalletsSetupDurationMetric): void => {};

export function checkWalletNames(untrustedWallet: unknown): void {
  walletName("amazon_pay");
  walletName("buy_with_prime");
  walletName("buy_it_now");
  walletName("more_payment_options");
  // @ts-expect-error Fallback labels are not wallet names.
  walletName("none");
  // @ts-expect-error Unrecognised names are not wallet names.
  walletName("unknown");
  if (isWalletName(untrustedWallet)) walletName(untrustedWallet);
}

// The public `WalletName` names exactly the wallets Checkout Kit reports, and the
// `onCartRequest` context passes: its literal options, without the open `string & {}`.
type NamedWallet<T> = T extends string ? (string extends T ? never : T) : never;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export const publicWalletNamesMatch: Same<NamedWallet<WalletName>, TelemetryWalletName> = true;

export function checkPairedAvailabilityLabels(): void {
  availability({ ...context, state: "ready", reason: "none" });
  availability({ ...context, state: "partial", reason: "none" });
  availability({ ...context, state: "unavailable", reason: "no_wallet" });
  availability({ ...context, state: "unavailable", reason: "setup_error" });
  // @ts-expect-error Ready cannot have a setup error.
  availability({ ...context, state: "ready", reason: "setup_error" });
  // @ts-expect-error Partial cannot have no wallets.
  availability({ ...context, state: "partial", reason: "no_wallet" });
  // @ts-expect-error Unavailable requires a reason.
  availability({ ...context, state: "unavailable", reason: "none" });
  // @ts-expect-error Setup durations use the same paired labels.
  duration({ ...context, state: "unavailable", reason: "none", milliseconds: 1 });
}

export function checkWalletRecorders(client: CheckoutKitTelemetry): void {
  // @ts-expect-error Wallet metrics are not core client methods.
  void client.recordWalletsBootstrapDuration;
  // @ts-expect-error Wallet metrics are not core client methods.
  void client.recordWalletsSetupError;
  // @ts-expect-error Wallet metrics are not core client methods.
  void client.recordWalletsAvailability;
  // @ts-expect-error Wallet metrics are not core client methods.
  void client.recordWalletsSetupDuration;
  // @ts-expect-error Wallet metrics are not core client methods.
  void client.recordWalletsSetupUnsettled;
  // @ts-expect-error Wallet metrics are not core client methods.
  void client.recordWalletsError;
  // @ts-expect-error Wallet metrics are not core client methods.
  void client.recordWalletsGetCartResult;
  // @ts-expect-error Wallet metrics are not core client methods.
  void client.recordWalletsCartUpdateResult;

  const wallets = createWalletsTelemetry(client);
  wallets.recordWalletsSetupUnsettled({ ...context, mode: "buy_now", milliseconds: 1 });
  // @ts-expect-error A setup always knows its flow.
  wallets.recordWalletsSetupUnsettled({ ...context, mode: "unknown", milliseconds: 1 });
  // @ts-expect-error The recorder buckets how long the setup ran.
  wallets.recordWalletsSetupUnsettled({ ...context, mode: "buy_now", elapsed: "under_1s" });
  wallets.recordWalletsSetupError({
    ...context,
    code: "runtime_import_failed",
    // @ts-expect-error The wallet recorder derives stage from code.
    stage: "bootstrap",
  });
  wallets.recordWalletsError({
    ...context,
    code: "sdk_error",
    phase: "interaction",
    wallet: "apple_pay",
  });
  wallets.recordWalletsGetCartResult({ ...context, outcome: "cart", wallet: "amazon_pay" });
  wallets.recordWalletsGetCartResult({ ...context, outcome: "threw", wallet: "buy_with_prime" });
  wallets.recordWalletsGetCartResult({ ...context, outcome: "invalid_cart_id" });
  // @ts-expect-error get_cart_failed went with getCart's status results.
  wallets.recordWalletsGetCartResult({ ...context, outcome: "get_cart_failed" });
  wallets.recordWalletsGetCartResult({ ...context, outcome: "cancelled", wallet: "paypal" });
  // @ts-expect-error getCart outcomes are a closed set and are not sanitized at runtime.
  wallets.recordWalletsGetCartResult({ ...context, outcome: "no_cart" });
  wallets.recordWalletsCartUpdateResult({ ...context, reason: "none" });
  wallets.recordWalletsCartUpdateResult({ ...context, reason: "timeout" });
  wallets.recordWalletsCartUpdateResult({ ...context, reason: "error" });
  // @ts-expect-error Cart update reasons are a closed set and are not sanitized at runtime.
  wallets.recordWalletsCartUpdateResult({ ...context, reason: "aborted" });
  // @ts-expect-error The wallet recorder derives result from reason.
  wallets.recordWalletsCartUpdateResult({ ...context, reason: "none", result: "success" });
  wallets.recordWalletsError({ ...context, code: "sdk_error", phase: "interaction" });
  wallets.recordWalletsError({
    ...context,
    code: "sdk_error",
    phase: "interaction",
    wallet: "unsupported-wallet",
  });
  wallets.recordWalletsError({
    ...context,
    code: "sdk_error",
    phase: "interaction",
    // @ts-expect-error Wallet names must be strings.
    wallet: 42,
  });
}
