import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { setupErrorStage } from "./wallets-metrics";

import {
  createPortableWalletsAdapter,
  createPortableWalletsAdapterFactory,
  type PortableWalletsAdapterServices,
} from "./wallets-portable-adapter";
import {
  createPortableWalletsRuntimeLoader,
  PORTABLE_WALLETS_CART_ELEMENT,
  portableWalletsRuntimeLoader,
  PortableWalletsRuntimeError,
  type PortableWalletsCartElement,
  type PortableWalletsElements,
  type PortableWalletsRuntimeLoader,
} from "./wallets-runtime-loader";
import { WalletBootstrapError } from "./wallets-bootstrap-client";
import type {
  PortableWalletsRenderOutcome,
  PortableWalletsRenderOutcomeReader,
} from "./wallets-render-outcome";
import type {
  WalletAdapter,
  WalletAdapterCartContext,
  WalletAdapterRequest,
} from "./wallets-adapter";
import type { GetCart, GetCartRequest } from "./shopify-accelerated-checkout-buttons.types";
import { resolveWalletConfiguration } from "./wallets-configuration";
import { WalletSessionController } from "./wallets-session-controller";
import { TEST_BUYER_CONSENT } from "../test/fixtures/buyer-consent";

const currentConfiguration = Object.freeze({
  walletConfigs: Object.freeze([{ name: "apple_pay" }]),
  buyerCountry: "CA",
  buyerCurrency: "CAD",
  accessToken: "fixture-storefront-token",
});
const currentContext = Object.freeze({ requiresShipping: true, hasSellingPlan: false });
const bootstrapInput = Object.freeze({
  configuration: currentConfiguration,
  context: currentContext,
  expectedWalletCount: 1,
});
const opaqueBootstrapResponse = Object.freeze({ fixture: "wallet-bootstrap-response" });

function adapterRequest(overrides: Partial<WalletAdapterRequest> = {}): WalletAdapterRequest {
  return {
    mode: "buy_now",
    credentials: { storefrontAccessToken: "fixture-storefront-token" },
    walletCount: 1,
    layout: "horizontal",
    disabled: false,
    mount: document.createElement("div"),
    signal: new AbortController().signal,
    inputs: {
      storeDomain: "fixture-store.example",
      country: "CA",
      language: "EN",
      variantId: "gid://shopify/ProductVariant/1",
    },
    getCart: vi.fn(async () => "fixture-cart"),
    hideMorePaymentOptions: false,
    ...overrides,
  } as WalletAdapterRequest;
}

interface FixtureTerminalError {
  readonly code: string;
  readonly wallet?: string;
  readonly localizedMessage?: string;
}

interface FixtureErrorHandler {
  onTerminalError(context: FixtureTerminalError): void;
}

// What each fake child's reader settles with, by element.
const renderOutcomes = new WeakMap<Element, Promise<PortableWalletsRenderOutcome>>();
const readFakeRenderOutcome: PortableWalletsRenderOutcomeReader = async ({ element }) =>
  await renderOutcomes.get(element)!;

// PW's cart container, with a render outcome the test emits through `readFakeRenderOutcome`.
function fakeChild() {
  const element = document.createElement("div");
  let emitOutcome!: (outcome: PortableWalletsRenderOutcome) => void;
  renderOutcomes.set(element, new Promise((resolve) => (emitOutcome = resolve)));
  let errorHandler: FixtureErrorHandler | undefined;
  let connectedWhenDataSourceSet: boolean | undefined;
  let attributesWhenDataSourceSet: Record<string, string> | undefined;

  return {
    element: Object.assign(element, {
      setDataSource: vi.fn(() => {
        connectedWhenDataSourceSet = element.isConnected;
        attributesWhenDataSourceSet = Object.fromEntries(
          Array.from(element.attributes, (attribute) => [attribute.name, attribute.value]),
        );
      }),
      setTopLevelErrorHandler: vi.fn((handler: FixtureErrorHandler) => {
        errorHandler = handler;
      }),
    }),
    emitOutcome,
    emitError: (context: FixtureTerminalError) => errorHandler?.onTerminalError(context),
    wasConnectedWhenDataSourceSet: () => connectedWhenDataSourceSet,
    attributesWhenDataSourceSet: () => attributesWhenDataSourceSet,
  };
}

// Like PW's production cart container, which reports no render outcome.
function fakeProductionChild() {
  const element = Object.assign(document.createElement("div"), {
    setDataSource: vi.fn(),
    setTopLevelErrorHandler: vi.fn(),
  });
  return { element };
}

function servicesFor(child = fakeChild()) {
  const elements = {
    createCartElement: vi.fn((): PortableWalletsCartElement => child.element),
  };
  const datasource = {
    datasource: vi.fn(() => Object.freeze({ name: "datasource" })),
    release: vi.fn(),
  };
  const readRenderOutcome = vi.fn(readFakeRenderOutcome);
  const services: PortableWalletsAdapterServices & {
    runtimeLoader: PortableWalletsRuntimeLoader;
  } = {
    runtimeLoader: {
      load: vi.fn(async () => elements),
    },
    bootstrapClient: {
      load: vi.fn(async () => opaqueBootstrapResponse),
    },
    createBootstrapInput: vi.fn(() => bootstrapInput),
    createDatasource: vi.fn(async () => datasource),
    readRenderOutcome,
  };
  return { child, datasource, elements, readRenderOutcome, services };
}

async function waitForChild(request: WalletAdapterRequest): Promise<void> {
  await vi.waitFor(() => expect(request.mount.firstElementChild).not.toBeNull());
}

function initializationFailure(promise: Promise<unknown>): Promise<unknown> {
  return promise.catch((error: unknown) => error);
}

