import { afterEach, describe, expect, it, vi } from "vitest";

import "./register";
import type { ShopifyAcceleratedCheckoutButtons } from "./shopify-accelerated-checkout-buttons";
import type { AcceleratedCheckoutCartRequestContext } from "./shopify-accelerated-checkout-buttons.types";
import { captureTelemetryExports } from "../test/telemetry.test-helpers";
import { setWalletAdapterFactoryForTesting } from "./wallets-adapter.test-helpers";
import { createWalletBootstrapClient } from "./wallets-bootstrap-client";
import { createWalletBootstrapInput, createWalletDatasource } from "./wallets-headless-datasource";
import { createPortableWalletsAdapterFactory } from "./wallets-portable-adapter";
import {
  createPortableWalletsRuntimeLoader,
  PORTABLE_WALLETS_CART_ELEMENT,
} from "./wallets-runtime-loader";

const tagName = "shopify-accelerated-checkout-buttons";
const variant = (id: number) => `gid://shopify/ProductVariant/${id}`;
const sellingPlan = "gid://shopify/SellingPlan/1";

// A product bootstrap lists every variant of the product.
const bootstrapResponse = {
  walletConfigs: [{ name: "shop_pay" }],
  flags: [],
  variantConfigs: [
    { id: 1, requiresShipping: true },
    { id: 2, requiresShipping: false },
  ],
  cart: null,
  buyerCountry: "CA",
  buyerCurrency: "CAD",
  // Always returned; these tests select selling plans.
  buyerConsent: {
    subscription: {
      text: "I agree to the {cancellationPolicyLink}.",
      cancellationPolicyLabel: "cancellation policy",
      cancellationPolicyUrl: "https://checkout.example.com/1/policies/subscription-policy.html",
    },
  },
};

type Context = { readonly requiresShipping: boolean; readonly hasSellingPlan: boolean };

interface FixtureDataSource {
  getInitialCart(
    instrumentName: string,
    subscriptions: boolean,
    deferred: boolean,
    sheetSignal?: AbortSignal,
  ): Promise<unknown>;
  onChange(callback: (context?: Context) => void): void;
}

/**
 * Stands in for PW's cart container: when it connects, it builds its DataSource and subscribes
 * to changes, and records each context it is handed. An activation is a `getInitialCart` call.
 */
function installHarness() {
  const containers: Array<{ readonly datasource: FixtureDataSource; readonly applied: Context[] }> =
    [];

  class FixtureCartElement extends HTMLElement {
    #factory: ((dependencies: unknown) => unknown) | undefined;

    setDataSource(factory: (dependencies: unknown) => unknown): void {
      this.#factory = factory;
    }

    setTopLevelErrorHandler(): void {}

    connectedCallback(): void {
      const datasource = this.#factory?.({
        getApiClient: () => ({
          fetchCart: async ({ id }: { readonly id: string }) => ({ id }),
          fetchLimitedCart: vi.fn(),
        }),
      }) as FixtureDataSource;
      const applied: Context[] = [];
      datasource.onChange((context) => {
        if (context) applied.push(context);
      });
      containers.push({ datasource, applied });
    }
  }
  customElements.define(`fixture-cart-${Math.random().toString(36).slice(2)}`, FixtureCartElement);

  const transport = vi.fn(async () => bootstrapResponse);
  setWalletAdapterFactoryForTesting(
    createPortableWalletsAdapterFactory({
      runtimeLoader: createPortableWalletsRuntimeLoader({
        importModule: async () => ({}),
        customElements: {
          get: (tag: string) =>
            tag === PORTABLE_WALLETS_CART_ELEMENT ? FixtureCartElement : undefined,
        },
      }),
      bootstrapClient: createWalletBootstrapClient(transport),
      createBootstrapInput: createWalletBootstrapInput,
      createDatasource: createWalletDatasource,
      readRenderOutcome: async () => ({ rendered: ["shop_pay"], failed: [] }),
    }),
  );

  return { containers, transport };
}

