import { describe, expect, it, vi } from "vitest";

import {
  createCheckoutKitTelemetry,
  createCheckoutKitTelemetryForTesting,
} from "@shopify/checkout-kit-telemetry";
import { createWalletsTelemetry } from "./wallets-metrics";

describe("WalletsTelemetry", () => {
  it("fixes the product of production clients when they are created", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetch);
    try {
      const checkout = createCheckoutKitTelemetry("1.2.3");
      const wallets = createCheckoutKitTelemetry("1.2.3", {
        product: "accelerated_checkouts",
      });
      checkout.recordNavigationRetry({ reason: "dns", result: "started" });
      wallets.recordNavigationRetry({ reason: "dns", result: "started" });
      createWalletsTelemetry(wallets).recordWalletsAvailability({
        surface: "headless",
        mode: "cart",
        state: "ready",
        reason: "none",
      });
      await checkout.flush();
      await wallets.flush();

      expect(attributesOf(exportedMetric(fetch, 0, "checkout_kit_navigation_retry"))).toMatchObject(
        { product: "checkout_kit" },
      );
      expect(attributesOf(exportedMetric(fetch, 1, "checkout_kit_navigation_retry"))).toMatchObject(
        { product: "accelerated_checkouts" },
      );
      expect(
        attributesOf(exportedMetric(fetch, 1, "checkout_kit_wallets_availability")),
      ).toMatchObject({ product: "accelerated_checkouts" });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("records accelerated checkout buttons bootstrap durations with the accelerated checkout buttons context", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    const telemetry = createCheckoutKitTelemetryForTesting({
      sdkVersion: "1.2.3",
      fetch,
      now: () => BigInt(1),
    });

    for (const milliseconds of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      0,
      420,
    ]) {
      createWalletsTelemetry(telemetry).recordWalletsBootstrapDuration({
        surface: "headless",
        mode: "buy_now",
        milliseconds,
        result: "failure",
      });
    }
    await telemetry.flush();

    const metric = exportedMetric(fetch, 0, "checkout_kit_wallets_bootstrap_duration_ms");
    expect(metric.histogram.dataPoints[0]).toMatchObject({
      count: "2",
      min: 0,
      max: 420,
      sum: 420,
    });
    expect(attributesOf(metric)).toStrictEqual({
      result: "failure",
      surface: "headless",
      mode: "buy_now",
      product: "accelerated_checkouts",
      platform: "web",
    });
  });

  it("records accelerated checkout buttons setup durations with the settled availability", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    const telemetry = createCheckoutKitTelemetryForTesting({
      sdkVersion: "1.2.3",
      fetch,
      now: () => BigInt(1),
    });

    for (const milliseconds of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      0,
      1_200,
    ]) {
      createWalletsTelemetry(telemetry).recordWalletsSetupDuration({
        surface: "headless",
        mode: "cart",
        milliseconds,
        state: "partial",
        reason: "none",
      });
    }
    await telemetry.flush();

    const metric = exportedMetric(fetch, 0, "checkout_kit_wallets_setup_duration_ms");
    expect(metric.histogram.dataPoints[0]).toMatchObject({
      count: "2",
      min: 0,
      max: 1_200,
      sum: 1_200,
    });
    expect(attributesOf(metric)).toStrictEqual({
      state: "partial",
      reason: "none",
      surface: "headless",
      mode: "cart",
      product: "accelerated_checkouts",
      platform: "web",
    });
  });

  it("records accelerated checkout buttons unsettled setups as a counter with their mode and elapsed time", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    const telemetry = createCheckoutKitTelemetryForTesting({
      sdkVersion: "1.2.3",
      fetch,
      now: () => BigInt(1),
    });
    const wallets = createWalletsTelemetry(telemetry);

    wallets.recordWalletsSetupUnsettled({ surface: "headless", mode: "buy_now", milliseconds: 20 });
    wallets.recordWalletsSetupUnsettled({ surface: "headless", mode: "buy_now", milliseconds: 30 });
    await telemetry.flush();

    const metric = exportedMetric(fetch, 0, "checkout_kit_wallets_setup_unsettled");
    expect(metric.sum).toMatchObject({ aggregationTemporality: 1, isMonotonic: true });
    expect(metric.sum.dataPoints[0]).toMatchObject({ asInt: "2" });
    expect(attributesOf(metric)).toStrictEqual({
      elapsed: "under_1s",
      surface: "headless",
      mode: "buy_now",
      product: "accelerated_checkouts",
      platform: "web",
    });
  });

  it.each([
    [0, "under_1s"],
    [999, "under_1s"],
    [1000, "1_to_5s"],
    [4999, "1_to_5s"],
    [5000, "5_to_15s"],
    [14_999, "5_to_15s"],
    [15_000, "over_15s"],
    [600_000, "over_15s"],
  ] as const)(
    "records an unsettled setup that ran %i ms as elapsed %s",
    async (milliseconds, elapsed) => {
      const fetch = vi.fn().mockResolvedValue({ ok: true });
      const telemetry = createCheckoutKitTelemetryForTesting({ sdkVersion: "1.2.3", fetch });

      createWalletsTelemetry(telemetry).recordWalletsSetupUnsettled({
        surface: "headless",
        mode: "cart",
        milliseconds,
      });
      await telemetry.flush();

      expect(
        attributesOf(exportedMetric(fetch, 0, "checkout_kit_wallets_setup_unsettled")),
      ).toMatchObject({ elapsed, mode: "cart" });
    },
  );

  it("records accelerated checkout buttons setup errors, availability, and public errors", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    const telemetry = createCheckoutKitTelemetryForTesting({
      sdkVersion: "1.2.3",
      fetch,
      now: () => BigInt(1),
    });
    const context = { surface: "headless", mode: "cart" } as const;

    createWalletsTelemetry(telemetry).recordWalletsSetupError({
      ...context,
      code: "runtime_import_failed",
    });
    createWalletsTelemetry(telemetry).recordWalletsAvailability({
      ...context,
      state: "unavailable",
      reason: "setup_error",
    });
    createWalletsTelemetry(telemetry).recordWalletsError({
      ...context,
      code: "merchandise_unavailable",
      phase: "interaction",
    });
    await telemetry.flush();

    const identity = {
      ...context,
      product: "accelerated_checkouts",
      platform: "web",
    };
    expect(
      attributesOf(exportedMetric(fetch, 0, "checkout_kit_wallets_setup_error")),
    ).toStrictEqual({
      ...identity,
      stage: "runtime",
      code: "runtime_import_failed",
    });
    expect(
      attributesOf(exportedMetric(fetch, 0, "checkout_kit_wallets_availability")),
    ).toStrictEqual({ ...identity, state: "unavailable", reason: "setup_error" });
    expect(attributesOf(exportedMetric(fetch, 0, "checkout_kit_wallets_error"))).toStrictEqual({
      ...identity,
      code: "merchandise_unavailable",
      phase: "interaction",
      wallet: "none",
      input: "none",
    });
  });

  it.each([
    ["bootstrap", "bootstrap_request_invalid"],
    ["bootstrap", "bootstrap_transport_failed"],
    ["runtime", "runtime_import_failed"],
    ["runtime", "runtime_incompatible"],
    ["integration", "runtime_initialization_failed"],
  ] as const)("records the %s setup error code %s", async (stage, code) => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    const telemetry = createCheckoutKitTelemetryForTesting({
      sdkVersion: "1.2.3",
      fetch,
      now: () => BigInt(1),
    });

    createWalletsTelemetry(telemetry).recordWalletsSetupError({
      surface: "headless",
      mode: "cart",
      code,
    });
    await telemetry.flush();

    expect(
      attributesOf(exportedMetric(fetch, 0, "checkout_kit_wallets_setup_error")),
    ).toStrictEqual({
      stage,
      code,
      surface: "headless",
      mode: "cart",
      product: "accelerated_checkouts",
      platform: "web",
    });
  });

  it.each([
    "merchandise_unavailable",
    "cart_validation_rejected",
    "configuration_invalid",
    "wallet_provider_unavailable",
    "sdk_error",
    "unknown",
  ] as const)("records the public error code %s unchanged", async (code) => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    const telemetry = createCheckoutKitTelemetryForTesting({
      sdkVersion: "1.2.3",
      fetch,
      now: () => BigInt(1),
    });

    createWalletsTelemetry(telemetry).recordWalletsError({
      surface: "headless",
      mode: "cart",
      code,
      phase: "interaction",
    });
    await telemetry.flush();

    expect(attributesOf(exportedMetric(fetch, 0, "checkout_kit_wallets_error"))).toStrictEqual({
      code,
      phase: "interaction",
      wallet: "none",
      input: "none",
      surface: "headless",
      mode: "cart",
      product: "accelerated_checkouts",
      platform: "web",
    });
  });

  it.each([
    ["configuration_invalid", "cart"],
    ["configuration_invalid", "context"],
    ["configuration_invalid", "credentials"],
    ["configuration_invalid", "presentation"],
  ] as const)("records %s with the input group %s", async (code, input) => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    const telemetry = createCheckoutKitTelemetryForTesting({
      sdkVersion: "1.2.3",
      fetch,
      now: () => BigInt(1),
    });

    createWalletsTelemetry(telemetry).recordWalletsError({
      surface: "headless",
      mode: "unknown",
      code,
      phase: "initialization",
      input,
    });
    await telemetry.flush();

    expect(attributesOf(exportedMetric(fetch, 0, "checkout_kit_wallets_error"))).toStrictEqual({
      code,
      phase: "initialization",
      wallet: "none",
      input,
      surface: "headless",
      mode: "unknown",
      product: "accelerated_checkouts",
      platform: "web",
    });
  });

  // An input group that its code does not name, or one outside the closed list, is never sent.
  it.each([
    ["configuration_invalid", undefined],
    // The group's name before `purchase_configuration_invalid` merged into `configuration_invalid`.
    ["configuration_invalid", "purchase"],
    ["configuration_invalid", "none"],
    ["merchandise_unavailable", "cart"],
    ["sdk_error", "credentials"],
    ["toString", "presentation"],
    ["configuration_invalid", "store-domain"],
    ["configuration_invalid", "toString"],
    ["configuration_invalid", "__proto__"],
  ])("records the code %s with the input %s as none", async (code, input) => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    const telemetry = createCheckoutKitTelemetryForTesting({
      sdkVersion: "1.2.3",
      fetch,
      now: () => BigInt(1),
    });

    createWalletsTelemetry(telemetry).recordWalletsError({
      surface: "headless",
      mode: "unknown",
      code,
      phase: "initialization",
      input,
    });
    await telemetry.flush();

    expect(attributesOf(exportedMetric(fetch, 0, "checkout_kit_wallets_error"))).toMatchObject({
      input: "none",
    });
  });

  it.each([
    ["apple_pay", "apple_pay"],
    ["google_pay", "google_pay"],
    ["shop_pay", "shop_pay"],
    ["paypal", "paypal"],
    ["amazon_pay", "amazon_pay"],
    ["buy_with_prime", "buy_with_prime"],
    ["buy_it_now", "buy_it_now"],
    ["more_payment_options", "more_payment_options"],
    [undefined, "none"],
    ["", "none"],
    ["unsupported-wallet", "none"],
    ["unknown", "none"],
    ["none", "none"],
    ["toString", "none"],
    ["__proto__", "none"],
  ])("records error wallet %s as %s", async (wallet, expected) => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    const telemetry = createCheckoutKitTelemetryForTesting({
      sdkVersion: "1.2.3",
      fetch,
      now: () => BigInt(1),
    });
    createWalletsTelemetry(telemetry).recordWalletsError({
      surface: "headless",
      mode: "cart",
      code: "sdk_error",
      phase: "interaction",
      wallet,
    });
    await telemetry.flush();
    expect(attributesOf(exportedMetric(fetch, 0, "checkout_kit_wallets_error"))).toStrictEqual({
      surface: "headless",
      mode: "cart",
      product: "accelerated_checkouts",
      platform: "web",
      code: "sdk_error",
      phase: "interaction",
      wallet: expected,
      input: "none",
    });
  });

  it("controls accelerated checkout buttons telemetry through the client lifecycle", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    const telemetry = createCheckoutKitTelemetryForTesting({
      sdkVersion: "1.2.3",
      fetch,
      now: () => BigInt(1),
    });
    const wallets = telemetry;
    const availability = {
      surface: "headless",
      mode: "cart",
      state: "ready",
      reason: "none",
    } as const;

    wallets.start();
    createWalletsTelemetry(wallets).recordWalletsAvailability(availability);
    await expect(wallets.flush()).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);

    createWalletsTelemetry(wallets).recordWalletsAvailability(availability);
    await expect(wallets.shutdown({ discardPending: true })).resolves.toBe(true);
    await expect(wallets.flush()).resolves.toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("normalizes unsupported error codes at runtime", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    const telemetry = createCheckoutKitTelemetryForTesting({
      sdkVersion: "1.2.3",
      fetch,
      now: () => BigInt(1),
    });
    const context = { surface: "headless", mode: "buy_now" } as const;

    createWalletsTelemetry(telemetry).recordWalletsSetupError({
      ...context,
      code: "attacker-controlled",
    });
    createWalletsTelemetry(telemetry).recordWalletsError({
      ...context,
      code: "toString",
      phase: "interaction",
    });
    await telemetry.flush();

    const body = fetch.mock.calls[0]![1].body as string;
    expect(body).not.toContain("attacker");
    expect(body).not.toContain("toString");
    expect(
      attributesOf(exportedMetric(fetch, 0, "checkout_kit_wallets_setup_error")),
    ).toMatchObject({ code: "unknown", stage: "integration" });
    expect(attributesOf(exportedMetric(fetch, 0, "checkout_kit_wallets_error"))).toMatchObject({
      code: "unknown",
    });
  });

  it.each(["cart", "threw", "invalid_cart_id"] as const)(
    "records the getCart outcome %s unchanged",
    async (outcome) => {
      const fetch = vi.fn().mockResolvedValue({ ok: true });
      const telemetry = createCheckoutKitTelemetryForTesting({
        sdkVersion: "1.2.3",
        fetch,
        now: () => BigInt(1),
      });

      createWalletsTelemetry(telemetry).recordWalletsGetCartResult({
        surface: "headless",
        mode: "buy_now",
        outcome,
        wallet: "apple_pay",
      });
      await telemetry.flush();

      expect(
        attributesOf(exportedMetric(fetch, 0, "checkout_kit_wallets_get_cart_result")),
      ).toStrictEqual({
        surface: "headless",
        mode: "buy_now",
        product: "accelerated_checkouts",
        platform: "web",
        outcome,
        wallet: "apple_pay",
      });
    },
  );

  it.each([
    "apple_pay",
    "shop_pay",
    "paypal",
    "google_pay",
    "amazon_pay",
    "buy_with_prime",
    "buy_it_now",
    "more_payment_options",
  ])("records the getCart wallet %s unchanged", async (wallet) => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    const telemetry = createCheckoutKitTelemetryForTesting({
      sdkVersion: "1.2.3",
      fetch,
      now: () => BigInt(1),
    });
    const context = { surface: "headless", mode: "buy_now" } as const;

    createWalletsTelemetry(telemetry).recordWalletsGetCartResult({
      ...context,
      outcome: "cart",
      wallet,
    });
    await telemetry.flush();

    const identity = {
      ...context,
      product: "accelerated_checkouts",
      platform: "web",
    };
    expect(
      attributesOf(exportedMetric(fetch, 0, "checkout_kit_wallets_get_cart_result")),
    ).toStrictEqual({
      ...identity,
      outcome: "cart",
      wallet,
    });
  });

  it.each([
    { reason: "none", result: "success" },
    { reason: "timeout", result: "failure" },
    { reason: "error", result: "failure" },
  ] as const)(
    "records a cart update with reason $reason once as a $result, as a monotonic delta counter",
    async ({ reason, result }) => {
      const fetch = vi.fn().mockResolvedValue({ ok: true });
      const telemetry = createCheckoutKitTelemetryForTesting({
        sdkVersion: "1.2.3",
        fetch,
        now: () => BigInt(1),
      });

      createWalletsTelemetry(telemetry).recordWalletsCartUpdateResult({
        surface: "headless",
        mode: "cart",
        reason,
      });
      await telemetry.flush();

      const metric = exportedMetric(fetch, 0, "checkout_kit_wallets_cart_update_result");
      expect(metric.sum).toMatchObject({ aggregationTemporality: 1, isMonotonic: true });
      expect(metric.sum.dataPoints).toHaveLength(1);
      expect(metric.sum.dataPoints[0].asInt).toBe("1");
      expect(attributesOf(metric)).toStrictEqual({
        result,
        reason,
        surface: "headless",
        mode: "cart",
        product: "accelerated_checkouts",
        platform: "web",
      });
    },
  );

  it.each([undefined, "none", "unknown", "new_wallet", "", "toString", "constructor", "__proto__"])(
    "records getCart wallet %j as unknown",
    async (wallet) => {
      const fetch = vi.fn().mockResolvedValue({ ok: true });
      const telemetry = createCheckoutKitTelemetryForTesting({
        sdkVersion: "1.2.3",
        fetch,
        now: () => BigInt(1),
      });

      createWalletsTelemetry(telemetry).recordWalletsGetCartResult({
        surface: "headless",
        mode: "buy_now",
        outcome: "threw",
        wallet,
      });
      await telemetry.flush();

      expect(
        attributesOf(exportedMetric(fetch, 0, "checkout_kit_wallets_get_cart_result")),
      ).toMatchObject({ outcome: "threw", wallet: "unknown" });
    },
  );

  it.each(["task", "observer"] as const)(
    "exports a %s exception as a count with closed labels only",
    async (boundary) => {
      const fetch = vi.fn().mockResolvedValue({ ok: true });
      const telemetry = createCheckoutKitTelemetryForTesting({
        sdkVersion: "1.2.3",
        fetch,
        now: () => BigInt(1),
      });
      const wallets = createWalletsTelemetry(telemetry);

      wallets.recordException({ surface: "headless", mode: "cart", boundary });
      wallets.recordException({ surface: "headless", mode: "cart", boundary });
      await telemetry.flush();

      const metric = exportedMetric(fetch, 0, "checkout_kit_exception");
      expect(metric.sum).toMatchObject({
        aggregationTemporality: 1,
        isMonotonic: true,
        dataPoints: [{ asInt: "2" }],
      });
      expect(attributesOf(metric)).toStrictEqual({
        surface: "headless",
        mode: "cart",
        boundary,
        product: "accelerated_checkouts",
        platform: "web",
      });
    },
  );
});

interface OtlpDataPoint {
  attributes: {
    key: string;
    value: { stringValue?: string; boolValue?: boolean };
  }[];
}

function exportedMetric(fetch: ReturnType<typeof vi.fn>, call: number, name: string) {
  const body = JSON.parse(fetch.mock.calls[call]![1].body as string);
  return body.resourceMetrics[0].scopeMetrics[0].metrics.find(
    (metric: { name: string }) => metric.name === name,
  );
}

function attributesOf(metric: {
  sum?: { dataPoints: OtlpDataPoint[] };
  histogram?: { dataPoints: OtlpDataPoint[] };
}): Record<string, string | boolean | undefined> {
  const dataPoint = (metric.sum ?? metric.histogram)!.dataPoints[0]!;
  return Object.fromEntries(
    dataPoint.attributes.map(({ key, value }) => [key, value.stringValue ?? value.boolValue]),
  );
}
