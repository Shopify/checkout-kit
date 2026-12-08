import type { CheckoutKitTelemetry } from "@shopify/checkout-kit-telemetry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { version } from "../../../../package.json";

type OtlpAttributes = { key: string; value: { stringValue?: string } }[];

interface OtlpRequest {
  resourceMetrics: {
    resource: { attributes: OtlpAttributes };
    scopeMetrics: {
      metrics: { sum?: { dataPoints: { attributes: OtlpAttributes }[] } }[];
    }[];
  }[];
}

function attributeValues(attributes: OtlpAttributes): Record<string, string | undefined> {
  return Object.fromEntries(attributes.map(({ key, value }) => [key, value.stringValue]));
}

describe("checkout telemetry factory", () => {
  const clients: CheckoutKitTelemetry[] = [];
  const log = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("DEV", true);
    vi.stubEnv("VITE_CK_TELEMETRY", undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
    log.mockClear();
    vi.spyOn(console, "info").mockImplementation(log);
  });

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.shutdown({ discardPending: true })));
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("records package metrics through the client it creates", async () => {
    const { createTelemetry } = await import("./telemetry");
    const client = createTelemetry();
    clients.push(client);
    client.record({
      type: "counter",
      name: "checkout_kit_widget_shown",
      attributes: {},
      product: "accelerated_checkouts",
    });

    await expect(client.flush()).resolves.toBe(true);

    const [, body] = log.mock.calls[0]!;
    const metrics = body.resourceMetrics[0].scopeMetrics[0].metrics;
    expect(metrics.map((metric: { name: string }) => metric.name)).toEqual([
      "checkout_kit_widget_shown",
    ]);
  });

  it.each([
    [true, undefined],
    [true, "console"],
    [false, "console"],
  ] as const)("keeps telemetry local with DEV=%s and mode=%s", async (dev, mode) => {
    vi.stubEnv("DEV", dev);
    vi.stubEnv("VITE_CK_TELEMETRY", mode);
    const { createTelemetry } = await import("./telemetry");
    const client = createTelemetry();
    clients.push(client);
    client.recordNavigationDuration({ milliseconds: 42, result: "success", preloaded: false });

    await expect(client.flush()).resolves.toBe(true);

    expect(fetch).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "[Checkout Kit telemetry]",
      expect.objectContaining({ resourceMetrics: expect.any(Array) }),
    );
  });

  it.each([
    [true, "production"],
    [false, undefined],
    [false, "production"],
  ] as const)("reports to production with DEV=%s and mode=%s", async (dev, telemetryMode) => {
    vi.stubEnv("DEV", dev);
    vi.stubEnv("VITE_CK_TELEMETRY", telemetryMode);
    const { createTelemetry } = await import("./telemetry");
    const client = createTelemetry();
    clients.push(client);
    client.recordNavigationDuration({ milliseconds: 42, result: "success", preloaded: false });

    await expect(client.flush()).resolves.toBe(true);

    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://otlp-http-production.shopifysvc.com/v1/metrics",
      expect.objectContaining({ method: "POST" }),
    );
    expect(log).not.toHaveBeenCalled();
  });

  // Each component's own call, so the request is what each one sends.
  it.each([
    ["<shopify-checkout>", [], undefined, "checkout_kit"],
    ["<shopify-universal-checkout>", ["ec.update"], "universal_checkout", "universal_checkout"],
    ["<shop-pay>", ["ec.update"], "shop_pay", "shop_pay"],
  ] as const)(
    "exports %s's product and the Web SDK's version to the shared endpoint",
    async (_, protocolMethods, product, expected) => {
      vi.stubEnv("VITE_CK_TELEMETRY", "production");
      const { createTelemetry } = await import("./telemetry");
      const client = createTelemetry(protocolMethods, product);
      clients.push(client);
      client.recordNavigationRetry({ reason: "timeout", result: "started" });

      await client.flush();

      const [url, init] = vi.mocked(fetch).mock.calls[0] ?? [];
      expect(url).toBe("https://otlp-http-production.shopifysvc.com/v1/metrics");
      const request = JSON.parse(String(init?.body)) as OtlpRequest;
      expect(
        request.resourceMetrics.map(({ resource }) => attributeValues(resource.attributes)),
      ).toEqual([
        {
          build_type: "development",
          "service.name": "checkout-kit",
          "service.version": version,
          "telemetry.sdk.language": "webjs",
          "telemetry.sdk.name": "checkout-kit-telemetry",
          "telemetry.sdk.version": version,
        },
      ]);
      const products = request.resourceMetrics
        .flatMap(({ scopeMetrics }) => scopeMetrics)
        .flatMap(({ metrics }) => metrics)
        .flatMap((metric) => metric.sum?.dataPoints ?? [])
        .map(({ attributes }) => attributeValues(attributes).product);
      expect(products).toEqual([expected]);
    },
  );

  it("exports locally on its timer and preserves protocol label filtering", async () => {
    vi.useFakeTimers();
    const { createTelemetry } = await import("./telemetry");
    const client = createTelemetry(["custom.update"]);
    clients.push(client);
    client.start();
    client.recordProtocolDecodeError({ method: "custom.update", failureType: "params" });
    client.recordProtocolDecodeError({ method: "untrusted.value", failureType: "params" });

    await vi.advanceTimersByTimeAsync(1000);

    expect(fetch).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    const payload = JSON.stringify(log.mock.calls[0]?.[1]);
    expect(payload).toContain('"stringValue":"custom.update"');
    expect(payload).toContain('"stringValue":"unknown"');
    expect(payload).not.toContain("untrusted.value");
  });

  it("restores the dev default after removing a test override", async () => {
    const { createTelemetry, overrideTelemetryFactoryForTesting } = await import("./telemetry");
    const overriddenClient = createTelemetry();
    clients.push(overriddenClient);
    const factory = vi.fn(() => overriddenClient);
    overrideTelemetryFactoryForTesting(factory);
    expect(createTelemetry(["custom.update"])).toBe(overriddenClient);
    expect(factory).toHaveBeenCalledWith(["custom.update"], undefined);

    overrideTelemetryFactoryForTesting(undefined);
    const client = createTelemetry();
    clients.push(client);
    expect(client).not.toBe(overriddenClient);
    client.recordNavigationRetry({ reason: "timeout", result: "started" });
    await client.flush();

    expect(fetch).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
  });
});
