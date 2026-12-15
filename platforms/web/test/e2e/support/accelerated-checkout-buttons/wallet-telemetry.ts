import { readFileSync } from "node:fs";

/**
 * The request the lab's telemetry client sent. In local mode the lab dispatches each one on
 * `window` with this event (sample/wallets-lab-telemetry.ts).
 */
export const TELEMETRY_EXPORT_EVENT = "wallets-lab:telemetry-export";

export interface TelemetryExport {
  /** The OTLP JSON request body. */
  body: string;
  keepalive: boolean;
}

/** One data point of an export, with its labels as strings. */
export interface ExportedPoint {
  metric: string;
  attributes: Record<string, string>;
}

type ClosedList = ReadonlyArray<string>;

interface CatalogMetric {
  kind: "counter" | "histogram";
  labels: Readonly<Record<string, ClosedList>>;
}

const file = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

/** The lab reports the Web SDK's version (sample/vite.config.ts). */
export const sdkVersion: string = JSON.parse(file("../../../../package.json")).version;

export const metricsContractDoc = file("../../../../../shared/telemetry/contract/metrics.md");

/** The contract's section for these metrics, up to the next top-level section. */
export const walletMetricsDoc =
  /^## Accelerated checkout buttons \(Web\)\n[\s\S]*?(?=^## )/m.exec(metricsContractDoc)?.[0] ?? "";

/** Resource attributes the metrics contract gives every export. */
export const RESOURCE_ATTRIBUTES: Readonly<Record<string, string>> = {
  build_type: "development",
  "service.name": "checkout-kit",
  "service.version": sdkVersion,
  "telemetry.sdk.language": "webjs",
  "telemetry.sdk.name": "checkout-kit-telemetry",
  "telemetry.sdk.version": sdkVersion,
};

// The closed lists below copy the shared metrics contract, including its accelerated checkout
// buttons section.
// The catalog test checks that both documents list every name and value, so a metric or label
// value the documents leave out cannot be added here alone.

/** Labels every wallet metric carries. */
export const SHARED_LABELS: Readonly<Record<string, ClosedList>> = {
  product: ["accelerated_checkouts"],
  platform: ["web"],
  surface: ["headless"],
  mode: ["buy_now", "cart", "unknown"],
};

const WALLETS = [
  "apple_pay",
  "shop_pay",
  "paypal",
  "google_pay",
  "amazon_pay",
  "buy_with_prime",
  "buy_it_now",
  "more_payment_options",
];

const AVAILABILITY_LABELS = {
  state: ["ready", "partial", "unavailable"],
  reason: ["none", "no_wallet", "setup_error"],
};

export const WALLET_METRICS: Readonly<Record<string, CatalogMetric>> = {
  checkout_kit_wallets_bootstrap_duration_ms: {
    kind: "histogram",
    labels: { result: ["success", "failure"] },
  },
  checkout_kit_wallets_setup_error: {
    kind: "counter",
    labels: {
      stage: ["bootstrap", "runtime", "integration"],
      code: [
        "bootstrap_request_invalid",
        "bootstrap_transport_failed",
        "runtime_import_failed",
        "runtime_incompatible",
        "runtime_initialization_failed",
        "unknown",
      ],
    },
  },
  checkout_kit_wallets_availability: { kind: "counter", labels: AVAILABILITY_LABELS },
  checkout_kit_wallets_setup_duration_ms: { kind: "histogram", labels: AVAILABILITY_LABELS },
  checkout_kit_wallets_error: {
    kind: "counter",
    labels: {
      code: [
        "merchandise_unavailable",
        "cart_validation_rejected",
        "configuration_invalid",
        "wallet_provider_unavailable",
        "sdk_error",
        "consent_unavailable",
        "unknown",
      ],
      phase: ["initialization", "interaction"],
      wallet: [...WALLETS, "none"],
      input: ["cart", "context", "credentials", "presentation", "none"],
    },
  },
  checkout_kit_wallets_get_cart_result: {
    kind: "counter",
    labels: {
      outcome: ["cart", "cancelled", "threw", "invalid_cart_id"],
      wallet: [...WALLETS, "unknown"],
    },
  },
  checkout_kit_wallets_setup_unsettled: {
    kind: "counter",
    labels: { elapsed: ["under_1s", "1_to_5s", "5_to_15s", "over_15s"] },
  },
  checkout_kit_wallets_cart_update_result: {
    kind: "counter",
    labels: {
      result: ["success", "failure"],
      reason: ["none", "timeout", "error"],
    },
  },
  checkout_kit_exception: {
    kind: "counter",
    labels: { boundary: ["task", "observer"] },
  },
};

