import { expect, test } from "../../support/accelerated-checkout-buttons";

test.describe("Wallets lab", () => {
  test("previews the invalid attributes the lab sets", async ({ walletsLab }) => {
    await walletsLab.gotoReady();

    await walletsLab.setInvalidAttributes.click();

    await expect.poll(async () => (await walletsLab.error())?.code).toBe("configuration_invalid");
    await expect(walletsLab.configurationPreview).toHaveText(
      [
        'wallets.setAttribute("layout", "diagonal");',
        'wallets.setAttribute("wallet-count", "abc");',
        'wallets.setAttribute("language", " EN");',
      ].join("\n"),
    );
  });

  test("renders the wallets in the page's document, where a wallet provider can find them", async ({
    walletsLab,
  }) => {
    await walletsLab.gotoReady();

    expect(await walletsLab.documentFindsWallet(), "document.querySelector finds the wallet").toBe(
      true,
    );
  });
});
