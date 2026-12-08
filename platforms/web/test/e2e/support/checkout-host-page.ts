import { expect, type Locator, type Page } from "@playwright/test";
import type { ShopifyCheckoutEventMap } from "@shopify/checkout-kit";

import { checkoutSrc } from "./checkout-fixture";
import { ShopifyCheckoutPopup } from "./shopify-checkout-popup";

// Resolve the element type through the published tag-name typing, as consumers
// do with document.createElement("shopify-checkout"). Locator.evaluate infers
// the element type from the callback parameter, so no casts are needed. If the
// package stops shipping its HTMLElementTagNameMap entry, the e2e typecheck
// fails here.
type CheckoutElement = HTMLElementTagNameMap["shopify-checkout"];
import type { CheckoutEventRecord, ConfigureOptions, KitLog } from "./types";

const KIT_LOG_PREFIX = "<shopify-checkout>:";

export class CheckoutHostPage {
  readonly component: Locator;
  readonly overlay: Locator;
  readonly overlayFocusButton: Locator;
  readonly overlayCloseButton: Locator;
  readonly overlayRetryButton: Locator;
  readonly overlayScrim: Locator;
  readonly buyButton: Locator;
  /** Everything the element has written to the console since the page object was created. */
  readonly logs: KitLog[] = [];

  constructor(readonly page: Page) {
    this.component = page.locator("shopify-checkout");
    this.overlay = this.component.locator("#overlay");
    this.overlayFocusButton = this.component.getByRole("button", { name: "checkout window" });
    this.overlayCloseButton = this.component.getByRole("button", { name: "Close", exact: true });
    this.overlayRetryButton = this.component.getByRole("button", { name: "Open checkout" });
    this.overlayScrim = this.component.locator("#overlay-background");
    this.buyButton = page.getByRole("button", { name: "Buy", exact: true });
    page.on("console", (message) => {
      const text = message.text();
      if (text.startsWith(KIT_LOG_PREFIX)) this.logs.push({ type: message.type(), text });
    });
  }

  async goto() {
    await this.page.goto("/");
    await this.page.evaluate(() => customElements.whenDefined("shopify-checkout"));
  }

  async configure(options: ConfigureOptions) {
    await this.component.evaluate(
      (checkout: CheckoutElement, { src, target, logLevel, appearance, allowedOrigins }) => {
        if (src !== undefined) checkout.src = src;
        if (target !== undefined) checkout.target = target;
        if (logLevel !== undefined) checkout.logLevel = logLevel;
        if (appearance !== undefined) checkout.appearance = appearance;
        if (allowedOrigins !== undefined) checkout.allowedOrigins = allowedOrigins;
      },
      options,
    );
  }

  /** Removes the host page's `target` attribute so the element uses its default. */
  async useDefaultTarget() {
    await this.component.evaluate((checkout: CheckoutElement) => {
      checkout.target = undefined;
    });
  }

  async target() {
    return this.component.evaluate((checkout: CheckoutElement) => checkout.target);
  }

  async outerWidth() {
    return this.page.evaluate(() => window.outerWidth);
  }

  async overlayScrimColor() {
    return this.overlayScrim.evaluate((scrim) => getComputedStyle(scrim).backgroundColor);
  }

  /** The element's console messages of one type, such as `warning` or `error`. */
  kitLogs(type: string): string[] {
    return this.logs.filter((log) => log.type === type).map(({ text }) => text);
  }

  async close() {
    await this.component.evaluate((checkout: CheckoutElement) => checkout.close());
  }

  /** Calls `open()` from app code, which works while the overlay makes the page inert. */
  async open() {
    await this.component.evaluate((checkout: CheckoutElement) => checkout.open());
  }

  async focus() {
    await this.page.bringToFront();
    // bringToFront() fires no focus event in headless Chromium.
    await this.page.evaluate(() => window.dispatchEvent(new FocusEvent("focus")));
  }

  async clickBuy() {
    await this.buyButton.click();
  }

  async openPopup(): Promise<ShopifyCheckoutPopup> {
    const [popup] = await Promise.all([this.page.waitForEvent("popup"), this.clickBuy()]);
    return new ShopifyCheckoutPopup(popup);
  }

  async openPopupFromCode(): Promise<ShopifyCheckoutPopup> {
    const [popup] = await Promise.all([this.page.waitForEvent("popup"), this.open()]);
    return new ShopifyCheckoutPopup(popup);
  }

  async retryFromOverlay(): Promise<ShopifyCheckoutPopup> {
    const [popup] = await Promise.all([
      this.page.waitForEvent("popup"),
      this.overlayRetryButton.click(),
    ]);
    return new ShopifyCheckoutPopup(popup);
  }

  /** Loads the host page and points the element at the synthetic checkout. */
  async prepareCheckout(options: ConfigureOptions = {}) {
    await this.goto();
    await this.configure({ src: this.checkoutSrc(), target: "popup", ...options });
  }

  /** The synthetic checkout URL, which tells the checkout where to post its messages. */
  checkoutSrc(): string {
    return checkoutSrc({ host_origin: new URL(this.page.url()).origin });
  }

  async startCheckout(options: ConfigureOptions = {}): Promise<ShopifyCheckoutPopup> {
    await this.prepareCheckout(options);
    return this.openPopup();
  }

  async hasShadowWrapper(): Promise<boolean> {
    return this.component.evaluate((element) =>
      Boolean(element.shadowRoot?.querySelector("#shopify-element-wrapper")),
    );
  }

  async receivedEvents(): Promise<CheckoutEventRecord[]> {
    return this.page.evaluate(() => window.checkoutEvents);
  }

  async eventTypes(): Promise<CheckoutEventRecord["type"][]> {
    return (await this.receivedEvents()).map(({ type }) => type);
  }

  eventDetail<K extends keyof ShopifyCheckoutEventMap>(
    type: K,
  ): Promise<ShopifyCheckoutEventMap[K]["detail"] | null | undefined>;
  async eventDetail(type: keyof ShopifyCheckoutEventMap) {
    const events = await this.receivedEvents();
    return events.find((record) => record.type === type)?.detail;
  }

  async checkout() {
    return this.component.evaluate((checkout: CheckoutElement) => checkout.checkout);
  }

  async error() {
    return this.component.evaluate((checkout: CheckoutElement) => checkout.error);
  }

  async expectEvent(type: CheckoutEventRecord["type"]) {
    await expect.poll(() => this.eventTypes()).toContain(type);
  }
}
