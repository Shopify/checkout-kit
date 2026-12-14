import { checkoutId, expect, orderId, startedCheckout, test } from "../../support";

// Opening, closing and reopening <shopify-checkout>, the events the page gets after a reopen,
// and opening again after a failure.
test.describe("closing checkout with the browser's own controls", () => {
  test("pressing Escape dismisses the overlay, closes checkout, and dispatches close", async ({
    host,
    page,
  }) => {
    const popup = await host.startCheckout();
    await popup.waitForReadyResponse();
    await popup.start();
    await expect.poll(() => host.eventTypes()).toEqual(["start"]);
    await expect(host.overlay).toBeVisible();

    await page.keyboard.press("Escape");

    await expect.poll(() => popup.isClosed()).toBe(true);
    await expect(host.overlay).not.toBeVisible();
    await expect.poll(() => host.eventTypes()).toEqual(["start", "close"]);
  });

  test("dispatches close when the host regains focus after the buyer closes the checkout window", async ({
    host,
  }) => {
    const popup = await host.startCheckout();
    await popup.waitForReadyResponse();
    await popup.start();
    await expect.poll(() => host.eventTypes()).toEqual(["start"]);

    await popup.close();
    // The element only notices a closed window when the host window regains focus.
    await host.focus();

    await expect(host.overlay).not.toBeVisible();
    await expect.poll(() => host.eventTypes()).toEqual(["start", "close"]);
  });
});

test.describe("opening checkout again", () => {
  test("opens a new checkout window when the buyer buys again after closing checkout", async ({
    host,
    context,
  }) => {
    const firstPopup = await host.startCheckout();
    await firstPopup.waitForReadyResponse();
    await firstPopup.start();
    await host.overlayCloseButton.click();
    await expect.poll(() => firstPopup.isClosed()).toBe(true);
    await expect.poll(() => host.eventTypes()).toEqual(["start", "close"]);

    const popup = await host.openPopup();

    await expect(host.overlay).toBeVisible();
    await popup.waitForReadyResponse();
    await popup.start();
    await expect.poll(() => host.eventTypes()).toEqual(["start", "close", "start"]);
    expect(await host.checkout()).toEqual(startedCheckout);
    expect(context.pages()).toEqual([host.page, popup.page]);
  });

  test("replaces the open checkout window, without an error, when open() is called again", async ({
    host,
    context,
  }) => {
    const firstPopup = await host.startCheckout();
    await firstPopup.waitForReadyResponse();
    await firstPopup.start();
    await expect.poll(() => host.eventTypes()).toEqual(["start"]);

    const popup = await host.openPopupFromCode();

    await expect.poll(() => firstPopup.isClosed()).toBe(true);
    expect(context.pages()).toEqual([host.page, popup.page]);
    await expect(host.overlay).toBeVisible();
    await popup.waitForReadyResponse();
    await popup.start();
    await expect.poll(() => host.eventTypes()).toEqual(["start", "close", "start"]);
    expect(await host.error()).toBeUndefined();
    expect(await host.checkout()).toEqual(startedCheckout);
  });
});

