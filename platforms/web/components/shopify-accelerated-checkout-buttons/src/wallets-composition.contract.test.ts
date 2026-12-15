import { afterEach, describe, expect, it, vi } from "vitest";

import * as walletsTelemetry from "./wallets-metrics";
import { captureTelemetryExports, mockTelemetry } from "../test/telemetry.test-helpers";

import "./register";
import { setWalletAdapterFactoryForTesting } from "./wallets-adapter.test-helpers";
import {
  createWalletBootstrapClient,
  type WalletBootstrapTransportRequest,
} from "./wallets-bootstrap-client";
import {
  createPortableWalletsAdapterFactory,
  type PortableWalletsAdapterServices,
} from "./wallets-portable-adapter";
import {
  createPortableWalletsRuntimeLoader,
  PORTABLE_WALLETS_CART_ELEMENT,
} from "./wallets-runtime-loader";
import type {
  PortableWalletsRenderOutcome,
  PortableWalletsRenderOutcomeReader,
} from "./wallets-render-outcome";
import { type ShopifyAcceleratedCheckoutButtons } from "./index";
import type {
  ShopifyAcceleratedCheckoutErrorEvent,
  ShopifyAcceleratedCheckoutRenderEvent,
} from "./wallets-events";
import type {
  AcceleratedCheckoutConfiguration,
  WalletInputsSnapshot,
} from "./shopify-accelerated-checkout-buttons.types";
import { TEST_BUYER_CONSENT } from "../test/fixtures/buyer-consent";

type DatasourceRequest = Parameters<PortableWalletsAdapterServices["createDatasource"]>[0];

const tagName = "shopify-accelerated-checkout-buttons";
const commonConfiguration = {
  storeDomain: "fixture-store.example",
  country: "CA",
  language: "EN",
} as const;

interface FixtureTerminalError {
  readonly code: string;
  readonly wallet?: string;
  readonly localizedMessage?: string;
}

interface FixtureErrorHandler {
  onTerminalError(context: FixtureTerminalError): void;
}

// What each fixture child's reader settles with, by element.
const renderOutcomes = new WeakMap<Element, Promise<PortableWalletsRenderOutcome>>();
const readFixtureRenderOutcome: PortableWalletsRenderOutcomeReader = async ({ element }) =>
  await renderOutcomes.get(element)!;

function fixtureChild() {
  const element = document.createElement("div");
  let emitOutcome!: (outcome: PortableWalletsRenderOutcome) => void;
  renderOutcomes.set(element, new Promise((resolve) => (emitOutcome = resolve)));
  let errorHandler: FixtureErrorHandler | undefined;

  return {
    element: Object.assign(element, {
      setDataSource: vi.fn(),
      setTopLevelErrorHandler: vi.fn((handler: FixtureErrorHandler) => (errorHandler = handler)),
    }),
    emitOutcome,
    emitError: (context: FixtureTerminalError) => errorHandler?.onTerminalError(context),
  };
}

function installCompositionHarness() {
  const bootstrapResponse = Object.freeze({
    configuration: Object.freeze({
      walletConfigs: Object.freeze([{ name: "shop_pay" }, { name: "apple_pay" }]),
      buyerCountry: "CA",
      buyerCurrency: "CAD",
      accessToken: "fixture-storefront-token",
    }),
    context: Object.freeze({ requiresShipping: true, hasSellingPlan: false }),
    expectedWalletCount: 2,
    // The bootstrap always returns it; this product test selects a selling plan.
    buyerConsent: TEST_BUYER_CONSENT,
  });
  const children: Array<ReturnType<typeof fixtureChild>> = [];
  // Stands in for PW's registered cart container: each `new` makes a fixture child.
  const CartElement = vi.fn(function () {
    const child = fixtureChild();
    children.push(child);
    return child.element;
  }) as unknown as CustomElementConstructor;
  Object.assign(CartElement.prototype, {
    setDataSource() {},
    setTopLevelErrorHandler() {},
  });
  const importModule = vi.fn(async () => ({}));
  const transport = vi.fn(async (_request: WalletBootstrapTransportRequest) => bootstrapResponse);
  const leases: Array<{
    readonly datasource: () => unknown;
    readonly getCart: DatasourceRequest["getCart"];
    readonly release: ReturnType<typeof vi.fn>;
  }> = [];
  const createDatasource = vi.fn((request: DatasourceRequest) => {
    const lease = {
      datasource: vi.fn(() => Object.freeze({ session: leases.length })),
      getCart: request.getCart,
      release: vi.fn(),
    };
    leases.push(lease);
    return lease;
  });

  setWalletAdapterFactoryForTesting(
    createPortableWalletsAdapterFactory({
      runtimeLoader: createPortableWalletsRuntimeLoader({
        importModule,
        customElements: {
          get: (name: string) => (name === PORTABLE_WALLETS_CART_ELEMENT ? CartElement : undefined),
        },
      }),
      bootstrapClient: createWalletBootstrapClient(transport),
      createBootstrapInput: ({ response }) => {
        if (response !== bootstrapResponse) throw new Error("Unexpected bootstrap fixture.");
        return bootstrapResponse;
      },
      createDatasource,
      readRenderOutcome: readFixtureRenderOutcome,
    }),
  );

  return {
    bootstrapResponse,
    children,
    createDatasource,
    importModule,
    CartElement,
    leases,
    transport,
  };
}

