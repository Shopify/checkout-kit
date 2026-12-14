import {
  createCheckoutKitTelemetryForTesting,
  type CheckoutKitTelemetry,
  type TelemetryProduct,
} from "@shopify/checkout-kit-telemetry";
import { onTestFinished, vi } from "vitest";

import { overrideTelemetryFactoryForTesting } from "../src/telemetry";

// Stub the transport so an unmocked flush can never reach the
// production OTLP endpoint from a test run.
export function createTestTelemetry(product?: TelemetryProduct): CheckoutKitTelemetry {
  return createCheckoutKitTelemetryForTesting({
    sdkVersion: "test",
    product,
    fetch: () => Promise.resolve({ ok: true, status: 200 }),
  });
}

export function installTestTelemetryFactory(): void {
  overrideTelemetryFactoryForTesting(createTestTelemetry);
}

export function mockTelemetry(product?: TelemetryProduct): CheckoutKitTelemetry {
  const telemetry = createTestTelemetry(product);
  overrideTelemetryFactoryForTesting(() => telemetry);
  onTestFinished(installTestTelemetryFactory);
  return telemetry;
}

export interface ExportedCounter {
  readonly attributes: Readonly<Record<string, string>>;
  readonly count: string;
}

interface OtlpCounterDataPoint {
  readonly attributes: ReadonlyArray<{ key: string; value: { stringValue: string } }>;
  readonly asInt: string;
}

interface OtlpRequest {
  readonly resourceMetrics: ReadonlyArray<{
    readonly scopeMetrics: ReadonlyArray<{
      readonly metrics: ReadonlyArray<{
        readonly name: string;
        readonly sum?: { readonly dataPoints: ReadonlyArray<OtlpCounterDataPoint> };
      }>;
    }>;
  }>;
}

/**
 * Gives the element a real client whose transport is fake, so a test reads the OTLP
 * requests it would send.
 */
/** What `captureTelemetryExports` returns. */
export interface TelemetryExports {
  client: CheckoutKitTelemetry;
  /** The name of each measurement recorded so far, in order, whether or not it was sent. */
  recordedNames(): string[];
  /** The counter's data points in every request so far, after flushing pending ones. */
  counter(name: string): Promise<ExportedCounter[]>;
}

export function captureTelemetryExports(): TelemetryExports {
  const fetch = vi
    .fn<(url: string, init: RequestInit) => Promise<{ ok: boolean }>>()
    .mockResolvedValue({ ok: true });
  const client = createCheckoutKitTelemetryForTesting({ sdkVersion: "test", fetch });
  const record = vi.spyOn(client, "record");
  overrideTelemetryFactoryForTesting(() => client);
  onTestFinished(installTestTelemetryFactory);
  return {
    client,
    /** The name of each measurement recorded so far, in order, whether or not it was sent. */
    recordedNames(): string[] {
      return record.mock.calls.map(([measurement]) => measurement.name);
    },
    /** The counter's data points in every request so far, after flushing pending ones. */
    async counter(name: string): Promise<ExportedCounter[]> {
      await client.flush();
      return fetch.mock.calls.flatMap(([, init]) => {
        const request = JSON.parse(String(init.body)) as OtlpRequest;
        return request.resourceMetrics.flatMap(({ scopeMetrics }) =>
          scopeMetrics.flatMap(({ metrics }) =>
            metrics
              .filter((metric) => metric.name === name)
              .flatMap((metric) => metric.sum?.dataPoints ?? [])
              .map((point) => ({
                attributes: Object.fromEntries(
                  point.attributes.map(({ key, value }) => [key, value.stringValue]),
                ),
                count: point.asInt,
              })),
          ),
        );
      });
    },
  };
}
