import {
  createCheckoutKitTelemetryForTesting,
  telemetryDestination,
  type CheckoutKitTelemetry,
  type TelemetryProduct,
} from "@shopify/checkout-kit-telemetry";

import { logTelemetryExport } from "./telemetry-console";

/** One data point from a telemetry export, as the lab shows it. */
export interface WalletLabTelemetryReport {
  name: string;
  value: string;
  /** The latest measurement in the data point; grouped measurements share one point. */
  recordedAtMs: number;
  /** The earliest measurement in the data point. */
  firstRecordedAtMs: number;
  attributes: Record<string, string>;
}

interface OtlpDataPoint {
  startTimeUnixNano?: string | number;
  timeUnixNano: string | number;
  attributes?: Array<{ key: string; value: { stringValue?: string; boolValue?: boolean } }>;
  asInt?: string;
  count?: string;
  sum?: number;
}

interface OtlpMetric {
  name: string;
  unit?: string;
  sum?: { dataPoints: OtlpDataPoint[] };
  histogram?: { dataPoints: OtlpDataPoint[] };
}

interface OtlpPayload {
  resourceMetrics?: Array<{ scopeMetrics?: Array<{ metrics?: OtlpMetric[] }> }>;
}

/**
 * Test hook: in local mode, the lab dispatches this event on `window` for each export, with the
 * request body exactly as the telemetry client built it. The browser tests read exports from it.
 */
export const WALLET_LAB_TELEMETRY_EXPORT_EVENT = "wallets-lab:telemetry-export";

export interface WalletLabTelemetryExport {
  /** The OTLP JSON request body. */
  body: string;
  keepalive: boolean;
}

/**
 * Local lab only: the real telemetry client builds every export and the lab shows it in its
 * timeline. The lab follows the shared build rule: it prints each export to the console and
 * sends nothing, unless it was started or built with `VITE_CK_TELEMETRY=production`. Then it
 * sends what a release build sends, with the same version.
 */
export function createWalletLabTelemetryFactory(
  sdkVersion: string,
  onExport: (reports: WalletLabTelemetryReport[]) => void,
): (product?: TelemetryProduct) => CheckoutKitTelemetry {
  function showExport(body: string): void {
    try {
      onExport(decodeTelemetryExport(body));
    } catch (error) {
      // oxlint-disable-next-line no-console -- a broken lab timeline must not make telemetry retry
      console.error("[Wallets lab] Failed to show telemetry export", error);
    }
  }

  return (product) => {
    const sendsToProduction = telemetryDestination() === "production";
    return createCheckoutKitTelemetryForTesting({
      sdkVersion,
      ...(product ? { product } : {}),
      ...(sendsToProduction ? {} : { exportIntervalMs: 1000 }),
      fetch: async (url, init) => {
        const body = String(init.body);
        if (sendsToProduction) {
          const response = await globalThis.fetch(url, init);
          if (response.ok) showExport(body);
          return response;
        }
        window.dispatchEvent(
          new CustomEvent<WalletLabTelemetryExport>(WALLET_LAB_TELEMETRY_EXPORT_EVENT, {
            detail: { body, keepalive: init.keepalive === true },
          }),
        );
        showExport(body);
        logTelemetryExport(body);
        return { ok: true };
      },
    });
  };
}

export function decodeTelemetryExport(body: string): WalletLabTelemetryReport[] {
  const payload = JSON.parse(body) as OtlpPayload;
  const metrics = (payload.resourceMetrics ?? []).flatMap((resource) =>
    (resource.scopeMetrics ?? []).flatMap((scope) => scope.metrics ?? []),
  );
  return metrics.flatMap((metric) => {
    if (metric.histogram) {
      return metric.histogram.dataPoints.map((point) =>
        report(metric.name, histogramValue(point, metric.unit), point),
      );
    }
    if (metric.sum) {
      return metric.sum.dataPoints.map((point) => report(metric.name, `×${point.asInt}`, point));
    }
    return [];
  });
}

const SHARED_LABELS = ["product", "platform", "surface"] as const;

/** Labels every report carries with the same value, so the lab can show them once. */
export function sharedTelemetryLabels(
  reports: ReadonlyArray<WalletLabTelemetryReport>,
): Record<string, string> {
  const shared: Record<string, string> = {};
  const [first] = reports;
  if (!first) return shared;
  for (const key of SHARED_LABELS) {
    const value = first.attributes[key];
    if (value !== undefined && reports.every((entry) => entry.attributes[key] === value)) {
      shared[key] = value;
    }
  }
  return shared;
}

function histogramValue(point: OtlpDataPoint, unit = ""): string {
  const count = Number(point.count ?? 0);
  const sum = Math.round(point.sum ?? 0);
  return count === 1 ? `${sum} ${unit}`.trim() : `${count} values, ${sum} ${unit} total`.trim();
}

function report(name: string, value: string, point: OtlpDataPoint): WalletLabTelemetryReport {
  const attributes: Record<string, string> = {};
  for (const { key, value: attribute } of point.attributes ?? []) {
    attributes[key] = String(attribute.stringValue ?? attribute.boolValue);
  }
  const recordedAtMs = unixMs(point.timeUnixNano);
  const firstRecordedAtMs =
    point.startTimeUnixNano === undefined ? recordedAtMs : unixMs(point.startTimeUnixNano);
  return { name, value, recordedAtMs, firstRecordedAtMs, attributes };
}

function unixMs(nanoseconds: string | number): number {
  return Number(BigInt(nanoseconds) / 1_000_000n);
}
