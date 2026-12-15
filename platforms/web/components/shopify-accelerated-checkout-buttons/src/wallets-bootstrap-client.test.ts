import { describe, expect, it, vi } from "vitest";

import {
  createWalletBootstrapClient,
  WalletBootstrapError,
  type WalletBootstrapRequest,
  type WalletBootstrapTransportRequest,
} from "./wallets-bootstrap-client";
import type { WalletInputsSnapshot } from "./shopify-accelerated-checkout-buttons.types";

const storeContext = {
  storeDomain: "fixture-store.example",
  country: "CA",
  language: "EN",
} as const;

const productInputs = Object.freeze({
  ...storeContext,
  variantId: "gid://shopify/ProductVariant/1",
  sellingPlanId: "gid://shopify/SellingPlan/2",
}) satisfies WalletInputsSnapshot;

const cartInputs = Object.freeze({
  ...storeContext,
  cartId: "opaque-cart-reference",
}) satisfies WalletInputsSnapshot;

const credentials = Object.freeze({ storefrontAccessToken: "fixture-storefront-token" });

const opaqueApiResponse = Object.freeze({
  fixtureConfiguration: Object.freeze({ wallets: Object.freeze(["apple_pay"]) }),
});

describe("createWalletBootstrapClient", () => {
  it("constructs a product request and returns the opaque API response", async () => {
    const transport = vi.fn(async () => opaqueApiResponse);
    const client = createWalletBootstrapClient(transport);

    const response = await client.load({
      inputs: productInputs,
      credentials,
      walletCount: 1,
      signal: new AbortController().signal,
    });

    expect(response).toBe(opaqueApiResponse);
    expect(transport).toHaveBeenCalledOnce();
    expect(transport).toHaveBeenCalledWith({
      storeDomain: "fixture-store.example",
      country: "CA",
      language: "EN",
      storefrontAccessToken: "fixture-storefront-token",
      walletCount: 1,
      variantId: "gid://shopify/ProductVariant/1",
      sellingPlanId: "gid://shopify/SellingPlan/2",
      signal: expect.any(AbortSignal),
    });
  });

  it("omits currency from a cart request, as the product request above does", async () => {
    let request: WalletBootstrapTransportRequest | undefined;
    const transport = vi.fn(async (value: WalletBootstrapTransportRequest) => {
      request = value;
      return opaqueApiResponse;
    });
    const client = createWalletBootstrapClient(transport);

    await client.load({
      inputs: cartInputs,
      credentials,
      walletCount: 2,
      signal: new AbortController().signal,
    });

    expect(request).toEqual({
      storeDomain: "fixture-store.example",
      country: "CA",
      language: "EN",
      storefrontAccessToken: "fixture-storefront-token",
      walletCount: 2,
      cartId: "opaque-cart-reference",
      signal: expect.any(AbortSignal),
    });
    expect(request).not.toHaveProperty("currency");
  });

  it("omits an uncapped count", async () => {
    let request: WalletBootstrapTransportRequest | undefined;
    const client = createWalletBootstrapClient(
      vi.fn(async (value: WalletBootstrapTransportRequest) => {
        request = value;
        return opaqueApiResponse;
      }),
    );

    await client.load({
      inputs: productInputs,
      credentials,
      walletCount: undefined,
      signal: new AbortController().signal,
    });

    expect(request).not.toHaveProperty("walletCount");
  });

  it("keeps concurrent requests and their transport signals independent", async () => {
    const pending: Array<{
      request: WalletBootstrapTransportRequest;
      resolve: (value: unknown) => void;
    }> = [];
    const transport = vi.fn(
      (request: WalletBootstrapTransportRequest) =>
        new Promise<unknown>((resolve) => pending.push({ request, resolve })),
    );
    const client = createWalletBootstrapClient(transport);
    const firstResponse = Object.freeze({ fixture: "product-response" });
    const secondResponse = Object.freeze({ fixture: "cart-response" });

    const first = client.load({
      inputs: productInputs,
      credentials,
      signal: new AbortController().signal,
    });
    const second = client.load({
      inputs: cartInputs,
      credentials,
      signal: new AbortController().signal,
    });
    await vi.waitFor(() => expect(pending).toHaveLength(2));

    expect(pending[0]?.request.signal).not.toBe(pending[1]?.request.signal);
    pending[1]?.resolve(secondResponse);
    await expect(second).resolves.toBe(secondResponse);
    pending[0]?.resolve(firstResponse);
    await expect(first).resolves.toBe(firstResponse);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("omits an absent selling-plan identifier", async () => {
    let request: WalletBootstrapTransportRequest | undefined;
    const client = createWalletBootstrapClient(
      vi.fn(async (value: WalletBootstrapTransportRequest) => {
        request = value;
        return opaqueApiResponse;
      }),
    );

    await client.load({
      inputs: { ...productInputs, sellingPlanId: undefined },
      credentials,
      signal: new AbortController().signal,
    });

    expect(request).toMatchObject({
      variantId: "gid://shopify/ProductVariant/1",
    });
    expect(request).not.toHaveProperty("sellingPlanId");
  });

  it("carries a logged-in buyer's customer access token", async () => {
    const transport = vi.fn(async () => opaqueApiResponse);
    const client = createWalletBootstrapClient(transport);

    await client.load({
      inputs: cartInputs,
      credentials: { ...credentials, customerAccessToken: "customer-token" },
      signal: new AbortController().signal,
    });

    expect(transport).toHaveBeenCalledWith(
      expect.objectContaining({ customerAccessToken: "customer-token" }),
    );
  });

  it.each([
    ["store domain", { ...productInputs, storeDomain: " " }],
    ["padded store domain", { ...productInputs, storeDomain: " fixture-store.example" }],
    ["country", { ...productInputs, country: "" }],
    ["padded country", { ...productInputs, country: "CA " }],
    ["language", { ...productInputs, language: " " }],
    ["padded language", { ...productInputs, language: " EN" }],
    ["variant identifier", { ...productInputs, variantId: " " }],
    ["padded variant identifier", { ...productInputs, variantId: " variant" }],
    ["selling-plan identifier", { ...productInputs, sellingPlanId: "" }],
    ["padded selling-plan identifier", { ...productInputs, sellingPlanId: "plan " }],
    ["cart reference", { ...cartInputs, cartId: " " }],
    ["padded cart reference", { ...cartInputs, cartId: " cart" }],
    [
      "mixed cart and Buy Now inputs",
      { ...cartInputs, variantId: "gid://shopify/ProductVariant/1" },
    ],
    ["cart selling plan", { ...cartInputs, sellingPlanId: "gid://shopify/SellingPlan/2" }],
  ])("rejects an invalid %s without invoking transport", async (_name, inputs) => {
    const transport = vi.fn();
    const client = createWalletBootstrapClient(transport);

    await expect(
      client.load({
        inputs: inputs as unknown as WalletInputsSnapshot,
        credentials,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({
      code: "bootstrap_request_invalid",
      message: "Wallet configuration is unavailable.",
    });
    expect(transport).not.toHaveBeenCalled();
  });

  // The element never sends these, but a JavaScript caller of the client could.
  it.each([
    ["a missing", {}],
    ["no credentials and no", undefined],
    ["an empty", { storefrontAccessToken: "" }],
    ["a padded", { storefrontAccessToken: " token" }],
  ])("rejects %s storefront access token without invoking transport", async (_name, value) => {
    const transport = vi.fn();
    const client = createWalletBootstrapClient(transport);

    await expect(
      client.load({
        inputs: cartInputs,
        credentials: value as never,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: "bootstrap_request_invalid" });
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty", ""],
    ["a padded", " token"],
  ])("rejects %s customer access token without invoking transport", async (_name, token) => {
    const transport = vi.fn();
    const client = createWalletBootstrapClient(transport);

    await expect(
      client.load({
        inputs: cartInputs,
        credentials: { ...credentials, customerAccessToken: token },
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: "bootstrap_request_invalid" });
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    // The element shows zero wallets without a bootstrap request.
    ["zero wallet count", { walletCount: 0 }],
    ["negative wallet count", { walletCount: -1 }],
    ["fractional wallet count", { walletCount: 1.5 }],
    ["unsafe wallet count", { walletCount: Number.MAX_SAFE_INTEGER + 1 }],
  ])("rejects invalid %s without invoking transport", async (_name, controls) => {
    const transport = vi.fn();
    const client = createWalletBootstrapClient(transport);
    const request = {
      inputs: productInputs,
      ...controls,
      signal: new AbortController().signal,
    } as unknown as WalletBootstrapRequest;

    await expect(client.load(request)).rejects.toMatchObject({
      code: "bootstrap_request_invalid",
      message: "Wallet configuration is unavailable.",
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it("normalizes malformed request access without throwing synchronously", async () => {
    const throwingInputs = {
      get storeDomain() {
        throw new Error("sensitive inputs getter");
      },
    };
    const requests = [
      {
        inputs: null,
        signal: new AbortController().signal,
      },
      {
        inputs: throwingInputs,
        signal: new AbortController().signal,
      },
      {
        inputs: productInputs,
      },
    ] as unknown as WalletBootstrapRequest[];
    const transport = vi.fn();
    const client = createWalletBootstrapClient(transport);

    for (const request of requests) {
      let response: Promise<unknown> | undefined;
      expect(() => {
        response = client.load(request);
      }).not.toThrow();
      await expect(response).rejects.toMatchObject({
        name: "WalletBootstrapError",
        code: "bootstrap_request_invalid",
        message: "Wallet configuration is unavailable.",
      });
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it.each(["resolve", "reject"] as const)(
    "removes the caller abort listener after transport %s",
    async (settlement) => {
      const controller = new AbortController();
      const addEventListener = vi.spyOn(controller.signal, "addEventListener");
      const removeEventListener = vi.spyOn(controller.signal, "removeEventListener");
      const transport =
        settlement === "resolve"
          ? vi.fn().mockResolvedValue(opaqueApiResponse)
          : vi.fn().mockRejectedValue(new Error("private transport details"));
      const client = createWalletBootstrapClient(transport);

      await client
        .load({ inputs: productInputs, credentials, signal: controller.signal })
        .catch(() => {});

      const abortListener = addEventListener.mock.calls.find(([type]) => type === "abort")?.[1];
      expect(abortListener).toBeDefined();
      expect(removeEventListener).toHaveBeenCalledWith("abort", abortListener);
    },
  );

  it("does not invoke transport for an already-aborted request", async () => {
    const transport = vi.fn();
    const client = createWalletBootstrapClient(transport);
    const controller = new AbortController();
    controller.abort();

    await expect(
      client.load({ inputs: productInputs, credentials, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(transport).not.toHaveBeenCalled();
  });

  it("does not invoke transport when cancellation wins the deferred-call race", async () => {
    const transport = vi.fn(async () => opaqueApiResponse);
    const client = createWalletBootstrapClient(transport);
    const controller = new AbortController();

    const response = client.load({
      inputs: productInputs,
      credentials,
      signal: controller.signal,
    });
    controller.abort();

    await expect(response).rejects.toMatchObject({ name: "AbortError" });
    expect(transport).not.toHaveBeenCalled();
  });

  it("aborts the private transport signal and rejects promptly", async () => {
    let transportSignal: AbortSignal | undefined;
    const transport = vi.fn(
      (request: WalletBootstrapTransportRequest) =>
        new Promise<unknown>(() => {
          transportSignal = request.signal;
        }),
    );
    const client = createWalletBootstrapClient(transport);
    const controller = new AbortController();

    const response = client.load({
      inputs: productInputs,
      credentials,
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(transport).toHaveBeenCalledOnce());
    controller.abort();

    await expect(response).rejects.toMatchObject({ name: "AbortError" });
    expect(transportSignal?.aborted).toBe(true);
  });

  it.each([
    [
      "synchronous throw",
      vi.fn(() => {
        throw new Error("sensitive synchronous details");
      }),
    ],
    ["rejected promise", vi.fn().mockRejectedValue(new Error("sensitive asynchronous details"))],
  ])("normalizes a transport %s", async (_name, transport) => {
    const client = createWalletBootstrapClient(transport);

    const failure = await client
      .load({ inputs: productInputs, credentials, signal: new AbortController().signal })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(WalletBootstrapError);
    expect(failure).toMatchObject({
      code: "bootstrap_transport_failed",
      message: "Wallet configuration is unavailable.",
    });
    expect(failure).not.toHaveProperty("cause");
    expect((failure as WalletBootstrapError).message).not.toContain("sensitive");
  });

  it("allows a new request after a transport failure", async () => {
    const transport = vi
      .fn()
      .mockRejectedValueOnce(new Error("temporary private failure"))
      .mockResolvedValueOnce(opaqueApiResponse);
    const client = createWalletBootstrapClient(transport);

    await expect(
      client.load({ inputs: productInputs, credentials, signal: new AbortController().signal }),
    ).rejects.toMatchObject({ code: "bootstrap_transport_failed" });
    await expect(
      client.load({ inputs: productInputs, credentials, signal: new AbortController().signal }),
    ).resolves.toBe(opaqueApiResponse);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("normalizes a transport-owned AbortError when the request remains active", async () => {
    const client = createWalletBootstrapClient(
      vi.fn().mockRejectedValue(new DOMException("private abort details", "AbortError")),
    );

    await expect(
      client.load({ inputs: productInputs, credentials, signal: new AbortController().signal }),
    ).rejects.toMatchObject({
      name: "WalletBootstrapError",
      code: "bootstrap_transport_failed",
      message: "Wallet configuration is unavailable.",
    });
  });
});