describe("createPortableWalletsAdapter", () => {
  it("loads PW and bootstrap concurrently, installs only the datasource override, and reports ready", async () => {
    const setup = servicesFor();
    let resolveRuntime: ((value: PortableWalletsElements) => void) | undefined;
    setup.services.runtimeLoader.load = vi.fn(
      () => new Promise<PortableWalletsElements>((resolve) => (resolveRuntime = resolve)),
    );
    const reportExpectedWalletCount = vi.fn();
    const request = adapterRequest({ reportExpectedWalletCount });
    const adapter = createPortableWalletsAdapter(setup.services);

    const outcome = adapter.start(request);

    expect(setup.services.runtimeLoader.load).toHaveBeenCalledOnce();
    expect(setup.services.bootstrapClient.load).toHaveBeenCalledWith({
      inputs: request.inputs,
      credentials: request.credentials,
      walletCount: 1,
      signal: expect.any(AbortSignal),
    });
    resolveRuntime?.(setup.elements);
    await waitForChild(request);

    expect(setup.services.createBootstrapInput).toHaveBeenCalledWith({
      response: opaqueBootstrapResponse,
      inputs: request.inputs,
      credentials: request.credentials,
    });
    expect(reportExpectedWalletCount).toHaveBeenCalledWith(1);
    expect(setup.services.createDatasource).toHaveBeenCalledWith({
      bootstrapResponse: opaqueBootstrapResponse,
      inputs: request.inputs,
      signal: expect.any(AbortSignal),
      getCart: expect.any(Function),
    });
    expect(setup.elements.createCartElement).toHaveBeenCalledWith();
    expect(setup.child.element.setDataSource).toHaveBeenCalledWith(setup.datasource.datasource);
    // PW reads its attributes and builds its DataSource when it connects.
    expect(setup.child.wasConnectedWhenDataSourceSet()).toBe(false);
    expect(setup.child.attributesWhenDataSourceSet()).toEqual({
      "wallet-configs": '[{"name":"apple_pay"}]',
      "buyer-country": "CA",
      "buyer-currency": "CAD",
      "buyer-locale": "EN",
      "access-token": "fixture-storefront-token",
      surface: "headless",
      "requires-shipping": "",
      "store-domain": "fixture-store.example",
      "page-type": "product",
      "more-payment-options": "",
    });
    expect(request.mount.firstElementChild).toBe(setup.child.element);
    // Horizontal is PW's default grid, so the mount carries no theme layout class.
    expect(request.mount.className).toBe("");

    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await expect(outcome).resolves.toEqual({
      status: "ready",
      wallets: ["apple_pay"],
      failed: [],
    });

    setup.datasource.release.mockImplementation(() => {
      throw new Error("private release details");
    });
    expect(() => adapter.stop()).not.toThrow();
    adapter.stop();
    expect(setup.datasource.release).toHaveBeenCalledOnce();
    expect(request.mount.childNodes).toHaveLength(0);
  });

  it("rejects an invalid expected wallet count before creating PW state", async () => {
    const setup = servicesFor();
    const services = {
      ...setup.services,
      createBootstrapInput: vi.fn(() => ({
        ...bootstrapInput,
        expectedWalletCount: Number.MAX_SAFE_INTEGER + 1,
      })),
    };

    const failure = await initializationFailure(
      createPortableWalletsAdapter(services).start(adapterRequest()),
    );

    expect(failure).toMatchObject({
      name: "PortableWalletsAdapterError",
      code: "runtime_initialization_failed",
    });
    expect(setup.elements.createCartElement).not.toHaveBeenCalled();
    expect(setup.services.createDatasource).not.toHaveBeenCalled();
  });

  it("maps optional bootstrap inputs and cart inputs to PW's attributes", async () => {
    const setup = servicesFor();
    const services = {
      ...setup.services,
      createBootstrapInput: vi.fn(() => ({
        configuration: {
          ...currentConfiguration,
          variantParams: [{ id: 1, requiresShipping: false }],
          enabledFlags: ["fixture_flag"],
          shopId: "1",
        },
        context: { requiresShipping: false, hasSellingPlan: true },
      })),
    };
    const request = adapterRequest({
      mode: "cart",
      layout: "vertical",
      inputs: {
        storeDomain: "fixture-store.example",
        country: "CA",
        language: "FR",
        cartId: "gid://shopify/Cart/fixture",
      },
      getCart: undefined,
      hideMorePaymentOptions: undefined,
    });
    const adapter = createPortableWalletsAdapter(services);

    const outcome = adapter.start(request);
    await waitForChild(request);

    expect(setup.child.attributesWhenDataSourceSet()).toEqual({
      "wallet-configs": '[{"name":"apple_pay"}]',
      "buyer-country": "CA",
      "buyer-currency": "CAD",
      "buyer-locale": "FR",
      "access-token": "fixture-storefront-token",
      "variant-params": '[{"id":1,"requiresShipping":false}]',
      "enabled-flags": '["fixture_flag"]',
      surface: "headless",
      "shop-id": "1",
      "has-selling-plan": "",
      "store-domain": "fixture-store.example",
    });
    expect(request.mount.className).toBe("additional-checkout-buttons--vertical");
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await expect(outcome).resolves.toMatchObject({ status: "ready" });
    adapter.stop();
  });

  it("puts the vertical theme class on the mount before mounting PW's cart container", async () => {
    const setup = servicesFor();
    const request = adapterRequest({ layout: "vertical" });
    const replaceChildren = request.mount.replaceChildren.bind(request.mount);
    let classWhenMounted: string | undefined;
    vi.spyOn(request.mount, "replaceChildren").mockImplementation((...nodes) => {
      classWhenMounted = request.mount.className;
      replaceChildren(...nodes);
    });
    const adapter = createPortableWalletsAdapter(setup.services);

    const outcome = adapter.start(request);
    await waitForChild(request);

    expect(classWhenMounted).toBe("additional-checkout-buttons--vertical");
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await expect(outcome).resolves.toMatchObject({ status: "ready" });
    adapter.stop();
  });

  it("leaves More payment options off PW's container when Buy Now hides it", async () => {
    const setup = servicesFor();
    const request = adapterRequest({ hideMorePaymentOptions: true });
    const adapter = createPortableWalletsAdapter(setup.services);

    const outcome = adapter.start(request);
    await waitForChild(request);

    const attributes = setup.child.attributesWhenDataSourceSet();
    expect(attributes).toMatchObject({ "page-type": "product" });
    expect(attributes).not.toHaveProperty("more-payment-options");
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await expect(outcome).resolves.toMatchObject({ status: "ready" });
    adapter.stop();
  });

  it("passes the element's warn to the runtime loader", async () => {
    const setup = servicesFor();
    const warn = vi.fn();
    const controller = new AbortController();
    const request = adapterRequest({ warn, signal: controller.signal });

    const outcome = createPortableWalletsAdapter(setup.services).start(request);

    await vi.waitFor(() => expect(setup.services.runtimeLoader.load).toHaveBeenCalledOnce());
    expect(setup.services.runtimeLoader.load).toHaveBeenCalledWith(request.inputs.language, warn);
    controller.abort();
    await outcome.catch(() => {});
  });

  it("omits an uncapped wallet count from bootstrap", async () => {
    const setup = servicesFor();
    const request = adapterRequest({ walletCount: undefined });
    const adapter = createPortableWalletsAdapter(setup.services);

    const outcome = adapter.start(request);
    await waitForChild(request);

    expect(setup.services.bootstrapClient.load).toHaveBeenCalledWith({
      inputs: request.inputs,
      credentials: request.credentials,
      signal: expect.any(AbortSignal),
    });

    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await expect(outcome).resolves.toMatchObject({ status: "ready" });
    adapter.stop();
  });

  it("reads the render outcome before PW's container is set up", async () => {
    const setup = servicesFor();
    setup.child.element.setDataSource.mockImplementation(() => {
      setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    });
    const adapter = createPortableWalletsAdapter(setup.services);

    await expect(adapter.start(adapterRequest())).resolves.toEqual({
      status: "ready",
      wallets: ["apple_pay"],
      failed: [],
    });
    expect(setup.readRenderOutcome).toHaveBeenCalledExactlyOnceWith({
      element: setup.child.element,
      walletConfigs: currentConfiguration.walletConfigs,
      signal: expect.any(AbortSignal),
    });
    expect(setup.readRenderOutcome.mock.invocationCallOrder[0]).toBeLessThan(
      setup.child.element.setTopLevelErrorHandler.mock.invocationCallOrder[0]!,
    );
    adapter.stop();
  });

  it("reports a rejected render outcome as an integration failure", async () => {
    const setup = servicesFor();
    setup.readRenderOutcome.mockRejectedValue(new Error("private reader details"));
    const reportSetupError = vi.fn();
    const adapter = createPortableWalletsAdapter(setup.services);

    const failure = await initializationFailure(
      adapter.start(adapterRequest({ reportSetupError })),
    );

    expect(failure).toMatchObject({
      name: "PortableWalletsAdapterError",
      code: "runtime_initialization_failed",
    });
    expect(reportSetupError).toHaveBeenCalledExactlyOnceWith({
      code: "runtime_initialization_failed",
    });
    expect(setup.datasource.release).toHaveBeenCalledOnce();
  });

  it("aborts the render outcome reader's signal when the adapter stops", async () => {
    const setup = servicesFor();
    const adapter = createPortableWalletsAdapter(setup.services);
    const outcome = initializationFailure(adapter.start(adapterRequest()));
    await vi.waitFor(() => expect(setup.readRenderOutcome).toHaveBeenCalledOnce());
    const { signal } = setup.readRenderOutcome.mock.calls[0]![0];

    adapter.stop();

    expect(signal.aborted).toBe(true);
    await expect(outcome).resolves.toMatchObject({ name: "AbortError" });
  });

  it("does not set up or mount a child when reading the render outcome throws", async () => {
    const setup = servicesFor();
    setup.readRenderOutcome.mockImplementation(() => {
      throw new Error("private reader details");
    });
    const request = adapterRequest();
    const adapter = createPortableWalletsAdapter(setup.services);

    const failure = await initializationFailure(adapter.start(request));

    expect(failure).toMatchObject({
      name: "PortableWalletsAdapterError",
      code: "runtime_initialization_failed",
    });
    expect(setup.child.element.setDataSource).not.toHaveBeenCalled();
    expect(request.mount.childNodes).toHaveLength(0);
    expect(setup.datasource.release).toHaveBeenCalledOnce();
  });

  it("supports synchronous datasource creation", async () => {
    const setup = servicesFor();
    const createDatasource = vi.fn(() => setup.datasource);
    const request = adapterRequest();
    const adapter = createPortableWalletsAdapter({
      ...setup.services,
      createDatasource,
    });

    const outcome = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });

    await expect(outcome).resolves.toMatchObject({ status: "ready" });
    expect(createDatasource).toHaveBeenCalledOnce();
    adapter.stop();
  });

  it("preserves the datasource lease receiver during release", async () => {
    const setup = servicesFor();
    const lease = {
      datasource: vi.fn(() => Object.freeze({ name: "method-datasource" })),
      released: false,
      release() {
        this.released = true;
      },
    };
    const request = adapterRequest();
    const adapter = createPortableWalletsAdapter({
      ...setup.services,
      createDatasource: vi.fn(async () => lease),
    });

    const outcome = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await expect(outcome).resolves.toMatchObject({ status: "ready" });

    adapter.stop();
    expect(lease.released).toBe(true);
  });

  it("cancels pending setup and releases a datasource that settles late", async () => {
    const setup = servicesFor();
    const controller = new AbortController();
    let resolveDatasource: ((value: typeof setup.datasource) => void) | undefined;
    const createDatasource = vi.fn(() => {
      controller.abort();
      return new Promise<typeof setup.datasource>((resolve) => {
        resolveDatasource = resolve;
      });
    });
    const services: PortableWalletsAdapterServices = {
      ...setup.services,
      createDatasource,
    };
    const request = adapterRequest({ signal: controller.signal });
    const failure = createPortableWalletsAdapter(services)
      .start(request)
      .catch((error: unknown) => error);
    await vi.waitFor(() => expect(createDatasource).toHaveBeenCalledOnce());

    await expect(failure).resolves.toMatchObject({ name: "AbortError" });
    resolveDatasource?.(setup.datasource);
    await vi.waitFor(() => expect(setup.datasource.release).toHaveBeenCalledOnce());

    expect(setup.elements.createCartElement).not.toHaveBeenCalled();
    expect(request.mount.childNodes).toHaveLength(0);
  });

  it.each(["setTopLevelErrorHandler", "setDataSource"] as const)(
    "stops PW setup when %s synchronously aborts the source signal",
    async (method) => {
      const setup = servicesFor();
      const controller = new AbortController();
      setup.child.element[method].mockImplementation(() => controller.abort());
      const request = adapterRequest({ signal: controller.signal });
      const adapter = createPortableWalletsAdapter(setup.services);

      await expect(adapter.start(request)).rejects.toMatchObject({ name: "AbortError" });

      expect(setup.child.element.setDataSource).toHaveBeenCalledTimes(
        method === "setDataSource" ? 1 : 0,
      );
      expect(setup.datasource.release).toHaveBeenCalledOnce();
      expect(request.mount.childNodes).toHaveLength(0);
    },
  );

  it("removes a mounted child before releasing its datasource and ignores late outcomes", async () => {
    const setup = servicesFor();
    const order: string[] = [];
    const remove = setup.child.element.remove.bind(setup.child.element);
    setup.child.element.remove = vi.fn(() => {
      order.push("child");
      remove();
    });
    setup.datasource.release.mockImplementation(() => order.push("datasource"));
    const request = adapterRequest();
    const adapter = createPortableWalletsAdapter(setup.services);

    const outcome = adapter.start(request);
    await waitForChild(request);
    adapter.stop();

    await expect(outcome).rejects.toMatchObject({ name: "AbortError" });
    expect(order).toEqual(["child", "datasource"]);
    expect(request.mount.childNodes).toHaveLength(0);
    setup.child.emitOutcome({ rendered: ["stale_wallet"], failed: [] });
    adapter.stop();
    expect(setup.datasource.release).toHaveBeenCalledOnce();
  });

  it("tears down a mounted child when the source signal aborts", async () => {
    const setup = servicesFor();
    const controller = new AbortController();
    const request = adapterRequest({ signal: controller.signal });
    const adapter = createPortableWalletsAdapter(setup.services);

    const outcome = adapter.start(request);
    await waitForChild(request);
    controller.abort();

    await expect(outcome).rejects.toMatchObject({ name: "AbortError" });
    expect(setup.datasource.release).toHaveBeenCalledOnce();
    expect(request.mount.childNodes).toHaveLength(0);
  });

  it.each([
    { rendered: "apple_pay", failed: [] },
    { rendered: [1], failed: [] },
    { rendered: [], failed: [null] },
  ])("rejects and tears down a malformed render outcome %#", async (renderOutcome) => {
    const setup = servicesFor();
    const request = adapterRequest();
    const adapter = createPortableWalletsAdapter(setup.services);

    const outcome = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome(renderOutcome);

    await expect(outcome).rejects.toMatchObject({
      name: "PortableWalletsAdapterError",
      code: "runtime_initialization_failed",
    });
    expect(setup.datasource.release).toHaveBeenCalledOnce();
    expect(request.mount.childNodes).toHaveLength(0);
  });

  it("accepts supported snake_case PW wallet names and filters unsupported values", async () => {
    const setup = servicesFor();
    const request = adapterRequest();
    const adapter = createPortableWalletsAdapter(setup.services);

    const outcome = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({
      rendered: ["unsupported_wallet", "google_pay"],
      failed: ["future_wallet", "paypal"],
    });

    await expect(outcome).resolves.toEqual({
      status: "ready",
      wallets: ["google_pay"],
      failed: ["paypal"],
    });
    adapter.stop();
  });

  it("releases the constructed datasource when PW's container cannot be created", async () => {
    const setup = servicesFor();
    setup.elements.createCartElement.mockImplementation(() => {
      throw new Error("private constructor details");
    });

    const failure = await initializationFailure(
      createPortableWalletsAdapter(setup.services).start(adapterRequest()),
    );

    expect(failure).toMatchObject({
      name: "PortableWalletsAdapterError",
      code: "runtime_initialization_failed",
    });
    expect(setup.datasource.release).toHaveBeenCalledOnce();
  });

  it.each(["runtime", "bootstrap"] as const)(
    "normalizes a private %s load rejection",
    async (failureSource) => {
      const setup = servicesFor();
      if (failureSource === "runtime") {
        setup.services.runtimeLoader.load = vi
          .fn()
          .mockRejectedValue(new DOMException("runtime detail", "AbortError"));
      } else {
        setup.services.bootstrapClient.load = vi
          .fn()
          .mockRejectedValue(new Error("bootstrap detail"));
      }

      const failure = await initializationFailure(
        createPortableWalletsAdapter(setup.services).start(adapterRequest()),
      );

      expect(failure).toMatchObject({
        name: "PortableWalletsAdapterError",
        code: "runtime_initialization_failed",
        message: "Portable Wallets could not be initialized.",
      });
      expect(failure).not.toHaveProperty("cause");
      expect(setup.services.createDatasource).not.toHaveBeenCalled();
    },
  );

  it("supersedes an active start without sharing children or datasource leases", async () => {
    const firstChild = fakeChild();
    const secondChild = fakeChild();
    const setup = servicesFor(firstChild);
    setup.elements.createCartElement
      .mockReturnValueOnce(firstChild.element)
      .mockReturnValueOnce(secondChild.element);
    const secondDatasource = {
      datasource: vi.fn(() => Object.freeze({ name: "second-datasource" })),
      release: vi.fn(),
    };
    const createDatasource = vi
      .fn()
      .mockResolvedValueOnce(setup.datasource)
      .mockResolvedValueOnce(secondDatasource);
    const adapter = createPortableWalletsAdapter({
      ...setup.services,
      createDatasource,
    });
    const firstRequest = adapterRequest();
    const secondRequest = adapterRequest({ mount: document.createElement("div") });

    const firstOutcome = adapter.start(firstRequest);
    await waitForChild(firstRequest);
    const secondOutcome = adapter.start(secondRequest);
    await expect(firstOutcome).rejects.toMatchObject({ name: "AbortError" });
    await waitForChild(secondRequest);
    secondChild.emitOutcome({ rendered: ["paypal"], failed: [] });

    await expect(secondOutcome).resolves.toMatchObject({
      status: "ready",
      wallets: ["paypal"],
    });
    expect(firstRequest.mount.childNodes).toHaveLength(0);
    expect(setup.datasource.release).toHaveBeenCalledOnce();
    expect(secondDatasource.release).not.toHaveBeenCalled();
    adapter.stop();
    expect(secondDatasource.release).toHaveBeenCalledOnce();
  });

  it("composes with the real wallet session controller", async () => {
    const setup = servicesFor();
    const adapter = createPortableWalletsAdapter(setup.services);
    // As the element sets it up: the controller's root in a shadow root, its mount in the host.
    const host = document.createElement("div");
    const root = host
      .attachShadow({ mode: "open", slotAssignment: "manual" })
      .appendChild(document.createElement("div"));
    document.body.append(host);
    onTestFinished(() => host.remove());
    const controller = new WalletSessionController(adapter, root, host);
    const observer = {
      loading: vi.fn(),
      ready: vi.fn(),
      unavailable: vi.fn(),
      startRejected: vi.fn(),
      cartUpdateStarting: vi.fn(),
      cartUpdateSettled: vi.fn(),
      interactionError: vi.fn(),
      clearInteractionError: vi.fn(),
      bootstrapFinished: vi.fn(),
      setupFailed: vi.fn(),
      getCartSettled: vi.fn(),
      exception: vi.fn(),
      consentUnavailable: vi.fn(),
      warn: vi.fn(),
    };
    const configuration = resolveWalletConfiguration({
      storeDomain: "fixture-store.example",
      storefrontAccessToken: "fixture-storefront-token",
      country: "CA",
      language: "EN",
      variantId: "gid://shopify/ProductVariant/1",
      walletCount: 1,
      layout: "horizontal",
      getCart: vi.fn(async () => "fixture-cart"),
    });
    if (configuration.status !== "ready") throw new Error("Fixture configuration is invalid.");

    controller.start(configuration.configuration, observer);
    await vi.waitFor(() => expect(host.contains(setup.child.element)).toBe(true));
    // PW's container is in the page's document, not the shadow root; see `WalletSessionController`.
    expect(setup.child.element.getRootNode()).toBe(document);
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await vi.waitFor(() => expect(observer.ready).toHaveBeenCalledWith(["apple_pay"], []));

    expect(observer.loading).toHaveBeenCalledOnce();
    expect(observer.bootstrapFinished).toHaveBeenCalledExactlyOnceWith({
      result: "success",
      milliseconds: expect.any(Number),
    });
    expect(observer.setupFailed).not.toHaveBeenCalled();
    expect(observer.startRejected).not.toHaveBeenCalled();
    expect(host.contains(setup.child.element)).toBe(true);
    controller.stop();
    expect(setup.datasource.release).toHaveBeenCalledOnce();
    expect(root.childNodes).toHaveLength(0);
    expect(host.childNodes).toHaveLength(0);
  });

  it("shares module loading while keeping element sessions independent", async () => {
    const firstChild = fakeChild();
    const secondChild = fakeChild();
    const children = [firstChild, secondChild];
    // Each `new` on the registered container hands out the next fixture child.
    const RegisteredCart = vi.fn(function () {
      return children.shift()?.element;
    }) as unknown as CustomElementConstructor;
    Object.assign(RegisteredCart.prototype, {
      setDataSource() {},
      setTopLevelErrorHandler() {},
    });
    const importModule = vi.fn(async () => ({}));
    const setup = servicesFor();
    const services: PortableWalletsAdapterServices = {
      ...setup.services,
      runtimeLoader: createPortableWalletsRuntimeLoader({
        importModule,
        customElements: {
          get: (name: string) =>
            name === PORTABLE_WALLETS_CART_ELEMENT ? RegisteredCart : undefined,
        },
      }),
    };
    const factory = createPortableWalletsAdapterFactory(services);
    const firstRequest = adapterRequest();
    const secondRequest = adapterRequest({ mount: document.createElement("div") });

    const firstOutcome = factory().start(firstRequest);
    const secondOutcome = factory().start(secondRequest);
    await Promise.all([waitForChild(firstRequest), waitForChild(secondRequest)]);
    firstChild.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    secondChild.emitOutcome({ rendered: [], failed: ["apple_pay"] });

    await expect(firstOutcome).resolves.toMatchObject({ status: "ready" });
    await expect(secondOutcome).resolves.toEqual({
      status: "unavailable",
      reason: "setup_error",
      error: { code: "wallet_provider_unavailable" },
    });
    expect(importModule).toHaveBeenCalledOnce();
    expect(RegisteredCart).toHaveBeenCalledTimes(2);
    expect(firstRequest.mount.firstElementChild).not.toBe(secondRequest.mount.firstElementChild);
  });

  it("normalizes PW setup failures without exposing their details", async () => {
    const setup = servicesFor();
    setup.child.element.setDataSource.mockImplementation(() => {
      throw new Error("private fixture details");
    });

    const failure = await createPortableWalletsAdapter(setup.services)
      .start(adapterRequest())
      .catch((error: unknown) => error);

    expect(failure).toMatchObject({
      name: "PortableWalletsAdapterError",
      code: "runtime_initialization_failed",
      message: "Portable Wallets could not be initialized.",
    });
    expect(failure).not.toHaveProperty("cause");
  });

  it.each([
    {
      name: "all wallets failing to render",
      outcome: { rendered: [], failed: ["apple_pay", "shop_pay"] },
      expected: {
        status: "unavailable",
        reason: "setup_error",
        error: { code: "wallet_provider_unavailable" },
      },
    },
    {
      name: "some wallets failing to render",
      outcome: { rendered: ["shop_pay"], failed: ["apple_pay"] },
      expected: { status: "ready", wallets: ["shop_pay"], failed: ["apple_pay"] },
    },
    {
      name: "no wallets eligible",
      outcome: { rendered: [], failed: [] },
      expected: { status: "unavailable", reason: "no_wallet" },
    },
    {
      name: "only buy_it_now rendering",
      outcome: { rendered: ["buy_it_now"], failed: [] },
      expected: { status: "ready", wallets: ["buy_it_now"], failed: [] },
    },
    ...["amazon_pay", "buy_with_prime"].map((wallet) => ({
      name: `only ${wallet} rendering`,
      outcome: { rendered: [wallet], failed: [] },
      expected: { status: "ready", wallets: [wallet], failed: [] },
    })),
    {
      name: "only an unknown wallet rendering",
      outcome: { rendered: ["future_wallet"], failed: [] },
      expected: { status: "unavailable", reason: "no_wallet" },
    },
  ])("resolves with the correct outcome: $name", async ({ outcome, expected }) => {
    const setup = servicesFor();
    const adapter = createPortableWalletsAdapter(setup.services);
    const request = adapterRequest();

    const result = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome(outcome);

    await expect(result).resolves.toEqual(expected);
    adapter.stop();
    expect(setup.datasource.release).toHaveBeenCalledOnce();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("setup reports", () => {
  let clock: number;

  beforeEach(() => {
    clock = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function reporting(overrides: Partial<WalletAdapterRequest> = {}) {
    const reportBootstrap = vi.fn();
    const reportSetupError = vi.fn();
    const request = adapterRequest({ reportBootstrap, reportSetupError, ...overrides });
    return { request, reportBootstrap, reportSetupError };
  }

  it("keeps setup and reporting working when the expected wallet count observer throws", async () => {
    const setup = servicesFor();
    const reportExpectedWalletCount = vi.fn(() => {
      throw new Error("observer failure");
    });
    const { request, reportBootstrap, reportSetupError } = reporting({ reportExpectedWalletCount });
    const adapter = createPortableWalletsAdapter(setup.services);

    const result = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });

    await expect(result).resolves.toEqual({
      status: "ready",
      wallets: ["apple_pay"],
      failed: [],
    });
    expect(reportExpectedWalletCount).toHaveBeenCalledExactlyOnceWith(1);
    expect(reportBootstrap).toHaveBeenCalledExactlyOnceWith({
      result: "success",
      milliseconds: 0,
    });
    expect(reportSetupError).not.toHaveBeenCalled();
    adapter.stop();
  });

  it("reports a successful bootstrap with its duration", async () => {
    const setup = servicesFor();
    setup.services.bootstrapClient.load = vi.fn(async () => {
      clock += 250;
      return opaqueBootstrapResponse;
    });
    const adapter = createPortableWalletsAdapter(setup.services);
    const { request, reportBootstrap, reportSetupError } = reporting();

    const result = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({ rendered: ["shop_pay"], failed: [] });
    await result;

    expect(reportBootstrap).toHaveBeenCalledExactlyOnceWith({
      result: "success",
      milliseconds: 250,
    });
    expect(reportSetupError).not.toHaveBeenCalled();
  });

  it("reports the bootstrap when no wallet is eligible", async () => {
    const setup = servicesFor();
    const services: PortableWalletsAdapterServices = {
      ...setup.services,
      createBootstrapInput: vi.fn(() => ({
        configuration: { ...currentConfiguration, walletConfigs: [] },
        context: currentContext,
        expectedWalletCount: 0,
      })),
    };
    const adapter = createPortableWalletsAdapter(services);
    const { request, reportBootstrap, reportSetupError } = reporting();

    const result = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({ rendered: [], failed: [] });

    await expect(result).resolves.toStrictEqual({
      status: "unavailable",
      reason: "no_wallet",
    });

    expect(reportBootstrap).toHaveBeenCalledExactlyOnceWith({ result: "success", milliseconds: 0 });
    expect(reportSetupError).not.toHaveBeenCalled();
  });

  it.each(["bootstrap_request_invalid", "bootstrap_transport_failed"] as const)(
    "reports a failed bootstrap and its code %s",
    async (code) => {
      const setup = servicesFor();
      setup.services.bootstrapClient.load = vi.fn(async () => {
        clock += 80;
        throw new WalletBootstrapError(code);
      });
      const adapter = createPortableWalletsAdapter(setup.services);
      const { request, reportBootstrap, reportSetupError } = reporting();

      await expect(adapter.start(request)).rejects.toThrow(
        "Portable Wallets could not be initialized.",
      );

      expect(reportBootstrap).toHaveBeenCalledExactlyOnceWith({
        result: "failure",
        milliseconds: 80,
      });
      expect(reportSetupError).toHaveBeenCalledExactlyOnceWith({ code });
    },
  );

  it("reports bootstrap failure for an AbortError rejection while the signal is active", async () => {
    const setup = servicesFor();
    setup.services.bootstrapClient.load = vi.fn(async ({ signal }: { signal: AbortSignal }) => {
      expect(signal.aborted).toBe(false);
      clock += 80;
      throw new DOMException("Transport failure", "AbortError");
    });
    const adapter = createPortableWalletsAdapter(setup.services);
    const { request, reportBootstrap, reportSetupError } = reporting();

    await expect(adapter.start(request)).rejects.toThrow(
      "Portable Wallets could not be initialized.",
    );
    expect(reportBootstrap).toHaveBeenCalledExactlyOnceWith({
      result: "failure",
      milliseconds: 80,
    });
    expect(reportSetupError).toHaveBeenCalledExactlyOnceWith({
      code: "runtime_initialization_failed",
    });
    expect(request.mount.childNodes).toHaveLength(0);
  });

  it("loads the bundled runtime when the services bring no loader", async () => {
    const load = vi
      .spyOn(portableWalletsRuntimeLoader, "load")
      .mockRejectedValue(new PortableWalletsRuntimeError("runtime_import_failed"));
    const { runtimeLoader: _, ...services } = servicesFor().services;
    const adapter = createPortableWalletsAdapter(services);
    const { request, reportSetupError } = reporting();

    await expect(initializationFailure(adapter.start(request))).resolves.toMatchObject({
      code: "runtime_initialization_failed",
    });
    expect(load).toHaveBeenCalledOnce();
    expect(reportSetupError).toHaveBeenCalledExactlyOnceWith({ code: "runtime_import_failed" });
  });

  it.each(["runtime_import_failed", "runtime_incompatible"] as const)(
    "reports a finished bootstrap before a runtime failure with code %s",
    async (code) => {
      const setup = servicesFor();
      const bootstrap = deferred<unknown>();
      const runtime = deferred<PortableWalletsElements>();
      setup.services.bootstrapClient.load = vi.fn(() => bootstrap.promise);
      setup.services.runtimeLoader.load = vi.fn(() => runtime.promise);
      const adapter = createPortableWalletsAdapter(setup.services);
      const { request, reportBootstrap, reportSetupError } = reporting();
      const result = initializationFailure(adapter.start(request));

      bootstrap.resolve(opaqueBootstrapResponse);
      await vi.waitFor(() => expect(reportBootstrap).toHaveBeenCalledOnce());
      runtime.reject(new PortableWalletsRuntimeError(code));
      await expect(result).resolves.toMatchObject({
        name: "PortableWalletsAdapterError",
        code: "runtime_initialization_failed",
        message: "Portable Wallets could not be initialized.",
      });

      expect(reportBootstrap).toHaveBeenCalledExactlyOnceWith({
        result: "success",
        milliseconds: 0,
      });
      expect(reportSetupError).toHaveBeenCalledExactlyOnceWith({ code });
    },
  );

  it.each(["runtime_import_failed", "runtime_incompatible"] as const)(
    "reports runtime failure %s without a bootstrap report when runtime rejects first",
    async (code) => {
      const setup = servicesFor();
      const bootstrap = deferred<unknown>();
      const runtime = deferred<PortableWalletsElements>();
      setup.services.bootstrapClient.load = vi.fn(() => bootstrap.promise);
      setup.services.runtimeLoader.load = vi.fn(() => runtime.promise);
      const adapter = createPortableWalletsAdapter(setup.services);
      const { request, reportBootstrap, reportSetupError } = reporting();
      const result = initializationFailure(adapter.start(request));

      runtime.reject(new PortableWalletsRuntimeError(code));
      await expect(result).resolves.toMatchObject({
        name: "PortableWalletsAdapterError",
        code: "runtime_initialization_failed",
        message: "Portable Wallets could not be initialized.",
      });
      // Runtime failure cancels an in-flight bootstrap; it contributes no bootstrap duration.
      bootstrap.resolve(opaqueBootstrapResponse);
      await bootstrap.promise;

      expect(reportBootstrap).not.toHaveBeenCalled();
      expect(reportSetupError).toHaveBeenCalledExactlyOnceWith({ code });
      expect(setupErrorStage(reportSetupError.mock.calls[0]![0].code)).toBe("runtime");
      expect(request.mount.childNodes).toHaveLength(0);
    },
  );

  it.each([
    new PortableWalletsRuntimeError("runtime_import_failed"),
    new WalletBootstrapError("bootstrap_transport_failed"),
  ])(
    "reports integration failures as runtime_initialization_failed, whatever they carry: $code",
    async (failure) => {
      const setup = servicesFor();
      const services: PortableWalletsAdapterServices = {
        ...setup.services,
        createDatasource: vi.fn(async () => {
          throw failure;
        }),
      };
      const adapter = createPortableWalletsAdapter(services);
      const { request, reportSetupError } = reporting();

      await expect(adapter.start(request)).rejects.toThrow(
        "Portable Wallets could not be initialized.",
      );

      expect(reportSetupError).toHaveBeenCalledExactlyOnceWith({
        code: "runtime_initialization_failed",
      });
    },
  );

  it("reports a malformed render outcome as an integration failure", async () => {
    const setup = servicesFor();
    const adapter = createPortableWalletsAdapter(setup.services);
    const { request, reportSetupError } = reporting();

    const result = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({ rendered: [""], failed: [] });

    await expect(result).rejects.toThrow("Portable Wallets could not be initialized.");
    expect(reportSetupError).toHaveBeenCalledExactlyOnceWith({
      code: "runtime_initialization_failed",
    });
  });

  it("reports nothing for a setup aborted during bootstrap", async () => {
    const pending = deferred<unknown>();
    const setup = servicesFor();
    setup.services.bootstrapClient.load = vi.fn(() => pending.promise);
    const adapter = createPortableWalletsAdapter(setup.services);
    const source = new AbortController();
    const { request, reportBootstrap, reportSetupError } = reporting({ signal: source.signal });

    const result = adapter.start(request);
    source.abort();
    pending.resolve(opaqueBootstrapResponse);

    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(reportBootstrap).not.toHaveBeenCalled();
    expect(reportSetupError).not.toHaveBeenCalled();
  });

  it("reports nothing when an aborted bootstrap rejects", async () => {
    const setup = servicesFor();
    setup.services.bootstrapClient.load = vi.fn(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted.", "AbortError"));
          });
        }),
    );
    const adapter = createPortableWalletsAdapter(setup.services);
    const source = new AbortController();
    const { request, reportBootstrap, reportSetupError } = reporting({ signal: source.signal });

    const result = adapter.start(request);
    source.abort();

    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(reportBootstrap).not.toHaveBeenCalled();
    expect(reportSetupError).not.toHaveBeenCalled();
  });

  it("reports the finished bootstrap but no setup error for a setup stopped while the runtime loads", async () => {
    const pendingRuntime = deferred<PortableWalletsElements>();
    const setup = servicesFor();
    const services = {
      ...setup.services,
      runtimeLoader: {
        load: vi.fn(() => pendingRuntime.promise),
      },
    };
    const adapter = createPortableWalletsAdapter(services);
    const first = reporting();

    const result = adapter.start(first.request);
    await vi.waitFor(() => expect(services.runtimeLoader.load).toHaveBeenCalledOnce());
    adapter.stop();
    pendingRuntime.resolve(setup.elements);

    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(first.reportBootstrap).toHaveBeenCalledOnce();
    expect(first.reportSetupError).not.toHaveBeenCalled();
  });

  it("reports only the new setup when replaced before bootstrap finishes while runtime loads", async () => {
    const setup = servicesFor();
    const bootstrap = deferred<unknown>();
    const runtime = deferred<PortableWalletsElements>();
    setup.services.bootstrapClient.load = vi
      .fn()
      .mockReturnValueOnce(bootstrap.promise)
      .mockResolvedValue(opaqueBootstrapResponse);
    setup.services.runtimeLoader.load = vi
      .fn()
      .mockReturnValueOnce(runtime.promise)
      .mockResolvedValue(setup.elements);
    const adapter = createPortableWalletsAdapter(setup.services);
    const first = reporting();
    const second = reporting();
    const firstResult = initializationFailure(adapter.start(first.request));
    const secondResult = adapter.start(second.request);
    await expect(firstResult).resolves.toMatchObject({ name: "AbortError" });
    await waitForChild(second.request);

    bootstrap.resolve(opaqueBootstrapResponse);
    runtime.resolve(setup.elements);
    await Promise.all([bootstrap.promise, runtime.promise]);
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await expect(secondResult).resolves.toMatchObject({ status: "ready" });

    expect(first.reportBootstrap).not.toHaveBeenCalled();
    expect(first.reportSetupError).not.toHaveBeenCalled();
    expect(second.reportBootstrap).toHaveBeenCalledExactlyOnceWith({
      result: "success",
      milliseconds: 0,
    });
    expect(second.reportSetupError).not.toHaveBeenCalled();
    expect(first.request.mount.childNodes).toHaveLength(0);
    adapter.stop();
    expect(setup.datasource.release).toHaveBeenCalledOnce();
  });

  it("preserves the setup failure and cleans up when reportSetupError throws", async () => {
    const setup = servicesFor();
    let datasourceSignal: AbortSignal | undefined;
    vi.spyOn(setup.services, "createDatasource").mockImplementationOnce(({ signal }) => {
      datasourceSignal = signal;
      throw new Error("datasource failure");
    });
    const adapter = createPortableWalletsAdapter(setup.services);
    const reportSetupError = vi.fn(() => {
      throw new Error("observer failure");
    });
    const { request } = reporting({ reportSetupError });

    await expect(adapter.start(request)).rejects.toThrow(
      "Portable Wallets could not be initialized.",
    );

    expect(reportSetupError).toHaveBeenCalledExactlyOnceWith({
      code: "runtime_initialization_failed",
    });
    expect(datasourceSignal?.aborted).toBe(true);
    expect(request.mount.childNodes).toHaveLength(0);
  });

  it("keeps setting up when a report throws", async () => {
    const setup = servicesFor();
    const adapter = createPortableWalletsAdapter(setup.services);
    const { request } = reporting({
      reportBootstrap: () => {
        throw new Error("telemetry failed");
      },
    });

    const result = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({ rendered: ["shop_pay"], failed: [] });

    await expect(result).resolves.toMatchObject({ status: "ready", wallets: ["shop_pay"] });
  });
});

