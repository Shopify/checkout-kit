import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WalletAdapter } from "./wallets-adapter";
import { setWalletAdapterFactoryForTesting } from "./wallets-adapter.test-helpers";
import { createPortableWalletsAdapter } from "./wallets-portable-adapter";
import "./register";
import { type ShopifyAcceleratedCheckoutButtons } from "./index";
import type {
  AcceleratedCheckoutBuyNowConfiguration,
  AcceleratedCheckoutCartRequestHandler,
  AcceleratedCheckoutErrorCode,
} from "./shopify-accelerated-checkout-buttons.types";

// Invalid configuration must be rejected before Portable Wallets is loaded or bootstrapped.

const tagName = "shopify-accelerated-checkout-buttons";
const onCartRequest: AcceleratedCheckoutCartRequestHandler = vi
  .fn()
  .mockResolvedValue({ cartId: "created-cart-reference" });

const validProduct = {
  storeDomain: "example.myshopify.com",
  storefrontAccessToken: "test-storefront-token",
  country: "CA",
  language: "EN",
  variantId: "gid://shopify/ProductVariant/1",
  onCartRequest,
} satisfies AcceleratedCheckoutBuyNowConfiguration;

function installPortableWallets() {
  const runtimeLoader = { load: vi.fn(() => new Promise<never>(() => {})) };
  const bootstrapClient = { load: vi.fn(() => new Promise<never>(() => {})) };
  const starts = vi.fn();
  setWalletAdapterFactoryForTesting((): WalletAdapter => {
    const adapter = createPortableWalletsAdapter({
      runtimeLoader,
      bootstrapClient,
      createBootstrapInput: () => {
        throw new Error("Bootstrap must not be reached.");
      },
      createDatasource: () => {
        throw new Error("Datasource must not be reached.");
      },
    });
    return {
      start: (request) => {
        starts(request);
        return adapter.start(request);
      },
      stop: () => adapter.stop(),
    };
  });
  return { runtimeLoader, bootstrapClient, starts };
}

function expectNothingLoaded(services: ReturnType<typeof installPortableWallets>): void {
  expect(services.starts).not.toHaveBeenCalled();
  expect(services.runtimeLoader.load).not.toHaveBeenCalled();
  expect(services.bootstrapClient.load).not.toHaveBeenCalled();
}

function mount(configuration: Record<string, unknown>): ShopifyAcceleratedCheckoutButtons {
  const element = document.createElement(tagName);
  element.configure(configuration as never);
  document.body.append(element);
  return element;
}

beforeEach(() => {
  document.body.replaceChildren();
});

afterEach(() => {
  setWalletAdapterFactoryForTesting();
  document.body.replaceChildren();
});

describe("invalid configuration never loads Portable Wallets", () => {
  it.each<[string, AcceleratedCheckoutErrorCode, Record<string, unknown>]>([
    ["missing store context", "configuration_invalid", { ...validProduct, country: undefined }],
    [
      "missing storefrontAccessToken",
      "configuration_invalid",
      { ...validProduct, storefrontAccessToken: undefined },
    ],
    ["padded store context", "configuration_invalid", { ...validProduct, language: "EN " }],
    ["invalid layout", "configuration_invalid", { ...validProduct, layout: "grid" }],
    ["invalid walletCount", "configuration_invalid", { ...validProduct, walletCount: 1.5 }],
    [
      "mixed cart and Buy now input",
      "configuration_invalid",
      { ...validProduct, cartId: "existing-cart-reference" },
    ],
    [
      "Buy now without onCartRequest",
      "configuration_invalid",
      { ...validProduct, onCartRequest: undefined },
    ],
    [
      "selling plan without a product variant",
      "configuration_invalid",
      { ...validProduct, variantId: undefined, sellingPlanId: "gid://shopify/SellingPlan/1" },
    ],
    [
      "store context without a cart or Buy now input",
      "configuration_invalid",
      { ...validProduct, variantId: undefined, onCartRequest: undefined },
    ],
  ])("%s", async (_name, code, configuration) => {
    const services = installPortableWallets();

    const element = mount(configuration);

    await vi.waitFor(() => expect(element.error?.code).toBe(code));
    expectNothingLoaded(services);
  });
});

