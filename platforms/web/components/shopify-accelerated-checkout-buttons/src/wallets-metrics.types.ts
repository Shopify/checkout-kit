import type { TELEMETRY_WALLETS_SURFACE, WALLET_NAMES } from "./wallets-metrics";

/** Bounded labels and measurements for accelerated checkout telemetry. */
export type TelemetryWalletsSurface = typeof TELEMETRY_WALLETS_SURFACE;

export type TelemetryWalletName = keyof typeof WALLET_NAMES;

export type TelemetryWalletsMode = "buy_now" | "cart" | "unknown";

export type TelemetryWalletsResult = "success" | "failure";

export type TelemetryWalletsSetupStage = "bootstrap" | "runtime" | "integration";

export type TelemetryWalletsSetupErrorCode =
  | "bootstrap_request_invalid"
  | "bootstrap_transport_failed"
  | "runtime_import_failed"
  | "runtime_incompatible"
  | "runtime_initialization_failed"
  | "unknown";

export type TelemetryWalletsAvailabilityState = "ready" | "partial" | "unavailable";

export type TelemetryWalletsAvailabilityReason = "none" | "no_wallet" | "setup_error";

export type TelemetryWalletsErrorCode =
  | "merchandise_unavailable"
  | "cart_validation_rejected"
  | "configuration_invalid"
  | "wallet_provider_unavailable"
  | "sdk_error"
  // Telemetry only: the buyer consent fail-safe kept the wallets from a cart or Buy now variant with a selling plan.
  | "consent_unavailable"
  // A public `unknown`, and any code the element doesn't document.
  | "unknown";

/** How long a setup had run when it was counted as unsettled. */
export type TelemetryWalletsSetupElapsed = "under_1s" | "1_to_5s" | "5_to_15s" | "over_15s";

export type TelemetryWalletsErrorPhase = "initialization" | "interaction";

/**
 * The group of input a `configuration_invalid` error names: `cart`, `context`, `credentials` or
 * `presentation`; `none` for every other code.
 */
export type TelemetryWalletsErrorInput =
  | "cart"
  | "context"
  | "credentials"
  | "presentation"
  | "none";

/**
 * Where Checkout Kit caught an exception thrown by its own code: `task` when a task it scheduled
 * threw and the exception goes on to the page, `observer` when one of its own report callbacks
 * threw and the adapter drops the exception.
 */
export type TelemetryExceptionBoundary = "task" | "observer";

export type TelemetryWalletsGetCartOutcome = "cart" | "cancelled" | "threw" | "invalid_cart_id";

export interface TelemetryWalletsContext {
  surface: TelemetryWalletsSurface;
  mode: TelemetryWalletsMode;
}

export interface TelemetryWalletsBootstrapDurationMetric extends TelemetryWalletsContext {
  milliseconds: number;
  result: TelemetryWalletsResult;
}

export interface TelemetryWalletsSetupErrorMetric extends TelemetryWalletsContext {
  /** Recorded as `unknown` unless it is a `TelemetryWalletsSetupErrorCode`. */
  code: string;
}

export type TelemetryWalletsAvailabilityMetric = TelemetryWalletsContext &
  (
    | { state: "ready" | "partial"; reason: "none" }
    | { state: "unavailable"; reason: "no_wallet" | "setup_error" }
  );

export type TelemetryWalletsSetupDurationMetric = TelemetryWalletsAvailabilityMetric & {
  milliseconds: number;
};

export interface TelemetryWalletsSetupUnsettledMetric extends TelemetryWalletsContext {
  /** A setup always knows its flow. */
  mode: Exclude<TelemetryWalletsMode, "unknown">;
  /** How long the setup had run. Recorded as a `TelemetryWalletsSetupElapsed` bucket. */
  milliseconds: number;
}

export interface TelemetryWalletsErrorMetric extends TelemetryWalletsContext {
  /** Recorded as `unknown` unless it is a `TelemetryWalletsErrorCode`. */
  code: string;
  phase: TelemetryWalletsErrorPhase;
  /** Recorded as `none` when missing or not a supported wallet name. */
  wallet?: string;
  /** Recorded as `none` unless it is a group of input that `code` names. */
  input?: string;
}

export interface TelemetryWalletsGetCartResultMetric extends TelemetryWalletsContext {
  outcome: TelemetryWalletsGetCartOutcome;
  /** Missing, `none`, and unrecognised wallet names are recorded as `unknown`. */
  wallet?: string;
}

/** `none` for an update that succeeded, `timeout` for one that passed its deadline. */
export type TelemetryWalletsCartUpdateReason = "none" | "timeout" | "error";

export interface TelemetryWalletsCartUpdateResultMetric extends TelemetryWalletsContext {
  /** The recorder derives `result` from it. */
  reason: TelemetryWalletsCartUpdateReason;
}

/** Never carries the exception: no message, class or stack. */
export interface TelemetryWalletsExceptionMetric extends TelemetryWalletsContext {
  boundary: TelemetryExceptionBoundary;
}

/** Wallet metrics recorded through a telemetry client's lifecycle. */
export interface WalletsTelemetry {
  recordWalletsBootstrapDuration(metric: TelemetryWalletsBootstrapDurationMetric): void;
  recordWalletsSetupError(metric: TelemetryWalletsSetupErrorMetric): void;
  recordWalletsAvailability(metric: TelemetryWalletsAvailabilityMetric): void;
  recordWalletsSetupDuration(metric: TelemetryWalletsSetupDurationMetric): void;
  recordWalletsSetupUnsettled(metric: TelemetryWalletsSetupUnsettledMetric): void;
  recordWalletsError(metric: TelemetryWalletsErrorMetric): void;
  recordWalletsGetCartResult(metric: TelemetryWalletsGetCartResultMetric): void;
  recordWalletsCartUpdateResult(metric: TelemetryWalletsCartUpdateResultMetric): void;
  recordException(metric: TelemetryWalletsExceptionMetric): void;
}
