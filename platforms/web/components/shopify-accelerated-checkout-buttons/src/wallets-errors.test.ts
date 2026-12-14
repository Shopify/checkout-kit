import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WalletAdapter, WalletAdapterOutcome, WalletAdapterRequest } from "./wallets-adapter";
import { setWalletAdapterFactoryForTesting } from "./wallets-adapter.test-helpers";
import "./register";
import type { ShopifyAcceleratedCheckoutButtons } from "./index";
import type {
  AcceleratedCheckoutCartRequestHandler,
  AcceleratedCheckoutError,
  AcceleratedCheckoutErrorEventDetail,
  AcceleratedCheckoutRenderEventDetail,
} from "./shopify-accelerated-checkout-buttons.types";
import { listenToWallets } from "./wallets-events.test-helpers";

const tagName = "shopify-accelerated-checkout-buttons";
const onCartRequest: AcceleratedCheckoutCartRequestHandler = vi
  .fn()
  .mockResolvedValue({ cartId: "created-cart-reference" });
const ready: WalletAdapterOutcome = { status: "ready", wallets: ["apple_pay"] };

function createAdapter(outcome: WalletAdapterOutcome = ready) {
  return {
    start: vi.fn(async (_request: WalletAdapterRequest) => outcome),
    stop: vi.fn(),
    cartUpdated: vi.fn(async () => {}),
  } satisfies WalletAdapter;
}

function configureProduct(
  element: ShopifyAcceleratedCheckoutButtons,
  variantId = "gid://shopify/ProductVariant/1",
): void {
  element.configure({
    storeDomain: "example.myshopify.com",
    storefrontAccessToken: "test-storefront-token",
    country: "CA",
    language: "EN",
    variantId,
    onCartRequest,
  });
}

function configureCart(element: ShopifyAcceleratedCheckoutButtons): void {
  element.configure({
    storeDomain: "example.myshopify.com",
    storefrontAccessToken: "test-storefront-token",
    country: "CA",
    language: "EN",
    cartId: "existing-cart-reference",
  });
}

function lastRequest(adapter: ReturnType<typeof createAdapter>): WalletAdapterRequest {
  return adapter.start.mock.calls.at(-1)![0];
}

function mount(
  adapter: ReturnType<typeof createAdapter>,
  configure: (element: ShopifyAcceleratedCheckoutButtons) => void = configureProduct,
) {
  setWalletAdapterFactoryForTesting(() => adapter);
  const element = document.createElement(tagName);
  const errors: AcceleratedCheckoutError[] = [];
  configure(element);
  listenToWallets(element, { error: (error) => errors.push(error) });
  document.body.append(element);
  return { element, errors };
}

async function mountReady(
  adapter: ReturnType<typeof createAdapter>,
  configure?: (element: ShopifyAcceleratedCheckoutButtons) => void,
) {
  const mounted = mount(adapter, configure);
  await vi.waitFor(() => expect(mounted.element.availability.state).toBe("ready"));
  return mounted;
}

