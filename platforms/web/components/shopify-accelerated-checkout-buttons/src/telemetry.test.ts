import type { CheckoutKitTelemetry } from "@shopify/checkout-kit-telemetry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { version } from "../../../package.json";

type OtlpAttributes = { key: string; value: { stringValue?: string } }[];

interface OtlpRequest {
  resourceMetrics: {
    resource: { attributes: OtlpAttributes };
    scopeMetrics: {
      metrics: { sum?: { dataPoints: { attributes: OtlpAttributes }[] } }[];
    }[];
  }[];
}

function exportedResources(init: RequestInit | undefined): Record<string, string | undefined>[] {
  const body = JSON.parse(String(init?.body)) as OtlpRequest;
  return body.resourceMetrics.map(({ resource }) =>
    Object.fromEntries(resource.attributes.map(({ key, value }) => [key, value.stringValue])),
  );
}

function exportedProducts(init: RequestInit | undefined): (string | undefined)[] {
  const body = JSON.parse(String(init?.body)) as OtlpRequest;
  return body.resourceMetrics
    .flatMap(({ scopeMetrics }) => scopeMetrics)
    .flatMap(({ metrics }) => metrics)
    .flatMap((metric) => metric.sum?.dataPoints ?? [])
    .map(({ attributes }) => attributes.find(({ key }) => key === "product")?.value.stringValue);
}

describe("accelerated checkout telemetry factory", () => {
  const clients: CheckoutKitTelemetry[] = [];
  const log = vi.fn();
  const error = { category: "http", stage: "load", code: "5xx", retryable: true } as const;

  // The destination is chosen when the module loads, so each case loads a fresh copy.
  async function createClient(product?: "accelerated_checkouts") {
    vi.resetModules();
    const { createTelemetry } = await import("./telemetry");
    const client = createTelemetry(product);
    clients.push(client);
    return client;
  }

  beforeEach(() => {
    vi.stubEnv("DEV", true);
    vi.stubEnv("VITE_CK_TELEMETRY", undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
    log.mockClear();
    vi.spyOn(console, "info").mockImplementation(log);
  });

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.shutdown({ discardPending: true })));
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    [true, undefined],
    [true, "console"],
    [false, "console"],
  ] as const)("keeps telemetry local with DEV=%s and mode=%s", async (dev, mode) => {
    vi.stubEnv("DEV", dev);
    vi.stubEnv("VITE_CK_TELEMETRY", mode);
    const client = await createClient("accelerated_checkouts");
    client.recordError(error);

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
  ] as const)("reports to production with DEV=%s and mode=%s", async (dev, mode) => {
    vi.stubEnv("DEV", dev);
    vi.stubEnv("VITE_CK_TELEMETRY", mode);
    const client = await createClient("accelerated_checkouts");
    client.recordError(error);

    await expect(client.flush()).resolves.toBe(true);

    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://otlp-http-production.shopifysvc.com/v1/metrics",
      expect.objectContaining({ method: "POST" }),
    );
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    ["the product it is created for", "accelerated_checkouts", "accelerated_checkouts"],
    ["checkout_kit when no product is given", undefined, "checkout_kit"],
  ] as const)("labels production telemetry with %s", async (_, product, expected) => {
    vi.stubEnv("VITE_CK_TELEMETRY", "production");
    const client = await createClient(product);
    client.recordError(error);

    await client.flush();

    expect(exportedProducts(vi.mocked(fetch).mock.calls[0]?.[1])).toEqual([expected]);
  });

  // The same request as the SDK's components send, which core's telemetry.test.ts checks, except
  // for `product`.
  it("exports the Web SDK's version to the shared endpoint", async () => {
    vi.stubEnv("VITE_CK_TELEMETRY", "production");
    const client = await createClient("accelerated_checkouts");
    client.recordError(error);

    await client.flush();

    const [url, init] = vi.mocked(fetch).mock.calls[0] ?? [];
    expect(url).toBe("https://otlp-http-production.shopifysvc.com/v1/metrics");
    expect(exportedResources(init)).toEqual([
      {
        build_type: "development",
        "service.name": "checkout-kit",
        "service.version": version,
        "telemetry.sdk.language": "webjs",
        "telemetry.sdk.name": "checkout-kit-telemetry",
        "telemetry.sdk.version": version,
      },
    ]);
    expect(exportedProducts(init)).toEqual(["accelerated_checkouts"]);
  });
});
