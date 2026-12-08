import type { Page } from "@playwright/test";

import type { CheckoutWindowTraits, WindowOpenStatus } from "./types";

export class ShopifyCheckoutPopup {
  constructor(readonly page: Page) {}

  async waitForReadyResponse() {
    await this.page.waitForFunction(() => Boolean(window.syntheticCheckout));
    await this.page.evaluate(() => window.syntheticCheckout.readyResponse);
  }

  /** Waits until the synthetic checkout has loaded and sent `ec.ready`. */
  async waitForLoad() {
    await this.page.waitForFunction(() => Boolean(window.syntheticCheckout));
  }

  /**
   * Navigates the checkout window to the same checkout on another origin, as a
   * redirect inside checkout would. The window keeps its opener, so the kit
   * still sees it as the checkout window; only the messages' origin changes.
   */
  async moveToOrigin(origin: string) {
    const current = new URL(this.page.url());
    const next = new URL(`${current.pathname}${current.search}`, origin).href;
    await Promise.all([
      this.page.waitForURL(next),
      this.page.evaluate((url) => {
        location.href = url;
      }, next),
    ]);
    await this.waitForLoad();
  }

  async traits(): Promise<CheckoutWindowTraits> {
    return this.page.evaluate(() => ({
      name: window.name,
      outerWidth: window.outerWidth,
    }));
  }

  async start() {
    await this.page.evaluate(() => window.syntheticCheckout.start());
  }

  async complete() {
    await this.page.evaluate(() => window.syntheticCheckout.complete());
  }

  async lineItemsChange() {
    await this.page.evaluate(() => window.syntheticCheckout.lineItemsChange());
  }

  async totalsChange() {
    await this.page.evaluate(() => window.syntheticCheckout.totalsChange());
  }

  async fulfillmentChange() {
    await this.page.evaluate(() => window.syntheticCheckout.fulfillmentChange());
  }

  async messagesChange() {
    await this.page.evaluate(() => window.syntheticCheckout.messagesChange());
  }

  /** Sends `ec.window.open_request` and resolves with the host's `ucp.status`. */
  async openRequest(url: string): Promise<WindowOpenStatus> {
    return this.page.evaluate(
      (requestedUrl) => window.syntheticCheckout.openRequest(requestedUrl),
      url,
    );
  }

  async malformedStart() {
    await this.page.evaluate(() => window.syntheticCheckout.malformedStart());
  }

  async error() {
    await this.page.evaluate(() => window.syntheticCheckout.error());
  }

  /** Closes the checkout window, as the buyer does with the browser's own controls. */
  async close() {
    await this.page.close();
  }

  isClosed(): boolean {
    return this.page.isClosed();
  }
}
