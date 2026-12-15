import { expect, test } from "../../support/accelerated-checkout-buttons";

// The lab's fixture product has variants 1–3; variant 99 belongs to another product.
const TAN = "gid://shopify/ProductVariant/2";
const OTHER_PRODUCT = "gid://shopify/ProductVariant/99";
const SELLING_PLAN = "gid://shopify/SellingPlan/1";

test.describe("Variant and selling plan changes in Buy Now", () => {
  test("applies another variant of the product in place, for the next activation's getCart", async ({
    walletsLab,
  }) => {
    await walletsLab.gotoSettled();
    const element = await walletsLab.element.elementHandle();
    const { wallet, read } = await walletsLab.watchWallets();

    await walletsLab.variant.selectOption(TAN);

    await expect
      .poll(() => walletsLab.latestEvent("adapter", "updateBuyNow"))
      .toEqual({ variantId: TAN, applied: true });
    await expect(walletsLab.configurationPreview).toContainText(
      `variantId: ${JSON.stringify(TAN)},`,
    );
    expect(await walletsLab.activateWallet("Shop Pay")).toEqual({
      wallet: "shop_pay",
      variantId: TAN,
    });

    expect(await wallet.evaluate((node) => node.isConnected), "The wallet stays rendered").toBe(
      true,
    );
    expect(
      await walletsLab.wallets.first().evaluate((node, kept) => node === kept, wallet),
      "The rendered wallet is the same node",
    ).toBe(true);
    expect(
      await walletsLab.element.evaluate((node, kept) => node === kept, element),
      "The element is the same node",
    ).toBe(true);
    expect(await read()).toEqual({ skeleton: false, states: ["ready"] });
    expect(await walletsLab.eventCount("adapter", "start")).toBe(1);
    expect(await walletsLab.eventCount("adapter", "stop")).toBe(0);
  });

  test("applies a selling plan in place", async ({ walletsLab }) => {
    await walletsLab.gotoSettled();
    const { wallet, read } = await walletsLab.watchWallets();

    await walletsLab.sellingPlan.check();

    await expect
      .poll(() => walletsLab.latestEvent("adapter", "updateBuyNow"))
      .toMatchObject({ sellingPlanId: SELLING_PLAN, applied: true });
    expect(await walletsLab.activateWallet("Shop Pay")).toMatchObject({
      wallet: "shop_pay",
      sellingPlanId: SELLING_PLAN,
    });

    expect(await wallet.evaluate((node) => node.isConnected), "The wallet stays rendered").toBe(
      true,
    );
    expect(await read()).toEqual({ skeleton: false, states: ["ready"] });
    expect(await walletsLab.eventCount("adapter", "start")).toBe(1);
  });

  test("sets the wallets up again for another product's variant", async ({ walletsLab }) => {
    await walletsLab.gotoSettled();
    const element = await walletsLab.element.elementHandle();
    const { wallet } = await walletsLab.watchWallets();

    await walletsLab.variant.selectOption(OTHER_PRODUCT);

    await expect
      .poll(() => walletsLab.latestEvent("adapter", "updateBuyNow"))
      .toEqual({ variantId: OTHER_PRODUCT, applied: false });
    await expect.poll(() => walletsLab.eventCount("adapter", "start")).toBe(2);
    expect(await walletsLab.latestEvent("adapter", "start")).toMatchObject({
      variantId: OTHER_PRODUCT,
    });
    await expect(walletsLab.availabilityBadge).toHaveText("ready");
    expect(await wallet.evaluate((node) => node.isConnected), "The old wallet is replaced").toBe(
      false,
    );
    expect(
      await walletsLab.element.evaluate((node, kept) => node === kept, element),
      "The element is configured, not replaced",
    ).toBe(true);

    expect(await walletsLab.activateWallet("Shop Pay")).toEqual({
      wallet: "shop_pay",
      variantId: OTHER_PRODUCT,
    });
  });

  test("offers the variant picker only in the Buy now flow", async ({ walletsLab }) => {
    await walletsLab.gotoSettled();
    await expect(walletsLab.variant).toBeEnabled();

    await walletsLab.cartFlow.check();

    await expect(walletsLab.variant).toBeDisabled();
    await expect(walletsLab.configurationPreview).not.toContainText("variantId");
  });
});