// Each list of events is compared whole, so an event that arrives twice, or one left over from
// the first checkout window, fails the test.
test.describe("events after opening checkout again", () => {
  const changedLineItems = { checkout: { lineItems: [{ id: "li_1", quantity: 2 }] } };

  test("dispatches start and update once for each checkout window", async ({ host }) => {
    const firstPopup = await host.startCheckout();
    await firstPopup.waitForReadyResponse();
    await firstPopup.start();
    await firstPopup.lineItemsChange();
    await expect.poll(() => host.eventTypes()).toEqual(["start", "update"]);
    await host.overlayCloseButton.click();
    await expect.poll(() => firstPopup.isClosed()).toBe(true);
    await expect.poll(() => host.eventTypes()).toEqual(["start", "update", "close"]);

    const popup = await host.openPopup();

    expect(await host.checkout()).toBeUndefined();
    await popup.waitForReadyResponse();
    await popup.start();
    await popup.lineItemsChange();
    await expect
      .poll(() => host.eventTypes())
      .toEqual(["start", "update", "close", "start", "update"]);
    await host.close();
    await expect.poll(() => popup.isClosed()).toBe(true);
    await expect
      .poll(() => host.receivedEvents())
      .toMatchObject([
        { type: "start", detail: { checkout: startedCheckout } },
        { type: "update", detail: changedLineItems },
        { type: "close" },
        { type: "start", detail: { checkout: startedCheckout } },
        { type: "update", detail: changedLineItems },
        { type: "close" },
      ]);
  });

  test("dispatches complete once when checkout completes after the buyer closed it once", async ({
    host,
  }) => {
    const firstPopup = await host.startCheckout();
    await firstPopup.waitForReadyResponse();
    await firstPopup.start();
    await host.overlayCloseButton.click();
    await expect.poll(() => firstPopup.isClosed()).toBe(true);
    await expect.poll(() => host.eventTypes()).toEqual(["start", "close"]);

    const popup = await host.openPopup();
    await popup.waitForReadyResponse();
    await popup.start();
    await popup.complete();

    await expect.poll(() => host.eventTypes()).toEqual(["start", "close", "start", "complete"]);
    await host.close();
    await expect.poll(() => popup.isClosed()).toBe(true);
    await expect
      .poll(() => host.receivedEvents())
      .toMatchObject([
        { type: "start" },
        { type: "close" },
        { type: "start", detail: { checkout: startedCheckout } },
        {
          type: "complete",
          detail: { checkout: { id: checkoutId, status: "completed", order: { id: orderId } } },
        },
        { type: "close" },
      ]);
  });

  test("dispatches error once when a checkout error ends checkout after the buyer closed it once", async ({
    host,
  }) => {
    const firstPopup = await host.startCheckout();
    await firstPopup.waitForReadyResponse();
    await firstPopup.start();
    await host.overlayCloseButton.click();
    await expect.poll(() => firstPopup.isClosed()).toBe(true);
    await expect.poll(() => host.eventTypes()).toEqual(["start", "close"]);

    const popup = await host.openPopup();
    await popup.waitForReadyResponse();
    await popup.start();
    await popup.error();

    await expect.poll(() => popup.isClosed()).toBe(true);
    await expect(host.overlay).not.toBeVisible();
    const error = { code: "invalid_cart", message: "The cart is no longer valid." };
    await expect
      .poll(() => host.receivedEvents())
      .toMatchObject([
        { type: "start" },
        { type: "close" },
        { type: "start", detail: { checkout: startedCheckout } },
        { type: "error", detail: { error } },
        { type: "close" },
      ]);
    expect(await host.error()).toEqual(error);
  });
});

test.describe("a blocked checkout window", () => {
  test("dispatches blocked and opens checkout from the overlay's retry button without dispatching close", async ({
    host,
    page,
    context,
  }) => {
    // Make the first window.open() return null, as a popup blocker does.
    await page.addInitScript(() => {
      const open = window.open.bind(window);
      let blocked = false;
      window.open = (...args: Parameters<typeof window.open>) => {
        if (blocked) return open(...args);
        blocked = true;
        return null;
      };
    });
    await host.prepareCheckout();

    await host.clickBuy();

    await expect
      .poll(() => host.receivedEvents())
      .toEqual([{ type: "blocked", detail: { code: "popup_blocked" } }]);
    await expect(host.overlayRetryButton).toBeVisible();
    expect(context.pages()).toHaveLength(1);

    const popup = await host.retryFromOverlay();

    await expect(host.overlay).toBeVisible();
    await expect(host.overlayRetryButton).not.toBeVisible();
    await popup.waitForReadyResponse();
    await popup.start();
    await expect.poll(() => host.eventTypes()).toEqual(["blocked", "start"]);
    expect(await host.checkout()).toEqual(startedCheckout);
  });
});

test.describe("opening checkout after a failure", () => {
  test("opens checkout once a bad checkout URL is replaced", async ({ host, context }) => {
    await host.goto();
    await host.configure({ src: "not-a-url" });
    await host.clickBuy();
    await expect
      .poll(() => host.receivedEvents())
      .toEqual([
        {
          type: "error",
          detail: { error: { code: "sdk_error", message: "Checkout URL is invalid." } },
        },
      ]);
    expect(context.pages()).toHaveLength(1);

    await host.configure({ src: host.checkoutSrc(), target: "popup" });
    const popup = await host.openPopup();

    await expect(host.overlay).toBeVisible();
    await popup.waitForReadyResponse();
    await popup.start();
    await expect.poll(() => host.eventTypes()).toEqual(["error", "start"]);
    expect(await host.error()).toBeUndefined();
    expect(await host.checkout()).toEqual(startedCheckout);
  });

  test("opens checkout again after a checkout error closed it", async ({ host }) => {
    const failedPopup = await host.startCheckout();
    await failedPopup.waitForReadyResponse();
    await failedPopup.error();
    await expect.poll(() => host.eventTypes()).toEqual(["error", "close"]);
    await expect.poll(() => failedPopup.isClosed()).toBe(true);

    const popup = await host.openPopup();

    await expect(host.overlay).toBeVisible();
    await popup.waitForReadyResponse();
    await popup.start();
    await expect.poll(() => host.eventTypes()).toEqual(["error", "close", "start"]);
    expect(await host.error()).toBeUndefined();
    expect(await host.checkout()).toEqual(startedCheckout);
  });
});
