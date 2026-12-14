import { afterEach, describe, expect, it, vi } from "vitest";

import { createWalletBootstrapClient } from "./wallets-bootstrap-client";
import { fetchWalletBootstrap } from "./wallets-bootstrap-transport";
import type { WalletInputsSnapshot } from "./shopify-accelerated-checkout-buttons.types";
import type { WalletCredentials } from "./wallets-configuration";

const store = { storeDomain: "example.myshopify.com", country: "CA", language: "EN" } as const;
const product: WalletInputsSnapshot = {
  ...store,
  variantId: "gid://shopify/ProductVariant/2",
  sellingPlanId: "gid://shopify/SellingPlan/9",
};
const cart: WalletInputsSnapshot = {
  ...store,
  cartId: "gid://shopify/Cart/1",
};
const credentials = { storefrontAccessToken: "storefront-token" };
const payload = { walletConfigs: [{ name: "shop_pay" }], buyerCountry: "CA", buyerCurrency: "CAD" };

function respondWith(body: unknown, init: ResponseInit = { status: 200 }) {
  const fetch = vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify(body), init));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function load(
  inputs: WalletInputsSnapshot,
  options: { credentials?: Readonly<WalletCredentials> } = {},
) {
  return createWalletBootstrapClient(fetchWalletBootstrap).load({
    inputs,
    credentials: options.credentials ?? credentials,
    signal: new AbortController().signal,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchWalletBootstrap", () => {
  it("sends the store domain in the URL and the token as a header, not in the body", async () => {
    const fetch = respondWith(payload);

    await load(product);

    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://example.myshopify.com/api/v1/wallets/bootstrap");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ "X-Shopify-Storefront-Access-Token": "storefront-token" });
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).not.toHaveProperty("storefrontAccessToken");
    expect(body).not.toHaveProperty("storeDomain");
    expect(body).toMatchObject({
      variantId: product.variantId,
      sellingPlanId: "gid://shopify/SellingPlan/9",
      country: "CA",
      language: "EN",
    });
    expect(body).not.toHaveProperty("currency");
  });

  it("identifies a cart by its ID", async () => {
    const fetch = respondWith(payload);

    await load(cart);

    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({ cartId: "gid://shopify/Cart/1" });
  });

  it("returns the validated response", async () => {
    respondWith({ ...payload, recommendedWallet: { name: "shop_pay" } });

    await expect(load(product)).resolves.toMatchObject({
      walletConfigs: [{ name: "shop_pay" }],
      flags: [],
      cart: null,
    });
  });

  it("never sends a request without a storefront access token", async () => {
    const fetch = respondWith(payload);

    await expect(load(product, { credentials: {} as never })).rejects.toMatchObject({
      code: "bootstrap_request_invalid",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["an unauthorized response", { status: 401 }],
    ["an invalid request response", { status: 400 }],
    ["a server error", { status: 500 }],
  ])("reports %s as a transport failure without exposing it", async (_name, init) => {
    respondWith(
      { errors: "Missing or invalid Storefront access token.", code: "unauthorized" },
      init,
    );

    const failure = await load(product).catch((error: unknown) => error);

    expect(failure).toMatchObject({
      code: "bootstrap_transport_failed",
      message: "Wallet configuration is unavailable.",
    });
    expect(String((failure as Error).message)).not.toContain("storefront-token");
  });

  it("reports a malformed response as a transport failure", async () => {
    respondWith({ walletConfigs: "none" });

    await expect(load(product)).rejects.toMatchObject({ code: "bootstrap_transport_failed" });
  });

  it("reports a response that is not JSON as a transport failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html></html>", { status: 200 })),
    );

    await expect(load(product)).rejects.toMatchObject({ code: "bootstrap_transport_failed" });
  });

  it.each([
    "example.com/path",
    "user@example.com",
    "example.com?x=1",
    "example.com#x",
    "example.com:443/path",
    "example.com:443@evil.example",
    "example.com:",
    "",
    "exa mple.com",
  ])("never sends the token to a store domain like %j", async (storeDomain) => {
    const fetch = respondWith(payload);

    await expect(load({ ...product, storeDomain })).rejects.toBeDefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps a port on the store's own host", async () => {
    const fetch = respondWith(payload);

    await load({ ...product, storeDomain: "example.myshopify.com:8443" });

    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe(
      "https://example.myshopify.com:8443/api/v1/wallets/bootstrap",
    );
  });

  it("accepts the explicit default HTTPS port as the same host", async () => {
    const fetch = respondWith(payload);

    await load({ ...product, storeDomain: "example.myshopify.com:443" });

    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe(
      "https://example.myshopify.com/api/v1/wallets/bootstrap",
    );
  });

  it("accepts a mixed-case store domain", async () => {
    const fetch = respondWith(payload);

    await load({ ...product, storeDomain: "Example.MyShopify.com" });

    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe(
      "https://example.myshopify.com/api/v1/wallets/bootstrap",
    );
  });
});
