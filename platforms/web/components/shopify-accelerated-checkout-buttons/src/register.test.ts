import { describe, expect, it, vi } from "vitest";

import "./register";
import { ShopifyAcceleratedCheckoutButtons } from "./shopify-accelerated-checkout-buttons";

const tagName = "shopify-accelerated-checkout-buttons";

describe("ShopifyAcceleratedCheckoutButtons.register", () => {
  it("registers the class itself from the component entry", () => {
    expect(customElements.get(tagName)).toBe(ShopifyAcceleratedCheckoutButtons);
    expect(document.createElement(tagName)).toBeInstanceOf(ShopifyAcceleratedCheckoutButtons);
  });

  it("returns the existing class when the name is already registered by it", () => {
    expect(ShopifyAcceleratedCheckoutButtons.register()).toBe(ShopifyAcceleratedCheckoutButtons);
  });

  it("defines a subclass for a custom tag name, once", () => {
    const Custom = ShopifyAcceleratedCheckoutButtons.register("custom-wallet-buttons");

    expect(Custom).not.toBe(ShopifyAcceleratedCheckoutButtons);
    expect(Custom.prototype).toBeInstanceOf(ShopifyAcceleratedCheckoutButtons);
    expect(customElements.get("custom-wallet-buttons")).toBe(Custom);
    const element = document.createElement("custom-wallet-buttons");
    expect(element).toBeInstanceOf(ShopifyAcceleratedCheckoutButtons);
    expect(typeof (element as ShopifyAcceleratedCheckoutButtons).configure).toBe("function");
    expect(ShopifyAcceleratedCheckoutButtons.register("custom-wallet-buttons")).toBe(Custom);
  });

  it("registers subclasses under their own names", () => {
    class BrandedButtons extends ShopifyAcceleratedCheckoutButtons {}

    const Branded = BrandedButtons.register("branded-wallet-buttons");

    expect(Branded.prototype).toBeInstanceOf(BrandedButtons);
    expect(document.createElement("branded-wallet-buttons")).toBeInstanceOf(BrandedButtons);
    expect(BrandedButtons.register("branded-wallet-buttons")).toBe(Branded);
  });

  it("throws when another element already uses the name", () => {
    customElements.define("foreign-wallet-buttons", class extends HTMLElement {});

    expect(() => ShopifyAcceleratedCheckoutButtons.register("foreign-wallet-buttons")).toThrow(
      "Cannot register <foreign-wallet-buttons>: another element already uses that name.",
    );
  });

  it("defines the element in the given registry", () => {
    const define = vi.fn();
    const registry = { get: () => undefined, define } as unknown as CustomElementRegistry;

    expect(ShopifyAcceleratedCheckoutButtons.register(undefined, registry)).toBe(
      ShopifyAcceleratedCheckoutButtons,
    );
    expect(define).toHaveBeenCalledWith(tagName, ShopifyAcceleratedCheckoutButtons);
  });
});
