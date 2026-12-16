import { readFileSync } from "node:fs";
import type { CDPSession, Locator, Page } from "@playwright/test";

import { expect, test } from "../../support";

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Point {
  x: number;
  y: number;
}

interface PhonePage {
  name: string;
  width?: number;
  zoom?: number;
  /** The zoom of a slot in a closed shadow root that the element is slotted into. */
  slotZoom?: number;
  /** The browser has no `Element.currentCSSZoom`, as Safari doesn't. */
  withoutCurrentCSSZoom?: boolean;
}

// The host page as a phone loads a store's page: at the device's width, with the element and the
// Buy button below the fold, at the same depth at each zoom. A store's cart that was 1,572 px wide
// showed the overlay off the screen.
function phoneHostPage({ width, zoom = 1, slotZoom }: PhonePage): string {
  const wide = width ? `<div style="inline-size: ${width}px; block-size: 1px"></div>` : "";
  const closedRoot = slotZoom
    ? `<div><template shadowrootmode="closed"><div style="zoom: ${slotZoom}"><slot></slot></div></template>`
    : "";
  return readFileSync(new URL("../../fixtures/host.html", import.meta.url), "utf8")
    .replace("<shopify-checkout", `${closedRoot}<shopify-checkout`)
    .replace("</shopify-checkout>", `</shopify-checkout>${closedRoot && "</div>"}`)
    .replace(
      "<head>",
      '<head>\n<meta name="viewport" content="width=device-width, initial-scale=1" />',
    )
    .replace(
      "<body>",
      `<body style="margin: 0 0 100px; zoom: ${zoom}">${wide}<div style="block-size: ${2500 / zoom}px"></div>`,
    );
}

/** The part of the page the buyer sees, in the coordinates of fixed boxes. */
function screenBox(page: Page): Promise<Box> {
  return page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) throw new Error("The browser reports no visual viewport.");
    const { offsetLeft, offsetTop, width, height } = viewport;
    return {
      left: offsetLeft,
      top: offsetTop,
      right: offsetLeft + width,
      bottom: offsetTop + height,
    };
  });
}

/** Where the part of the page the buyer sees is on the page. */
function screenOnPage(page: Page): Promise<{ left: number; top: number }> {
  return page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) throw new Error("The browser reports no visual viewport.");
    return { left: viewport.pageLeft, top: viewport.pageTop };
  });
}

async function boxOf(locator: Locator): Promise<Box> {
  return locator.evaluate((element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return { left, top, right, bottom };
  });
}

const within = (inner: Box, outer: Box) =>
  inner.left >= outer.left &&
  inner.top >= outer.top &&
  inner.right <= outer.right &&
  inner.bottom <= outer.bottom;

// Chromium lays out a box in 1/64 px, so a box that takes a zoomed screen's lengths can miss its
// edges by that much.
async function expectToCoverScreen(page: Page, locator: Locator): Promise<void> {
  const edges = ["left", "top", "right", "bottom"] as const;
  await expect
    .poll(async () => {
      const [box, screen] = await Promise.all([boxOf(locator), screenBox(page)]);
      return Math.max(...edges.map((edge) => Math.abs(box[edge] - screen[edge])));
    })
    .toBeLessThan(0.05);
}

// Playwright's tap() aims in the area that fixed boxes fill, so on a screen that the buyer has
// scrolled within a larger area it misses. A buyer's finger lands where the target is on screen.
async function touch(cdp: CDPSession, page: Page, target: Locator): Promise<void> {
  const [box, screen] = await Promise.all([boxOf(target), screenBox(page)]);
  const point = {
    x: (box.left + box.right) / 2 - screen.left,
    y: (box.top + box.bottom) / 2 - screen.top,
  };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/** A swipe that holds still before it lifts, so the page doesn't fling on after it. */
async function swipe(cdp: CDPSession, page: Page, from: Point, to: Point): Promise<void> {
  const moveTo = (point: Point) =>
    cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let step = 1; step <= 30; step += 1) {
    await moveTo({
      x: from.x + ((to.x - from.x) * step) / 30,
      y: from.y + ((to.y - from.y) * step) / 30,
    });
  }
  for (let hold = 0; hold < 5; hold += 1) {
    await moveTo(to);
    await page.waitForTimeout(30);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/** The buyer swipes up until the Buy button is on screen. */
async function scrollToBuy(cdp: CDPSession, page: Page, buy: Locator): Promise<void> {
  for (let swipes = 0; swipes < 6; swipes += 1) {
    if (within(await boxOf(buy), await screenBox(page))) return;
    await swipe(cdp, page, { x: 200, y: 700 }, { x: 200, y: 100 });
  }
  expect(within(await boxOf(buy), await screenBox(page))).toBe(true);
}

// Chromium as Safari is: without Element.currentCSSZoom.
async function removeCurrentCSSZoom(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Reflect.deleteProperty(Element.prototype, "currentCSSZoom");
  });
}

// The first window.open() returns null, as a popup blocker's does.
async function blockFirstPopup(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const open = window.open.bind(window);
    let blocked = false;
    window.open = (...args: Parameters<typeof window.open>) => {
      if (blocked) return open(...args);
      blocked = true;
      return null;
    };
  });
}

