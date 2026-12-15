import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import type {
  BuyNowInputsSnapshot,
  WalletInputsSnapshot,
} from "./shopify-accelerated-checkout-buttons.types";
import {
  CART_REFRESH_DEADLINE_MS,
  createWalletBootstrapInput,
  createWalletDatasource,
} from "./wallets-headless-datasource";
import { fetchWalletBootstrap } from "./wallets-bootstrap-transport";
import { abortError } from "./wallets-abort";

const store = { storeDomain: "example.myshopify.com", country: "CA", language: "EN" } as const;
const product: WalletInputsSnapshot = {
  ...store,
  variantId: "gid://shopify/ProductVariant/2",
  sellingPlanId: "gid://shopify/SellingPlan/9",
};
const cart: WalletInputsSnapshot = { ...store, cartId: "gid://shopify/Cart/1" };
const credentials = { storefrontAccessToken: "storefront-token" };
const productResponse = {
  walletConfigs: [{ name: "shop_pay" }, { name: "paypal" }],
  flags: ["a1b2c3d4"],
  variantConfigs: [
    { id: 1, requiresShipping: true },
    { id: 2, requiresShipping: false },
  ],
  cart: null,
  buyerCountry: "CA",
  buyerCurrency: "CAD",
};

// Stands in for PW's container, which injects its Storefront API client.
function apiClient(
  limitedCart: unknown = { id: "gid://shopify/Cart/1", shippingRequired: true, sellingPlan: false },
) {
  const fetchCart = vi.fn(async ({ id }: { readonly id: string }) => ({ id }));
  const fetchLimitedCart = vi.fn(async (_request: { readonly id: string }) => limitedCart);
  return {
    fetchCart,
    fetchLimitedCart,
    dependencies: { getApiClient: () => ({ fetchCart, fetchLimitedCart }) },
  };
}

interface DataSource {
  getInitialCart(
    instrumentName: string,
    supportsSubscriptions: boolean,
    supportsDeferredPurchaseOptions: boolean,
    sheetSignal?: unknown,
  ): Promise<{ readonly cart: unknown; readonly errors: ReadonlyArray<{ readonly code: string }> }>;
  getContext(): Promise<unknown>;
  onChange(callback: (context?: unknown) => unknown): void;
  disconnect(): void;
}

function datasourceFor(options: {
  inputs: WalletInputsSnapshot;
  response?: unknown;
  getCart?: (request: never) => Promise<string | null>;
  dependencies?: unknown;
  signal?: AbortSignal;
}): DataSource {
  const { datasource } = createWalletDatasource({
    bootstrapResponse: options.response ?? productResponse,
    inputs: options.inputs,
    signal: options.signal ?? new AbortController().signal,
    ...(options.getCart ? { getCart: options.getCart as never } : {}),
  } as never);
  return datasource(options.dependencies ?? apiClient().dependencies) as DataSource;
}

