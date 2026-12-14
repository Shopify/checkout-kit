import { describe, expect, it, vi } from "vitest";

import "./register";
import { ShopifyUniversalCheckout } from "./shopify-universal-checkout";

describe("ShopifyUniversalCheckout.register", () => {
  it("applies properties a page set before the element was defined", () => {
    // Set while the tag is still unknown, so they land on the element itself.
    const early = document.createElement("early-universal-checkout") as unknown as Record<
      string,
      unknown
    >;
    early.src = "https://example.myshopify.com/checkouts/cn/early";
    early.target = "popup";
    early.logLevel = "debug";
    early.telemetry = false;
    document.body.append(early as unknown as HTMLElement);

    ShopifyUniversalCheckout.register("early-universal-checkout");

    const element = early as unknown as ShopifyUniversalCheckout;
    expect(element).toBeInstanceOf(ShopifyUniversalCheckout);
    expect(element.src).toBe("https://example.myshopify.com/checkouts/cn/early");
    expect(element.getAttribute("src")).toBe("https://example.myshopify.com/checkouts/cn/early");
    expect(element.target).toBe("popup");
    expect(element.logLevel).toBe("debug");
    expect(element.telemetry).toBe(false);
    for (const name of ["src", "target", "logLevel", "telemetry"])
      expect(Object.hasOwn(early, name)).toBe(false);
    element.remove();
  });

  it("registers the class itself as <shopify-universal-checkout> from the component entry", () => {
    expect(customElements.get("shopify-universal-checkout")).toBe(ShopifyUniversalCheckout);
    expect(document.createElement("shopify-universal-checkout")).toBeInstanceOf(
      ShopifyUniversalCheckout,
    );
  });

  it("returns the existing class when the name is already registered by it", () => {
    expect(ShopifyUniversalCheckout.register()).toBe(ShopifyUniversalCheckout);
  });

  it("defines a subclass for a custom tag name, once", () => {
    const Custom = ShopifyUniversalCheckout.register("custom-universal-checkout");

    expect(Custom).not.toBe(ShopifyUniversalCheckout);
    expect(Custom.prototype).toBeInstanceOf(ShopifyUniversalCheckout);
    expect(customElements.get("custom-universal-checkout")).toBe(Custom);
    const element = document.createElement("custom-universal-checkout");
    expect(element).toBeInstanceOf(ShopifyUniversalCheckout);
    expect(typeof (element as ShopifyUniversalCheckout).open).toBe("function");
    expect(ShopifyUniversalCheckout.register("custom-universal-checkout")).toBe(Custom);
  });

  it("registers subclasses under their own names", () => {
    class BrandedCheckout extends ShopifyUniversalCheckout {}

    const Branded = BrandedCheckout.register("branded-universal-checkout");

    expect(Branded.prototype).toBeInstanceOf(BrandedCheckout);
    expect(document.createElement("branded-universal-checkout")).toBeInstanceOf(BrandedCheckout);
    expect(BrandedCheckout.register("branded-universal-checkout")).toBe(Branded);
  });

  it("throws when another element already uses the name", () => {
    customElements.define("foreign-universal-checkout", class extends HTMLElement {});

    expect(() => ShopifyUniversalCheckout.register("foreign-universal-checkout")).toThrow(
      "Cannot register <foreign-universal-checkout>: another element already uses that name.",
    );
  });

  it("defines the element in the given registry", () => {
    const define = vi.fn();
    const registry = { get: () => undefined, define } as unknown as CustomElementRegistry;

    expect(ShopifyUniversalCheckout.register(undefined, registry)).toBe(ShopifyUniversalCheckout);
    expect(define).toHaveBeenCalledWith("shopify-universal-checkout", ShopifyUniversalCheckout);
  });
});
