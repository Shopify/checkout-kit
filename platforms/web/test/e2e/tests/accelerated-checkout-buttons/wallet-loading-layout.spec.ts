import { expect, test } from "../../support/accelerated-checkout-buttons";

// Portable Wallets paints the wallets it can show before it reports its outcome, and bootstrap's
// expected count includes wallets this device can't show. The lab's "device-ineligible" scenario
// does the same: it expects four, paints two, and holds the outcome until released.

test.describe("Wallets painted before setup settles", () => {
  test("wallets that paint before setup settles replace the skeleton at once", async ({
    walletsLab,
  }) => {
    await walletsLab.holdPaintedBeforeReady();

    await expect.poll(() => walletsLab.layoutHeights()).toMatchObject({ skeleton: 0 });
    const painted = await walletsLab.layoutHeights();
    expect(painted.wallets).toBeGreaterThan(0);
    expect(painted.element).toBeCloseTo(painted.wallets, 0);
  });

  test("the element keeps its height when setup settles after the wallets painted", async ({
    walletsLab,
  }) => {
    await walletsLab.holdPaintedBeforeReady();
    await expect.poll(() => walletsLab.layoutHeights()).toMatchObject({ skeleton: 0 });
    const painted = await walletsLab.layoutHeights();

    await walletsLab.releaseLoading.click();
    await expect.poll(async () => (await walletsLab.availability()).state).toBe("ready");
    const settled = await walletsLab.layoutHeights();
    expect(settled.element).toBeCloseTo(painted.element, 0);
  });
});
