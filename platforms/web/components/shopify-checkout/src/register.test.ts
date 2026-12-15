import { describe, expect, it, vi } from "vitest";

import "./register";
import { ShopifyCheckout } from "./shopify-checkout";

describe("ShopifyCheckout.register", () => {
  it("applies an early property through a subclass setter that uses its own private field", () => {
    class BrandedCheckout extends ShopifyCheckout {
      readonly #applied: string[] = [];
      get applied(): readonly string[] {
        return this.#applied;
      }
      override get src(): string {
        return super.src;
      }
      override set src(value: string | undefined) {
        this.#applied.push(String(value));
        super.src = value;
      }
    }
    const url = "https://example.myshopify.com/checkouts/cn/subclass";
    const early = document.createElement("early-branded-checkout") as unknown as {
      src: string;
    };
    early.src = url;
    document.body.append(early as unknown as HTMLElement);

    BrandedCheckout.register("early-branded-checkout");

    const element = early as unknown as BrandedCheckout;
    expect(element).toBeInstanceOf(BrandedCheckout);
    expect(element.applied).toEqual([url]);
    expect(element.getAttribute("src")).toBe(url);
    element.remove();
  });

  it("applies properties a page set before the element was defined", () => {
    // Set while the tag is still unknown, so they land on the element itself.
    const early = document.createElement("early-checkout") as unknown as Record<string, unknown>;
    early.src = "https://example.myshopify.com/checkouts/cn/early";
    early.target = "popup";
    early.logLevel = "debug";
    early.telemetry = false;
    document.body.append(early as unknown as HTMLElement);

    ShopifyCheckout.register("early-checkout");

    const element = early as unknown as ShopifyCheckout;
    expect(element).toBeInstanceOf(ShopifyCheckout);
    expect(element.src).toBe("https://example.myshopify.com/checkouts/cn/early");
    expect(element.getAttribute("src")).toBe("https://example.myshopify.com/checkouts/cn/early");
    expect(element.target).toBe("popup");
    expect(element.logLevel).toBe("debug");
    expect(element.telemetry).toBe(false);
    for (const name of ["src", "target", "logLevel", "telemetry"])
      expect(Object.hasOwn(early, name)).toBe(false);
    element.remove();
  });

  it("registers the class itself as <shopify-checkout> from the component entry", () => {
    expect(customElements.get("shopify-checkout")).toBe(ShopifyCheckout);
    expect(document.createElement("shopify-checkout")).toBeInstanceOf(ShopifyCheckout);
  });

  it("returns the existing class when the name is already registered by it", () => {
    expect(ShopifyCheckout.register()).toBe(ShopifyCheckout);
  });

  it("defines a subclass for a custom tag name, once", () => {
    const Custom = ShopifyCheckout.register("custom-checkout");

    expect(Custom).not.toBe(ShopifyCheckout);
    expect(Custom.prototype).toBeInstanceOf(ShopifyCheckout);
    expect(customElements.get("custom-checkout")).toBe(Custom);
    const element = document.createElement("custom-checkout");
    expect(element).toBeInstanceOf(ShopifyCheckout);
    expect(typeof (element as ShopifyCheckout).open).toBe("function");
    expect(ShopifyCheckout.register("custom-checkout")).toBe(Custom);
  });

  it("registers subclasses under their own names", () => {
    class BrandedCheckout extends ShopifyCheckout {}

    const Branded = BrandedCheckout.register("branded-checkout");

    expect(Branded.prototype).toBeInstanceOf(BrandedCheckout);
    expect(document.createElement("branded-checkout")).toBeInstanceOf(BrandedCheckout);
    expect(BrandedCheckout.register("branded-checkout")).toBe(Branded);
  });

  it("throws when another element already uses the name", () => {
    customElements.define("foreign-checkout", class extends HTMLElement {});

    expect(() => ShopifyCheckout.register("foreign-checkout")).toThrow(
      "Cannot register <foreign-checkout>: another element already uses that name.",
    );
  });

  it("defines the element in the given registry", () => {
    const define = vi.fn();
    const registry = { get: () => undefined, define } as unknown as CustomElementRegistry;

    expect(ShopifyCheckout.register(undefined, registry)).toBe(ShopifyCheckout);
    expect(define).toHaveBeenCalledWith("shopify-checkout", ShopifyCheckout);
  });
});