describe("configuration changes around a session", () => {
  it("aborts a starting session when the configuration becomes invalid, rendering nothing", async () => {
    const services = installPortableWallets();
    const element = mount(validProduct);
    await vi.waitFor(() => expect(services.starts).toHaveBeenCalledOnce());
    const { signal } = services.starts.mock.calls[0]![0] as { signal: AbortSignal };

    element.configure({ layout: "grid" } as never);

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(signal.aborted).toBe(true);
    expect(services.starts).toHaveBeenCalledOnce();
    expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" });
    expect(element.shadowRoot!.querySelector(".wallets")!.children).toHaveLength(0);
    expect(element.childElementCount).toBe(0);
  });

  it("starts exactly once when an invalid configuration is fixed", async () => {
    const services = installPortableWallets();
    const element = mount({ ...validProduct, walletCount: 1.5 });
    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expectNothingLoaded(services);

    element.walletCount = 2;

    await vi.waitFor(() => expect(services.starts).toHaveBeenCalledOnce());
    expect(services.runtimeLoader.load).toHaveBeenCalledOnce();
    expect(services.bootstrapClient.load).toHaveBeenCalledOnce();
  });

  it("resets the error once the configuration is fixed", async () => {
    installPortableWallets();
    const errors: unknown[] = [];
    const element = mount({ ...validProduct, country: "" });
    element.addEventListener("error", (event) => errors.push(event.detail.error));
    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));

    element.country = "CA";

    await vi.waitFor(() => expect(element.error).toBeUndefined());
    expect(errors).toEqual([{ code: "configuration_invalid" }]);
    expect(element.availability).toEqual({ state: "loading" });
  });

  it("keeps configuration_invalid when a different rule becomes the first violation", async () => {
    installPortableWallets();
    const element = mount({ ...validProduct, layout: "grid" });
    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));

    element.onCartRequest = null;

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
  });

  it("publishes the error once while a different rule becomes the first violation, and renders once", async () => {
    installPortableWallets();
    const errors: unknown[] = [];
    const renders: unknown[] = [];
    const element = document.createElement(tagName);
    element.addEventListener("error", (event) => errors.push(event.detail.error?.code));
    element.addEventListener("render", (event) => renders.push(event.detail.availability));
    element.configure({ ...validProduct, onCartRequest: undefined, layout: "grid" } as never);
    document.body.append(element);
    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));

    element.onCartRequest = onCartRequest;

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(errors).toEqual(["configuration_invalid"]);
    expect(renders).toEqual([{ state: "unavailable", reason: "setup_error" }]);
  });

  it("publishes an invalid configuration after an adapter setup error without rendering again", async () => {
    setWalletAdapterFactoryForTesting(
      (): WalletAdapter => ({
        start: () => Promise.reject(new Error("Portable Wallets failed to start.")),
        stop: () => {},
      }),
    );
    const errors: unknown[] = [];
    const renders: unknown[] = [];
    const element = document.createElement(tagName);
    element.addEventListener("error", (event) => errors.push(event.detail.error?.code));
    element.addEventListener("render", (event) => renders.push(event.detail.availability));
    element.configure(validProduct);
    document.body.append(element);
    await vi.waitFor(() => expect(element.error?.code).toBe("sdk_error"));

    element.configure({ layout: "grid" } as never);

    // The outcome is still unavailable with a setup error, so only the error is published.
    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(errors).toEqual(["sdk_error", "configuration_invalid"]);
    expect(renders).toEqual([{ state: "unavailable", reason: "setup_error" }]);
  });
});
