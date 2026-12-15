import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createWalletsTelemetry } from "../src/wallets-metrics";

import {
  decodeTelemetryExport,
  sharedTelemetryLabels,
  type WalletLabTelemetryReport,
} from "./wallets-lab-telemetry";

const buyNow = { surface: "headless", mode: "buy_now" } as const;

function report(name: string, product: string): WalletLabTelemetryReport {
  return {
    name,
    value: "×1",
    recordedAtMs: 0,
    firstRecordedAtMs: 0,
    attributes: { product, platform: "web", surface: "headless", mode: "buy_now" },
  };
}

describe("wallet lab telemetry", () => {
  let consoleInfo: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubEnv("VITE_CK_TELEMETRY", "");
    consoleInfo = vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  // The build rule reads VITE_CK_TELEMETRY when the telemetry module loads, so each case loads
  // a fresh copy of the lab after it sets the variable.
  async function loadLabTelemetryFactory() {
    vi.resetModules();
    return (await import("./wallets-lab-telemetry")).createWalletLabTelemetryFactory;
  }

  async function labTelemetry() {
    const exports: WalletLabTelemetryReport[][] = [];
    const create = (await loadLabTelemetryFactory())("0.0.0-lab", (reports) =>
      exports.push(reports),
    );
    return { telemetry: create("accelerated_checkouts"), exports };
  }

  it("shows each report the real telemetry client exports", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_123);
    const { telemetry, exports } = await labTelemetry();

    createWalletsTelemetry(telemetry).recordWalletsSetupError({
      ...buyNow,
      code: "runtime_import_failed",
    });
    createWalletsTelemetry(telemetry).recordWalletsBootstrapDuration({
      ...buyNow,
      result: "success",
      milliseconds: 212.4,
    });
    await telemetry.flush();

    expect(exports).toHaveLength(1);
    expect(exports[0]).toEqual(
      expect.arrayContaining([
        {
          name: "checkout_kit_wallets_setup_error",
          value: "×1",
          recordedAtMs: 1_700_000_000_123,
          firstRecordedAtMs: 1_700_000_000_123,
          attributes: expect.objectContaining({
            ...buyNow,
            stage: "runtime",
            code: "runtime_import_failed",
            product: "accelerated_checkouts",
          }),
        },
        {
          name: "checkout_kit_wallets_bootstrap_duration_ms",
          value: "212 ms",
          recordedAtMs: 1_700_000_000_123,
          firstRecordedAtMs: 1_700_000_000_123,
          attributes: expect.objectContaining({ ...buyNow, result: "success" }),
        },
      ]),
    );
  });

  it("shows repeated reports the way the client aggregates them", async () => {
    const { telemetry, exports } = await labTelemetry();

    for (const milliseconds of [100, 300]) {
      createWalletsTelemetry(telemetry).recordWalletsBootstrapDuration({
        ...buyNow,
        result: "failure",
        milliseconds,
      });
      createWalletsTelemetry(telemetry).recordWalletsSetupError({
        ...buyNow,
        code: "bootstrap_transport_failed",
      });
    }
    await telemetry.flush();

    expect(exports[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "checkout_kit_wallets_setup_error",
          value: "×2",
        }),
        expect.objectContaining({
          name: "checkout_kit_wallets_bootstrap_duration_ms",
          value: "2 values, 400 ms total",
        }),
      ]),
    );
  });

  it("exports within a second of a report, without waiting for a flush", async () => {
    vi.useFakeTimers();
    const { telemetry, exports } = await labTelemetry();
    telemetry.start();

    createWalletsTelemetry(telemetry).recordWalletsAvailability({
      ...buyNow,
      state: "ready",
      reason: "none",
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(exports).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);

    expect(exports).toHaveLength(1);
    await telemetry.shutdown();
  });

  it("keeps every export on the page", async () => {
    const network = vi.spyOn(globalThis, "fetch");
    const { telemetry, exports } = await labTelemetry();

    createWalletsTelemetry(telemetry).recordWalletsAvailability({
      ...buyNow,
      state: "ready",
      reason: "none",
    });
    await telemetry.flush({ keepalive: true });

    expect(exports).toHaveLength(1);
    expect(network).not.toHaveBeenCalled();
  });

  it("prints each export to the console, like Checkout Kit's dev mode", async () => {
    const network = vi.spyOn(globalThis, "fetch");
    const { telemetry, exports } = await labTelemetry();

    createWalletsTelemetry(telemetry).recordWalletsAvailability({
      ...buyNow,
      state: "ready",
      reason: "none",
    });
    await telemetry.flush();

    expect(exports).toHaveLength(1);
    expect(consoleInfo).toHaveBeenCalledWith(
      expect.stringMatching(
        /^\[Checkout Kit telemetry\] checkout_kit_wallets_availability · ×1 · .*state=ready/,
      ),
    );
    expect(network).not.toHaveBeenCalled();
  });

  it("sends to production, and still fills the card, when started with VITE_CK_TELEMETRY=production", async () => {
    vi.stubEnv("VITE_CK_TELEMETRY", "production");
    const network = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));
    const { telemetry, exports } = await labTelemetry();

    createWalletsTelemetry(telemetry).recordWalletsAvailability({
      ...buyNow,
      state: "ready",
      reason: "none",
    });
    await telemetry.flush();

    expect(exports).toHaveLength(1);
    expect(network).toHaveBeenCalledWith(
      "https://otlp-http-production.shopifysvc.com/v1/metrics",
      expect.anything(),
    );
    expect(consoleInfo).not.toHaveBeenCalled();
  });

  it("doesn't resend a successful production export when the card throws", async () => {
    vi.useFakeTimers();
    vi.stubEnv("VITE_CK_TELEMETRY", "production");
    const network = vi.spyOn(globalThis, "fetch");
    const error = new Error("Card update failed");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const onExport = vi.fn().mockImplementationOnce(() => {
      throw error;
    });
    const create = (await loadLabTelemetryFactory())("0.0.0-lab", onExport);
    const telemetry = create("accelerated_checkouts");
    telemetry.start();

    createWalletsTelemetry(telemetry).recordWalletsAvailability({
      ...buyNow,
      state: "ready",
      reason: "none",
    });
    await telemetry.flush();
    await vi.advanceTimersByTimeAsync(5 * 60_000);

    expect(network).toHaveBeenCalledTimes(1);
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledExactlyOnceWith(
      "[Wallets lab] Failed to show telemetry export",
      error,
    );
    await telemetry.shutdown();
  });

  it("still prints a local export without resending when the card throws", async () => {
    vi.useFakeTimers();
    const network = vi.spyOn(globalThis, "fetch");
    const error = new Error("Card update failed");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const onExport = vi.fn(() => {
      throw error;
    });
    const create = (await loadLabTelemetryFactory())("0.0.0-lab", onExport);
    const telemetry = create("accelerated_checkouts");
    telemetry.start();

    createWalletsTelemetry(telemetry).recordWalletsAvailability({
      ...buyNow,
      state: "ready",
      reason: "none",
    });
    await telemetry.flush();
    await vi.advanceTimersByTimeAsync(5 * 60_000);

    expect(onExport).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledExactlyOnceWith(
      "[Wallets lab] Failed to show telemetry export",
      error,
    );
    expect(consoleInfo).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(
        /^\[Checkout Kit telemetry\] checkout_kit_wallets_availability · ×1 · .*state=ready/,
      ),
    );
    expect(network).not.toHaveBeenCalled();
    await telemetry.shutdown();
  });

  it("doesn't show a production export whose send fails", async () => {
    vi.stubEnv("VITE_CK_TELEMETRY", "production");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 500 }));
    const { telemetry, exports } = await labTelemetry();

    createWalletsTelemetry(telemetry).recordWalletsAvailability({
      ...buyNow,
      state: "ready",
      reason: "none",
    });
    await telemetry.flush();

    expect(exports).toEqual([]);
  });

  it("sends production exports with the release version, as every build does", async () => {
    vi.stubEnv("VITE_CK_TELEMETRY", "production");
    const network = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));
    const { telemetry } = await labTelemetry();

    createWalletsTelemetry(telemetry).recordWalletsAvailability({
      ...buyNow,
      state: "ready",
      reason: "none",
    });
    await telemetry.flush();

    const [url, init] = network.mock.calls[0] ?? [];
    expect(url).toBe("https://otlp-http-production.shopifysvc.com/v1/metrics");
    const request = JSON.parse(String(init?.body)) as {
      resourceMetrics: { resource: { attributes: unknown[] } }[];
    };
    expect(request.resourceMetrics.map(({ resource }) => resource.attributes)).toEqual([
      expect.arrayContaining([
        { key: "service.version", value: { stringValue: "0.0.0-lab" } },
        { key: "telemetry.sdk.version", value: { stringValue: "0.0.0-lab" } },
      ]),
    ]);
  });

  it("pulls out the labels every report shares, and only those", () => {
    expect(
      sharedTelemetryLabels([
        report("a", "accelerated_checkouts"),
        report("b", "accelerated_checkouts"),
      ]),
    ).toEqual({ product: "accelerated_checkouts", platform: "web", surface: "headless" });
    expect(
      sharedTelemetryLabels([report("a", "accelerated_checkouts"), report("b", "checkout_kit")]),
    ).toEqual({ platform: "web", surface: "headless" });
    expect(sharedTelemetryLabels([])).toEqual({});
  });

  it.each(["1700000000123000000", 1_700_000_000_123_000_000])(
    "decodes counter and histogram recording times from %s nanoseconds",
    (timeUnixNano) => {
      const metrics = [
        { name: "counter", sum: { dataPoints: [{ asInt: "1", timeUnixNano }] } },
        {
          name: "histogram",
          unit: "ms",
          histogram: { dataPoints: [{ count: "1", sum: 12, timeUnixNano }] },
        },
      ];

      expect(
        decodeTelemetryExport(
          JSON.stringify({ resourceMetrics: [{ scopeMetrics: [{ metrics }] }] }),
        ),
      ).toEqual([
        {
          name: "counter",
          value: "×1",
          recordedAtMs: 1_700_000_000_123,
          firstRecordedAtMs: 1_700_000_000_123,
          attributes: {},
        },
        {
          name: "histogram",
          value: "12 ms",
          recordedAtMs: 1_700_000_000_123,
          firstRecordedAtMs: 1_700_000_000_123,
          attributes: {},
        },
      ]);
    },
  );

  it("decodes large nanosecond strings to the exact millisecond", () => {
    const metrics = [
      {
        name: "counter",
        sum: { dataPoints: [{ asInt: "1", timeUnixNano: "1792198075902000000" }] },
      },
    ];

    expect(
      decodeTelemetryExport(JSON.stringify({ resourceMetrics: [{ scopeMetrics: [{ metrics }] }] })),
    ).toEqual([
      {
        name: "counter",
        value: "×1",
        recordedAtMs: 1_792_198_075_902,
        firstRecordedAtMs: 1_792_198_075_902,
        attributes: {},
      },
    ]);
  });

  it("decodes when a grouped data point started and when it last changed", () => {
    const metrics = [
      {
        name: "counter",
        sum: {
          dataPoints: [
            {
              asInt: "3",
              startTimeUnixNano: "1700000000100000000",
              timeUnixNano: "1700000000900000000",
            },
          ],
        },
      },
    ];

    expect(
      decodeTelemetryExport(JSON.stringify({ resourceMetrics: [{ scopeMetrics: [{ metrics }] }] })),
    ).toEqual([
      {
        name: "counter",
        value: "×3",
        recordedAtMs: 1_700_000_000_900,
        firstRecordedAtMs: 1_700_000_000_100,
        attributes: {},
      },
    ]);
  });

  it("decodes an empty export", () => {
    expect(decodeTelemetryExport(JSON.stringify({ resourceMetrics: [] }))).toEqual([]);
  });
});