describe("terminal error handling", () => {
  it("installs the terminal error handler after reading the render outcome and before the data source", async () => {
    const setup = servicesFor();
    const onError = vi.fn();
    setup.child.element.setDataSource.mockImplementation(() => {
      setup.child.emitError({ code: "wallet_generic_error" });
      setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    });
    const adapter = createPortableWalletsAdapter(setup.services);

    await expect(adapter.start(adapterRequest({ onError }))).resolves.toEqual({
      status: "ready",
      wallets: ["apple_pay"],
      failed: [],
    });

    const terminalHandlerOrder =
      setup.child.element.setTopLevelErrorHandler.mock.invocationCallOrder[0]!;
    expect(terminalHandlerOrder).toBeGreaterThan(
      setup.readRenderOutcome.mock.invocationCallOrder[0]!,
    );
    expect(terminalHandlerOrder).toBeLessThan(
      setup.child.element.setDataSource.mock.invocationCallOrder[0]!,
    );
    expect(onError).toHaveBeenCalledExactlyOnceWith({ code: "unknown" });
    adapter.stop();
    expect(setup.datasource.release).toHaveBeenCalledOnce();
  });

  it("does not set up or mount a child when terminal-handler registration fails", async () => {
    const setup = servicesFor();
    setup.child.element.setTopLevelErrorHandler.mockImplementation(() => {
      throw new Error("private handler details");
    });
    const reportSetupError = vi.fn();
    const request = adapterRequest({ reportSetupError });
    const adapter = createPortableWalletsAdapter(setup.services);

    const failure = await initializationFailure(adapter.start(request));

    expect(failure).toMatchObject({
      name: "PortableWalletsAdapterError",
      code: "runtime_initialization_failed",
    });
    expect(reportSetupError).toHaveBeenCalledExactlyOnceWith({
      code: "runtime_initialization_failed",
    });
    expect(setup.child.element.setDataSource).not.toHaveBeenCalled();
    expect(request.mount.childNodes).toHaveLength(0);
    expect(setup.datasource.release).toHaveBeenCalledOnce();
  });

  it("contains throwing error observers without blocking later terminal errors", async () => {
    const setup = servicesFor();
    const onError = vi.fn(() => {
      throw new Error("observer failure");
    });
    const request = adapterRequest({ onError });
    const adapter = createPortableWalletsAdapter(setup.services);
    const result = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await result;

    expect(() => setup.child.emitError({ code: "wallet_generic_error" })).not.toThrow();
    expect(() => setup.child.emitError({ code: "wallet_generic_error" })).not.toThrow();
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenLastCalledWith({ code: "unknown" });
    adapter.stop();
  });

  it("maps terminal errors to public codes and reports them through onError", async () => {
    const setup = servicesFor();
    const onError = vi.fn();
    const request = adapterRequest({ onError });
    const adapter = createPortableWalletsAdapter(setup.services);

    const result = adapter.start(request);
    await waitForChild(request);

    setup.child.emitError({
      code: "wallet_custom_validation_error",
      wallet: "shop_pay",
      localizedMessage: "Limit of 2 per customer.",
    });
    setup.child.emitError({
      code: "wallet_out_of_stock_error",
      wallet: "apple_pay",
      localizedMessage: "This item is no longer available.",
    });

    expect(onError).toHaveBeenNthCalledWith(1, {
      code: "cart_validation_rejected",
      message: "Limit of 2 per customer.",
      wallet: "shop_pay",
    });
    expect(onError).toHaveBeenNthCalledWith(2, {
      code: "merchandise_unavailable",
      message: "This item is no longer available.",
      wallet: "apple_pay",
    });

    setup.child.emitError({ code: "wallet_generic_error", wallet: "amazon_pay" });
    setup.child.emitError({ code: "wallet_generic_error", wallet: "buy_with_prime" });
    expect(onError).toHaveBeenNthCalledWith(3, {
      code: "unknown",
      wallet: "amazon_pay",
    });
    expect(onError).toHaveBeenNthCalledWith(4, {
      code: "unknown",
      wallet: "buy_with_prime",
    });

    setup.child.emitOutcome({ rendered: ["shop_pay"], failed: [] });
    await expect(result).resolves.toMatchObject({ status: "ready" });
  });

  it("ignores terminal errors from stale sessions", async () => {
    const setup = servicesFor();
    const onError = vi.fn();
    const request = adapterRequest({ onError });
    const adapter = createPortableWalletsAdapter(setup.services);

    const result = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({ rendered: ["shop_pay"], failed: [] });
    await result;

    adapter.stop();
    setup.child.emitError({ code: "wallet_generic_error" });

    expect(onError).not.toHaveBeenCalled();
  });

  it("ignores terminal errors from a replaced session while reporting the current session", async () => {
    const setup = servicesFor();
    const secondChild = fakeChild();
    setup.elements.createCartElement
      .mockReturnValueOnce(setup.child.element)
      .mockReturnValueOnce(secondChild.element);
    const firstOnError = vi.fn();
    const secondOnError = vi.fn();
    const firstRequest = adapterRequest({ onError: firstOnError });
    const secondRequest = adapterRequest({ onError: secondOnError });
    const adapter = createPortableWalletsAdapter(setup.services);

    const first = adapter.start(firstRequest);
    await waitForChild(firstRequest);
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await first;
    const second = adapter.start(secondRequest);
    await waitForChild(secondRequest);
    secondChild.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await second;

    setup.child.emitError({ code: "wallet_generic_error" });
    expect(firstOnError).not.toHaveBeenCalled();
    expect(secondOnError).not.toHaveBeenCalled();

    secondChild.emitError({ code: "wallet_generic_error" });
    expect(firstOnError).not.toHaveBeenCalled();
    expect(secondOnError).toHaveBeenCalledExactlyOnceWith({ code: "unknown" });
  });
});

