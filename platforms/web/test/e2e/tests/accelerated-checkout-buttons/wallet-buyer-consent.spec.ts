import { expect, test } from "../../support/accelerated-checkout-buttons";

test.describe("Buyer consent notice", () => {
  test("shows the consent notice under Buy now wallets while a selling plan is selected", async ({
    walletsLab,
  }) => {
    await walletsLab.goto();
    await expect(walletsLab.wallets.first()).toBeVisible();
    await expect(walletsLab.notice).toHaveCount(0);

    await walletsLab.sellingPlan.check();

    await expect(walletsLab.notice).toBeVisible();
    await expect(walletsLab.notice).toContainText("I agree to the cancellation policy");
    const link = walletsLab.noticeLinks;
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("href", /^https:\/\//);

    // Below every wallet, not stacked over them.
    const wallets = await walletsLab.wallets.all();
    const lowestWallet = Math.max(
      ...(await Promise.all(
        wallets.map(async (wallet) => {
          const box = await wallet.boundingBox();
          return box ? box.y + box.height : 0;
        }),
      )),
    );
    const noticeBox = await walletsLab.notice.boundingBox();
    expect(noticeBox?.y).toBeGreaterThanOrEqual(lowestWallet);

    await walletsLab.sellingPlan.uncheck();
    await expect(walletsLab.notice).toHaveCount(0);
  });

  test("lets the page restyle the notice and its link through their parts", async ({
    walletsLab,
  }) => {
    await walletsLab.goto();
    await walletsLab.sellingPlan.check();
    await expect(walletsLab.notice).toBeVisible();

    await walletsLab.addPageStyle(`
    shopify-accelerated-checkout-buttons::part(buyer-consent) { color: rgb(1, 2, 3); }
    shopify-accelerated-checkout-buttons::part(buyer-consent-link) { color: rgb(4, 5, 6); }
  `);

    await expect(walletsLab.notice).toHaveCSS("color", "rgb(1, 2, 3)");
    await expect(walletsLab.noticeLinks).toHaveCSS("color", "rgb(4, 5, 6)");
  });

  test("follows the cart's selling plan through cartUpdated() without a rebuild", async ({
    walletsLab,
  }) => {
    await walletsLab.goto();
    await walletsLab.cartFlow.check();
    await expect(walletsLab.wallets.first()).toBeVisible();
    const firstWallet = await walletsLab.wallets.first().elementHandle();

    // The cart gains a subscription; the notice waits for the merchant's cartUpdated().
    await walletsLab.sellingPlan.check();
    await expect(walletsLab.notice).toHaveCount(0);
    await walletsLab.notifyCart.click();
    await expect(walletsLab.notice).toBeVisible();

    await walletsLab.sellingPlan.uncheck();
    await walletsLab.notifyCart.click();
    await expect(walletsLab.notice).toHaveCount(0);

    // The same wallet element throughout: the cart updates applied in place.
    expect(await firstWallet?.evaluate((wallet) => wallet.isConnected)).toBe(true);
  });

  test("shows no wallets for a selling plan when the consent copy is missing", async ({
    walletsLab,
  }) => {
    await walletsLab.goto();
    await walletsLab.sellingPlan.check();
    // A new adapter scenario sets the buttons up again, now with the plan selected.
    await walletsLab.scenario.selectOption("consent-missing");

    await expect.poll(async () => (await walletsLab.availability()).state).toBe("unavailable");
    await expect(walletsLab.wallets).toHaveCount(0);
    await expect(walletsLab.notice).toHaveCount(0);
  });

  test("disables the wallets when a plan selected in place has no consent copy", async ({
    walletsLab,
  }) => {
    await walletsLab.goto();
    await walletsLab.scenario.selectOption("consent-missing");
    const wallets = walletsLab.wallets;
    await expect(wallets.first()).toBeEnabled();
    // The loops below check every wallet, so there must be some.
    expect(await wallets.count()).toBeGreaterThan(0);

    await walletsLab.sellingPlan.check();
    for (const wallet of await wallets.all()) await expect(wallet).toBeDisabled();
    await expect(walletsLab.notice).toHaveCount(0);

    await walletsLab.sellingPlan.uncheck();
    for (const wallet of await wallets.all()) await expect(wallet).toBeEnabled();
  });

  test("shows the policy in a dialog over the page, and returns focus when it closes", async ({
    walletsLab,
  }) => {
    await walletsLab.stubSubscriptionPolicy("<p>Cancel any time from your account.</p>");
    await walletsLab.goto();
    await walletsLab.sellingPlan.check();
    const link = walletsLab.noticeLinks;
    await expect(link).toBeVisible();
    const url = walletsLab.page.url();

    await link.click();

    const dialog = walletsLab.dialog;
    await expect(dialog).toBeVisible();
    await expect(walletsLab.dialogHeading).toHaveText("cancellation policy");
    await expect(dialog).toContainText("Cancel any time from your account.");
    // A modal dialog: the page stays where it was, behind it.
    expect(await walletsLab.isDialogModal()).toBe(true);
    expect(walletsLab.page.url()).toBe(url);

    await walletsLab.page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(link).toBeFocused();
  });

  test("holds the page still while the dialog is open, keeping another script's scroll lock", async ({
    walletsLab,
  }) => {
    await walletsLab.stubSubscriptionPolicy("<p>Policy</p>");
    await walletsLab.goto();
    await walletsLab.sellingPlan.check();
    // A cart drawer's lock on one axis, set before the dialog opens.
    await walletsLab.lockPageScrollY();

    await walletsLab.noticeLinks.click();
    await expect(walletsLab.dialog).toBeVisible();
    expect(await walletsLab.pageOverflow()).toEqual(["hidden", "hidden"]);

    await walletsLab.page.keyboard.press("Escape");
    await expect(walletsLab.dialog).toHaveCount(0);
    // The drawer's lock stays; the dialog's own lock on the other axis goes.
    expect(await walletsLab.pageInlineOverflow()).toEqual(["", "hidden"]);
  });

  test("releases the page when the element is removed with the dialog open", async ({
    walletsLab,
  }) => {
    await walletsLab.stubSubscriptionPolicy(null);
    await walletsLab.goto();
    await walletsLab.sellingPlan.check();
    await walletsLab.noticeLinks.click();
    await expect(walletsLab.dialog).toBeVisible();

    await walletsLab.removeElement();

    expect((await walletsLab.pageOverflow())[1]).not.toBe("hidden");
  });

  test.describe("Managed Markets", () => {
    test("shows the notice in every case and frames its pages in the dialog", async ({
      walletsLab,
    }) => {
      await walletsLab.stubMerchantOfRecordPages(
        "<!doctype html><h1>Merchant of record privacy policy</h1>",
      );
      await walletsLab.goto();
      await walletsLab.scenario.selectOption("managed-markets");

      await expect(walletsLab.notice).toBeVisible();
      await expect(walletsLab.notice).toContainText("purchase from the merchant of record");
      const links = walletsLab.noticeLinks;
      await expect(links).toHaveText(["Terms and Conditions", "Privacy Policy"]);

      await links.nth(1).click();

      const dialog = walletsLab.dialog;
      await expect(walletsLab.dialogHeading).toHaveText("Privacy Policy");
      const frame = walletsLab.dialogFrame;
      await expect(frame).toBeVisible();
      await expect(frame).toHaveAttribute("src", "https://merchant-of-record.example.com/privacy");
      await expect(walletsLab.dialogPage.locator("h1")).toHaveText(
        "Merchant of record privacy policy",
      );

      await walletsLab.page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(links.nth(1)).toBeFocused();
    });

    test("shows it in place of the subscription notice", async ({ walletsLab }) => {
      await walletsLab.goto();
      await walletsLab.sellingPlan.check();
      await walletsLab.scenario.selectOption("managed-markets");

      await expect(walletsLab.notice).toHaveCount(1);
      await expect(walletsLab.notice).toContainText("merchant of record");
      await expect(walletsLab.notice).not.toContainText("cancellation policy");
    });

    test("shows no wallets when the notice can't be read", async ({ walletsLab }) => {
      await walletsLab.goto();
      await walletsLab.scenario.selectOption("managed-markets-unreadable");

      await expect.poll(async () => (await walletsLab.availability()).state).toBe("unavailable");
      await expect(walletsLab.wallets).toHaveCount(0);
      await expect(walletsLab.notice).toHaveCount(0);
    });
  });
});