interface OtlpAttribute {
  key: string;
  value: { stringValue?: string; boolValue?: boolean };
}

interface OtlpDataPoint {
  attributes?: OtlpAttribute[];
}

interface OtlpMetric {
  name: string;
  unit?: string;
  sum?: { aggregationTemporality?: number; isMonotonic?: boolean; dataPoints: OtlpDataPoint[] };
  histogram?: { aggregationTemporality?: number; dataPoints: OtlpDataPoint[] };
}

interface OtlpPayload {
  resourceMetrics: Array<{
    resource?: { attributes?: OtlpAttribute[] };
    scopeMetrics?: Array<{ metrics?: OtlpMetric[] }>;
  }>;
}

const DELTA = 1;

function parse(exported: TelemetryExport): OtlpPayload {
  return JSON.parse(exported.body) as OtlpPayload;
}

function metricsOf(payload: OtlpPayload): OtlpMetric[] {
  return payload.resourceMetrics.flatMap((resource) =>
    (resource.scopeMetrics ?? []).flatMap((scope) => scope.metrics ?? []),
  );
}

function dataPoints(metric: OtlpMetric): OtlpDataPoint[] {
  return metric.sum?.dataPoints ?? metric.histogram?.dataPoints ?? [];
}

function strings(attributes: OtlpAttribute[] = []): Record<string, string> {
  return Object.fromEntries(
    attributes.map(({ key, value }) => [key, String(value.stringValue ?? value.boolValue)]),
  );
}

export function exportedPoints(exports: ReadonlyArray<TelemetryExport>): ExportedPoint[] {
  return exports.flatMap((exported) =>
    metricsOf(parse(exported)).flatMap((metric) =>
      dataPoints(metric).map((point) => ({
        metric: metric.name,
        attributes: strings(point.attributes),
      })),
    ),
  );
}

export function resourceAttributes(
  exports: ReadonlyArray<TelemetryExport>,
): Array<Record<string, string>> {
  return exports.flatMap((exported) =>
    parse(exported).resourceMetrics.map((resource) => strings(resource.resource?.attributes)),
  );
}

/**
 * Lists what in the exports the catalog does not allow: a resource attribute, a metric, its
 * kind, or a label key or value outside the closed lists. Empty when every point is allowed.
 */
export function catalogViolations(exports: ReadonlyArray<TelemetryExport>): string[] {
  return exports.flatMap((exported) => {
    const payload = parse(exported);
    const resources = payload.resourceMetrics.flatMap((resource) => {
      const attributes = strings(resource.resource?.attributes);
      return sameEntries(attributes, RESOURCE_ATTRIBUTES)
        ? []
        : [`resource attributes ${JSON.stringify(attributes)}`];
    });
    return [...resources, ...metricsOf(payload).flatMap(metricViolations)];
  });
}

function sameEntries(
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>,
): boolean {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

function metricViolations(metric: OtlpMetric): string[] {
  const entry = WALLET_METRICS[metric.name];
  if (!entry) return [`metric ${metric.name} is not in the catalog`];

  const kind =
    entry.kind === "counter"
      ? metric.sum?.isMonotonic === true && metric.sum.aggregationTemporality === DELTA
      : metric.histogram?.aggregationTemporality === DELTA && metric.unit === "ms";
  const kindViolations = kind ? [] : [`${metric.name} is not a delta ${entry.kind}`];

  const allowed: Readonly<Record<string, ClosedList>> = { ...SHARED_LABELS, ...entry.labels };
  const labelViolations = dataPoints(metric).flatMap(({ attributes = [] }) => {
    const keys = attributes.map(({ key }) => key);
    const missing = Object.keys(allowed)
      .filter((key) => !keys.includes(key))
      .map((key) => `${metric.name} has no ${key}`);
    const outside = attributes.flatMap(({ key, value }) => {
      const list = allowed[key];
      if (!list) return [`${metric.name} has label ${key}, which the catalog does not list`];
      if (value.stringValue === undefined || !list.includes(value.stringValue)) {
        return [`${metric.name} has ${key}=${JSON.stringify(value)}, outside its closed list`];
      }
      return [];
    });
    return [...missing, ...outside];
  });
  return [...kindViolations, ...labelViolations];
}