describe("createWalletBootstrapInput", () => {
  it("keeps the consent notice through the production path: the transport, then the input", async () => {
    // A storefront's response, with a synthetic shop ID. The transport parses it, and
    // `createWalletBootstrapInput` parses the transport's result again.
    const subscription = {
      text: "This item is a deferred, subscription, or recurring purchase. By continuing, I agree to the {cancellationPolicyLink} and authorize you to charge my payment method.",
      cancellationPolicyLabel: "cancellation policy",
      cancellationPolicyUrl:
        "https://checkout.shopify.com/1/policies/subscription-policy.html?locale=en",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ ...productResponse, buyerConsent: { subscription } })),
    );
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });

    const response = await fetchWalletBootstrap({
      storeDomain: "example.myshopify.com",
      storefrontAccessToken: "storefront-token",
      country: "CA",
      language: "EN",
      variantId: "gid://shopify/ProductVariant/2",
      signal: new AbortController().signal,
    } as never);
    const input = createWalletBootstrapInput({ response, inputs: product, credentials });

    expect(input.buyerConsent?.subscription).toEqual({
      text: subscription.text,
      links: {
        cancellationPolicyLink: {
          label: "cancellation policy",
          url: subscription.cancellationPolicyUrl,
        },
      },
    });
  });

  it("maps the bootstrap to PW's container attributes and context", () => {
    const input = createWalletBootstrapInput({
      response: productResponse,
      inputs: product,
      credentials,
    } as never);

    expect(input).toEqual({
      configuration: {
        walletConfigs: productResponse.walletConfigs,
        buyerCountry: "CA",
        buyerCurrency: "CAD",
        accessToken: "storefront-token",
        variantParams: [
          { id: "1", requiresShipping: true },
          { id: "2", requiresShipping: false },
        ],
        enabledFlags: ["a1b2c3d4"],
      },
      context: { requiresShipping: false, hasSellingPlan: true },
      expectedWalletCount: 2,
      buyerConsent: {},
    });
  });

  it("keeps the shop ID through the production path: the transport, then the input", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ ...productResponse, shopId: 1 })),
    );
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });

    const response = await fetchWalletBootstrap({
      storeDomain: "example.myshopify.com",
      storefrontAccessToken: "storefront-token",
      country: "CA",
      language: "EN",
      variantId: "gid://shopify/ProductVariant/2",
      signal: new AbortController().signal,
    } as never);
    const input = createWalletBootstrapInput({ response, inputs: product, credentials });

    expect(input.configuration.shopId).toBe("1");
  });

  it("takes a cart bootstrap's flags", () => {
    const input = createWalletBootstrapInput({
      response: { ...productResponse, cart: { requiresShipping: false, hasSellingPlan: true } },
      inputs: cart,
      credentials,
    } as never);

    expect(input.context).toEqual({ requiresShipping: false, hasSellingPlan: true });
  });

  it("requires a valid response", () => {
    expect(() =>
      createWalletBootstrapInput({ response: {}, inputs: product, credentials } as never),
    ).toThrow(/wallet bootstrap response/);
  });
});

