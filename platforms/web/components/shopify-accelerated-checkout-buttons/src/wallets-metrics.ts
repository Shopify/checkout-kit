import type { CheckoutKitTelemetry, RecordingMeasurement } from "@shopify/checkout-kit-telemetry";
import type {
  TelemetryWalletsAvailabilityMetric,
  TelemetryWalletsBootstrapDurationMetric,
  TelemetryWalletsCartUpdateResultMetric,
  TelemetryWalletsContext,
  TelemetryWalletsErrorMetric,
  TelemetryWalletsExceptionMetric,
  TelemetryWalletsGetCartResultMetric,
  TelemetryWalletName,
  TelemetryWalletsSetupDurationMetric,
  TelemetryWalletsSetupElapsed,
  TelemetryWalletsSetupErrorMetric,
  TelemetryWalletsSetupUnsettledMetric,
  WalletsTelemetry,
  TelemetryWalletsErrorCode,
  TelemetryWalletsErrorInput,
  TelemetryWalletsSetupErrorCode,
  TelemetryWalletsSetupStage,
} from "./wallets-metrics.types";

/**
 * The `surface` label of the buttons' metrics. The buttons also pass it to PW's cart container,
 * which labels its own metrics and error reports with it, so both sides of a join match.
 */
export const TELEMETRY_WALLETS_SURFACE = "headless";

// Add new wallets here and in the telemetry contract.
export const WALLET_NAMES = {
  apple_pay: true,
  shop_pay: true,
  paypal: true,
  google_pay: true,
  amazon_pay: true,
  buy_with_prime: true,
  buy_it_now: true,
  // The "More payment options" link Buy Now shows under the wallets; it calls onCartRequest too.
  more_payment_options: true,
} as const;

export function isWalletName(name: unknown): name is TelemetryWalletName {
  return typeof name === "string" && Object.hasOwn(WALLET_NAMES, name);
}

// Keyed tables require every allowed value, and own-key lookups keep inherited
// names such as `toString` out of the payload.
const WALLETS_ERROR_CODES: Readonly<Record<TelemetryWalletsErrorCode, true>> = {
  merchandise_unavailable: true,
  cart_validation_rejected: true,
  configuration_invalid: true,
  wallet_provider_unavailable: true,
  sdk_error: true,
  consent_unavailable: true,
  unknown: true,
};

// The input groups each configuration code can name, so `input` never contradicts `code`.
const WALLETS_ERROR_INPUTS: Readonly<
  Partial<Record<TelemetryWalletsErrorCode, ReadonlyArray<TelemetryWalletsErrorInput>>>
> = {
  configuration_invalid: ["cart", "context", "credentials", "presentation"],
};

const WALLETS_SETUP_ERROR_CODES: Readonly<
  Record<TelemetryWalletsSetupErrorCode, TelemetryWalletsSetupStage>
> = {
  bootstrap_request_invalid: "bootstrap",
  bootstrap_transport_failed: "bootstrap",
  runtime_import_failed: "runtime",
  runtime_incompatible: "runtime",
  runtime_initialization_failed: "integration",
  unknown: "integration",
};

export function toWalletsErrorCode(code: string): TelemetryWalletsErrorCode {
  return Object.hasOwn(WALLETS_ERROR_CODES, code) ? (code as TelemetryWalletsErrorCode) : "unknown";
}

export function toWalletsSetupErrorCode(code: string): TelemetryWalletsSetupErrorCode {
  return Object.hasOwn(WALLETS_SETUP_ERROR_CODES, code)
    ? (code as TelemetryWalletsSetupErrorCode)
    : "unknown";
}

export function setupErrorStage(code: TelemetryWalletsSetupErrorCode): TelemetryWalletsSetupStage {
  return WALLETS_SETUP_ERROR_CODES[code];
}

export type * from "./wallets-metrics.types";

type Attributes = RecordingMeasurement["attributes"];

type WalletsCounterName =
  | "checkout_kit_wallets_setup_error"
  | "checkout_kit_wallets_setup_unsettled"
  | "checkout_kit_wallets_availability"
  | "checkout_kit_wallets_error"
  | "checkout_kit_wallets_get_cart_result"
  | "checkout_kit_wallets_cart_update_result"
  | "checkout_kit_exception";

