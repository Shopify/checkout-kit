import { afterEach, describe, expect, it, vi } from "vitest";

import { describeTelemetryExport, logTelemetryExport } from "./telemetry-console";

const body = JSON.stringify({
  resourceMetrics: [
    {
      scopeMetrics: [
        {
          metrics: [
            {
              name: "checkout_kit_wallets_error",
              sum: {
                dataPoints: [
                  {
                    asInt: "2",
                    attributes: [
                      { key: "code", value: { stringValue: "sdk_error" } },
                      { key: "retryable", value: { boolValue: true } },
                    ],
                  },
                ],
              },
            },
            {
              name: "checkout_kit_wallets_bootstrap_duration_ms",
              unit: "ms",
              histogram: {
                dataPoints: [
                  { count: "1", sum: 212.4, attributes: [] },
                  { count: "2", sum: 400, attributes: [] },
                ],
              },
            },
          ],
        },
      ],
    },
  ],
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("describeTelemetryExport", () => {
  it("writes one line per data point with its value and labels", () => {
    expect(describeTelemetryExport(body)).toEqual([
      "checkout_kit_wallets_error · ×2 · code=sdk_error · retryable=true",
      "checkout_kit_wallets_bootstrap_duration_ms · 212 ms",
      "checkout_kit_wallets_bootstrap_duration_ms · 2 values, 400 ms total",
    ]);
  });

  it("has no lines for an empty export", () => {
    expect(describeTelemetryExport("{}")).toEqual([]);
  });
});

describe("logTelemetryExport", () => {
  it("prints each formatted data point with the telemetry prefix", () => {
    const consoleInfo = vi.spyOn(console, "info").mockImplementation(() => {});

    logTelemetryExport(body);

    expect(consoleInfo.mock.calls).toEqual([
      [
        "[Checkout Kit telemetry] checkout_kit_wallets_error · ×2 · code=sdk_error · retryable=true",
      ],
      ["[Checkout Kit telemetry] checkout_kit_wallets_bootstrap_duration_ms · 212 ms"],
      [
        "[Checkout Kit telemetry] checkout_kit_wallets_bootstrap_duration_ms · 2 values, 400 ms total",
      ],
    ]);
  });
});
