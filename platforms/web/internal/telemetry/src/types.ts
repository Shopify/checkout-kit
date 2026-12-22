import type {
  CheckoutProtocolCatalogMethod,
  CheckoutProtocolRequestMethod,
} from '@shopify/embedded-checkout-protocol';

import type {RecordingMeasurement, UnreservedMeasurement} from './recording';

export type TelemetryErrorCategory =
  | 'http'
  | 'navigation'
  | 'protocol'
  | 'render_process'
  | 'unknown';

export type TelemetryErrorStage =
  | 'initialization'
  | 'load'
  | 'message'
  | 'presentation';

export type TelemetryErrorReason =
  | 'storefront_password_required'
  | 'customer_account_required'
  | 'cart_expired'
  | 'cart_completed'
  | 'invalid_cart'
  | 'killswitch_enabled'
  | 'unrecoverable_failure'
  | 'unknown';

export type TelemetryErrorCode =
  | '4xx'
  | '5xx'
  | 'blocked'
  | 'cancelled'
  | 'connection_lost'
  | 'cannot_connect'
  | 'dns'
  | 'invalid_url'
  | 'terminal_error'
  | 'timeout'
  | 'unknown';

export type TelemetryProtocolMethod =
  | CheckoutProtocolCatalogMethod
  | CheckoutProtocolRequestMethod
  | 'unknown';

export type TelemetryDecodeFailureType =
  | 'envelope'
  | 'params'
  | 'serialization'
  | 'unknown';

export type TelemetryNavigationRetryReason =
  | 'timeout'
  | 'connection_lost'
  | 'cannot_connect'
  | 'dns'
  | 'unknown';

export type TelemetryNavigationRetryResult =
  | 'started'
  | 'failed'
  | 'not_attempted';

export type TelemetryNavigationDurationResult = 'success' | 'failure';

export type TelemetryReadyDurationResult = 'ready' | 'not_ready';

/** The closed `product` values of the metrics contract. */
export type TelemetryProduct =
  | 'checkout_kit'
  | 'accelerated_checkouts'
  | 'customer_auth'
  | 'shop_pay'
  | 'universal_checkout';

export type TelemetryPlatform = 'web';

export type TelemetryPresentation = 'inline' | 'window';

export interface TelemetryErrorMetric {
  category: TelemetryErrorCategory;
  stage: TelemetryErrorStage;
  code: TelemetryErrorCode;
  reason?: TelemetryErrorReason;
  retryable: boolean;
  isRetry?: boolean;
  presentation?: TelemetryPresentation;
}

export interface TelemetryProtocolDecodeErrorMetric {
  method: string;
  failureType: TelemetryDecodeFailureType;
  presentation?: TelemetryPresentation;
}

export interface TelemetryNavigationRetryMetric {
  reason: TelemetryNavigationRetryReason;
  result: TelemetryNavigationRetryResult;
}

export interface TelemetryNavigationDurationMetric {
  milliseconds: number;
  result: TelemetryNavigationDurationResult;
  preloaded: boolean;
  presentation?: TelemetryPresentation;
}

export interface TelemetryReadyDurationMetric {
  milliseconds: number;
  result: TelemetryReadyDurationResult;
  preloaded: boolean;
  presentation?: TelemetryPresentation;
}

export interface CheckoutKitTelemetry {
  start(): void;
  recordError(metric: TelemetryErrorMetric): void;
  recordProtocolDecodeError(metric: TelemetryProtocolDecodeErrorMetric): void;
  recordNavigationRetry(metric: TelemetryNavigationRetryMetric): void;
  recordNavigationDuration(metric: TelemetryNavigationDurationMetric): void;
  recordReadyDuration(metric: TelemetryReadyDurationMetric): void;
  /** Records a component's own metric, through the same export, limits and shutdown. */
  record<Name extends RecordingMeasurement['name']>(
    measurement: UnreservedMeasurement<Name>,
  ): void;
  flush(options?: FlushOptions): Promise<boolean>;
  shutdown(options?: ShutdownOptions): Promise<boolean>;
}

interface TelemetryResponse {
  ok: boolean;
}

export type TelemetryFetch = (
  url: string,
  init: RequestInit,
) => Promise<TelemetryResponse>;

export interface CheckoutKitTelemetryOptions {
  /** Additional fixed method labels owned by the calling protocol implementation. */
  protocolMethods?: readonly string[];
  /** A fixed product label owned by the calling implementation. Defaults to `checkout_kit`. */
  product?: TelemetryProduct;
}

export interface CheckoutKitTelemetryTestingOptions extends CheckoutKitTelemetryOptions {
  sdkVersion: string;
  platform?: TelemetryPlatform;
  endpoint?: string;
  exportIntervalMs?: number;
  maxPendingMeasurements?: number;
  fetch?: TelemetryFetch;
  now?: () => bigint;
}

export interface FlushOptions {
  keepalive?: boolean;
}

export interface ShutdownOptions extends FlushOptions {
  discardPending?: boolean;
}
