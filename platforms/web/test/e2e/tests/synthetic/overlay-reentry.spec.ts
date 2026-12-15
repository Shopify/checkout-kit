import type { Page } from "@playwright/test";

import { checkoutSrc, expect, test, type CheckoutHostPage } from "../../support";

test.use({ checkoutStub: "blank" });

type CheckoutElement = HTMLElementTagNameMap["shopify-checkout"];

/**
 * Showing and closing the overlay moves focus, which runs the page's focus listeners before Kit's
 * call returns. These run them in the browser, which decides when focus moves and when the
 * overlay's close event arrives. Stand-in windows show which checkouts are still open.
 */
async function prepare(host: CheckoutHostPage, page: Page) {
  await page.addInitScript(() => {
    window.checkoutWindowStandIns = [];
    window.open = () => {
      const checkoutWindow = {
        closed: false,
        close() {
          checkoutWindow.closed = true;
        },
        focus() {},
        postMessage() {},
      };
      window.checkoutWindowStandIns.push(checkoutWindow);
      return checkoutWindow as unknown as WindowProxy;
    };
  });
  await host.goto();
  await host.configure({
    src: checkoutSrc({ host_origin: new URL(page.url()).origin }),
    target: "popup",
  });
}

const openWindows = (page: Page) =>
  page.evaluate(() =>
    window.checkoutWindowStandIns.map((checkoutWindow) => !checkoutWindow.closed),
  );

test("keeps the checkout that a page opens as the overlay takes focus", async ({ host, page }) => {
  await prepare(host, page);
  await host.component.evaluate((checkout: CheckoutElement) => {
    checkout.addEventListener("focusin", () => checkout.open(), { once: true });
  });

  await host.clickBuy();

  await expect(host.overlay).toBeVisible();
  expect(await openWindows(page)).toEqual([false, true]);
  await page.keyboard.press("Escape");
  await expect(host.overlay).toBeHidden();
  await expect.poll(() => openWindows(page)).toEqual([false, false]);
  expect(await host.eventTypes()).toEqual(["close", "close"]);
});

test("opens once for a page that opens checkout whenever the overlay takes focus", async ({
  host,
  page,
}) => {
  await prepare(host, page);
  await host.component.evaluate((checkout: CheckoutElement) => {
    checkout.addEventListener("focusin", () => checkout.open());
  });

  await host.clickBuy();

  await expect(host.overlay).toBeVisible();
  expect(await openWindows(page)).toEqual([false, true]);
  expect(await host.eventTypes()).toEqual(["close"]);
  await page.keyboard.press("Escape");
  await expect(host.overlay).toBeHidden();
  await expect.poll(() => openWindows(page)).toEqual([false, false]);
  expect(await host.eventTypes()).toEqual(["close", "close"]);
});

test("comes down when a page closes its checkout as it takes focus", async ({ host, page }) => {
  await prepare(host, page);
  await host.component.evaluate((checkout: CheckoutElement) => {
    checkout.addEventListener("focusin", () => checkout.close(), { once: true });
  });

  await host.clickBuy();

  await expect(host.overlay).toBeHidden();
  expect(await openWindows(page)).toEqual([false]);
  expect(await host.eventTypes()).toEqual(["close"]);
  // The next checkout shows as usual.
  await host.clickBuy();
  await expect(host.overlay).toBeVisible();
  await host.overlayCloseButton.click();
  await expect(host.overlay).toBeHidden();
  await expect.poll(() => openWindows(page)).toEqual([false, false]);
});

test("keeps the checkout that a page opens as the overlay gives focus back", async ({
  host,
  page,
}) => {
  await prepare(host, page);
  await host.clickBuy();
  await expect(host.overlay).toBeVisible();
  // Closing the overlay gives focus back to the Buy button.
  await host.component.evaluate((checkout: CheckoutElement) => {
    document.addEventListener("focusin", () => checkout.open(), { once: true });
  });

  await host.close();

  await expect(host.overlay).toBeVisible();
  expect(await openWindows(page)).toEqual([false, true]);
  expect(await host.eventTypes()).toEqual(["close"]);
  // The first overlay's close event arrives after the second is up, and leaves it be.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)));
  await expect(host.overlay).toBeVisible();
  expect(await openWindows(page)).toEqual([false, true]);
  await page.keyboard.press("Escape");
  await expect(host.overlay).toBeHidden();
  await expect.poll(() => openWindows(page)).toEqual([false, false]);
});

test("keeps the checkout that a page opens as the overlay starts to come down", async ({
  host,
  page,
}) => {
  await prepare(host, page);
  await host.clickBuy();
  await expect(host.overlay).toBeVisible();
  await host.component.evaluate((checkout: CheckoutElement) => {
    const overlay = checkout.shadowRoot?.querySelector("#overlay");
    const reopen = (event: Event) => {
      if ((event as ToggleEvent).newState !== "closed") return;
      overlay?.removeEventListener("beforetoggle", reopen);
      checkout.open();
    };
    overlay?.addEventListener("beforetoggle", reopen);
  });

  await host.close();

  await expect(host.overlay).toBeVisible();
  expect(await openWindows(page)).toEqual([false, true]);
  expect(await host.eventTypes()).toEqual(["close"]);
  await host.overlayCloseButton.click();
  await expect(host.overlay).toBeHidden();
  await expect.poll(() => openWindows(page)).toEqual([false, false]);
});

test("comes down with one warning for a page that hides it whenever it shows", async ({
  host,
  page,
}) => {
  await prepare(host, page);
  await host.configure({ logLevel: "warn" });
  // The overlay takes focus as it shows and gives it back to the Buy button as it comes down.
  await host.component.evaluate((checkout: CheckoutElement) => {
    document.addEventListener("focusin", (event) => {
      checkout.style.display = event.target === checkout ? "none" : "";
    });
  });

  await host.clickBuy();

  await expect(host.overlay).toBeHidden();
  await expect
    .poll(() => host.kitLogs("warning"))
    .toEqual(["<shopify-checkout>: overlay came down unsettled after 5 rounds"]);
  expect(await openWindows(page)).toEqual([true]);
});