describe("default render outcome stopgap", () => {
  // TODO: Delete these with `assumeConfiguredWalletsRendered`, and test the reader that replaces
  // it.
  function productionSetup(walletConfigs: ReadonlyArray<unknown>) {
    const production = fakeProductionChild();
    const setup = servicesFor(production as unknown as ReturnType<typeof fakeChild>);
    const services = {
      ...setup.services,
      readRenderOutcome: undefined,
      createBootstrapInput: vi.fn(() => ({
        ...bootstrapInput,
        configuration: { ...currentConfiguration, walletConfigs },
      })),
    };
    return { adapter: createPortableWalletsAdapter(services), setup };
  }

  it("reports the configured supported wallets as ready, and none as failed", async () => {
    const { adapter, setup } = productionSetup([
      { name: "shop_pay" },
      { name: "buy_it_now" },
      { name: "paypal" },
    ]);

    await expect(adapter.start(adapterRequest())).resolves.toEqual({
      status: "ready",
      wallets: ["shop_pay", "buy_it_now", "paypal"],
      failed: [],
    });
    adapter.stop();
    expect(setup.datasource.release).toHaveBeenCalledOnce();
  });

  it("reports buy_it_now alone as ready", async () => {
    const { adapter } = productionSetup([{ name: "buy_it_now" }]);

    await expect(adapter.start(adapterRequest())).resolves.toEqual({
      status: "ready",
      wallets: ["buy_it_now"],
      failed: [],
    });
    adapter.stop();
  });

  it.each([
    ["no configs", []],
    ["only unsupported wallets", [{ name: "future_wallet" }]],
    ["configs without a usable name", [null, {}, { name: "" }, { name: 3 }]],
  ])("reports no wallet for %s", async (_name, walletConfigs) => {
    const { adapter } = productionSetup(walletConfigs);

    await expect(adapter.start(adapterRequest())).resolves.toEqual({
      status: "unavailable",
      reason: "no_wallet",
    });
    adapter.stop();
  });
});