describe("createWalletDatasource", () => {
  it("fetches a cart-mode cart with PW's own client", async () => {
    const { fetchCart, dependencies } = apiClient();
    const datasource = datasourceFor({ inputs: cart, dependencies });

    const result = await datasource.getInitialCart("ShopPay", false, false);

    expect(result).toEqual({ cart: { id: "gid://shopify/Cart/1" }, errors: [] });
    expect(fetchCart).toHaveBeenCalledWith(
      { id: "gid://shopify/Cart/1", instrumentName: "ShopPay", startingCheckout: true },
      undefined,
    );
  });

  it("creates a Buy Now cart with the wallet named after PW's instrument", async () => {
    const getCart = vi.fn(async () => "gid://shopify/Cart/2");
    const { fetchCart, dependencies } = apiClient();
    const datasource = datasourceFor({ inputs: product, getCart, dependencies });

    const result = await datasource.getInitialCart("ApplePay", false, false);

    expect(getCart).toHaveBeenCalledWith(
      expect.objectContaining({ inputs: product, wallet: "apple_pay" }),
    );
    expect(fetchCart).toHaveBeenCalledWith(
      expect.objectContaining({ id: "gid://shopify/Cart/2" }),
      undefined,
    );
    expect(result.errors).toEqual([]);
  });

  it("asks PW to report a data source error when the merchant's getCart fails", async () => {
    // The adapter's wrapper rejects when the merchant's request fails or returns no cart ID.
    const getCart = vi.fn(async (): Promise<string> => {
      throw new Error("The merchant's onCartRequest failed.");
    });
    const { fetchCart, dependencies } = apiClient();
    const datasource = datasourceFor({ inputs: product, getCart, dependencies });

    const result = await datasource.getInitialCart("ApplePay", false, false);

    expect(result).toEqual({
      cart: null,
      errors: [{ code: "NO_RESPONSE" }],
      abortReason: "data_source_failed",
    });
    expect(fetchCart).not.toHaveBeenCalled();
  });

  it("passes an abort from the merchant's getCart on to PW", async () => {
    // The adapter's wrapper rejects with an AbortError once the attempt or the buttons stop.
    const getCart = vi.fn(async (): Promise<string> => {
      throw abortError();
    });
    const { fetchCart, dependencies } = apiClient();
    const datasource = datasourceFor({ inputs: product, getCart, dependencies });

    await expect(datasource.getInitialCart("ApplePay", false, false)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(fetchCart).not.toHaveBeenCalled();
  });

  it("lets a failure of PW's own cart query reach PW", async () => {
    const getCart = vi.fn(async () => "gid://shopify/Cart/2");
    const { fetchCart, dependencies } = apiClient();
    fetchCart.mockRejectedValue(new Error("Storefront API unavailable"));
    const datasource = datasourceFor({ inputs: product, getCart, dependencies });

    await expect(datasource.getInitialCart("ApplePay", false, false)).rejects.toThrow(
      "Storefront API unavailable",
    );
  });

  it("hands the merchant's getCart the inputs as they are, without the bootstrap's currency", async () => {
    const getCart = vi.fn(async () => "gid://shopify/Cart/2");
    const response = { ...productResponse, buyerCurrency: "USD" };
    const datasource = datasourceFor({ inputs: product, response, getCart });

    await datasource.getInitialCart("PayPal", false, false);

    // Compared exactly: the inputs gain no `currency`.
    expect(getCart).toHaveBeenCalledWith(expect.objectContaining({ inputs: product }));
  });

  it("asks PW to end the attempt quietly when the merchant ended it", async () => {
    // The adapter's wrapper resolves `null` for the merchant's AbortError.
    const getCart = vi.fn(async (): Promise<string | null> => null);
    const { fetchCart, dependencies } = apiClient();
    const datasource = datasourceFor({ inputs: product, getCart, dependencies });

    const result = await datasource.getInitialCart("ApplePay", false, false);

    expect(result).toEqual({
      cart: null,
      errors: [{ code: "NO_RESPONSE" }],
      abortReason: "cancelled",
    });
    expect(fetchCart).not.toHaveBeenCalled();
  });

  it("names Buy it now for the merchant's getCart", async () => {
    const getCart = vi.fn(async () => "gid://shopify/Cart/2");
    const datasource = datasourceFor({ inputs: product, getCart });

    await datasource.getInitialCart("BuyItNow", false, false);

    expect(getCart).toHaveBeenCalledWith(expect.objectContaining({ wallet: "buy_it_now" }));
  });

  it("creates a cart for the More payment options link", async () => {
    const getCart = vi.fn(async () => "gid://shopify/Cart/2");
    const { fetchCart, dependencies } = apiClient();
    const datasource = datasourceFor({ inputs: product, getCart, dependencies });

    const result = await datasource.getInitialCart("MoreOptions", true, true);

    expect(getCart).toHaveBeenCalledWith(
      expect.objectContaining({
        inputs: product,
        wallet: "more_payment_options",
      }),
    );
    expect(fetchCart).toHaveBeenCalledWith(
      { id: "gid://shopify/Cart/2", instrumentName: "MoreOptions", startingCheckout: true },
      undefined,
    );
    expect(result.errors).toEqual([]);
  });

  it.each([
    { name: "the sheet's signal", fourth: new AbortController().signal },
    { name: "a string", fourth: "apple_pay" },
    { name: "nothing", fourth: undefined },
  ])("names the wallet after PW's instrument when PW passes $name fourth", async ({ fourth }) => {
    const getCart = vi.fn(async () => "gid://shopify/Cart/2");
    const datasource = datasourceFor({ inputs: product, getCart });

    await datasource.getInitialCart("PayPal", false, false, fourth);

    expect(getCart).toHaveBeenCalledWith(expect.objectContaining({ wallet: "paypal" }));
  });

  it("hands the merchant's getCart and PW's cart query the sheet's signal", async () => {
    const getCart = vi.fn(
      async (_request: { readonly signal: AbortSignal }) => "gid://shopify/Cart/2",
    );
    const { fetchCart, dependencies } = apiClient();
    const datasource = datasourceFor({ inputs: product, getCart, dependencies });
    const sheet = new AbortController();

    await datasource.getInitialCart("PayPal", false, false, sheet.signal);

    expect(getCart.mock.calls[0]![0].signal).toBe(sheet.signal);
    expect(fetchCart).toHaveBeenCalledWith(
      { id: "gid://shopify/Cart/2", instrumentName: "PayPal", startingCheckout: true },
      sheet.signal,
    );
  });

  it("hands the merchant's getCart the session's signal when PW passes no sheet signal", async () => {
    const getCart = vi.fn(
      async (_request: { readonly signal: AbortSignal }) => "gid://shopify/Cart/2",
    );
    const session = new AbortController();
    const datasource = datasourceFor({ inputs: product, getCart, signal: session.signal });

    await datasource.getInitialCart("ShopPay", false, false);

    expect(getCart.mock.calls[0]![0].signal).toBe(session.signal);
  });

  it("returns PW's no-response result for an instrument it cannot name", async () => {
    const getCart = vi.fn(async () => "gid://shopify/Cart/2");
    const datasource = datasourceFor({ inputs: product, getCart });

    const result = await datasource.getInitialCart("toString", false, false);

    expect(result.errors).toEqual([{ code: "NO_RESPONSE" }]);
    expect(getCart).not.toHaveBeenCalled();
  });

  it("starts from the bootstrap's context", async () => {
    const datasource = datasourceFor({ inputs: product });

    await expect(datasource.getContext()).resolves.toEqual({
      requiresShipping: false,
      hasSellingPlan: true,
    });
  });
});

describe("cart updates", () => {
  const cartResponse = {
    ...productResponse,
    cart: { requiresShipping: false, hasSellingPlan: false },
  };

  function cartSource(dependencies: unknown, signal = new AbortController().signal) {
    const created = createWalletDatasource({
      bootstrapResponse: cartResponse,
      inputs: cart,
      signal,
    } as never);
    return { created, connect: () => created.datasource(dependencies) as DataSource };
  }

  it("re-reads the cart's flags and hands them to PW in place", async () => {
    const client = apiClient({ shippingRequired: true, sellingPlan: true });
    const { created, connect } = cartSource(client.dependencies);
    const datasource = connect();
    const onChange = vi.fn();
    datasource.onChange(onChange);

    await created.cartUpdated();

    expect(client.fetchLimitedCart).toHaveBeenCalledWith({
      id: "gid://shopify/Cart/1",
      instrumentName: "Unknown",
    });
    expect(onChange).toHaveBeenCalledWith({ requiresShipping: true, hasSellingPlan: true });
    await expect(datasource.getContext()).resolves.toEqual({
      requiresShipping: true,
      hasSellingPlan: true,
    });
  });

  it("waits for PW to apply the context", async () => {
    const { created, connect } = cartSource(apiClient().dependencies);
    let applied = false;
    connect().onChange(async () => {
      await Promise.resolve();
      applied = true;
    });

    await created.cartUpdated();

    expect(applied).toBe(true);
  });

  it("rejects without telling PW when the cart can't be read", async () => {
    const client = apiClient();
    client.fetchLimitedCart.mockRejectedValueOnce(
      new Error("Limited cart query returned no response"),
    );
    const { created, connect } = cartSource(client.dependencies);
    const datasource = connect();
    const onChange = vi.fn();
    datasource.onChange(onChange);

    await expect(created.cartUpdated()).rejects.toThrow("Limited cart query returned no response");
    expect(onChange).not.toHaveBeenCalled();
    await expect(datasource.getContext()).resolves.toEqual({
      requiresShipping: false,
      hasSellingPlan: false,
    });
  });

  it.each([
    ["no cart", null],
    ["missing flags", { id: "gid://shopify/Cart/1" }],
    ["non-boolean flags", { shippingRequired: "yes", sellingPlan: false }],
  ])("rejects %s from PW's limited cart", async (_name, limitedCart) => {
    const { created, connect } = cartSource(apiClient(limitedCart).dependencies);
    const onChange = vi.fn();
    connect().onChange(onChange);

    await expect(created.cartUpdated()).rejects.toThrow("context flags");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does nothing before PW connects, after the session stops, or after PW disconnects", async () => {
    const client = apiClient();
    const controller = new AbortController();
    const { created, connect } = cartSource(client.dependencies, controller.signal);

    await created.cartUpdated();
    expect(client.fetchLimitedCart).not.toHaveBeenCalled();

    const datasource = connect();
    const onChange = vi.fn();
    datasource.onChange(onChange);
    datasource.disconnect();
    await created.cartUpdated();
    expect(onChange).not.toHaveBeenCalled();

    datasource.onChange(onChange);
    controller.abort();
    await created.cartUpdated();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("drops a refresh that settles after the session stops", async () => {
    const client = apiClient();
    let respond!: (cart: unknown) => void;
    client.fetchLimitedCart.mockImplementationOnce(
      () => new Promise((resolve) => (respond = resolve)),
    );
    const controller = new AbortController();
    const { created, connect } = cartSource(client.dependencies, controller.signal);
    const onChange = vi.fn();
    connect().onChange(onChange);

    const update = created.cartUpdated();
    controller.abort();
    respond({ shippingRequired: true, sellingPlan: true });
    await update;

    expect(onChange).not.toHaveBeenCalled();
  });

  describe("deadline", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("rejects a refresh whose cart query never settles, without telling PW", async () => {
      vi.useFakeTimers();
      const client = apiClient();
      let respond!: (cart: unknown) => void;
      client.fetchLimitedCart.mockImplementationOnce(
        () => new Promise((resolve) => (respond = resolve)),
      );
      const { created, connect } = cartSource(client.dependencies);
      const onChange = vi.fn();
      connect().onChange(onChange);

      const update = created.cartUpdated();
      const failure = update.catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(CART_REFRESH_DEADLINE_MS);

      expect(await failure).toMatchObject({ name: "TimeoutError" });
      expect(await failure).toBeInstanceOf(DOMException);
      // A late answer is dropped, so it can't overwrite a newer context.
      respond({ shippingRequired: true, sellingPlan: true });
      await vi.advanceTimersByTimeAsync(0);
      expect(onChange).not.toHaveBeenCalled();
    });

    it("runs the next refresh after one times out", async () => {
      vi.useFakeTimers();
      const client = apiClient({ shippingRequired: true, sellingPlan: false });
      client.fetchLimitedCart.mockImplementationOnce(() => new Promise(() => {}));
      const { created, connect } = cartSource(client.dependencies);
      const onChange = vi.fn();
      connect().onChange(onChange);

      const stuck = created.cartUpdated().catch(() => {});
      await vi.advanceTimersByTimeAsync(CART_REFRESH_DEADLINE_MS);
      await stuck;
      await created.cartUpdated();

      expect(onChange).toHaveBeenCalledOnce();
      expect(onChange).toHaveBeenCalledWith({ requiresShipping: true, hasSellingPlan: false });
    });

    it("rejects when PW never finishes applying the context", async () => {
      vi.useFakeTimers();
      const { created, connect } = cartSource(apiClient().dependencies);
      connect().onChange(() => new Promise(() => {}));

      const failure = created.cartUpdated().catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(CART_REFRESH_DEADLINE_MS);

      expect(await failure).toMatchObject({ name: "TimeoutError" });
      expect(await failure).toBeInstanceOf(DOMException);
    });

    it("doesn't reject a refresh that finishes just before the deadline", async () => {
      vi.useFakeTimers();
      const client = apiClient();
      client.fetchLimitedCart.mockImplementationOnce(
        () =>
          new Promise((resolve) =>
            setTimeout(
              () => resolve({ shippingRequired: true, sellingPlan: false }),
              CART_REFRESH_DEADLINE_MS - 1,
            ),
          ),
      );
      const { created, connect } = cartSource(client.dependencies);
      const onChange = vi.fn();
      connect().onChange(onChange);

      const update = created.cartUpdated();
      await vi.advanceTimersByTimeAsync(CART_REFRESH_DEADLINE_MS - 1);

      await expect(update).resolves.toEqual({ requiresShipping: true, hasSellingPlan: false });
      expect(onChange).toHaveBeenCalledOnce();
    });
  });

  it("ignores cart updates in Buy Now", async () => {
    const client = apiClient();
    const created = createWalletDatasource({
      bootstrapResponse: productResponse,
      inputs: product,
      signal: new AbortController().signal,
    } as never);
    const onChange = vi.fn();
    (created.datasource(client.dependencies) as DataSource).onChange(onChange);

    await created.cartUpdated();

    expect(client.fetchLimitedCart).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("Buy Now updates", () => {
  const variant1: BuyNowInputsSnapshot = {
    ...store,
    variantId: "gid://shopify/ProductVariant/1",
    sellingPlanId: undefined,
  };

  function productSource(
    inputs: BuyNowInputsSnapshot,
    getCart = vi.fn(async (_request: { readonly inputs: WalletInputsSnapshot }) => "cart-id"),
    signal = new AbortController().signal,
  ) {
    const created = createWalletDatasource({
      bootstrapResponse: productResponse,
      inputs,
      signal,
      getCart,
    } as never);
    return {
      created,
      getCart,
      connect: () => created.datasource(apiClient().dependencies) as DataSource,
    };
  }

  it("hands PW the variant's shipping and the selling plan, and creates the next cart for them", async () => {
    const { created, getCart, connect } = productSource(variant1);
    const datasource = connect();
    const onChange = vi.fn();
    datasource.onChange(onChange);

    expect(created.updateBuyNow(product)).toBe(true);

    expect(onChange).toHaveBeenCalledWith({ requiresShipping: false, hasSellingPlan: true });
    await expect(datasource.getContext()).resolves.toEqual({
      requiresShipping: false,
      hasSellingPlan: true,
    });
    await datasource.getInitialCart("ShopPay", false, false);
    expect(getCart).toHaveBeenCalledWith(expect.objectContaining({ inputs: product }));

    expect(created.updateBuyNow(variant1)).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith({ requiresShipping: true, hasSellingPlan: false });
  });

  it("keeps the inputs an activation started with", async () => {
    let finish!: (cartId: string) => void;
    const getCart = vi.fn(
      (_request: { readonly inputs: WalletInputsSnapshot }) =>
        new Promise<string>((resolve) => (finish = resolve)),
    );
    const { created, connect } = productSource(variant1, getCart);
    const datasource = connect();

    const activation = datasource.getInitialCart("ApplePay", false, false);
    created.updateBuyNow(product);
    finish("cart-id");
    await activation;

    expect(getCart).toHaveBeenCalledOnce();
    expect(getCart.mock.calls[0]![0].inputs).toEqual(variant1);
  });

  it("refuses another product's variant, leaving the inputs and PW alone", async () => {
    const { created, getCart, connect } = productSource(variant1);
    const datasource = connect();
    const onChange = vi.fn();
    datasource.onChange(onChange);

    expect(
      created.updateBuyNow({ ...variant1, variantId: "gid://shopify/ProductVariant/99" }),
    ).toBe(false);

    expect(onChange).not.toHaveBeenCalled();
    await datasource.getInitialCart("ShopPay", false, false);
    expect(getCart).toHaveBeenCalledWith(expect.objectContaining({ inputs: variant1 }));
  });

  it("refuses before PW connects and after the session stops", () => {
    const controller = new AbortController();
    const { created, connect } = productSource(variant1, undefined, controller.signal);

    expect(created.updateBuyNow(product)).toBe(false);

    connect();
    controller.abort();
    expect(created.updateBuyNow(product)).toBe(false);
  });
});
