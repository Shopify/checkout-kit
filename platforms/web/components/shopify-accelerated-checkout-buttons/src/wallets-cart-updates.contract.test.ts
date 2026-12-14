import { afterEach, describe, expect, it, vi } from "vitest";

import "./register";
import type { ShopifyAcceleratedCheckoutButtons } from "./shopify-accelerated-checkout-buttons";
import { captureTelemetryExports } from "../test/telemetry.test-helpers";
import { setWalletAdapterFactoryForTesting } from "./wallets-adapter.test-helpers";
import { createWalletBootstrapClient } from "./wallets-bootstrap-client";
import {
  CART_REFRESH_DEADLINE_MS,
  createWalletBootstrapInput,
  createWalletDatasource,
} from "./wallets-headless-datasource";
import { createPortableWalletsAdapterFactory } from "./wallets-portable-adapter";
import type { PortableWalletsRenderOutcome } from "./wallets-render-outcome";
import {
  createPortableWalletsRuntimeLoader,
  PORTABLE_WALLETS_CART_ELEMENT,
} from "./wallets-runtime-loader";

const tagName = "shopify-accelerated-checkout-buttons";
const cartId = "gid://shopify/Cart/fixture?key=fixture";

const bootstrapResponse = {
  walletConfigs: [{ name: "shop_pay" }],
  flags: [],
  variantConfigs: [],
  cart: { requiresShipping: false, hasSellingPlan: false },
  buyerCountry: "CA",
  buyerCurrency: "CAD",
};

type Context = { readonly requiresShipping: boolean; readonly hasSellingPlan: boolean };

/**
 * Stands in for PW's cart container: when it connects, it builds its DataSource with its own
 * Storefront API client and subscribes to changes, then applies a context it is handed.
 */
function installHarness() {
  const limitedCart = vi.fn(async (_request: { readonly id: string }) => ({
    shippingRequired: false,
    sellingPlan: false,
  }));
  const applied: Context[] = [];
  let emitOutcome!: (outcome: PortableWalletsRenderOutcome) => void;
  const outcome = new Promise<PortableWalletsRenderOutcome>((resolve) => (emitOutcome = resolve));

  class FixtureCartElement extends HTMLElement {
    #factory: ((dependencies: unknown) => unknown) | undefined;

    setDataSource(factory: (dependencies: unknown) => unknown): void {
      this.#factory = factory;
    }

    setTopLevelErrorHandler(): void {}

    connectedCallback(): void {
      const datasource = this.#factory?.({
        getApiClient: () => ({ fetchCart: vi.fn(), fetchLimitedCart: limitedCart }),
      }) as { onChange(callback: (context?: Context) => void): void };
      datasource.onChange((context) => {
        if (context) applied.push(context);
      });
    }
  }
  const name = `fixture-cart-${Math.random().toString(36).slice(2)}`;
  customElements.define(name, FixtureCartElement);

  setWalletAdapterFactoryForTesting(
    createPortableWalletsAdapterFactory({
      runtimeLoader: createPortableWalletsRuntimeLoader({
        importModule: async () => ({}),
        customElements: {
          get: (tag: string) =>
            tag === PORTABLE_WALLETS_CART_ELEMENT ? FixtureCartElement : undefined,
        },
      }),
      bootstrapClient: createWalletBootstrapClient(async () => bootstrapResponse),
      createBootstrapInput: createWalletBootstrapInput,
      createDatasource: createWalletDatasource,
      readRenderOutcome: () => outcome,
    }),
  );

  return { applied, emitOutcome, limitedCart };
}

async function readyCart(harness: ReturnType<typeof installHarness>) {
  const element = document.createElement(tagName) as ShopifyAcceleratedCheckoutButtons;
  element.configure({
    storeDomain: "fixture.myshopify.com",
    storefrontAccessToken: "fixture-storefront-token",
    country: "CA",
    language: "EN",
    cartId,
  });
  document.body.append(element);
  harness.emitOutcome({ rendered: ["shop_pay"], failed: [] });
  await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
  return element;
}