for (const width of [390, 432]) {
  test.describe(`the blocked overlay on a ${width} px phone`, () => {
    test.use({
      viewport: { width, height: 794 },
      deviceScaleFactor: 2.5,
      isMobile: true,
      hasTouch: true,
    });

    for (const phonePage of [
      { name: "a page that fits the screen" },
      { name: "a page wider than the screen", width: 1572 },
      { name: "a page that CSS zoom scales to 125%", zoom: 1.25 },
      { name: "a page wider than the screen that CSS zoom scales to 80%", width: 1572, zoom: 0.8 },
      {
        name: "a page that slots the element into a closed shadow root that CSS zoom scales to 125%",
        slotZoom: 1.25,
      },
      {
        name: "a page that CSS zoom scales to 125%, in a browser without currentCSSZoom",
        zoom: 1.25,
        withoutCurrentCSSZoom: true,
      },
      {
        name: "a page that slots the element into a closed shadow root that CSS zoom scales to 125%, in a browser without currentCSSZoom",
        slotZoom: 1.25,
        withoutCurrentCSSZoom: true,
      },
      {
        name: "a page wider than the screen that slots the element into a closed shadow root that CSS zoom scales to 125%, in a browser without currentCSSZoom",
        width: 1572,
        slotZoom: 1.25,
        withoutCurrentCSSZoom: true,
      },
    ]) {
      test(`covers the screen with Open checkout and Close on it, on ${phonePage.name}`, async ({
        host,
        page: browserPage,
      }) => {
        await browserPage.route("/", (route) =>
          route.fulfill({ body: phoneHostPage(phonePage), contentType: "text/html" }),
        );
        if (phonePage.withoutCurrentCSSZoom) await removeCurrentCSSZoom(browserPage);
        await blockFirstPopup(browserPage);
        await host.prepareCheckout();
        expect(await browserPage.evaluate(() => "currentCSSZoom" in Element.prototype)).toBe(
          !phonePage.withoutCurrentCSSZoom,
        );
        const cdp = await browserPage.context().newCDPSession(browserPage);
        await scrollToBuy(cdp, browserPage, host.buyButton);
        const screen = await screenBox(browserPage);
        const onPage = await screenOnPage(browserPage);

        await touch(cdp, browserPage, host.buyButton);

        await expect(host.overlayRetryButton).toBeVisible();
        expect(await host.eventTypes()).toEqual(["blocked"]);
        // Opening it didn't move the page under the buyer.
        expect(await screenBox(browserPage)).toEqual(screen);
        expect(await screenOnPage(browserPage)).toEqual(onPage);
        await expectToCoverScreen(browserPage, host.overlayScrim);
        expect(within(await boxOf(host.overlayRetryButton), screen)).toBe(true);
        expect(within(await boxOf(host.overlayCloseButton), screen)).toBe(true);

        // The buyer zooms in and moves the screen with the overlay up.
        await cdp.send("Input.synthesizePinchGesture", { x: 200, y: 400, scaleFactor: 1.6 });
        await expectToCoverScreen(browserPage, host.overlayScrim);
        await swipe(cdp, browserPage, { x: 100, y: 300 }, { x: 220, y: 420 });
        await expectToCoverScreen(browserPage, host.overlayScrim);
        const zoomedIn = await screenBox(browserPage);
        expect(zoomedIn).not.toEqual(screen);
        expect(within(await boxOf(host.overlayRetryButton), zoomedIn)).toBe(true);
        expect(within(await boxOf(host.overlayCloseButton), zoomedIn)).toBe(true);

        const popup = browserPage.waitForEvent("popup");
        await touch(cdp, browserPage, host.overlayRetryButton);
        await popup;
        await expect(host.overlayRetryButton).toBeHidden();
        await expect(host.overlay).toBeVisible();
        await expectToCoverScreen(browserPage, host.overlayScrim);
        expect(within(await boxOf(host.overlayCloseButton), await screenBox(browserPage))).toBe(
          true,
        );

        await touch(cdp, browserPage, host.overlayCloseButton);
        await expect(host.overlay).toBeHidden();
        await expect.poll(() => host.eventTypes()).toEqual(["blocked", "close"]);
      });
    }
  });
}

test("the blocked overlay of an element that the page moves into a frame covers the frame", async ({
  host,
  page,
}) => {
  await blockFirstPopup(page);
  await host.prepareCheckout();
  await page.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position: absolute; inset: 40px auto auto 20px; width: 300px; height: 400px";
    document.body.append(frame);
    frame.contentDocument?.body.append(document.getElementById("checkout") ?? "");
  });
  const checkout = page.frameLocator("iframe").locator("shopify-checkout");

  await checkout.evaluate((element: HTMLElementTagNameMap["shopify-checkout"]) => element.open());

  await expect(checkout.getByRole("button", { name: "Open checkout" })).toBeVisible();
  expect(await boxOf(checkout.locator("#overlay-background"))).toEqual({
    left: 0,
    top: 0,
    right: 300,
    bottom: 400,
  });
  await checkout.getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => host.eventTypes()).toEqual(["blocked", "close"]);
});
