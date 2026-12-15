import { expect, test } from "../../support/accelerated-checkout-buttons";

test.describe("More payment options", () => {
  test.beforeEach(async ({ walletsLab }) => {
    await walletsLab.goto();
    // A utility-first reset, as Tailwind's preflight does, which removed the link's underline.
    await walletsLab.addPageStyle("a { color: inherit; text-decoration: inherit; }");
    await expect(walletsLab.morePaymentOptions).toBeVisible();
  });

  test("styles More payment options as Online Store does: smaller, spaced from the wallets and underlined", async ({
    walletsLab,
  }) => {
    const style = await walletsLab.morePaymentOptionsStyle();

    expect(style.fontSize).toBeLessThan(style.pageFontSize * 0.9);
    expect(style.fontSize).toBeGreaterThan(style.pageFontSize * 0.7);
    expect(style.marginTop).toBeCloseTo(style.fontSize, 0);
    expect(style.gap).toBeGreaterThanOrEqual(style.marginTop - 1);
    expect(style.textDecoration).toBe("underline");
    expect(style.textAlign).toBe("center");
  });

  test("lets the page restyle the link with the selectors a theme uses", async ({ walletsLab }) => {
    await walletsLab.addPageStyle(
      ".shopify-payment-button__more-options { font-size: 20px; text-decoration: none; margin-top: 4px; }",
    );

    const style = await walletsLab.morePaymentOptionsStyle();

    expect(style.fontSize).toBe(20);
    expect(style.textDecoration).toBe("none");
    expect(style.marginTop).toBe(4);
  });

  test("sizes the link from more-payment-options-link, as the merchant docs say", async ({
    walletsLab,
  }) => {
    await walletsLab.addPageStyle("more-payment-options-link { font-size: 10px; }");

    const style = await walletsLab.morePaymentOptionsStyle();

    expect(style.fontSize).toBe(10);
    expect(style.marginTop).toBe(10);
  });
});