describe("PW's wallets-rendered event", () => {
  function eventSetup() {
    const element = Object.assign(document.createElement("div"), {
      setDataSource: vi.fn(),
      setTopLevelErrorHandler: vi.fn(),
      dispatchWalletsRenderedEvent(detail: unknown) {
        element.dispatchEvent(new CustomEvent("wallets-rendered", { bubbles: true, detail }));
      },
    });
    const setup = servicesFor({ element } as unknown as ReturnType<typeof fakeChild>);
    // The default reader, not the test seam.
    const { readRenderOutcome: _fakeReader, ...services } = setup.services;
    const request = adapterRequest();
    return { adapter: createPortableWalletsAdapter(services), element, request };
  }

  it.each([
    {
      name: "the rendered wallets as ready",
      detail: { loaded: ["shop_pay", "paypal"], failed: [] },
      expected: { status: "ready", wallets: ["shop_pay", "paypal"], failed: [] },
    },
    {
      name: "a lone Buy it now as ready",
      detail: {
        loaded: ["buy_it_now"],
        failed: [{ name: "apple_pay", reason: "sdk_load_timeout" }],
      },
      expected: { status: "ready", wallets: ["buy_it_now"], failed: ["apple_pay"] },
    },
    {
      name: "every wallet failing as a provider failure",
      detail: { loaded: [], failed: [{ name: "paypal", reason: "sdk_load_failed" }] },
      expected: {
        status: "unavailable",
        reason: "setup_error",
        error: { code: "wallet_provider_unavailable" },
      },
    },
    {
      name: "no wallet when nothing could be shown",
      detail: { loaded: [], failed: [] },
      expected: { status: "unavailable", reason: "no_wallet" },
    },
    {
      name: "no wallet when only a wallet Checkout Kit does not know rendered",
      detail: { loaded: ["future_wallet"], failed: [] },
      expected: { status: "unavailable", reason: "no_wallet" },
    },
  ])("reports $name", async ({ detail, expected }) => {
    const { adapter, element, request } = eventSetup();

    const outcome = adapter.start(request);
    await waitForChild(request);
    element.dispatchWalletsRenderedEvent(detail);

    await expect(outcome).resolves.toEqual(expected);
    adapter.stop();
  });

  it("ignores PW's appended buttons when the container reports its own outcome", async () => {
    const { adapter, element, request } = eventSetup();
    let settled = false;

    const outcome = adapter.start(request);
    void outcome.then(() => (settled = true));
    await waitForChild(request);
    element.append(document.createElement("shop-pay-wallet-button"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    element.dispatchWalletsRenderedEvent({ loaded: ["shop_pay"], failed: [] });

    await expect(outcome).resolves.toMatchObject({ status: "ready", wallets: ["shop_pay"] });
    adapter.stop();
  });

  it("rejects a malformed report as an integration failure", async () => {
    const { adapter, element, request } = eventSetup();

    const outcome = adapter.start(request);
    await waitForChild(request);
    element.dispatchWalletsRenderedEvent({ loaded: "shop_pay" });

    await expect(outcome).rejects.toMatchObject({ code: "runtime_initialization_failed" });
  });

  it("stops listening when the session stops", async () => {
    const { adapter, element, request } = eventSetup();
    const removeEventListener = vi.spyOn(element, "removeEventListener");

    const outcome = adapter.start(request);
    await waitForChild(request);
    adapter.stop();

    await expect(outcome).rejects.toMatchObject({ name: "AbortError" });
    expect(removeEventListener).toHaveBeenCalledWith("wallets-rendered", expect.any(Function));
  });
});

describe("getCart normalization", () => {
  async function buyNowSetup(getCart: GetCart) {
    const setup = servicesFor();
    let capturedGetCart: ((request: GetCartRequest) => Promise<unknown>) | undefined;
    const services = {
      ...setup.services,
      createDatasource: vi.fn(async ({ getCart: passedGetCart }) => {
        capturedGetCart = passedGetCart;
        return setup.datasource;
      }),
    };
    const adapter = createPortableWalletsAdapter(services);
    const reportGetCart = vi.fn();
    const warn = vi.fn(() => true);
    const request = adapterRequest({ mode: "buy_now", getCart, reportGetCart, warn });
    const result = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await expect(result).resolves.toMatchObject({ status: "ready" });
    if (!capturedGetCart) throw new Error("Expected getCart to be passed to createDatasource");
    const buyNowInputs: GetCartRequest["inputs"] = request.inputs as Extract<
      typeof request.inputs,
      { readonly variantId: string }
    >;
    return { adapter, capturedGetCart, inputs: buyNowInputs, reportGetCart, warn };
  }

  it.each(["session", "attempt"] as const)(
    "does not call merchant getCart when the %s is already aborted",
    async (cancel) => {
      const getCart = vi.fn<GetCart>().mockResolvedValue("fixture-cart");
      const { capturedGetCart, inputs, adapter, reportGetCart } = await buyNowSetup(getCart);
      const attempt = new AbortController();
      if (cancel === "session") adapter.stop();
      else attempt.abort();

      await expect(
        capturedGetCart({ inputs, wallet: "apple_pay", signal: attempt.signal }),
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(getCart).not.toHaveBeenCalled();
      expect(reportGetCart).not.toHaveBeenCalled();
      adapter.stop();
    },
  );

  it.each(["status getter", "Proxy status trap"] as const)(
    "scrubs errors from a throwing getCart result %s",
    async (kind) => {
      const merchantError = new Error("buyer@example.com");
      const result =
        kind === "status getter"
          ? {
              get status(): "get_cart_failed" {
                throw merchantError;
              },
            }
          : new Proxy(
              { status: "get_cart_failed" as const },
              {
                get(target, property, receiver) {
                  if (property === "status") throw merchantError;
                  return Reflect.get(target, property, receiver);
                },
              },
            );
      const getCart = vi.fn<GetCart>().mockResolvedValue(result);
      const { capturedGetCart, inputs, adapter, reportGetCart } = await buyNowSetup(getCart);

      const error = await capturedGetCart({
        inputs,
        wallet: "apple_pay",
        signal: new AbortController().signal,
      }).catch((failure: unknown) => failure);

      expect(getCart).toHaveBeenCalledOnce();
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBe(merchantError);
      expect((error as Error).message).toBe("Private wallet adapter data is invalid.");
      expect(error).not.toHaveProperty("cause");
      expect((error as Error).stack).not.toContain("buyer@example.com");
      const stackFreeJson = JSON.stringify(
        error,
        Object.getOwnPropertyNames(error).filter((key) => key !== "stack"),
      );
      expect(stackFreeJson).not.toContain("buyer@example.com");
      expect(reportGetCart).toHaveBeenCalledExactlyOnceWith({
        outcome: "invalid_cart_id",
        wallet: "apple_pay",
      });
      adapter.stop();
    },
  );

  it.each(["session", "attempt"] as const)(
    "aborts the merchant's pending getCart signal when the %s stops and ignores its late result",
    async (cancel) => {
      const pending = deferred<Awaited<ReturnType<GetCart>>>();
      const getCart = vi.fn<GetCart>().mockReturnValue(pending.promise);
      const { capturedGetCart, inputs, adapter } = await buyNowSetup(getCart);
      const attempt = new AbortController();
      const result = capturedGetCart({ inputs, wallet: "apple_pay", signal: attempt.signal });
      const merchantRequest = getCart.mock.calls[0]![0];
      expect(merchantRequest).toMatchObject({ inputs, wallet: "apple_pay" });
      expect(merchantRequest.signal.aborted).toBe(false);
      const onAbort = vi.fn();
      merchantRequest.signal.addEventListener("abort", onAbort, { once: true });

      if (cancel === "session") adapter.stop();
      else attempt.abort();

      expect(merchantRequest.signal.aborted).toBe(true);
      expect(onAbort).toHaveBeenCalledOnce();
      pending.resolve("late-cart");
      await expect(result).rejects.toMatchObject({ name: "AbortError" });
      adapter.stop();
    },
  );

  it.each([
    { settlement: "resolve", expected: { value: "fixture-cart" } },
    {
      settlement: "reject",
      expected: { error: new Error("The merchant's onCartRequest failed.") },
    },
  ] as const)(
    "removes both abort listeners when merchant getCart settles by $settlement",
    async ({ settlement, expected }) => {
      const pending = deferred<Awaited<ReturnType<GetCart>>>();
      const getCart = vi.fn<GetCart>().mockReturnValue(pending.promise);
      const { capturedGetCart, inputs, adapter } = await buyNowSetup(getCart);
      const attempt = new AbortController();
      const addListener = vi.spyOn(AbortSignal.prototype, "addEventListener");
      const removeListener = vi.spyOn(AbortSignal.prototype, "removeEventListener");
      const result = capturedGetCart({ inputs, wallet: "apple_pay", signal: attempt.signal });
      const merchantSignal = getCart.mock.calls[0]![0].signal;
      const listener = addListener.mock.calls[0]![1];
      expect(addListener).toHaveBeenCalledTimes(2);
      expect(addListener).toHaveBeenNthCalledWith(1, "abort", listener, { once: true });
      expect(addListener).toHaveBeenNthCalledWith(2, "abort", listener, { once: true });

      const settled = result.then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      if (settlement === "resolve") pending.resolve("fixture-cart");
      else pending.reject(new Error("Cart service unavailable"));
      await expect(settled).resolves.toEqual(expected);
      expect(removeListener).toHaveBeenCalledTimes(2);
      expect(removeListener).toHaveBeenNthCalledWith(1, "abort", listener);
      expect(removeListener).toHaveBeenNthCalledWith(2, "abort", listener);
      attempt.abort();
      adapter.stop();
      expect(merchantSignal.aborted).toBe(false);
      addListener.mockRestore();
      removeListener.mockRestore();
    },
  );

  function deferredCart() {
    let resolve!: (value: Awaited<ReturnType<GetCart>>) => void;
    let reject!: (error: unknown) => void;
    const getCart = vi.fn<GetCart>(
      () =>
        new Promise((res, rej) => {
          resolve = res;
          reject = rej;
        }),
    );
    return {
      getCart,
      resolve: (value: Awaited<ReturnType<GetCart>>) => resolve(value),
      reject: (error: unknown) => reject(error),
    };
  }

  it.each([
    { name: "a cart identifier", result: "gid://shopify/Cart/123", outcome: "cart" },
    { name: "an invalid identifier", result: "  ", outcome: "invalid_cart_id" },
  ] as const)("reports $outcome once when getCart returns $name", async ({ result, outcome }) => {
    const getCart = vi.fn<GetCart>().mockResolvedValue(result);
    const { capturedGetCart, inputs, reportGetCart } = await buyNowSetup(getCart);

    await capturedGetCart({
      inputs,
      wallet: "shop_pay",
      signal: new AbortController().signal,
    }).catch(() => undefined);

    expect(reportGetCart).toHaveBeenCalledExactlyOnceWith({ outcome, wallet: "shop_pay" });
  });

  it.each([new Error("Cart service unavailable"), new DOMException("Timed out", "TimeoutError")])(
    "reports threw once when getCart rejects with %s",
    async (failure) => {
      const getCart = vi.fn<GetCart>().mockRejectedValue(failure);
      const { capturedGetCart, inputs, reportGetCart } = await buyNowSetup(getCart);

      await expect(
        capturedGetCart({
          inputs,
          wallet: "apple_pay",
          signal: new AbortController().signal,
        }),
      ).rejects.toBeInstanceOf(Error);

      expect(reportGetCart).toHaveBeenCalledExactlyOnceWith({
        outcome: "threw",
        wallet: "apple_pay",
      });
    },
  );

  it.each([
    ["a DOMException", new DOMException("Not enough stock", "AbortError")],
    [
      "an Error named AbortError",
      Object.assign(new Error("Not enough stock"), { name: "AbortError" }),
    ],
  ])("ends the attempt quietly when getCart rejects with %s", async (_name, stop) => {
    const getCart = vi.fn<GetCart>().mockRejectedValue(stop);
    const { capturedGetCart, inputs, reportGetCart, warn } = await buyNowSetup(getCart);

    await expect(
      capturedGetCart({ inputs, wallet: "apple_pay", signal: new AbortController().signal }),
    ).resolves.toBeNull();

    expect(reportGetCart).toHaveBeenCalledExactlyOnceWith({
      outcome: "cancelled",
      wallet: "apple_pay",
    });
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "onCartRequest rejected with an AbortError, so the attempt ended without an error event.",
    );
  });

  it("keeps the cart when the getCart report throws", async () => {
    const getCart = vi.fn<GetCart>().mockResolvedValue("gid://shopify/Cart/123");
    const { capturedGetCart, inputs, reportGetCart } = await buyNowSetup(getCart);
    reportGetCart.mockImplementation(() => {
      throw new Error("observer failed");
    });

    await expect(
      capturedGetCart({
        inputs,
        wallet: "apple_pay",
        signal: new AbortController().signal,
      }),
    ).resolves.toBe("gid://shopify/Cart/123");
  });

  it.each([
    { result: "gid://shopify/Cart/123" },
    { result: "  " },
    { failure: new Error("Cart service unavailable") },
  ] as const)(
    "reports nothing when the attempt is cancelled before getCart settles %#",
    async (settle) => {
      const cart = deferredCart();
      const { capturedGetCart, inputs, reportGetCart } = await buyNowSetup(cart.getCart);
      const attempt = new AbortController();

      const pending = capturedGetCart({ inputs, wallet: "apple_pay", signal: attempt.signal });
      await vi.waitFor(() => expect(cart.getCart).toHaveBeenCalledOnce());
      attempt.abort();
      if ("failure" in settle) cart.reject(settle.failure);
      else cart.resolve(settle.result);
      await pending.catch(() => undefined);

      expect(reportGetCart).not.toHaveBeenCalled();
    },
  );

  it("reports nothing when the buttons stop before getCart settles", async () => {
    const cart = deferredCart();
    const { adapter, capturedGetCart, inputs, reportGetCart } = await buyNowSetup(cart.getCart);

    const pending = capturedGetCart({
      inputs,
      wallet: "apple_pay",
      signal: new AbortController().signal,
    });
    await vi.waitFor(() => expect(cart.getCart).toHaveBeenCalledOnce());
    adapter.stop();
    cart.resolve("gid://shopify/Cart/123");
    await pending.catch(() => undefined);

    expect(reportGetCart).not.toHaveBeenCalled();
  });

  it("passes a valid cart ID through", async () => {
    const getCart = vi.fn<GetCart>().mockResolvedValue("gid://shopify/Cart/123");
    const { capturedGetCart, inputs } = await buyNowSetup(getCart);

    const result = await capturedGetCart({
      inputs,
      wallet: "shop_pay",
      signal: new AbortController().signal,
    });

    expect(result).toBe("gid://shopify/Cart/123");
  });

  it("rejects invalid merchant getCart identifiers with the fixed legacy diagnostic", async () => {
    const getCart = vi.fn<GetCart>().mockResolvedValue("  ");
    const { capturedGetCart, inputs } = await buyNowSetup(getCart);

    await expect(
      capturedGetCart({
        inputs,
        wallet: "google_pay",
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("Private wallet adapter data is invalid.");
  });

  it.each([
    { outcome: "valid cart", cancel: "session", value: "gid://shopify/Cart/123" },
    { outcome: "valid cart", cancel: "activation", value: "gid://shopify/Cart/123" },
    { outcome: "invalid cart", cancel: "activation", value: "  " },
  ] as const)(
    "rejects a resolved $outcome after $cancel cancellation",
    async ({ cancel, value }) => {
      const pending = deferred<Awaited<ReturnType<GetCart>>>();
      const getCart = vi.fn<GetCart>().mockReturnValue(pending.promise);
      const { capturedGetCart, inputs, adapter, reportGetCart } = await buyNowSetup(getCart);
      const controller = new AbortController();
      const attempt = capturedGetCart({ inputs, wallet: "apple_pay", signal: controller.signal });

      if (cancel === "session") adapter.stop();
      else controller.abort();
      pending.resolve(value);

      await expect(attempt).rejects.toMatchObject({ name: "AbortError" });
      expect(reportGetCart).not.toHaveBeenCalled();
    },
  );

  it.each(["session", "attempt"] as const)(
    "preserves AbortError when pending merchant getCart rejects after %s cancellation",
    async (cancel) => {
      const pending = deferred<Awaited<ReturnType<GetCart>>>();
      const getCart = vi.fn<GetCart>().mockReturnValue(pending.promise);
      const { capturedGetCart, inputs, adapter } = await buyNowSetup(getCart);
      const controller = new AbortController();
      const result = capturedGetCart({ inputs, wallet: "apple_pay", signal: controller.signal });
      expect(getCart).toHaveBeenCalledOnce();

      if (cancel === "session") adapter.stop();
      else controller.abort();
      pending.reject(new Error("buyer@example.com"));

      await expect(result).rejects.toMatchObject({ name: "AbortError" });
      await expect(result).rejects.not.toThrow("buyer@example.com");
      adapter.stop();
    },
  );

  it("rejects a padded getCart identifier with a plain Error", async () => {
    const getCart = vi.fn<GetCart>().mockResolvedValue(" gid://shopify/Cart/123 ");
    const { capturedGetCart, inputs, reportGetCart } = await buyNowSetup(getCart);

    await expect(
      capturedGetCart({ inputs, wallet: "apple_pay", signal: new AbortController().signal }),
    ).rejects.toMatchObject({ name: "Error", message: "Private wallet adapter data is invalid." });
    expect(reportGetCart).toHaveBeenCalledExactlyOnceWith({
      outcome: "invalid_cart_id",
      wallet: "apple_pay",
    });
  });

  it("scrubs merchant errors from getCart", async () => {
    const failure = new Error("buyer@example.com");
    const getCart = vi.fn<GetCart>().mockRejectedValue(failure);
    const { capturedGetCart, inputs } = await buyNowSetup(getCart);

    const error = await capturedGetCart({
      inputs,
      wallet: "apple_pay",
      signal: new AbortController().signal,
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe("Error");
    expect((error as Error).message).toBe("The merchant's onCartRequest failed.");
    expect((error as Error).message).not.toContain("buyer@example.com");
    expect(error).not.toHaveProperty("cause");
  });

  // A merchant AbortError ends the attempt quietly instead; see "ends the attempt quietly".
  it("scrubs a merchant failure when nothing was cancelled", async () => {
    const failure = new DOMException("Private merchant detail", "TimeoutError");
    const getCart = vi.fn<GetCart>().mockRejectedValue(failure);
    const { capturedGetCart, inputs } = await buyNowSetup(getCart);

    const error = await capturedGetCart({
      inputs,
      wallet: "apple_pay",
      signal: new AbortController().signal,
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe("Error");
    expect((error as Error).message).toBe("The merchant's onCartRequest failed.");
    expect(error).not.toHaveProperty("cause");
  });

  it("preserves AbortError when the activation is cancelled", async () => {
    const failure = new DOMException("Stopped", "AbortError");
    const getCart = vi.fn<GetCart>().mockRejectedValue(failure);
    const { capturedGetCart, inputs } = await buyNowSetup(getCart);
    const activationSignal = new AbortController();
    activationSignal.abort();

    const error = await capturedGetCart({
      inputs,
      wallet: "apple_pay",
      signal: activationSignal.signal,
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DOMException);
    expect((error as DOMException).name).toBe("AbortError");
  });

  it("preserves AbortError when the session is aborted", async () => {
    const failure = new DOMException("Stopped", "AbortError");
    const getCart = vi.fn<GetCart>().mockRejectedValue(failure);
    const setup = servicesFor();
    let capturedGetCart: ((request: GetCartRequest) => Promise<unknown>) | undefined;
    const services = {
      ...setup.services,
      createDatasource: vi.fn(async ({ getCart: passedGetCart }) => {
        capturedGetCart = passedGetCart;
        return setup.datasource;
      }),
    };
    const adapter = createPortableWalletsAdapter(services);
    const request = adapterRequest({ mode: "buy_now", getCart });
    const result = adapter.start(request);
    await waitForChild(request);
    adapter.stop();
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    if (!capturedGetCart) throw new Error("Expected getCart to be passed to createDatasource");
    const buyNowInputs: GetCartRequest["inputs"] = request.inputs as Extract<
      typeof request.inputs,
      { readonly variantId: string }
    >;

    const error = await capturedGetCart({
      inputs: buyNowInputs,
      wallet: "apple_pay",
      signal: new AbortController().signal,
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DOMException);
    expect((error as DOMException).name).toBe("AbortError");
  });

  it("reports a cancel instead of the merchant's error once the attempt is cancelled", async () => {
    const getCart = vi.fn<GetCart>().mockRejectedValue(new Error("Cart service unavailable"));
    const { capturedGetCart, inputs } = await buyNowSetup(getCart);
    const attempt = new AbortController();
    attempt.abort();

    await expect(
      capturedGetCart({ inputs, wallet: "apple_pay", signal: attempt.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

// The adapter interface makes `cartUpdated` optional; the PW adapter always has it.
function updateCart(adapter: WalletAdapter): Promise<void | WalletAdapterCartContext> {
  if (!adapter.cartUpdated) throw new Error("The PW adapter has no cartUpdated.");
  return Promise.resolve(adapter.cartUpdated());
}

describe("PortableWalletsAdapter buyer consent", () => {
  it("adds the bootstrap's consent and, in cart mode, the cart's selling plan to a ready outcome", async () => {
    const setup = servicesFor();
    const services = {
      ...setup.services,
      createBootstrapInput: vi.fn(() => ({
        ...bootstrapInput,
        context: { requiresShipping: true, hasSellingPlan: true },
        buyerConsent: TEST_BUYER_CONSENT,
      })),
    };
    const adapter = createPortableWalletsAdapter(services);
    const request = adapterRequest({
      mode: "cart",
      inputs: { ...adapterRequest().inputs, cartId: "cart-reference" },
      getCart: undefined,
      hideMorePaymentOptions: undefined,
    } as Partial<WalletAdapterRequest>);
    const outcome = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });

    await expect(outcome).resolves.toEqual({
      status: "ready",
      wallets: ["apple_pay"],
      failed: [],
      buyerConsent: TEST_BUYER_CONSENT,
      hasSellingPlan: true,
    });
  });
});

describe("PortableWalletsAdapter reportBuyerConsent", () => {
  it("reports consent before PW's container exists, so a disable from it applies to the first render", async () => {
    const setup = servicesFor();
    const services = {
      ...setup.services,
      createBootstrapInput: vi.fn(() => ({ ...bootstrapInput, buyerConsent: TEST_BUYER_CONSENT })),
    };
    const adapter = createPortableWalletsAdapter(services);
    const reports: Array<{ consent: unknown; childExists: boolean }> = [];
    const request = adapterRequest({
      reportBuyerConsent: (report) => {
        reports.push({
          consent: report.buyerConsent,
          childExists: setup.elements.createCartElement.mock.calls.length > 0,
        });
        adapter.setDisabled?.(true);
      },
    });
    const outcome = adapter.start(request);
    await waitForChild(request);

    expect(reports).toEqual([{ consent: TEST_BUYER_CONSENT, childExists: false }]);
    expect(setup.child.attributesWhenDataSourceSet()).toHaveProperty("disabled");
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await outcome;
  });
});

describe("PortableWalletsAdapter.cartUpdated", () => {
  async function readyAdapter(refresh: () => Promise<unknown>) {
    const setup = servicesFor();
    Object.assign(setup.datasource, { cartUpdated: vi.fn(refresh) });
    const adapter = createPortableWalletsAdapter(setup.services);
    const request = adapterRequest();
    const outcome = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await outcome;
    return {
      adapter,
      setup,
      datasource: setup.datasource as typeof setup.datasource & {
        cartUpdated: ReturnType<typeof vi.fn>;
      },
    };
  }

  it("forwards a cart update to the active session's DataSource", async () => {
    const { adapter, datasource } = await readyAdapter(async () => {});

    await expect(updateCart(adapter)).resolves.toBeUndefined();

    expect(datasource.cartUpdated).toHaveBeenCalledOnce();
  });

  it("resolves with the refreshed cart's selling plan, and nothing else from its context", async () => {
    const { adapter } = await readyAdapter(async () => ({
      requiresShipping: false,
      hasSellingPlan: true,
    }));

    await expect(updateCart(adapter)).resolves.toEqual({ hasSellingPlan: true });
  });

  it("rejects without the DataSource's details when the refresh fails", async () => {
    const { adapter } = await readyAdapter(async () => {
      throw new Error("private cart details");
    });

    const failure = await updateCart(adapter).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).not.toContain("private");
    expect((failure as Error).name).not.toBe("TimeoutError");
  });

  it("passes the DataSource's deadline TimeoutError through, so the controller can count it", async () => {
    const timeout = new DOMException("The cart update took too long.", "TimeoutError");
    const { adapter } = await readyAdapter(async () => {
      throw timeout;
    });

    await expect(updateCart(adapter)).rejects.toBe(timeout);
  });

  it("hides an error that is only named TimeoutError", async () => {
    const lookalike = Object.assign(new Error("private cart details"), { name: "TimeoutError" });
    const { adapter } = await readyAdapter(async () => {
      throw lookalike;
    });

    const failure = await updateCart(adapter).catch((error: unknown) => error);

    expect(failure).not.toBe(lookalike);
    expect((failure as Error).message).not.toContain("private");
  });

  it("resolves quietly when the session stops during the refresh", async () => {
    let fail!: (error: unknown) => void;
    const { adapter } = await readyAdapter(
      () => new Promise<void>((_resolve, reject) => (fail = reject)),
    );

    const update = updateCart(adapter);
    adapter.stop();
    fail(new Error("late failure"));

    await expect(update).resolves.toBeUndefined();
  });

  it("does nothing without an active session or a refreshable DataSource", async () => {
    const setup = servicesFor();
    const adapter = createPortableWalletsAdapter(setup.services);

    await expect(updateCart(adapter)).resolves.toBeUndefined();

    const request = adapterRequest();
    const outcome = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await outcome;
    await expect(updateCart(adapter)).resolves.toBeUndefined();

    adapter.stop();
    await expect(updateCart(adapter)).resolves.toBeUndefined();
  });
});

// The adapter interface makes `setDisabled` optional; the PW adapter always has it.
function disable(adapter: WalletAdapter, disabled: boolean): void {
  if (!adapter.setDisabled) throw new Error("The PW adapter has no setDisabled.");
  adapter.setDisabled(disabled);
}

describe("PortableWalletsAdapter.setDisabled", () => {
  it("sets disabled on PW's container before it connects", async () => {
    const setup = servicesFor();
    const adapter = createPortableWalletsAdapter(setup.services);
    const request = adapterRequest({ disabled: true });

    void adapter.start(request);
    await waitForChild(request);

    expect(setup.child.attributesWhenDataSourceSet()).toMatchObject({ disabled: "" });
    expect(setup.child.wasConnectedWhenDataSourceSet()).toBe(false);
  });

  it("leaves the container enabled unless disabled is exactly true", async () => {
    const setup = servicesFor();
    const adapter = createPortableWalletsAdapter(setup.services);
    const request = adapterRequest({ disabled: undefined as never });

    void adapter.start(request);
    await waitForChild(request);

    expect(setup.child.element.hasAttribute("disabled")).toBe(false);
  });

  it("toggles disabled on the mounted container in place", async () => {
    const setup = servicesFor();
    const adapter = createPortableWalletsAdapter(setup.services);
    const request = adapterRequest();
    const outcome = adapter.start(request);
    await waitForChild(request);
    setup.child.emitOutcome({ rendered: ["apple_pay"], failed: [] });
    await outcome;

    disable(adapter, true);
    expect(setup.child.element.getAttribute("disabled")).toBe("");
    disable(adapter, false);
    expect(setup.child.element.hasAttribute("disabled")).toBe(false);
    expect(setup.elements.createCartElement).toHaveBeenCalledOnce();
  });

  it("keeps a change made while setup is still loading", async () => {
    const setup = servicesFor();
    let resolveBootstrap!: (value: unknown) => void;
    setup.services.bootstrapClient.load = vi.fn(
      () => new Promise((resolve) => (resolveBootstrap = resolve)),
    );
    const adapter = createPortableWalletsAdapter(setup.services);
    const request = adapterRequest();

    void adapter.start(request);
    disable(adapter, true);
    resolveBootstrap(opaqueBootstrapResponse);
    await waitForChild(request);

    expect(setup.child.attributesWhenDataSourceSet()).toMatchObject({ disabled: "" });
  });

  it("does nothing without an active session", () => {
    const setup = servicesFor();
    const adapter = createPortableWalletsAdapter(setup.services);

    expect(() => disable(adapter, true)).not.toThrow();
  });
});
