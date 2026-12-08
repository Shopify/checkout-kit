import { checkoutSrc, expect, test } from "../../support";

// Each target must open checkout in a new window, never the host page, and
// complete the handshake there. The window's name and width show how the
// browser opened it: only the popup target sizes the window, and headless
// Chromium shows no other difference between a popup and a tab.
test.describe("checkout target", () => {
  test("popup opens checkout in a sized popup window", async ({ host }) => {
    const popup = await host.startCheckout({ target: "popup" });

    const { name, outerWidth } = await popup.traits();
    expect(name).toBe("");
    expect(outerWidth).toBeLessThanOrEqual(600);
    expect(outerWidth).toBeLessThan(await host.outerWidth());
    await expect(host.overlay).toBeVisible();
    await popup.waitForReadyResponse();
  });

  for (const { target, name } of [
    // `auto` is not a window.open keyword, so it names the window.
    { target: "auto", name: "auto" },
    { target: "_blank", name: "" },
    { target: "checkout-window", name: "checkout-window" },
  ]) {
    test(`${target} opens checkout in a new tab`, async ({ host }) => {
      const popup = await host.startCheckout({ target });

      expect(await popup.traits()).toEqual({ name, outerWidth: await host.outerWidth() });
      await expect(host.overlay).toBeVisible();
      await popup.waitForReadyResponse();
    });
  }

  test("defaults to auto when no target is set", async ({ host, page }) => {
    await host.goto();
    await host.useDefaultTarget();
    await host.configure({ src: checkoutSrc({ host_origin: new URL(page.url()).origin }) });
    expect(await host.target()).toBe("auto");

    const popup = await host.openPopup();

    expect(await popup.traits()).toEqual({ name: "auto", outerWidth: await host.outerWidth() });
    await popup.waitForReadyResponse();
  });

  // The kit matches these keywords exactly, so these cases use their lowercase form.
  for (const target of ["_self", "_parent", "_top"]) {
    test(`${target} falls back to auto with a warning and leaves the host page in place`, async ({
      host,
      page,
    }) => {
      const hostUrl = (await host.goto(), page.url());

      const popup = await host.startCheckout({ target, logLevel: "warn" });

      expect(popup.page).not.toBe(page);
      expect(page.url()).toBe(hostUrl);
      expect(await popup.traits()).toEqual({ name: "auto", outerWidth: await host.outerWidth() });
      await expect
        .poll(() => host.kitLogs("warning"))
        .toEqual([
          `<shopify-checkout>: target="${target}" would navigate the current page; falling back to "auto"`,
        ]);
      await expect(host.overlay).toBeVisible();
      await popup.waitForReadyResponse();
    });
  }
});
