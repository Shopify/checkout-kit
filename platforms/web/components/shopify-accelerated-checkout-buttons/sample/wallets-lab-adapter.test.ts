import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WalletAdapterRequest } from "../src/wallets-adapter";
import {
  WalletLabAdapter,
  type WalletLabEvent,
  type WalletLabSettings,
} from "./wallets-lab-adapter";

type BuyNowWalletAdapterRequest = Extract<WalletAdapterRequest, { readonly mode: "buy_now" }>;
type CartWalletAdapterRequest = Extract<WalletAdapterRequest, { readonly mode: "cart" }>;

function request(overrides: Partial<BuyNowWalletAdapterRequest> = {}): BuyNowWalletAdapterRequest {
  return {
    mode: "buy_now",
    inputs: {
      storeDomain: "fixture.myshopify.com",
      country: "CA",
      language: "EN",
      variantId: "gid://shopify/ProductVariant/1",
    },
    credentials: { storefrontAccessToken: "fixture-storefront-token" },
    walletCount: undefined,
    layout: "horizontal",
    disabled: false,
    hideMorePaymentOptions: false,
    getCart: vi.fn().mockResolvedValue("private-cart-reference"),
    mount: document.createElement("div"),
    signal: new AbortController().signal,
    ...overrides,
  };
}