function createElement(): ShopifyAcceleratedCheckoutButtons {
  return document.createElement(tagName);
}

function renderEventsFor(element: ShopifyAcceleratedCheckoutButtons) {
  const events: ShopifyAcceleratedCheckoutRenderEvent[] = [];
  element.addEventListener("render", (event) => events.push(event));
  return events;
}

async function waitForChildren(
  harness: ReturnType<typeof installCompositionHarness>,
  count: number,
): Promise<void> {
  await vi.waitFor(() => expect(harness.children).toHaveLength(count));
}

afterEach(() => {
  document.body.replaceChildren();
  setWalletAdapterFactoryForTesting();
  vi.restoreAllMocks();
});

describe("accelerated checkout Portable Wallets composition contract", () => {
  it.each([
    {
      mode: "product",
      configuration: {
        ...commonConfiguration,
        storefrontAccessToken: "fixture-storefront-token",
        variantId: "gid://shopify/ProductVariant/1",
        sellingPlanId: "gid://shopify/SellingPlan/1",
        onCartRequest: vi.fn(async () => ({ cartId: "fixture-cart" })),
        walletCount: 2,
      },
      expectedInputs: {
        ...commonConfiguration,
        cartId: undefined,
        variantId: "gid://shopify/ProductVariant/1",
        sellingPlanId: "gid://shopify/SellingPlan/1",
      },
      expectedDescriptor: {
        ...commonConfiguration,
        storefrontAccessToken: "fixture-storefront-token",
        variantId: "gid://shopify/ProductVariant/1",
        sellingPlanId: "gid://shopify/SellingPlan/1",
        walletCount: 2,
      },
    },
    {
      mode: "cart",
      configuration: {
        ...commonConfiguration,
        storefrontAccessToken: "fixture-storefront-token",
        cartId: "opaque-cart-reference",
      },
      expectedInputs: {
        ...commonConfiguration,
        cartId: "opaque-cart-reference",
        variantId: undefined,
        sellingPlanId: undefined,
      },
      expectedDescriptor: {
        storeDomain: commonConfiguration.storeDomain,
        country: commonConfiguration.country,
        language: commonConfiguration.language,
        cartId: "opaque-cart-reference",
        storefrontAccessToken: "fixture-storefront-token",
      },
    },
  ])(
    "carries a $mode configuration through the real CK layers and publishes a filtered outcome",
    async ({ configuration, expectedDescriptor, expectedInputs, mode }) => {
      const harness = installCompositionHarness();
      const element = createElement();
      const renderEvents = renderEventsFor(element);

      element.configure(configuration as AcceleratedCheckoutConfiguration);
      document.body.append(element);
      await waitForChildren(harness, 1);

      expect(harness.transport).toHaveBeenCalledWith({
        ...expectedDescriptor,
        signal: expect.any(AbortSignal),
      });
      const transportDescriptor = harness.transport.mock.calls[0]![0];
      expect(transportDescriptor).not.toHaveProperty("type");
      // The server uses the country's market currency, in both modes.
      expect(transportDescriptor).not.toHaveProperty("currency");

      const datasourceCall = harness.createDatasource.mock.calls[0]![0];
      expect(datasourceCall).toMatchObject({
        bootstrapResponse: harness.bootstrapResponse,
        inputs: expectedInputs satisfies Readonly<WalletInputsSnapshot>,
        signal: expect.any(AbortSignal),
      });
      expect(Object.hasOwn(datasourceCall, "getCart")).toBe(mode === "product");
      if (mode === "product") {
        // eslint-disable-next-line vitest/no-conditional-expect
        expect(datasourceCall.getCart).toBeTypeOf("function");
      }
      const child = harness.children[0]!.element;
      expect(child.getAttribute("wallet-configs")).toBe(
        '[{"name":"shop_pay"},{"name":"apple_pay"}]',
      );
      expect(child.hasAttribute("requires-shipping")).toBe(true);
      expect(child.getAttribute("page-type")).toBe(mode === "product" ? "product" : null);
      expect(child.setDataSource).toHaveBeenCalledWith(harness.leases[0]!.datasource);

      harness.children[0]!.emitOutcome({
        rendered: ["future_wallet", "apple_pay"],
        failed: ["paypal"],
      });

      const availability = {
        state: "ready",
        wallets: ["apple_pay"],
        failed: ["paypal"],
      } as const;
      await vi.waitFor(() => expect(element.availability).toEqual(availability));
      expect(renderEvents).toHaveLength(1);
      expect(renderEvents[0]!.detail).toEqual({ availability });
      expect(renderEvents[0]!.bubbles).toBe(false);
      expect(renderEvents[0]!.composed).toBe(true);
      expect(harness.importModule).toHaveBeenCalledOnce();
    },
  );

  it("publishes and records a setup error when every wallet fails to render", async () => {
    const telemetry = walletsTelemetry.createWalletsTelemetry(mockTelemetry());
    vi.spyOn(walletsTelemetry, "createWalletsTelemetry").mockReturnValue(telemetry);
    const availabilityReport = vi.spyOn(telemetry, "recordWalletsAvailability");
    const setupDuration = vi.spyOn(telemetry, "recordWalletsSetupDuration");
    const errorReport = vi.spyOn(telemetry, "recordWalletsError");
    const harness = installCompositionHarness();
    const element = createElement();
    const renderEvents = renderEventsFor(element);
    const errorEvents: ShopifyAcceleratedCheckoutErrorEvent[] = [];
    const eventOrder: string[] = [];
    element.addEventListener("error", (event) => {
      errorEvents.push(event as ShopifyAcceleratedCheckoutErrorEvent);
      eventOrder.push("error");
    });
    element.addEventListener("render", () => eventOrder.push("render"));

    element.configure({
      ...commonConfiguration,
      storefrontAccessToken: "fixture-storefront-token",
      variantId: "gid://shopify/ProductVariant/1",
      onCartRequest: vi.fn(async () => ({ cartId: "fixture-cart" })),
    });
    document.body.append(element);
    await waitForChildren(harness, 1);
    harness.children[0]!.emitOutcome({ rendered: [], failed: ["shop_pay", "apple_pay"] });

    const availability = { state: "unavailable", reason: "setup_error" } as const;
    const error = { code: "wallet_provider_unavailable" } as const;
    await vi.waitFor(() => expect(element.availability).toEqual(availability));
    expect(element.error).toEqual(error);
    expect(errorEvents).toHaveLength(1);
    expect(errorEvents[0]!.detail).toEqual({ error });
    expect(renderEvents).toHaveLength(1);
    expect(renderEvents[0]!.detail).toEqual({ availability });
    expect(eventOrder).toEqual(["error", "render"]);
    expect(availabilityReport).toHaveBeenCalledExactlyOnceWith({
      surface: "headless",
      mode: "buy_now",
      ...availability,
    });
    expect(errorReport).toHaveBeenCalledExactlyOnceWith({
      surface: "headless",
      mode: "buy_now",
      ...error,
      // Telemetry keeps the phase, which the public error no longer has.
      phase: "initialization",
    });
    expect(setupDuration).toHaveBeenCalledOnce();
    expect(harness.leases[0]!.release).toHaveBeenCalledOnce();
  });

  it.each<[string, AcceleratedCheckoutConfiguration]>([
    ["an unsafe wallet count", { walletCount: Number.MAX_SAFE_INTEGER + 1 }],
  ])("rejects %s before loading or transport", async (_name, invalidInput) => {
    const harness = installCompositionHarness();
    const element = createElement();

    element.configure({
      ...commonConfiguration,
      storefrontAccessToken: "fixture-storefront-token",
      variantId: "gid://shopify/ProductVariant/1",
      onCartRequest: vi.fn(async () => ({ cartId: "fixture-cart" })),
      ...invalidInput,
    } as AcceleratedCheckoutConfiguration);
    document.body.append(element);

    await vi.waitFor(() => expect(element.error).toEqual({ code: "configuration_invalid" }));
    expect(harness.importModule).not.toHaveBeenCalled();
    expect(harness.transport).not.toHaveBeenCalled();
  });

  it("omits an unset wallet count from the Buy Now bootstrap request", async () => {
    const harness = installCompositionHarness();
    const element = createElement();

    element.configure({
      ...commonConfiguration,
      storefrontAccessToken: "fixture-storefront-token",
      variantId: "gid://shopify/ProductVariant/1",
      onCartRequest: vi.fn(async () => ({ cartId: "fixture-cart" })),
    });
    document.body.append(element);
    await waitForChildren(harness, 1);

    expect(harness.transport.mock.calls[0]![0]).not.toHaveProperty("walletCount");
  });

  it("omits an uncapped wallet count from the cart bootstrap request", async () => {
    const harness = installCompositionHarness();
    const element = createElement();

    element.configure({
      ...commonConfiguration,
      storefrontAccessToken: "fixture-storefront-token",
      cartId: "opaque-cart-reference",
    });
    document.body.append(element);
    await waitForChildren(harness, 1);

    const descriptor = harness.transport.mock.calls[0]![0];
    expect(descriptor).not.toHaveProperty("walletCount");

    harness.children[0]!.emitOutcome({
      rendered: ["future_wallet", "paypal"],
      failed: [],
    });
    await vi.waitFor(() =>
      expect(element.availability).toEqual({
        state: "ready",
        wallets: ["paypal"],
        failed: [],
      }),
    );
  });

  it("rejects a padded opaque cart identifier before transport and reports the public error", async () => {
    const harness = installCompositionHarness();
    const element = createElement();
    const errorEvents: ShopifyAcceleratedCheckoutErrorEvent[] = [];
    element.addEventListener("error", (event) => errorEvents.push(event));

    element.configure({
      ...commonConfiguration,
      storefrontAccessToken: "fixture-storefront-token",
      cartId: " opaque-cart-reference",
    });
    document.body.append(element);

    await vi.waitFor(() => expect(element.error).toEqual({ code: "configuration_invalid" }));
    expect(harness.transport).not.toHaveBeenCalled();
    expect(harness.CartElement).not.toHaveBeenCalled();
    expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" });
    expect(errorEvents).toHaveLength(1);
    expect(errorEvents[0]!.detail).toEqual({ error: element.error });
    expect(errorEvents[0]!.bubbles).toBe(false);
    expect(errorEvents[0]!.composed).toBe(true);

    element.cartId = "opaque-cart-reference";
    await waitForChildren(harness, 1);
    harness.children[0]!.emitOutcome({ rendered: ["shop_pay"], failed: [] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
  });

  it("tears down superseded PW state and ignores its stale render outcome", async () => {
    const harness = installCompositionHarness();
    const element = createElement();
    const renderEvents = renderEventsFor(element);

    element.configure({
      ...commonConfiguration,
      storefrontAccessToken: "fixture-storefront-token",
      variantId: "gid://shopify/ProductVariant/1",
      onCartRequest: vi.fn(async () => ({ cartId: "fixture-cart" })),
    });
    document.body.append(element);
    await waitForChildren(harness, 1);

    element.variantId = "gid://shopify/ProductVariant/2";
    await waitForChildren(harness, 2);

    expect(harness.leases[0]!.release).toHaveBeenCalledOnce();
    expect(harness.children[0]!.element.isConnected).toBe(false);
    const firstDatasourceRequest = harness.createDatasource.mock.calls[0]![0];
    expect(firstDatasourceRequest.signal.aborted).toBe(true);

    harness.children[0]!.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    expect(renderEvents).toHaveLength(0);

    harness.children[1]!.emitOutcome({ rendered: ["paypal"], failed: [] });
    await vi.waitFor(() =>
      expect(element.availability).toEqual({
        state: "ready",
        wallets: ["paypal"],
        failed: [],
      }),
    );
    expect(renderEvents).toHaveLength(1);
  });

  it("resets an interaction error without an event when the next buy-now attempt quietly fails to get a cart", async () => {
    const harness = installCompositionHarness();
    const element = createElement();
    const renderEvents = renderEventsFor(element);
    const errorEvents: ShopifyAcceleratedCheckoutErrorEvent[] = [];
    element.addEventListener("error", (event) => errorEvents.push(event));
    const getCart = vi.fn(async (): Promise<{ cartId: string }> => {
      throw new Error("Sold out");
    });
    const inputs = { ...commonConfiguration, variantId: "gid://shopify/ProductVariant/1" };
    element.configure({
      ...inputs,
      storefrontAccessToken: "fixture-storefront-token",
      onCartRequest: getCart,
    });
    document.body.append(element);
    await waitForChildren(harness, 1);
    harness.children[0]!.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    harness.children[0]!.emitError({ code: "wallet_out_of_stock_error" });
    const interactionError = { code: "merchandise_unavailable" };
    expect(element.error).toEqual(interactionError);
    expect(errorEvents.map((event) => event.detail)).toEqual([{ error: interactionError }]);

    const datasource = harness.leases[0]!;
    if (!datasource.getCart) throw new Error("Expected a Buy Now datasource");
    const request = {
      inputs,
      wallet: "apple_pay",
      signal: new AbortController().signal,
    };
    await expect(datasource.getCart(request)).rejects.toThrow(
      "The merchant's onCartRequest failed.",
    );

    expect(getCart).toHaveBeenCalledExactlyOnceWith({
      ...inputs,
      wallet: "apple_pay",
      signal: expect.any(AbortSignal),
    });
    expect(errorEvents.map((event) => event.detail)).toEqual([{ error: interactionError }]);
    expect(element.error).toBeUndefined();
    expect(element.availability).toEqual({ state: "ready", wallets: ["apple_pay"], failed: [] });
    expect(renderEvents).toHaveLength(1);
  });

  it("reports PW's data source error as sdk_error, and its generic error as unknown", async () => {
    const harness = installCompositionHarness();
    const element = createElement();
    const errorEvents: ShopifyAcceleratedCheckoutErrorEvent[] = [];
    element.addEventListener("error", (event) => errorEvents.push(event));
    const getCart = vi.fn(async (): Promise<{ cartId: string }> => {
      throw new Error("No cart");
    });
    const inputs = { ...commonConfiguration, variantId: "gid://shopify/ProductVariant/1" };
    element.configure({
      ...inputs,
      storefrontAccessToken: "fixture-storefront-token",
      onCartRequest: getCart,
    });
    document.body.append(element);
    await waitForChildren(harness, 1);
    harness.children[0]!.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    const datasource = harness.leases[0]!;
    if (!datasource.getCart) throw new Error("Expected a Buy Now datasource");
    const request = {
      inputs,
      wallet: "apple_pay",
      signal: new AbortController().signal,
    };
    await expect(datasource.getCart(request)).rejects.toThrow(
      "The merchant's onCartRequest failed.",
    );
    // The data source then returns `data_source_failed`, which PW reports with its own code.
    const message = "Checkout is currently unavailable.";
    harness.children[0]!.emitError({ code: "wallet_data_source_error", localizedMessage: message });
    // The element keeps no state: PW's next generic error is still its own.
    harness.children[0]!.emitError({ code: "wallet_generic_error", localizedMessage: message });

    expect(errorEvents.map((event) => event.detail)).toEqual([
      { error: { code: "sdk_error", message } },
      { error: { code: "unknown", message } },
    ]);
  });

  it("labels a Buy it now getCart result and terminal error with buy_it_now", async () => {
    const exports = captureTelemetryExports();
    const harness = installCompositionHarness();
    const element = createElement();
    const getCart = vi.fn(async () => ({ cartId: "fixture-cart" }));
    const inputs = { ...commonConfiguration, variantId: "gid://shopify/ProductVariant/1" };
    element.configure({
      ...inputs,
      storefrontAccessToken: "fixture-storefront-token",
      onCartRequest: getCart,
    });
    document.body.append(element);
    await waitForChildren(harness, 1);
    harness.children[0]!.emitOutcome({ rendered: ["buy_it_now"], failed: [] });
    await vi.waitFor(() =>
      expect(element.availability).toEqual({
        state: "ready",
        wallets: ["buy_it_now"],
        failed: [],
      }),
    );

    // PW's data source names its `BuyItNow` instrument `buy_it_now` for the merchant's getCart.
    const datasource = harness.leases[0]!;
    if (!datasource.getCart) throw new Error("Expected a Buy Now datasource");
    const request = {
      inputs,
      wallet: "buy_it_now",
      signal: new AbortController().signal,
    };
    await expect(datasource.getCart(request)).resolves.toBe("fixture-cart");
    // PW's terminal error names the instrument.
    harness.children[0]!.emitError({ code: "wallet_generic_error", wallet: "BuyItNow" });

    const identity = {
      surface: "headless",
      mode: "buy_now",
      product: "accelerated_checkouts",
      platform: "web",
    };
    expect(await exports.counter("checkout_kit_wallets_get_cart_result")).toStrictEqual([
      { attributes: { ...identity, outcome: "cart", wallet: "buy_it_now" }, count: "1" },
    ]);
    expect(await exports.counter("checkout_kit_wallets_error")).toStrictEqual([
      {
        attributes: {
          ...identity,
          code: "unknown",
          phase: "interaction",
          wallet: "buy_it_now",
          input: "none",
        },
        count: "1",
      },
    ]);
  });

  it("labels a More payment options getCart result and terminal error with more_payment_options", async () => {
    const exports = captureTelemetryExports();
    const harness = installCompositionHarness();
    const element = createElement();
    const getCart = vi.fn(async () => ({ cartId: "fixture-cart" }));
    const inputs = { ...commonConfiguration, variantId: "gid://shopify/ProductVariant/1" };
    element.configure({
      ...inputs,
      storefrontAccessToken: "fixture-storefront-token",
      onCartRequest: getCart,
    });
    document.body.append(element);
    await waitForChildren(harness, 1);
    harness.children[0]!.emitOutcome({ rendered: ["shop_pay"], failed: [] });
    await vi.waitFor(() => expect(element.availability).toMatchObject({ state: "ready" }));

    // The link under the wallets: PW's `MoreOptions` instrument, which the data source names
    // `more_payment_options` for the merchant's getCart.
    const datasource = harness.leases[0]!;
    if (!datasource.getCart) throw new Error("Expected a Buy Now datasource");
    const request = {
      inputs,
      wallet: "more_payment_options",
      signal: new AbortController().signal,
    };
    await expect(datasource.getCart(request)).resolves.toBe("fixture-cart");
    harness.children[0]!.emitError({ code: "wallet_generic_error", wallet: "MoreOptions" });

    const identity = {
      surface: "headless",
      mode: "buy_now",
      product: "accelerated_checkouts",
      platform: "web",
    };
    expect(await exports.counter("checkout_kit_wallets_get_cart_result")).toStrictEqual([
      { attributes: { ...identity, outcome: "cart", wallet: "more_payment_options" }, count: "1" },
    ]);
    expect(await exports.counter("checkout_kit_wallets_error")).toStrictEqual([
      {
        attributes: {
          ...identity,
          code: "unknown",
          phase: "interaction",
          wallet: "more_payment_options",
          input: "none",
        },
        count: "1",
      },
    ]);
  });

  it("gives PW's cart container the surface label of the buttons' exported metrics", async () => {
    const exports = captureTelemetryExports();
    const harness = installCompositionHarness();
    const element = createElement();
    element.configure({
      ...commonConfiguration,
      storefrontAccessToken: "fixture-storefront-token",
      cartId: "gid://shopify/Cart/1",
    });
    document.body.append(element);
    await waitForChildren(harness, 1);
    harness.children[0]!.emitOutcome({ rendered: ["shop_pay"], failed: [] });
    await vi.waitFor(() => expect(element.availability?.state).toBe("ready"));

    const [availability] = await exports.counter("checkout_kit_wallets_availability");
    expect(availability?.attributes.surface).toBe("headless");
    expect(harness.children[0]!.element.getAttribute("surface")).toBe(
      availability?.attributes.surface,
    );
  });

  it("reports mapped terminal errors after wallets render", async () => {
    const harness = installCompositionHarness();
    const element = createElement();
    const errors: Array<CustomEvent<{ code: string; message?: string }>> = [];
    element.addEventListener("error", (event: Event) => {
      errors.push(event as CustomEvent);
    });

    element.configure({
      ...commonConfiguration,
      storefrontAccessToken: "fixture-storefront-token",
      cartId: "gid://shopify/Cart/1",
    });
    document.body.append(element);
    await waitForChildren(harness, 1);
    harness.children[0]!.emitOutcome({ rendered: ["shop_pay", "apple_pay"], failed: [] });
    await vi.waitFor(() => expect(element.availability?.state).toBe("ready"));

    harness.children[0]!.emitError({
      code: "wallet_out_of_stock_error",
      wallet: "buy_with_prime",
      localizedMessage: "This item is no longer available.",
    });

    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(errors[0]!.detail).toEqual({
      error: {
        code: "merchandise_unavailable",
        message: "This item is no longer available.",
      },
    });
  });
});
