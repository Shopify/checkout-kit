import { expect, test } from "../../support/accelerated-checkout-buttons";

// Scenarios the element and its session controller handle above the adapter, so the lab's fake
// adapter exercises Checkout Kit's own code. getCart results are the real adapter's to classify:
// its unit tests cover them, and a real-runtime suite covers them end to end.

// Variant 99 belongs to another product than the lab's fixture product, so it needs a new setup.
const OTHER_PRODUCT = "gid://shopify/ProductVariant/99";
const SELLING_PLAN = "gid://shopify/SellingPlan/1";

test.describe("Scenarios the element handles", () => {
  test("a variant and selling plan set together are applied in one setup", async ({
    walletsLab,
  }) => {
    await walletsLab.gotoSettled();

    await walletsLab.setVariantAndSellingPlan(OTHER_PRODUCT, SELLING_PLAN);

    // One new setup, with both: no setup for the variant alone, and none after it for the plan.
    await expect.poll(() => walletsLab.eventCount("event", "render")).toBe(2);
    const starts = await walletsLab.events("adapter", "start");
    expect(starts).toHaveLength(2);
    expect(starts.at(-1)?.detail).toMatchObject({
      variantId: OTHER_PRODUCT,
      sellingPlanId: SELLING_PLAN,
    });
    expect(await walletsLab.eventCount("adapter", "updateBuyNow")).toBe(1);
  });

  test("a cart update that arrives during a refresh runs after it, not lost", async ({
    walletsLab,
  }) => {
    await walletsLab.goto();
    await walletsLab.cartFlow.check();
    // The lab holds each cart refresh until released, so the test acts while one runs.
    await walletsLab.scenario.selectOption("cart-refresh-hold");
    await expect(walletsLab.notifyCart).toBeEnabled();
    const started = () => walletsLab.eventCount("adapter", "cartUpdated:start");
    const completed = () => walletsLab.eventCount("adapter", "cartUpdated:complete");

    await test.step("Update the cart, and again while its refresh is held", async () => {
      await walletsLab.notifyCart.click();
      await expect.poll(started).toBe(1);
      await walletsLab.notifyCart.click();
      // The second update waits for the held first refresh rather than running beside it.
      expect(await started()).toBe(1);
      expect(await completed()).toBe(0);
    });

    await test.step("Both refreshes run, one after the other", async () => {
      await walletsLab.releaseLoading.click();
      await expect.poll(started).toBe(2);
      expect(await completed()).toBe(1);
      await walletsLab.releaseLoading.click();
      await expect.poll(completed).toBe(2);
      // Two starts and two completions would also come from overlapping refreshes, so check the
      // order: the second starts only after the first completes, and neither is dropped.
      expect(
        await walletsLab.eventSequence("adapter", ["cartUpdated:start", "cartUpdated:complete"]),
      ).toEqual([
        "cartUpdated:start",
        "cartUpdated:complete",
        "cartUpdated:start",
        "cartUpdated:complete",
      ]);
    });
  });

  test("an element removed while it loads drops the late result", async ({ walletsLab }) => {
    await walletsLab.goto();
    await walletsLab.scenario.selectOption("slow-ready");
    await expect(walletsLab.releaseLoading).toBeEnabled();
    const counts = async () => ({
      stops: await walletsLab.eventCount("adapter", "stop"),
      renders: await walletsLab.eventCount("event", "render"),
      errors: await walletsLab.eventCount("event", "error"),
    });
    const before = await counts();

    // The lab's adapter answers the stop with a late setup error, as a slow runtime might.
    await walletsLab.removeElement();
    await expect.poll(async () => (await counts()).stops).toBe(before.stops + 1);
    await walletsLab.nextTask();

    expect(await counts()).toEqual({ ...before, stops: before.stops + 1 });
  });

  test("the inspector keeps the last error event after the element resets it", async ({
    walletsLab,
  }) => {
    await walletsLab.goto();
    await walletsLab.adapterDelay.selectOption("0");
    await expect.poll(() => walletsLab.availability()).toMatchObject({ state: "ready" });

    await test.step("a wallet attempt fails", async () => {
      await walletsLab.activation.selectOption("generic-error");
      await walletsLab.wallet("Shop Pay").click();
      await expect.poll(() => walletsLab.error()).toMatchObject({ code: "unknown" });
      await expect(walletsLab.inspectorError).toContainText("unknown");
    });

    await test.step("another variant resets the element's error, not the last error shown", async () => {
      await walletsLab.variant.selectOption("gid://shopify/ProductVariant/2");
      // The element resets `error` without an event; a merchant's banner, like the inspector, keeps it.
      await expect.poll(() => walletsLab.error()).toBeUndefined();
      await expect(walletsLab.inspectorError).toContainText("unknown");
    });
  });

  test("two elements on one page stay independent", async ({ walletsLab }) => {
    await test.step("Mount a second element, in cart mode", async () => {
      await walletsLab.gotoReady();
      await walletsLab.toggleSecondElement.click();
      await expect(walletsLab.secondWallets.first()).toBeVisible();
      await expect
        .poll(async () => (await walletsLab.availability(walletsLab.secondElement)).state)
        .toBe("ready");
    });

    await test.step("Invalid input on the first element leaves the second as it was", async () => {
      await walletsLab.setInvalidAttributes.click();
      await expect.poll(async () => (await walletsLab.error())?.code).toBe("configuration_invalid");
      expect(await walletsLab.error(walletsLab.secondElement)).toBeUndefined();
      await expect(walletsLab.secondWallets.first()).toBeVisible();
    });

    await test.step("Removing the first element leaves the second as it was", async () => {
      await walletsLab.removeElement();
      await expect(walletsLab.secondWallets.first()).toBeVisible();
      expect((await walletsLab.availability(walletsLab.secondElement)).state).toBe("ready");
    });
  });

  test("the release control releases a second element held by the scenario", async ({
    walletsLab,
  }) => {
    await test.step("Hold loading, then release the first element", async () => {
      await walletsLab.goto();
      await walletsLab.scenario.selectOption("slow-ready");
      await walletsLab.releaseLoading.click();
      await expect.poll(async () => (await walletsLab.availability()).state).toBe("ready");
      await expect(walletsLab.releaseLoading).toBeDisabled();
    });

    await test.step("Mount a second element: the scenario holds it too", async () => {
      await walletsLab.toggleSecondElement.click();
      await expect(walletsLab.releaseLoading).toBeEnabled();
      await expect
        .poll(async () => (await walletsLab.availability(walletsLab.secondElement)).state)
        .toBe("loading");
    });

    await test.step("Release it", async () => {
      await walletsLab.releaseLoading.click();
      await expect
        .poll(async () => (await walletsLab.availability(walletsLab.secondElement)).state)
        .toBe("ready");
      await expect(walletsLab.releaseLoading).toBeDisabled();
    });
  });
});
