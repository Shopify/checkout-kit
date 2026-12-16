import { expect, test } from "../../support/accelerated-checkout-buttons";
import {
  exportedPoints,
  metricsContractDoc,
  resourceAttributes,
  sdkVersion,
  SHARED_LABELS,
  WALLET_METRICS,
  walletMetricsDoc,
} from "../../support/accelerated-checkout-buttons/wallet-telemetry";

// Every case reads the OTLP request bodies the lab's real telemetry client builds. The
// `telemetry` fixture also checks, when each case ends, that every exported point has only the
// catalog's metrics and closed-list labels.

const identity = { product: "accelerated_checkouts", platform: "web", surface: "headless" };

test.describe("Telemetry", () => {
  test("the closed lists are the ones the catalog documents", () => {
    const documentedMetrics = [...walletMetricsDoc.matchAll(/^### `(checkout_kit_\w+)`$/gm)].map(
      ([, name]) => name,
    );
    expect.soft(new Set(Object.keys(WALLET_METRICS))).toEqual(new Set(documentedMetrics));

    const documented = new Set(
      [...`${walletMetricsDoc}\n${metricsContractDoc}`.matchAll(/`([^`\s]+)`/g)].map(
        ([, token]) => token,
      ),
    );
    const listed = new Set(
      [SHARED_LABELS, ...Object.values(WALLET_METRICS).map(({ labels }) => labels)]
        .flatMap(Object.entries)
        .flatMap(([key, values]) => [key, ...values]),
    );
    expect([...listed].filter((token) => !documented.has(token))).toEqual([]);
  });

  const renderedSetups = [
    { flow: "buy now", scenario: "ready", mode: "buy_now", state: "ready", failed: [] },
    { flow: "cart", scenario: "partial", mode: "cart", state: "partial", failed: ["paypal"] },
  ] as const;

  for (const setup of renderedSetups) {
    test(`a ${setup.flow} setup that renders wallets exports its availability and duration`, async ({
      walletsLab,
      telemetry,
    }) => {
      await walletsLab.goto();
      if (setup.mode === "cart") await walletsLab.cartFlow.check();
      await walletsLab.scenario.selectOption(setup.scenario);

      await expect
        .poll(() => walletsLab.availability())
        .toMatchObject({ state: "ready", failed: setup.failed });

      const labels = { ...identity, mode: setup.mode, state: setup.state, reason: "none" };
      await telemetry.expectPoint("checkout_kit_wallets_availability", labels);
      await telemetry.expectPoint("checkout_kit_wallets_setup_duration_ms", labels);
      const versions = resourceAttributes(telemetry.exports).map(
        (attributes) => attributes["service.version"],
      );
      expect(new Set(versions)).toEqual(new Set([sdkVersion]));
    });
  }

  test("invalid attributes export a configuration_invalid error", async ({
    walletsLab,
    telemetry,
  }) => {
    await walletsLab.goto();
    await expect.poll(() => walletsLab.availability()).toMatchObject({ state: "ready" });

    // The lab pads the language and also sets an unknown layout and wallet count. The store
    // context comes first in the fixed order, so the error names it.
    await walletsLab.setInvalidAttributes.click();

    await expect.poll(() => walletsLab.error()).toMatchObject({ code: "configuration_invalid" });
    // An invalid configuration counts only once it lasts until the page hides.
    const before = telemetry.exports.length;
    await telemetry.flush();
    expect(
      exportedPoints(telemetry.exports.slice(0, before)).filter(
        ({ metric }) => metric === "checkout_kit_wallets_error",
      ),
    ).toEqual([]);
    await telemetry.expectPoint("checkout_kit_wallets_error", {
      ...identity,
      mode: "unknown",
      code: "configuration_invalid",
      phase: "initialization",
      wallet: "none",
      input: "context",
    });
    await telemetry.expectPoint("checkout_kit_wallets_availability", {
      ...identity,
      mode: "unknown",
      state: "unavailable",
      reason: "setup_error",
    });
  });

  test("a setup that fails to initialize exports its setup error", async ({
    walletsLab,
    telemetry,
  }) => {
    await walletsLab.goto();
    await walletsLab.scenario.selectOption("setup-error");

    await expect
      .poll(() => walletsLab.availability())
      .toEqual({ state: "unavailable", reason: "setup_error" });
    await telemetry.expectPoint("checkout_kit_wallets_setup_error", {
      ...identity,
      mode: "buy_now",
      stage: "integration",
      code: "runtime_initialization_failed",
    });
    await telemetry.expectPoint("checkout_kit_wallets_error", {
      ...identity,
      mode: "buy_now",
      code: "sdk_error",
      phase: "initialization",
      wallet: "none",
      input: "none",
    });
  });

  test("a cart update that succeeds exports a success cart update result", async ({
    walletsLab,
    telemetry,
  }) => {
    await walletsLab.goto();
    await walletsLab.adapterDelay.selectOption("0");
    await walletsLab.cartFlow.check();
    await expect.poll(() => walletsLab.availability()).toMatchObject({ state: "ready" });

    await walletsLab.notifyCart.click();

    await telemetry.expectPoint("checkout_kit_wallets_cart_update_result", {
      ...identity,
      mode: "cart",
      result: "success",
      reason: "none",
    });
    const results = telemetry
      .points()
      .filter(({ metric }) => metric === "checkout_kit_wallets_cart_update_result")
      .map(({ attributes }) => attributes.result);
    expect(new Set(results)).toEqual(new Set(["success"]));
    expect(await walletsLab.error()).toBeUndefined();
  });

  test("every path through the lab exports only the catalog's metrics and labels", async ({
    walletsLab,
    telemetry,
  }) => {
    await walletsLab.goto();
    await walletsLab.adapterDelay.selectOption("0");
    await expect.poll(() => walletsLab.availability()).toMatchObject({ state: "ready" });

    await test.step("Buy now: a wallet fails after getCart", async () => {
      // The lab adapter doesn't report getCart results.
      await walletsLab.activation.selectOption("generic-error");
      await walletsLab.wallet("Shop Pay").click();
      await expect.poll(() => walletsLab.error()).toMatchObject({ code: "unknown" });
    });

    await test.step("Setups without wallets: none applies, none renders, setup fails", async () => {
      await walletsLab.scenario.selectOption("no-wallet");
      await expect
        .poll(() => walletsLab.availability())
        .toEqual({ state: "unavailable", reason: "no_wallet" });

      await walletsLab.scenario.selectOption("render-failed");
      await expect
        .poll(() => walletsLab.error())
        .toMatchObject({ code: "wallet_provider_unavailable" });

      await walletsLab.scenario.selectOption("setup-error");
      await expect.poll(() => walletsLab.error()).toMatchObject({ code: "sdk_error" });
    });

    await test.step("Cart: the cart refresh fails after the wallets render", async () => {
      await walletsLab.cartFlow.check();
      await walletsLab.scenario.selectOption("cart-refresh-error");
      await expect.poll(() => walletsLab.availability()).toMatchObject({ state: "ready" });
      await walletsLab.notifyCart.click();
      await expect.poll(() => walletsLab.error()).toMatchObject({ code: "sdk_error" });
    });

    await test.step("Invalid input: attributes, then the cart or Buy now input", async () => {
      // An invalid cart or Buy now input wins over other invalid input, so set the attributes first.
      await walletsLab.setInvalidAttributes.click();
      await expect.poll(() => walletsLab.error()).toMatchObject({ code: "configuration_invalid" });
      await walletsLab.sendInvalidConfiguration.click();
      await expect.poll(() => walletsLab.error()).toMatchObject({ code: "configuration_invalid" });
    });

    // The lab adapter doesn't report getCart results, and nothing in the lab throws inside
    // Checkout Kit's own code (unit tests cover checkout_kit_exception). The lab remounts the
    // element on every form change, and a remount during a setup counts it unsettled, so whether
    // the walk exports setup_unsettled depends on timing: the setup_unsettled test below covers it.
    const timingDependent = new Set(["checkout_kit_wallets_setup_unsettled"]);
    const notInWalk = new Set([
      "checkout_kit_wallets_get_cart_result",
      "checkout_kit_exception",
      ...timingDependent,
    ]);
    const labMetrics = Object.keys(WALLET_METRICS).filter((name) => !notInWalk.has(name));
    await telemetry.flush();
    const walked = telemetry.points().map(({ metric }) => metric);
    expect(new Set(walked.filter((name) => !timingDependent.has(name)))).toEqual(
      new Set(labMetrics),
    );
    await telemetry.expectPoint("checkout_kit_wallets_error", {
      ...identity,
      mode: "buy_now",
      code: "unknown",
      phase: "interaction",
      wallet: "shop_pay",
      input: "none",
    });
    await telemetry.expectPoint("checkout_kit_wallets_error", {
      ...identity,
      mode: "unknown",
      code: "configuration_invalid",
      phase: "initialization",
      wallet: "none",
      input: "cart",
    });
    await telemetry.expectPoint("checkout_kit_wallets_cart_update_result", {
      ...identity,
      mode: "cart",
      result: "failure",
      reason: "error",
    });
  });

  test("a setup still loading when the page hides exports setup_unsettled in a keepalive request", async ({
    walletsLab,
    telemetry,
  }) => {
    await walletsLab.goto();
    await walletsLab.adapterDelay.selectOption("0");
    await expect.poll(() => walletsLab.availability()).toMatchObject({ state: "ready" });

    await walletsLab.scenario.selectOption("slow-ready");
    await expect.poll(() => walletsLab.availability()).toEqual({ state: "loading" });

    // The lab remounts the element on every form change, and an element removed while it loads
    // is counted too, so read only what this hide exports.
    const before = telemetry.exports.length;

    await test.step("Hide the page while the setup loads", async () => {
      // Headless Chromium never hides the page: the lab reports it hidden as a tab switch would.
      await walletsLab.setVisibility("hidden");

      await telemetry.expectPoint("checkout_kit_wallets_setup_unsettled", {
        ...identity,
        mode: "buy_now",
        elapsed: "under_1s",
      });
      const unsettled = telemetry.exports
        .slice(before)
        .filter(({ body }) => body.includes("checkout_kit_wallets_setup_unsettled"));
      expect(unsettled.map(({ keepalive }) => keepalive)).toEqual([true]);
    });

    await test.step("Release the setup: it settles without a second count", async () => {
      await walletsLab.setVisibility("visible");
      await walletsLab.releaseLoading.click();
      await expect.poll(() => walletsLab.availability()).toMatchObject({ state: "ready" });
      await telemetry.flush();
    });
    expect(
      exportedPoints(telemetry.exports.slice(before)).filter(
        ({ metric }) => metric === "checkout_kit_wallets_setup_unsettled",
      ),
    ).toHaveLength(1);
  });

  test('telemetry="false" exports nothing more through a remount, errors and page hides', async ({
    walletsLab,
    telemetry,
  }) => {
    await walletsLab.goto();
    await walletsLab.adapterDelay.selectOption("0");
    await expect.poll(() => walletsLab.availability()).toMatchObject({ state: "ready" });

    const before = await test.step("Turn telemetry off", async () => {
      await walletsLab.setTelemetry("false");
      // The element records nothing from here on, so this hide exports nothing. It also waits for
      // the exports that were already made.
      await telemetry.flush();
      return telemetry.exports.length;
    });

    await test.step("Remount, fail a wallet, and set invalid input", async () => {
      await walletsLab.remountElement.click();
      await expect.poll(() => walletsLab.availability()).toMatchObject({ state: "ready" });
      await walletsLab.activation.selectOption("generic-error");
      await walletsLab.wallet("Shop Pay").click();
      await expect.poll(() => walletsLab.error()).toMatchObject({ code: "unknown" });
      await walletsLab.setInvalidAttributes.click();
      await expect.poll(() => walletsLab.error()).toMatchObject({ code: "configuration_invalid" });
      await walletsLab.sendInvalidConfiguration.click();
      await expect.poll(() => walletsLab.error()).toMatchObject({ code: "configuration_invalid" });
      await telemetry.flush();
    });

    expect(telemetry.exports.slice(before)).toEqual([]);
  });
});