afterEach(() => {
  document.body.replaceChildren();
  setWalletAdapterFactoryForTesting();
});

describe("cart updates through the real Checkout Kit layers", () => {
  it("re-reads the cart's flags and hands them to PW without restarting", async () => {
    const harness = installHarness();
    const element = await readyCart(harness);
    harness.limitedCart.mockResolvedValueOnce({ shippingRequired: true, sellingPlan: true });

    element.cartUpdated();

    await vi.waitFor(() =>
      expect(harness.applied).toEqual([{ requiresShipping: true, hasSellingPlan: true }]),
    );
    expect(harness.limitedCart).toHaveBeenCalledWith({ id: cartId, instrumentName: "Unknown" });
    expect(element.availability.state).toBe("ready");
    expect(element.error).toBeUndefined();
  });

  it("reports an interaction error when the cart can't be read, and keeps the buttons", async () => {
    const exports = captureTelemetryExports();
    const harness = installHarness();
    const element = await readyCart(harness);
    harness.limitedCart.mockRejectedValueOnce(new Error("Limited cart query returned no response"));

    element.cartUpdated();

    await vi.waitFor(() => expect(element.error).toEqual({ code: "sdk_error" }));
    expect(harness.applied).toEqual([]);
    expect(element.availability.state).toBe("ready");
    expect(await exports.counter("checkout_kit_wallets_cart_update_result")).toStrictEqual([
      {
        attributes: {
          product: "accelerated_checkouts",
          platform: "web",
          surface: "headless",
          mode: "cart",
          result: "failure",
          reason: "error",
        },
        count: "1",
      },
    ]);
  });

  it("coalesces updates that arrive while one is in flight", async () => {
    const harness = installHarness();
    const element = await readyCart(harness);
    let respond!: (cart: unknown) => void;
    harness.limitedCart.mockImplementationOnce(
      () => new Promise((resolve) => (respond = resolve as (cart: unknown) => void)) as never,
    );

    element.cartUpdated();
    await vi.waitFor(() => expect(harness.limitedCart).toHaveBeenCalledOnce());
    element.cartUpdated();
    element.cartUpdated();
    respond({ shippingRequired: true, sellingPlan: false });

    await vi.waitFor(() => expect(harness.limitedCart).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(harness.applied).toHaveLength(2));
  });

  it("moves on from a cart update that never settles", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const harness = installHarness();
      const element = await readyCart(harness);
      harness.limitedCart.mockImplementationOnce(() => new Promise(() => {}) as never);
      harness.limitedCart.mockResolvedValueOnce({ shippingRequired: true, sellingPlan: true });

      element.cartUpdated();
      await vi.waitFor(() => expect(harness.limitedCart).toHaveBeenCalledOnce());
      element.cartUpdated();
      await vi.advanceTimersByTimeAsync(CART_REFRESH_DEADLINE_MS);

      await vi.waitFor(() => expect(harness.limitedCart).toHaveBeenCalledTimes(2));
      await vi.waitFor(() =>
        expect(harness.applied).toEqual([{ requiresShipping: true, hasSellingPlan: true }]),
      );
      expect(element.availability.state).toBe("ready");
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts a cart update that passes its deadline as one timeout failure", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const exports = captureTelemetryExports();
      const harness = installHarness();
      const element = await readyCart(harness);
      harness.limitedCart.mockImplementationOnce(() => new Promise(() => {}) as never);

      element.cartUpdated();
      await vi.waitFor(() => expect(harness.limitedCart).toHaveBeenCalledOnce());
      await vi.advanceTimersByTimeAsync(CART_REFRESH_DEADLINE_MS);

      await vi.waitFor(() => expect(element.error).toEqual({ code: "sdk_error" }));
      expect(await exports.counter("checkout_kit_wallets_cart_update_result")).toStrictEqual([
        {
          attributes: {
            product: "accelerated_checkouts",
            platform: "web",
            surface: "headless",
            mode: "cart",
            result: "failure",
            reason: "timeout",
          },
          count: "1",
        },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
