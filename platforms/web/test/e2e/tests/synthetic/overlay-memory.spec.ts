import type { Page } from "@playwright/test";
import { checkoutSrc, expect, test } from "../../support";

test.use({ checkoutStub: "blank" });

// Stand-ins for checkout windows, since the browser keeps a real popup after it closes. Once the
// element is done with one, only the page's weak reference to it remains.
function standInWindows() {
  window.checkoutWindows = [];
  window.open = () => {
    const checkoutWindow = {
      closed: false,
      close() {
        checkoutWindow.closed = true;
      },
      focus() {},
      postMessage() {},
    };
    window.checkoutWindows.push(new WeakRef(checkoutWindow));
    return checkoutWindow as unknown as WindowProxy;
  };
}

// Each cycle opened one stand-in, which the element closed. Once collected, none remains.
async function expectLetGo(page: Page, cycles: number) {
  const closed = await page.evaluate(() =>
    window.checkoutWindows.map((checkoutWindow) => checkoutWindow.deref()?.closed ?? true),
  );
  expect(closed).toEqual(Array.from({ length: cycles }, () => true));
  await page.requestGC();
  const kept = await page.evaluate(
    () => window.checkoutWindows.filter((checkoutWindow) => checkoutWindow.deref()).length,
  );
  expect(kept).toBe(0);
}

test("lets go of the checkouts it has closed while the element stays on the page", async ({
  host,
  page,
}) => {
  await page.addInitScript(standInWindows);
  await host.goto();
  await host.configure({
    src: checkoutSrc({ host_origin: new URL(page.url()).origin }),
    target: "popup",
  });

  for (let cycle = 0; cycle < 8; cycle += 1) {
    await host.open();
    await expect(host.overlay).toBeVisible();
    await host.close();
    await expect(host.overlay).toBeHidden();
  }
  await expectLetGo(page, 8);
});

test("lets go of the checkouts <shopify-universal-checkout> has closed", async ({
  universalHost,
  page,
}) => {
  await page.addInitScript(standInWindows);
  await universalHost.prepareCheckout();

  for (let cycle = 0; cycle < 8; cycle += 1) {
    await universalHost.component.evaluate((checkout: HTMLElement & { open(): void }) =>
      checkout.open(),
    );
    await expect(universalHost.overlay).toBeVisible();
    await universalHost.close();
    await expect(universalHost.overlay).toBeHidden();
  }
  await expectLetGo(page, 8);
});

test("lets go of the checkouts <shop-pay> has closed", async ({ page }) => {
  await page.addInitScript(standInWindows);
  await page.goto("/cdn");
  await page.evaluate(async () => {
    const registrationUrl = "/dist/shop-pay.js";
    await import(registrationUrl);
    const shopPay = document.createElement("shop-pay");
    shopPay.setAttribute("target", "popup");
    shopPay.setAttribute("telemetry", "false");
    shopPay.setAttribute("src", "https://shop.example.com/checkouts/uc/example?key=example");
    document.body.append(shopPay);
  });
  const shopPay = page.locator("shop-pay");
  const overlay = shopPay.locator("dialog");

  for (let cycle = 0; cycle < 8; cycle += 1) {
    await shopPay.evaluate((checkout: HTMLElement & { open(): void }) => checkout.open());
    await expect(overlay).toBeVisible();
    await shopPay.evaluate((checkout: HTMLElement & { close(): void }) => checkout.close());
    await expect(overlay).toBeHidden();
  }
  await expectLetGo(page, 8);
});
