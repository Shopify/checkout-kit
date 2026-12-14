import { afterEach, describe, expect, it, vi } from "vitest";

import type { WalletAdapter } from "./wallets-adapter";
import { setWalletAdapterFactoryForTesting } from "./wallets-adapter.test-helpers";
import "./register";

import type { ShopifyAcceleratedCheckoutButtons } from "./index";
import {
  ShopifyAcceleratedCheckoutErrorEvent,
  ShopifyAcceleratedCheckoutRenderEvent,
} from "./wallets-events";
import type {
  AcceleratedCheckoutBuyNowConfiguration,
  AcceleratedCheckoutCartConfiguration,
  AcceleratedCheckoutCartRequestHandler,
  AcceleratedCheckoutConfiguration,
} from "./shopify-accelerated-checkout-buttons.types";

const tagName = "shopify-accelerated-checkout-buttons";

function createElement(): ShopifyAcceleratedCheckoutButtons {
  return document.createElement(tagName);
}

function acceptsConfiguration(
  configuration: AcceleratedCheckoutConfiguration,
): AcceleratedCheckoutConfiguration {
  return configuration;
}

describe("accelerated checkout buttons element", () => {
  afterEach(() => {
    setWalletAdapterFactoryForTesting();
  });

  it("renders an accessible wallet mount without runtime behavior", () => {
    const root = createElement().shadowRoot?.querySelector(".wallets");

    expect(root?.getAttribute("role")).toBe("group");
    expect(root?.getAttribute("aria-label")).toBe("Accelerated checkout");
    expect(root?.children).toHaveLength(0);
  });

  it("creates a fresh adapter for every element", () => {
    const adapters: WalletAdapter[] = [];
    const factory = vi.fn((): WalletAdapter => {
      const adapter: WalletAdapter = {
        start: vi.fn().mockResolvedValue({ status: "unavailable", reason: "no_wallet" }),
        stop: vi.fn(),
      };
      adapters.push(adapter);
      return adapter;
    });
    setWalletAdapterFactoryForTesting(factory);

    createElement();
    createElement();

    expect(factory).toHaveBeenCalledTimes(2);
    expect(adapters[0]).not.toBe(adapters[1]);
  });

  it("builds composed, non-bubbling render and error events", () => {
    const renderEvent = new ShopifyAcceleratedCheckoutRenderEvent({
      availability: { state: "ready", wallets: ["apple_pay"], failed: [] },
    });
    const errorEvent = new ShopifyAcceleratedCheckoutErrorEvent({
      error: { code: "sdk_error" },
    });

    expect(renderEvent).toBeInstanceOf(CustomEvent);
    expect(renderEvent.type).toBe("render");
    expect(renderEvent.bubbles).toBe(false);
    expect(renderEvent.composed).toBe(true);
    expect(renderEvent.detail).toEqual({
      availability: { state: "ready", wallets: ["apple_pay"], failed: [] },
    });

    expect(errorEvent).toBeInstanceOf(CustomEvent);
    expect(errorEvent.type).toBe("error");
    expect(errorEvent.bubbles).toBe(false);
    expect(errorEvent.composed).toBe(true);
    expect(errorEvent.detail).toEqual({
      error: { code: "sdk_error" },
    });
  });

  it("preserves standard listeners and removes typed wallet listeners", () => {
    const element = createElement();
    const click = vi.fn((event: MouseEvent) => event.type);
    const custom = vi.fn((event: Event) => event.type);
    const render = vi.fn(
      (event: ShopifyAcceleratedCheckoutRenderEvent) => event.detail.availability.state,
    );

    element.addEventListener("click", click);
    element.click();
    element.removeEventListener("click", click);
    element.click();

    element.addEventListener("merchant:custom", custom);
    element.dispatchEvent(new CustomEvent("merchant:custom"));
    element.removeEventListener("merchant:custom", custom);
    element.dispatchEvent(new CustomEvent("merchant:custom"));

    element.addEventListener("render", render);
    element.dispatchEvent(
      new ShopifyAcceleratedCheckoutRenderEvent({
        availability: { state: "ready", wallets: ["apple_pay"], failed: [] },
      }),
    );
    element.removeEventListener("render", render);
    element.dispatchEvent(
      new ShopifyAcceleratedCheckoutRenderEvent({
        availability: { state: "unavailable", reason: "no_wallet" },
      }),
    );

    expect(click).toHaveBeenCalledOnce();
    expect(custom).toHaveBeenCalledOnce();
    expect(render).toHaveBeenCalledOnce();
  });

  it("keeps scalar attributes and properties equivalent", () => {
    const element = createElement();

    element.setAttribute("store-domain", "example.myshopify.com");
    element.setAttribute("country", "CA");
    element.setAttribute("language", "FR");

    expect(element.storeDomain).toBe("example.myshopify.com");
    expect(element.country).toBe("CA");
    expect(element.language).toBe("FR");

    element.variantId = "gid://shopify/ProductVariant/1";
    element.sellingPlanId = "gid://shopify/SellingPlan/2";
    element.layout = "vertical";

    expect(element.getAttribute("variant-id")).toBe("gid://shopify/ProductVariant/1");
    expect(element.getAttribute("selling-plan-id")).toBe("gid://shopify/SellingPlan/2");
    expect(element.getAttribute("layout")).toBe("vertical");

    element.setAttribute("layout", "diagonal");
    expect(element.layout).toBe("horizontal");
  });

  it("clears nullable properties instead of reflecting the string null", () => {
    const element = createElement();

    element.configure({
      storeDomain: "example.myshopify.com",
      sellingPlanId: "gid://shopify/SellingPlan/2",
    });
    element.configure({ storeDomain: null, sellingPlanId: null });
    element.configure({ cartId: "existing-cart-reference" });
    element.configure({ cartId: null });

    expect(element.storeDomain).toBe("");
    expect(element.sellingPlanId).toBe("");
    expect(element.cartId).toBe("");
    expect(element.outerHTML).not.toContain("null");
  });

  it("keeps customerAccessToken out of markup and never reads it back", () => {
    const element = createElement();

    element.configure({ customerAccessToken: "secret-value" });
    expect(element.customerAccessToken).toBeUndefined();
    expect(Object.hasOwn(element, "customerAccessToken")).toBe(false);
    expect(element.attributes).toHaveLength(0);
    expect(element.outerHTML).not.toContain("secret-value");

    element.customerAccessToken = "secret-value";
    expect(element.customerAccessToken).toBeUndefined();
  });

  it.each([
    ["cartId", "cart-id"],
    ["storefrontAccessToken", "storefront-access-token"],
  ] as const)("reflects %s to the %s attribute and reads it back", (field, attribute) => {
    const element = createElement();

    element.configure({ [field]: "fixture-value" });
    expect(element.getAttribute(attribute)).toBe("fixture-value");
    expect(element[field]).toBe("fixture-value");

    element.setAttribute(attribute, "from-markup");
    expect(element[field]).toBe("from-markup");

    element[field] = null;
    expect(element.hasAttribute(attribute)).toBe(false);
    expect(element[field]).toBe("");

    element.setAttribute(attribute, " padded");
    expect(element[field]).toBe("");
  });

  it("upgrades properties that would otherwise shadow class accessors", () => {
    const element = createElement();
    const onCartRequest: AcceleratedCheckoutCartRequestHandler = vi
      .fn()
      .mockResolvedValue({ cartId: "created-cart-reference" });
    Object.defineProperties(element, {
      language: { configurable: true, value: "EN", writable: true },
      cartId: { configurable: true, value: "existing-cart-reference", writable: true },
      storefrontAccessToken: { configurable: true, value: "storefront-token", writable: true },
      customerAccessToken: { configurable: true, value: "customer-token", writable: true },
      walletCount: { configurable: true, value: 2, writable: true },
      onCartRequest: { configurable: true, value: onCartRequest, writable: true },
    });
    document.body.append(element);

    expect(element.language).toBe("EN");
    expect(element.cartId).toBe("existing-cart-reference");
    expect(Object.hasOwn(element, "cartId")).toBe(false);
    expect(element.storefrontAccessToken).toBe("storefront-token");
    // The customer token is write-only; the lifecycle tests check it reaches the bootstrap.
    expect(element.customerAccessToken).toBeUndefined();
    expect(Object.hasOwn(element, "storefrontAccessToken")).toBe(false);
    expect(Object.hasOwn(element, "customerAccessToken")).toBe(false);
    expect(element.walletCount).toBe(2);
    expect(element.onCartRequest).toBe(onCartRequest);
    expect(Object.hasOwn(element, "walletCount")).toBe(false);
    expect(Object.hasOwn(element, "onCartRequest")).toBe(false);

    element.remove();
  });

  it("reflects a valid walletCount and reads undefined, for every wallet, otherwise", () => {
    const element = createElement();

    element.walletCount = 3;
    expect(element.walletCount).toBe(3);
    expect(element.getAttribute("wallet-count")).toBe("3");

    element.walletCount = 0;
    expect(element.walletCount).toBe(0);
    expect(element.getAttribute("wallet-count")).toBe("0");

    element.walletCount = -2;
    expect(element.walletCount).toBeUndefined();
    expect(element.getAttribute("wallet-count")).toBe("-2");

    element.walletCount = null;
    expect(element.walletCount).toBeUndefined();
    expect(element.hasAttribute("wallet-count")).toBe(false);

    element.walletCount = 3.8;
    expect(element.walletCount).toBeUndefined();
    expect(element.getAttribute("wallet-count")).toBe("3.8");

    element.setAttribute("wallet-count", "invalid");
    expect(element.walletCount).toBeUndefined();

    element.walletCount = Number.MAX_SAFE_INTEGER + 1;
    expect(element.walletCount).toBeUndefined();
    expect(element.getAttribute("wallet-count")).toBe(String(Number.MAX_SAFE_INTEGER + 1));

    element.setAttribute("wallet-count", "1e20");
    expect(element.walletCount).toBeUndefined();
  });

  it("types Buy Now and existing-cart configuration as mutually exclusive", () => {
    const onCartRequest: AcceleratedCheckoutCartRequestHandler = vi
      .fn()
      .mockResolvedValue({ cartId: "created-cart-reference" });
    const buyNow = {
      variantId: "gid://shopify/ProductVariant/1",
      sellingPlanId: "gid://shopify/SellingPlan/2",
      onCartRequest,
    } satisfies AcceleratedCheckoutBuyNowConfiguration;
    const cart = {
      cartId: "existing-cart-reference",
    } satisfies AcceleratedCheckoutCartConfiguration;

    expect(acceptsConfiguration(buyNow)).toBe(buyNow);
    expect(acceptsConfiguration(cart)).toBe(cart);

    acceptsConfiguration({
      cartId: "existing-cart-reference",
      variantId: null,
      sellingPlanId: null,
      onCartRequest: null,
    });
    acceptsConfiguration({
      cartId: null,
      variantId: "gid://shopify/ProductVariant/1",
      onCartRequest,
    });

    // @ts-expect-error Cart and Buy Now inputs cannot be configured together.
    acceptsConfiguration({
      cartId: "existing-cart-reference",
      variantId: "gid://shopify/ProductVariant/1",
    });
    // @ts-expect-error An existing-cart flow cannot configure a Buy Now cart supplier.
    acceptsConfiguration({
      cartId: "existing-cart-reference",
      onCartRequest,
    });
  });

  it("applies configure patches, preserves omitted members, and clears explicit undefined", () => {
    const element = createElement();

    element.configure({
      storeDomain: "example.myshopify.com",
      country: "CA",
      language: "EN",
      variantId: "gid://shopify/ProductVariant/1",
      sellingPlanId: "gid://shopify/SellingPlan/2",
      walletCount: 2,
      layout: "horizontal",
    });
    element.configure({
      variantId: "gid://shopify/ProductVariant/3",
      sellingPlanId: undefined,
    });

    expect(element.storeDomain).toBe("example.myshopify.com");
    expect(element.country).toBe("CA");
    expect(element.language).toBe("EN");
    expect(element.variantId).toBe("gid://shopify/ProductVariant/3");
    expect(element.sellingPlanId).toBe("");
    expect(element.walletCount).toBe(2);
    expect(element.layout).toBe("horizontal");
  });

  it("accepts onCartRequest through configure without reflecting the function", () => {
    const element = createElement();
    const onCartRequest: AcceleratedCheckoutCartRequestHandler = vi
      .fn()
      .mockResolvedValue({ cartId: "created-cart-reference" });

    element.configure({ onCartRequest });

    expect(element.onCartRequest).toBe(onCartRequest);
    expect(element.getAttributeNames()).not.toContain("get-cart");

    element.configure({ walletCount: 2 });
    expect(element.onCartRequest).toBe(onCartRequest);

    element.configure({ onCartRequest: undefined });
    expect(element.onCartRequest).toBeUndefined();
  });
});