function cartRequest(overrides: Partial<CartWalletAdapterRequest> = {}): CartWalletAdapterRequest {
  return {
    mode: "cart",
    inputs: {
      storeDomain: "fixture.myshopify.com",
      country: "CA",
      language: "EN",
      cartId: "private-cart-reference",
    },
    credentials: { storefrontAccessToken: "fixture-storefront-token" },
    walletCount: undefined,
    layout: "horizontal",
    disabled: false,
    mount: document.createElement("div"),
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe("WalletLabAdapter", () => {
  let settings: WalletLabSettings;
  let events: WalletLabEvent[];

  beforeEach(() => {
    settings = { scenario: "ready", delayMs: 0 };
    events = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function adapter() {
    return new WalletLabAdapter(
      () => settings,
      (event) => events.push(event),
    );
  }

  it("renders deterministic wallets into the private mount", async () => {
    const input = cartRequest({ walletCount: 2 });

    await expect(adapter().start(input)).resolves.toMatchObject({
      status: "ready",
      wallets: ["shop_pay", "apple_pay"],
      failed: [],
    });
    expect(input.mount.querySelectorAll("button")).toHaveLength(2);
    expect(input.mount.textContent).toContain("Shop Pay");
    expect(input.mount.textContent).toContain("Apple Pay");
  });

  it("offers More payment options under Buy Now wallets unless hidden, never in cart mode", async () => {
    const shown = request();
    const hidden = request({ hideMorePaymentOptions: true });
    const cart = cartRequest();
    for (const input of [shown, hidden, cart]) await adapter().start(input);

    const link = shown.mount.querySelector<HTMLAnchorElement>(
      ".shopify-payment-button__more-options",
    );
    expect(link?.textContent).toBe("More payment options");
    expect(hidden.mount.querySelector(".shopify-payment-button__more-options")).toBeNull();
    expect(cart.mount.querySelector(".shopify-payment-button__more-options")).toBeNull();

    link?.click();
    expect(events).toContainEqual({ source: "wallet", name: "more-payment-options" });
  });

  it("applies walletCount as a cart cap on the selected availability outcome", async () => {
    const threeAvailable = cartRequest();
    await expect(adapter().start(threeAvailable)).resolves.toMatchObject({
      status: "ready",
      wallets: ["shop_pay", "apple_pay", "paypal"],
    });
    expect(threeAvailable.mount.querySelectorAll("button")).toHaveLength(3);

    const capped = cartRequest({ walletCount: 2 });
    await expect(adapter().start(capped)).resolves.toMatchObject({
      status: "ready",
      wallets: ["shop_pay", "apple_pay"],
    });
    expect(capped.mount.querySelectorAll("button")).toHaveLength(2);

    settings.scenario = "all-ready";
    const allAvailable = cartRequest();
    await expect(adapter().start(allAvailable)).resolves.toMatchObject({
      status: "ready",
      wallets: ["shop_pay", "apple_pay", "paypal", "google_pay", "amazon_pay", "buy_with_prime"],
    });
    const grid = allAvailable.mount.querySelector(".fixture-wallet-grid--multiple");
    expect(grid?.getAttribute("data-slot-count")).toBe("6");
    expect(grid?.querySelectorAll("button")).toHaveLength(6);
  });

  it("caps both flows by walletCount, with the grid geometry for a count of one too", async () => {
    settings.scenario = "all-ready";

    const product = request({ walletCount: undefined });
    await expect(adapter().start(product)).resolves.toMatchObject({
      status: "ready",
      wallets: ["shop_pay", "apple_pay", "paypal", "google_pay", "amazon_pay", "buy_with_prime"],
    });
    expect(product.mount.querySelector(".fixture-wallet-grid--multiple")?.childElementCount).toBe(
      6,
    );

    const cappedProduct = request({ walletCount: 2 });
    await expect(adapter().start(cappedProduct)).resolves.toMatchObject({
      status: "ready",
      wallets: ["shop_pay", "apple_pay"],
    });
    expect(
      cappedProduct.mount.querySelector(".fixture-wallet-grid--multiple")?.childElementCount,
    ).toBe(2);

    const singleCart = cartRequest({ walletCount: 1 });
    await expect(adapter().start(singleCart)).resolves.toMatchObject({
      status: "ready",
      wallets: ["shop_pay"],
    });
    expect(
      singleCart.mount.querySelector(".fixture-wallet-grid--multiple")?.childElementCount,
    ).toBe(1);
  });

  it("reports the expected wallet count after bootstrap, before wallets render", async () => {
    settings.scenario = "partial";
    const input = cartRequest();
    const reportExpectedWalletCount = vi.fn(() => {
      expect(input.mount.querySelector(".fixture-wallet-grid")).toBeNull();
    });

    await expect(adapter().start({ ...input, reportExpectedWalletCount })).resolves.toMatchObject({
      status: "ready",
      wallets: ["shop_pay", "apple_pay"],
      failed: ["paypal"],
    });
    // PayPal is eligible at bootstrap and fails later, so three are expected and two render.
    expect(reportExpectedWalletCount).toHaveBeenCalledTimes(1);
    expect(reportExpectedWalletCount).toHaveBeenCalledWith(3);
    expect(events).toContainEqual({
      source: "adapter",
      name: "bootstrap",
      detail: { expected: 3 },
    });
  });

  it("caps the reported expected count by walletCount", async () => {
    settings.scenario = "all-ready";
    const reportExpectedWalletCount = vi.fn();

    await adapter().start(cartRequest({ walletCount: 2, reportExpectedWalletCount }));

    expect(reportExpectedWalletCount).toHaveBeenCalledWith(2);
  });

  it("invokes getCart only after a product wallet is activated", async () => {
    const getCart = vi.fn().mockResolvedValue("private-cart-reference");
    const input = request({ getCart });

    await adapter().start(input);
    input.mount.querySelector<HTMLButtonElement>("button")?.click();
    await vi.waitFor(() => expect(getCart).toHaveBeenCalledOnce());

    expect(getCart).toHaveBeenCalledWith({
      inputs: input.inputs,
      wallet: "shop_pay",
      signal: input.signal,
    });
    expect(JSON.stringify(events)).not.toContain("private-cart-reference");
  });

  it.each([
    [
      "out-of-stock",
      { code: "merchandise_unavailable", message: "This item is no longer available." },
    ],
    [
      "merchant-validation",
      { code: "cart_validation_rejected", message: "Limit of 2 per customer." },
    ],
    [
      "gift-card-recipient",
      { code: "cart_validation_rejected", message: "The gift card recipient is invalid." },
    ],
    [
      "generic-error",
      {
        code: "unknown",
        message: "There was an issue with Shop Pay. Try another payment method.",
      },
    ],
    [
      "wallet-ineligible",
      {
        code: "unknown",
        message: "Shop Pay can't be used for the items in your cart.",
      },
    ],
    ["no-message", { code: "unknown" }],
  ] as const)("reports the %s activation result through onError", async (activation, expected) => {
    settings.activation = activation;
    const onError = vi.fn();
    const input = request({ onError });

    await adapter().start(input);
    input.mount.querySelector<HTMLButtonElement>("button")?.click();

    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
    expect(onError).toHaveBeenCalledWith({ ...expected, wallet: "shop_pay" });
    expect(events).toContainEqual({
      source: "adapter",
      name: "error",
      detail: { wallet: "shop_pay", ...expected },
    });
    expect(input.mount.querySelector(".fixture-wallet-status")?.textContent).toBe(
      `Shop Pay fixture failed with ${expected.code}.`,
    );
  });

  it("completes activation without an error by default", async () => {
    const onError = vi.fn();
    const input = request({ onError });

    await adapter().start(input);
    input.mount.querySelector<HTMLButtonElement>("button")?.click();

    await vi.waitFor(() => expect(events.map((event) => event.name)).toContain("fixture:complete"));
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports every wallet failing to render as a setup error", async () => {
    settings.scenario = "render-failed";
    const input = request();

    await expect(adapter().start(input)).resolves.toEqual({
      status: "unavailable",
      reason: "setup_error",
      error: { code: "wallet_provider_unavailable" },
    });
    expect(input.mount.querySelector(".fixture-wallet-grid")).toBeNull();
  });

  it("holds the loading scenario until the developer releases it", async () => {
    settings.scenario = "slow-ready";
    const instance = adapter();
    let settled = false;
    const outcome = instance.start(request()).then((value) => {
      settled = true;
      return value;
    });

    await Promise.resolve();
    expect(settled).toBe(false);
    expect(instance.holding).toBe(true);

    instance.release();

    expect(instance.holding).toBe(false);
    await expect(outcome).resolves.toMatchObject({ status: "ready" });
  });

  it("keeps the original hold before bootstrap, reporting only after release", async () => {
    settings.scenario = "slow-ready";
    const instance = adapter();
    const reportExpectedWalletCount = vi.fn();
    const outcome = instance.start(request({ reportExpectedWalletCount }));

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reportExpectedWalletCount).not.toHaveBeenCalled();

    instance.release();

    await expect(outcome).resolves.toMatchObject({ status: "ready" });
    expect(reportExpectedWalletCount).toHaveBeenCalledWith(3);
  });

  it("holds after bootstrap until the developer releases it", async () => {
    settings.scenario = "slow-after-bootstrap";
    const instance = adapter();
    const reportExpectedWalletCount = vi.fn();
    let settled = false;
    const outcome = instance.start(request({ reportExpectedWalletCount })).then((value) => {
      settled = true;
      return value;
    });

    // Bootstrap completes first; the hold covers the simulated provider SDK phase.
    await vi.waitFor(() => expect(reportExpectedWalletCount).toHaveBeenCalledWith(3));
    expect(settled).toBe(false);

    instance.release();

    await expect(outcome).resolves.toMatchObject({
      status: "ready",
      wallets: ["shop_pay", "apple_pay", "paypal"],
    });
  });

  it("holds only once the post-bootstrap hold starts, not during bootstrap", async () => {
    settings = { scenario: "slow-after-bootstrap", delayMs: 40 };
    // The lab re-renders on each event, so `holding` must be true when "hold" is recorded.
    const holdingWhenRecorded: boolean[] = [];
    const instance = new WalletLabAdapter(
      () => settings,
      (event) => {
        events.push(event);
        if (event.name === "hold") holdingWhenRecorded.push(instance.holding);
      },
    );
    const outcome = instance.start(request());

    expect(instance.holding).toBe(false);
    await vi.waitFor(() => expect(holdingWhenRecorded).toEqual([true]));
    const names = events.map((event) => event.name);
    expect(names.indexOf("hold")).toBeGreaterThan(names.indexOf("bootstrap"));

    instance.release();

    expect(instance.holding).toBe(false);
    await expect(outcome).resolves.toMatchObject({ status: "ready" });
  });

  it("reports partial provider outcomes", async () => {
    settings.scenario = "partial";

    await expect(adapter().start(cartRequest())).resolves.toMatchObject({
      status: "ready",
      wallets: ["shop_pay", "apple_pay"],
      failed: ["paypal"],
    });
  });

  it("reports only expected wallets as failed when walletCount caps a partial outcome", async () => {
    settings.scenario = "partial";
    const reportExpectedWalletCount = vi.fn();

    await expect(
      adapter().start(cartRequest({ walletCount: 2, reportExpectedWalletCount })),
    ).resolves.toMatchObject({ status: "ready", wallets: ["shop_pay", "apple_pay"], failed: [] });
    expect(reportExpectedWalletCount).toHaveBeenCalledWith(2);
  });

  it("keeps opaque cart references out of fixture refresh events", async () => {
    const input = cartRequest();
    const instance = adapter();

    await instance.start(input);
    await instance.cartUpdated();

    expect(JSON.stringify(events)).not.toContain("private-cart-reference");
    expect(events).toContainEqual({ source: "adapter", name: "cartUpdated:complete" });
  });

  it("surfaces deterministic setup and cart refresh failures", async () => {
    const instance = adapter();
    settings.scenario = "setup-error";
    await expect(instance.start(request())).rejects.toThrow("Fixture setup failure");

    settings.scenario = "ready";
    await instance.start(request());
    settings.scenario = "cart-refresh-error";
    await expect(instance.cartUpdated()).rejects.toThrow("Fixture cart refresh failure");
  });

  it("holds each cart refresh until release() in the cart-refresh-hold scenario", async () => {
    const instance = adapter();
    await instance.start(request());
    settings.scenario = "cart-refresh-hold";

    const refresh = instance.cartUpdated();
    expect(instance.holding).toBe(true);
    expect(events).toContainEqual({ source: "adapter", name: "cartUpdated:start" });
    expect(events).not.toContainEqual({ source: "adapter", name: "cartUpdated:complete" });

    instance.release();
    await refresh;
    expect(instance.holding).toBe(false);
    expect(events).toContainEqual({ source: "adapter", name: "cartUpdated:complete" });
  });

  it("reports bootstrap timing on successful setup", async () => {
    const reportBootstrap = vi.fn();
    vi.spyOn(performance, "now").mockReturnValue(1000);

    await adapter().start(request({ reportBootstrap }));

    expect(reportBootstrap).toHaveBeenCalledExactlyOnceWith({
      result: "success",
      milliseconds: 0,
    });
  });

  it("reports a finished bootstrap and an integration error for the setup-error scenario", async () => {
    const reportBootstrap = vi.fn();
    const reportSetupError = vi.fn();
    vi.spyOn(performance, "now").mockReturnValue(1000);
    settings.scenario = "setup-error";

    await expect(adapter().start(request({ reportBootstrap, reportSetupError }))).rejects.toThrow(
      "Fixture setup failure",
    );

    expect(reportBootstrap).toHaveBeenCalledExactlyOnceWith({
      result: "success",
      milliseconds: 0,
    });
    expect(reportSetupError).toHaveBeenCalledExactlyOnceWith({
      code: "runtime_initialization_failed",
    });
  });

  it("applies a variant of the started product in place, for the next getCart", async () => {
    const getCart = vi.fn().mockResolvedValue("private-cart-reference");
    const input = request({ getCart });
    const lab = adapter();
    await lab.start(input);
    const next = {
      ...input.inputs,
      variantId: "gid://shopify/ProductVariant/2",
      sellingPlanId: "gid://shopify/SellingPlan/1",
    };

    expect(lab.updateBuyNow(next)).toBe(true);
    input.mount.querySelector<HTMLButtonElement>("button")?.click();

    await vi.waitFor(() =>
      expect(getCart).toHaveBeenCalledExactlyOnceWith({
        inputs: next,
        wallet: "shop_pay",
        signal: input.signal,
      }),
    );
    const buyNowDetail = {
      variantId: "gid://shopify/ProductVariant/2",
      sellingPlanId: "gid://shopify/SellingPlan/1",
    };
    expect(events).toContainEqual({
      source: "adapter",
      name: "updateBuyNow",
      detail: { ...buyNowDetail, applied: true },
    });
    await vi.waitFor(() =>
      expect(events).toContainEqual({
        source: "wallet",
        name: "getCart:resolved",
        detail: { wallet: "shop_pay", ...buyNowDetail },
      }),
    );
  });

  it("keeps the inputs an activation read when it started", async () => {
    let resolveCart!: (cartId: string) => void;
    const getCart = vi
      .fn()
      .mockReturnValue(new Promise<string>((resolve) => (resolveCart = resolve)));
    const input = request({ getCart });
    const lab = adapter();
    await lab.start(input);

    input.mount.querySelector<HTMLButtonElement>("button")?.click();
    expect(lab.updateBuyNow({ ...input.inputs, variantId: "gid://shopify/ProductVariant/2" })).toBe(
      true,
    );
    resolveCart("private-cart-reference");

    await vi.waitFor(() =>
      expect(events).toContainEqual({
        source: "wallet",
        name: "getCart:resolved",
        detail: { wallet: "shop_pay", variantId: "gid://shopify/ProductVariant/1" },
      }),
    );
    expect(getCart).toHaveBeenCalledExactlyOnceWith({
      inputs: input.inputs,
      wallet: "shop_pay",
      signal: input.signal,
    });
  });

  it("declines another product's variant, and any variant once stopped", async () => {
    const getCart = vi.fn().mockResolvedValue("private-cart-reference");
    const input = request({ getCart });
    const lab = adapter();
    await lab.start(input);

    expect(
      lab.updateBuyNow({ ...input.inputs, variantId: "gid://shopify/ProductVariant/99" }),
    ).toBe(false);
    expect(events).toContainEqual({
      source: "adapter",
      name: "updateBuyNow",
      detail: { variantId: "gid://shopify/ProductVariant/99", applied: false },
    });
    input.mount.querySelector<HTMLButtonElement>("button")?.click();
    await vi.waitFor(() =>
      expect(getCart).toHaveBeenCalledExactlyOnceWith({
        inputs: input.inputs,
        wallet: "shop_pay",
        signal: input.signal,
      }),
    );

    lab.stop();
    expect(lab.updateBuyNow({ ...input.inputs, variantId: "gid://shopify/ProductVariant/2" })).toBe(
      false,
    );
  });
});