async function readyProduct(
  harness: ReturnType<typeof installHarness>,
  overrides: { readonly sellingPlanId?: string } = {},
) {
  const getCart = vi.fn(async (_context: AcceleratedCheckoutCartRequestContext) => ({
    cartId: "gid://shopify/Cart/created",
  }));
  const element = document.createElement(tagName) as ShopifyAcceleratedCheckoutButtons;
  element.configure({
    storeDomain: "fixture.myshopify.com",
    storefrontAccessToken: "fixture-storefront-token",
    country: "CA",
    language: "EN",
    variantId: variant(1),
    onCartRequest: getCart,
    ...overrides,
  });
  document.body.append(element);
  await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
  const renders = vi.fn();
  element.addEventListener("render", renders);
  const container = harness.containers[0]!;
  return { element, getCart, renders, container };
}

function inputsOf(
  getCart: { readonly mock: { readonly calls: ReadonlyArray<ReadonlyArray<unknown>> } },
  call: number,
): AcceleratedCheckoutCartRequestContext {
  return getCart.mock.calls[call]![0] as AcceleratedCheckoutCartRequestContext;
}

/** Lets the element's scheduled reconcile, and anything it would start, run. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve));
}

afterEach(() => {
  document.body.replaceChildren();
  setWalletAdapterFactoryForTesting();
});

describe("Buy Now updates through the real Checkout Kit layers", () => {
  it.each([
    {
      name: "a new variant",
      initial: {},
      change: { variantId: variant(2) },
      expected: { variantId: variant(2) },
      context: { requiresShipping: false, hasSellingPlan: false },
    },
    {
      name: "a selected selling plan",
      initial: {},
      change: { sellingPlanId: sellingPlan },
      expected: { variantId: variant(1), sellingPlanId: sellingPlan },
      context: { requiresShipping: true, hasSellingPlan: true },
    },
    {
      name: "a cleared selling plan",
      initial: { sellingPlanId: sellingPlan },
      change: { sellingPlanId: null },
      expected: { variantId: variant(1) },
      context: { requiresShipping: true, hasSellingPlan: false },
    },
    {
      name: "a new variant and selling plan",
      initial: {},
      change: { variantId: variant(2), sellingPlanId: sellingPlan },
      expected: { variantId: variant(2), sellingPlanId: sellingPlan },
      context: { requiresShipping: false, hasSellingPlan: true },
    },
  ])("applies $name in place", async ({ initial, change, expected, context }) => {
    const exports = captureTelemetryExports();
    const harness = installHarness();
    const { element, getCart, renders, container } = await readyProduct(harness, initial);
    const availability = element.availability;
    const pwContainer = element.querySelector(":scope > div > *");

    element.configure(change);
    await settle();

    expect(harness.transport).toHaveBeenCalledOnce();
    expect(harness.containers).toHaveLength(1);
    expect(element.querySelector(":scope > div > *")).toBe(pwContainer);
    expect(pwContainer?.isConnected).toBe(true);
    expect(element.availability).toBe(availability);
    expect(renders).not.toHaveBeenCalled();
    expect(container.applied.at(-1)).toEqual(context);
    expect(await exports.counter("checkout_kit_wallets_availability")).toHaveLength(1);

    await container.datasource.getInitialCart("ShopPay", false, false);
    expect(inputsOf(getCart, 0)).toMatchObject(expected);
    // Without a plan, the context leaves the key out rather than sending `undefined`.
    expect("sellingPlanId" in inputsOf(getCart, 0)).toBe("sellingPlanId" in expected);
  });

  it("applies a variant set through the attribute in place", async () => {
    const harness = installHarness();
    const { element, getCart, container } = await readyProduct(harness);

    element.setAttribute("variant-id", variant(2));
    await settle();

    expect(harness.transport).toHaveBeenCalledOnce();
    await container.datasource.getInitialCart("ShopPay", false, false);
    expect(inputsOf(getCart, 0).variantId).toBe(variant(2));
  });

  it("lets an activation already running finish with the variant it started with", async () => {
    const harness = installHarness();
    const { element, getCart, container } = await readyProduct(harness);
    let finish!: (result: { cartId: string }) => void;
    getCart.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));

    const activation = container.datasource.getInitialCart("ShopPay", false, false);
    await vi.waitFor(() => expect(getCart).toHaveBeenCalledOnce());
    element.variantId = variant(2);
    await settle();
    finish({ cartId: "gid://shopify/Cart/created" });

    await expect(activation).resolves.toEqual({
      cart: { id: "gid://shopify/Cart/created" },
      errors: [],
    });
    expect(inputsOf(getCart, 0).variantId).toBe(variant(1));
    await container.datasource.getInitialCart("ShopPay", false, false);
    expect(inputsOf(getCart, 1).variantId).toBe(variant(2));
  });

  it("sets the buttons up again for another product's variant", async () => {
    const harness = installHarness();
    const { element, getCart } = await readyProduct(harness);

    element.variantId = variant(99);

    await vi.waitFor(() => expect(harness.containers).toHaveLength(2));
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    expect(harness.transport).toHaveBeenCalledTimes(2);
    await harness.containers[1]!.datasource.getInitialCart("ShopPay", false, false);
    expect(inputsOf(getCart, 0).variantId).toBe(variant(99));
  });

  it("sets the buttons up again for a variant change while they're still loading", async () => {
    const harness = installHarness();
    let respond!: (response: unknown) => void;
    harness.transport.mockImplementationOnce(
      () => new Promise((resolve) => (respond = resolve)) as never,
    );
    const element = document.createElement(tagName) as ShopifyAcceleratedCheckoutButtons;
    element.configure({
      storeDomain: "fixture.myshopify.com",
      storefrontAccessToken: "fixture-storefront-token",
      country: "CA",
      language: "EN",
      variantId: variant(1),
      onCartRequest: vi.fn(async () => ({ cartId: "gid://shopify/Cart/created" })),
    });
    document.body.append(element);
    await vi.waitFor(() => expect(harness.transport).toHaveBeenCalledOnce());

    element.variantId = variant(2);
    respond(bootstrapResponse);

    await vi.waitFor(() => expect(harness.transport).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    expect(harness.containers).toHaveLength(1);
  });
});

describe("PW's sheet signal through the real Checkout Kit layers", () => {
  it("names PayPal for getCart and its metric when PW passes the sheet's signal fourth", async () => {
    const exports = captureTelemetryExports();
    const harness = installHarness();
    const { getCart, container } = await readyProduct(harness);

    await container.datasource.getInitialCart("PayPal", false, false, new AbortController().signal);

    expect(getCart).toHaveBeenCalledWith(expect.objectContaining({ wallet: "paypal" }));
    expect(await exports.counter("checkout_kit_wallets_get_cart_result")).toMatchObject([
      { attributes: { outcome: "cart", wallet: "paypal" }, count: "1" },
    ]);
  });

  it("aborts the merchant's getCart when the buyer closes the sheet, and reports nothing", async () => {
    const exports = captureTelemetryExports();
    const harness = installHarness();
    const { element, getCart, container } = await readyProduct(harness);
    const errors = vi.fn();
    element.addEventListener("error", errors);
    let merchantSignal: AbortSignal | undefined;
    getCart.mockImplementationOnce(({ signal }) => {
      merchantSignal = signal;
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
          once: true,
        });
      });
    });
    const sheet = new AbortController();

    const activation = container.datasource.getInitialCart("PayPal", false, false, sheet.signal);
    await vi.waitFor(() => expect(getCart).toHaveBeenCalledOnce());
    sheet.abort();

    await expect(activation).rejects.toMatchObject({ name: "AbortError" });
    expect(merchantSignal!.aborted).toBe(true);
    expect(errors).not.toHaveBeenCalled();
    expect(await exports.counter("checkout_kit_wallets_get_cart_result")).toStrictEqual([]);
  });
});
