import type { Page } from "@playwright/test";

import { checkoutSrc, expect, test, type CheckoutHostPage } from "../../support";

test.use({ checkoutStub: "blank" });

/**
 * Counts the page's calls to the checkout window's `focus()`. Playwright treats every page as
 * focused, so which window is in front can't be observed; whether Kit asks for it can.
 *
 * Kit keeps the Proxy as its window, which no longer equals a message's `source`, so only the
 * blank checkout stub, which sends none, can use it.
 */
async function countPopupFocus(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const open = window.open.bind(window);
    window.popupFocusCalls = 0;
    window.open = (...args: Parameters<typeof window.open>) => {
      const popup = open(...args);
      if (!popup) return popup;
      return new Proxy(popup, {
        get(target, property) {
          if (property === "focus") {
            return () => {
              window.popupFocusCalls += 1;
              target.focus();
            };
          }
          const value: unknown = Reflect.get(target, property);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    };
  });
  return () => page.evaluate(() => window.popupFocusCalls);
}

async function prepareCheckout(host: CheckoutHostPage) {
  await host.goto();
  await host.configure({
    src: checkoutSrc({ host_origin: new URL(host.page.url()).origin }),
    target: "popup",
  });
}

test.describe("a click on the overlay behind the checkout window", () => {
  test("brings the window back to the front, wherever on the page it lands", async ({
    host,
    page,
  }) => {
    const focusCalls = await countPopupFocus(page);
    const popup = await host.startCheckout();
    await expect(host.overlay).toBeVisible();

    await page.mouse.click(5, 5);
    await host.component
      .getByText("Continue your purchase in the")
      .click({ position: { x: 2, y: 2 } });

    await expect.poll(focusCalls).toBe(2);
    expect(popup.isClosed()).toBe(false);
  });

  test("leaves the overlay's own controls to act for themselves", async ({ host, page }) => {
    const focusCalls = await countPopupFocus(page);
    const popup = await host.startCheckout();

    await host.overlayFocusButton.click();
    await expect.poll(focusCalls).toBe(1);

    await host.overlayCloseButton.click();
    await expect.poll(() => popup.isClosed()).toBe(true);
    expect(await focusCalls()).toBe(1);
  });

  test("leaves what a page slots into the overlay to the page, while the scrim around it refocuses", async ({
    host,
    page,
  }) => {
    const focusCalls = await countPopupFocus(page);
    await prepareCheckout(host);
    await host.component.evaluate((checkout) => {
      const overlay = document.createElement("div");
      overlay.slot = "overlay";
      overlay.innerHTML = `<p>Finish in the Shop Pay window.</p>
        <div contenteditable="true" aria-label="Note">Note</div>
        <a href="#help">Help</a>`;
      checkout.append(overlay);
    });
    await host.openPopup();

    await page.getByText("Finish in the Shop Pay window.").dblclick({ position: { x: 4, y: 4 } });
    expect(await page.evaluate(() => document.getSelection()?.toString().trim())).toBe("Finish");
    await page.getByLabel("Note").click();
    await expect(page.getByLabel("Note")).toBeFocused();
    await page.getByRole("link", { name: "Help" }).click();
    await expect(page).toHaveURL(/#help$/);
    expect(await focusCalls()).toBe(0);

    await page.mouse.click(5, 5);
    await expect.poll(focusCalls).toBe(1);
  });

  for (const { text, stopsPress } of [
    { text: "the page's slotted text", stopsPress: false },
    { text: "slotted text that stops its press", stopsPress: true },
  ]) {
    test(`leaves a drag from ${text} onto the scrim to the text`, async ({ host, page }) => {
      const focusCalls = await countPopupFocus(page);
      await prepareCheckout(host);
      await host.component.evaluate((checkout, stopPress) => {
        const overlay = document.createElement("p");
        overlay.slot = "overlay";
        overlay.textContent = "Finish in the Shop Pay window.";
        if (stopPress) overlay.addEventListener("pointerdown", (event) => event.stopPropagation());
        checkout.append(overlay);
      }, stopsPress);
      await host.openPopup();
      // Note the drag's click, which the browser sends to where it started and ended in common.
      await host.overlay.evaluate((overlay) => {
        overlay.addEventListener("click", () => (overlay.dataset.clicked = ""), { once: true });
      });

      const box = await page.getByText("Finish in the Shop Pay window.").boundingBox();
      if (!box) throw new Error("the slotted text isn't on screen");
      const middle = box.y + box.height / 2;
      await page.mouse.move(box.x + box.width - 2, middle);
      await page.mouse.down();
      await page.mouse.move(box.x + 2, middle, { steps: 5 });
      await page.mouse.move(5, 5, { steps: 5 });
      await page.mouse.up();

      await expect(host.overlay).toHaveAttribute("data-clicked", "");
      expect(await focusCalls()).toBe(0);

      await page.mouse.click(5, 5);
      await expect.poll(focusCalls).toBe(1);
    });
  }

  test("leaves slotted content made in a same-origin frame to the page", async ({ host, page }) => {
    const focusCalls = await countPopupFocus(page);
    await prepareCheckout(host);
    const sameRealm = await host.component.evaluate((checkout) => {
      const frame = document.createElement("iframe");
      document.body.append(frame);
      const made = frame.contentDocument;
      if (!made) throw new Error("the frame has no document");
      const editor = made.createElement("div");
      editor.slot = "overlay";
      editor.contentEditable = "true";
      editor.setAttribute("aria-label", "Note");
      editor.textContent = "Note";
      checkout.append(editor);
      return editor instanceof Node;
    });
    // Moved into the page's document, it keeps its frame's prototypes.
    expect(sameRealm).toBe(false);
    await host.openPopup();

    await page.getByLabel("Note").click();
    await expect(page.getByLabel("Note")).toBeFocused();
    expect(await focusCalls()).toBe(0);

    await page.mouse.click(5, 5);
    await expect.poll(focusCalls).toBe(1);
  });

  test("does nothing once the buyer closed the window", async ({ host, page }) => {
    const focusCalls = await countPopupFocus(page);
    const popup = await host.startCheckout();

    // Note the click reaching the overlay, which goes once Kit sees the window closed.
    await host.overlay.evaluate((overlay) => {
      overlay.addEventListener("click", () => (overlay.dataset.clicked = ""), { once: true });
    });

    await popup.page.close();
    await page.mouse.click(5, 5);

    await expect(host.overlay).toHaveAttribute("data-clicked", "");
    expect(await focusCalls()).toBe(0);
  });

  test("opens no window from a blocked overlay's scrim, only from its retry", async ({
    host,
    page,
    context,
  }) => {
    // Block the first window.open(), as a popup blocker does, so a retry would open one.
    await page.addInitScript(() => {
      const open = window.open.bind(window);
      let blocked = false;
      window.open = (...args: Parameters<typeof window.open>) => {
        if (blocked) return open(...args);
        blocked = true;
        return null;
      };
    });
    await prepareCheckout(host);
    await host.clickBuy();
    await expect(host.overlay).toHaveAttribute("data-state", "blocked");

    await page.mouse.click(5, 5);

    await expect(host.overlay).toHaveAttribute("data-state", "blocked");
    expect(context.pages()).toHaveLength(1);
  });
});