describe("adapter errors", () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  afterEach(() => {
    setWalletAdapterFactoryForTesting();
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("reports an error after the wallets render as an interaction error", async () => {
    const adapter = createAdapter();
    const { element, errors } = await mountReady(adapter);
    const events: AcceleratedCheckoutError[] = [];
    element.addEventListener("error", (event) => {
      events.push((event as CustomEvent<AcceleratedCheckoutErrorEventDetail>).detail.error);
    });

    lastRequest(adapter).onError?.({
      code: "merchandise_unavailable",
      message: "This item is no longer available.",
    });

    const expected = {
      code: "merchandise_unavailable",
      message: "This item is no longer available.",
    };
    expect(element.error).toStrictEqual(expected);
    expect(errors).toStrictEqual([expected]);
    expect(events).toStrictEqual([expected]);
    expect(element.availability.state).toBe("ready");
  });

  it("publishes a repeated interaction error again", async () => {
    const adapter = createAdapter();
    const { element, errors } = await mountReady(adapter);
    const events: AcceleratedCheckoutError[] = [];
    element.addEventListener("error", (event) => {
      events.push((event as CustomEvent<AcceleratedCheckoutErrorEventDetail>).detail.error);
    });

    lastRequest(adapter).onError?.({ code: "merchandise_unavailable" });
    lastRequest(adapter).onError?.({ code: "merchandise_unavailable" });

    const expected = { code: "merchandise_unavailable" };
    expect(errors).toStrictEqual([expected, expected]);
    expect(events).toStrictEqual([expected, expected]);
    expect(element.error).toStrictEqual(expected);
  });

  it("resets an interaction error when a cart update starts", async () => {
    const adapter = createAdapter();
    const { element, errors } = await mountReady(adapter, configureCart);

    lastRequest(adapter).onError?.({ code: "merchandise_unavailable" });
    element.cartUpdated();

    await vi.waitFor(() => expect(adapter.cartUpdated).toHaveBeenCalledOnce());
    expect(element.error).toBeUndefined();
    expect(errors).toStrictEqual([{ code: "merchandise_unavailable" }]);
  });

  it("resets a cart interaction error without an adapter cartUpdated hook", async () => {
    const adapter = createAdapter();
    Reflect.deleteProperty(adapter, "cartUpdated");
    const { element, errors } = await mountReady(adapter, configureCart);

    lastRequest(adapter).onError?.({ code: "merchandise_unavailable" });
    expect(element.error).toStrictEqual({ code: "merchandise_unavailable" });
    element.cartUpdated();

    expect(element.error).toBeUndefined();
    expect(errors).toStrictEqual([{ code: "merchandise_unavailable" }]);
  });

  it("publishes a setup error without adapter details before rendering", async () => {
    const adapter = createAdapter({
      status: "unavailable",
      reason: "setup_error",
    } as unknown as WalletAdapterOutcome);
    const { element, errors } = mount(adapter);
    const order: string[] = [];
    element.addEventListener("error", () => order.push("error"));
    element.addEventListener("render", () => order.push("render"));

    const expected = { code: "sdk_error" };
    await vi.waitFor(() => expect(element.error).toStrictEqual(expected));
    expect(errors).toStrictEqual([expected]);
    expect(order).toEqual(["error", "render"]);
  });

  it("ignores errors reported before the wallets render", async () => {
    let finishStart!: (outcome: WalletAdapterOutcome) => void;
    const adapter = createAdapter();
    adapter.start.mockImplementation(
      () => new Promise<WalletAdapterOutcome>((resolve) => (finishStart = resolve)),
    );
    const { element, errors } = mount(adapter);
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

    lastRequest(adapter).onError?.({ code: "merchandise_unavailable" });
    expect(element.availability.state).toBe("loading");
    expect(element.error).toBeUndefined();

    finishStart(ready);
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    expect(element.error).toBeUndefined();
    expect(errors).toEqual([]);
  });

  it("omits the message when the adapter has none", async () => {
    const adapter = createAdapter();
    const { element } = await mountReady(adapter);

    lastRequest(adapter).onError?.({ code: "wallet_provider_unavailable" });

    expect(element.error).toStrictEqual({ code: "wallet_provider_unavailable" });
  });

  it("reports the adapter's setup error when no wallet renders", async () => {
    const adapter = createAdapter({
      status: "unavailable",
      reason: "setup_error",
      error: { code: "wallet_provider_unavailable" },
    });
    const { element, errors } = mount(adapter);
    const order: string[] = [];
    element.addEventListener("error", (event) => {
      order.push(
        `error:${(event as CustomEvent<AcceleratedCheckoutErrorEventDetail>).detail.error?.code}`,
      );
    });
    element.addEventListener("render", (event) => {
      const { availability } = (event as CustomEvent<AcceleratedCheckoutRenderEventDetail>).detail;
      order.push(`render:${availability.state}`);
    });

    const expected = { code: "wallet_provider_unavailable" };
    await vi.waitFor(() => expect(element.error).toStrictEqual(expected));
    expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" });
    expect(errors).toStrictEqual([expected]);
    expect(order).toEqual(["error:wallet_provider_unavailable", "render:unavailable"]);
  });

  it("ignores errors from a replaced or disconnected session", async () => {
    const adapter = createAdapter();
    const { element, errors } = await mountReady(adapter);
    const replaced = lastRequest(adapter);

    configureProduct(element, "gid://shopify/ProductVariant/2");
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(2));
    replaced.onError?.({ code: "merchandise_unavailable" });
    expect(element.error).toBeUndefined();

    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    const disconnected = lastRequest(adapter);
    element.remove();
    disconnected.onError?.({ code: "merchandise_unavailable" });
    expect(element.error).toBeUndefined();
    expect(errors).toEqual([]);
  });

  it("ignores errors after no wallet renders", async () => {
    const adapter = createAdapter({ status: "unavailable", reason: "no_wallet" });
    const { element, errors } = mount(adapter);

    await vi.waitFor(() =>
      expect(element.availability).toEqual({ state: "unavailable", reason: "no_wallet" }),
    );
    lastRequest(adapter).onError?.({ code: "merchandise_unavailable" });

    expect(element.error).toBeUndefined();
    expect(errors).toEqual([]);
  });

  it("resets an interaction error when the buyer starts another buy-now attempt", async () => {
    const adapter = createAdapter();
    const { element, errors } = await mountReady(adapter);

    lastRequest(adapter).onError?.({ code: "merchandise_unavailable" });
    expect(element.error).toStrictEqual({ code: "merchandise_unavailable" });

    const request = lastRequest(adapter);
    await request.getCart?.({
      inputs: request.inputs,
      wallet: "apple_pay",
      signal: new AbortController().signal,
    });

    expect(element.error).toBeUndefined();
    expect(errors).toStrictEqual([{ code: "merchandise_unavailable" }]);
    expect(onCartRequest).toHaveBeenCalledOnce();
  });

  it("keeps the current error when a replaced session asks for a cart", async () => {
    const adapter = createAdapter();
    const { element } = await mountReady(adapter);
    const replaced = lastRequest(adapter);

    configureProduct(element, "gid://shopify/ProductVariant/2");
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    lastRequest(adapter).onError?.({ code: "merchandise_unavailable" });

    await expect(
      replaced.getCart?.({
        inputs: replaced.inputs,
        wallet: "apple_pay",
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });

    expect(element.error).toStrictEqual({ code: "merchandise_unavailable" });
  });
});
