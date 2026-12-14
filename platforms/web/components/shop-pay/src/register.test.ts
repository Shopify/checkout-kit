import { describe, expect, it, vi } from "vitest";

import "./register";
import { ShopPay } from "./shop-pay";

describe("ShopPay.register", () => {
  it("applies properties a page set before the element was defined", () => {
    // Set while the tag is still unknown, so they land on the element itself.
    const early = document.createElement("early-shop-pay") as unknown as Record<string, unknown>;
    early.src = "https://example.myshopify.com/checkouts/cn/early";
    early.button = true;
    early.target = "popup";
    early.logLevel = "debug";
    early.telemetry = false;
    document.body.append(early as unknown as HTMLElement);

    ShopPay.register("early-shop-pay");

    const element = early as unknown as ShopPay;
    expect(element).toBeInstanceOf(ShopPay);
    expect(element.src).toBe("https://example.myshopify.com/checkouts/cn/early");
    expect(element.getAttribute("src")).toBe("https://example.myshopify.com/checkouts/cn/early");
    expect(element.button).toBe(true);
    expect(element.target).toBe("popup");
    expect(element.logLevel).toBe("debug");
    expect(element.telemetry).toBe(false);
    for (const name of ["src", "button", "target", "logLevel", "telemetry"])
      expect(Object.hasOwn(early, name)).toBe(false);
    element.remove();
  });

  it("registers the class itself as <shop-pay> from the component entry", () => {
    expect(customElements.get("shop-pay")).toBe(ShopPay);
    expect(document.createElement("shop-pay")).toBeInstanceOf(ShopPay);
  });

  it("returns the existing class when the name is already registered by it", () => {
    expect(ShopPay.register()).toBe(ShopPay);
  });

  it("defines a subclass for a custom tag name, once", () => {
    const Custom = ShopPay.register("custom-shop-pay");

    expect(Custom).not.toBe(ShopPay);
    expect(Custom.prototype).toBeInstanceOf(ShopPay);
    expect(customElements.get("custom-shop-pay")).toBe(Custom);
    const element = document.createElement("custom-shop-pay");
    expect(element).toBeInstanceOf(ShopPay);
    expect(typeof (element as ShopPay).open).toBe("function");
    expect(ShopPay.register("custom-shop-pay")).toBe(Custom);
  });

  it("registers subclasses under their own names", () => {
    class BrandedCheckout extends ShopPay {}

    const Branded = BrandedCheckout.register("branded-shop-pay");

    expect(Branded.prototype).toBeInstanceOf(BrandedCheckout);
    expect(document.createElement("branded-shop-pay")).toBeInstanceOf(BrandedCheckout);
    expect(BrandedCheckout.register("branded-shop-pay")).toBe(Branded);
  });

  it("throws when another element already uses the name", () => {
    customElements.define("foreign-shop-pay", class extends HTMLElement {});

    expect(() => ShopPay.register("foreign-shop-pay")).toThrow(
      "Cannot register <foreign-shop-pay>: another element already uses that name.",
    );
  });

  it("defines the element in the given registry", () => {
    const define = vi.fn();
    const registry = { get: () => undefined, define } as unknown as CustomElementRegistry;

    expect(ShopPay.register(undefined, registry)).toBe(ShopPay);
    expect(define).toHaveBeenCalledWith("shop-pay", ShopPay);
  });
});