/** Records wallet metrics without extending the core telemetry client. */
export function createWalletsTelemetry(client: CheckoutKitTelemetry): WalletsTelemetry {
  return {
    recordWalletsBootstrapDuration(metric: TelemetryWalletsBootstrapDurationMetric): void {
      client.record({
        type: "histogram",
        name: "checkout_kit_wallets_bootstrap_duration_ms",
        value: metric.milliseconds,
        unit: "ms",
        attributes: walletsAttributes(metric, {
          result: metric.result,
        }),
        product: "accelerated_checkouts",
      });
    },

    recordWalletsSetupError(metric: TelemetryWalletsSetupErrorMetric): void {
      const code = toWalletsSetupErrorCode(metric.code);
      recordCounter(
        "checkout_kit_wallets_setup_error",
        walletsAttributes(metric, {
          code,
          stage: setupErrorStage(code),
        }),
      );
    },

    recordWalletsAvailability(metric: TelemetryWalletsAvailabilityMetric): void {
      recordCounter(
        "checkout_kit_wallets_availability",
        walletsAttributes(metric, {
          state: metric.state,
          reason: metric.reason,
        }),
      );
    },

    recordWalletsSetupDuration(metric: TelemetryWalletsSetupDurationMetric): void {
      client.record({
        type: "histogram",
        name: "checkout_kit_wallets_setup_duration_ms",
        value: metric.milliseconds,
        unit: "ms",
        attributes: walletsAttributes(metric, {
          state: metric.state,
          reason: metric.reason,
        }),
        product: "accelerated_checkouts",
      });
    },

    recordWalletsSetupUnsettled(metric: TelemetryWalletsSetupUnsettledMetric): void {
      recordCounter(
        "checkout_kit_wallets_setup_unsettled",
        walletsAttributes(metric, { elapsed: setupElapsed(metric.milliseconds) }),
      );
    },

    recordWalletsError(metric: TelemetryWalletsErrorMetric): void {
      const code = toWalletsErrorCode(metric.code);
      recordCounter(
        "checkout_kit_wallets_error",
        walletsAttributes(metric, {
          code,
          phase: metric.phase,
          wallet: isWalletName(metric.wallet) ? metric.wallet : "none",
          input: toWalletsErrorInput(code, metric.input),
        }),
      );
    },

    recordWalletsGetCartResult(metric: TelemetryWalletsGetCartResultMetric): void {
      recordCounter(
        "checkout_kit_wallets_get_cart_result",
        walletsAttributes(metric, {
          outcome: metric.outcome,
          // getCart always runs inside one wallet's flow; `none` is not valid.
          wallet: isWalletName(metric.wallet) ? metric.wallet : "unknown",
        }),
      );
    },

    recordWalletsCartUpdateResult(metric: TelemetryWalletsCartUpdateResultMetric): void {
      recordCounter(
        "checkout_kit_wallets_cart_update_result",
        walletsAttributes(metric, {
          result: metric.reason === "none" ? "success" : "failure",
          reason: metric.reason,
        }),
      );
    },

    recordException(metric: TelemetryWalletsExceptionMetric): void {
      recordCounter(
        "checkout_kit_exception",
        walletsAttributes(metric, {
          boundary: metric.boundary,
        }),
      );
    },
  };

  function recordCounter(name: WalletsCounterName, attributes: Attributes): void {
    client.record({ type: "counter", name, attributes, product: "accelerated_checkouts" });
  }
}

// `code` is already one of the closed codes, so the lookup reads no inherited key.
function toWalletsErrorInput(
  code: TelemetryWalletsErrorCode,
  input: string | undefined,
): TelemetryWalletsErrorInput {
  return WALLETS_ERROR_INPUTS[code]?.find((group) => group === input) ?? "none";
}

function setupElapsed(milliseconds: number): TelemetryWalletsSetupElapsed {
  if (milliseconds < 1000) return "under_1s";
  if (milliseconds < 5000) return "1_to_5s";
  return milliseconds < 15_000 ? "5_to_15s" : "over_15s";
}

function walletsAttributes(context: TelemetryWalletsContext, attributes: Attributes): Attributes {
  // TODO: Add channel and Portable Wallets version labels to wallet metrics once Portable Wallets
  // exposes stable values.
  return {
    ...attributes,
    surface: context.surface,
    mode: context.mode,
  };
}
