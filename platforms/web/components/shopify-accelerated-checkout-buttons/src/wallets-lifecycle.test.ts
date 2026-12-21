import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  overrideWalletAdapterFactoryForTesting,
  type WalletAdapter,
  type WalletAdapterOutcome,
  type WalletAdapterRequest,
} from "./wallets-adapter";
import { setWalletAdapterFactoryForTesting } from "./wallets-adapter.test-helpers";
import "./register";
import type { ShopifyAcceleratedCheckoutButtons } from "./index";
import type {
  AcceleratedCheckoutBuyNowConfiguration,
  AcceleratedCheckoutCartRequestHandler,
  AcceleratedCheckoutConfiguration,
  AcceleratedCheckoutError,
} from "./shopify-accelerated-checkout-buttons.types";
import { TEST_BUYER_CONSENT } from "../test/fixtures/buyer-consent";
import { listenToWallets } from "./wallets-events.test-helpers";

const tagName = "shopify-accelerated-checkout-buttons";
const onCartRequest: AcceleratedCheckoutCartRequestHandler = vi
  .fn()
  .mockResolvedValue({ cartId: "created-cart-reference" });

type Deferred<T> = {
  promise: Promise<T>;
  resolve(value: T): void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function createAdapter(...outcomes: Array<Deferred<WalletAdapterOutcome>>) {
  let index = 0;
  return {
    start: vi.fn((_request: WalletAdapterRequest) => outcomes[index++]!.promise),
    stop: vi.fn(),
  } satisfies WalletAdapter;
}

function createElement(): ShopifyAcceleratedCheckoutButtons {
  return document.createElement(tagName);
}

function configureProduct(
  element: ShopifyAcceleratedCheckoutButtons,
  overrides: AcceleratedCheckoutBuyNowConfiguration = {},
): void {
  element.configure({
    storeDomain: "example.myshopify.com",
    storefrontAccessToken: "test-storefront-token",
    country: "CA",
    language: "EN",
    variantId: "gid://shopify/ProductVariant/1",
    onCartRequest,
    ...overrides,
  });
}

// A change outside the bootstrap request: it sets the buttons up again with the same request.
function changeLayout(element: ShopifyAcceleratedCheckoutButtons): void {
  element.configure({ layout: element.layout === "horizontal" ? "vertical" : "horizontal" });
}

async function expectStarts(
  adapter: ReturnType<typeof createAdapter>,
  count: number,
): Promise<void> {
  await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(count));
}

describe("accelerated checkout lifecycle", () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  afterEach(() => {
    setWalletAdapterFactoryForTesting();
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("uses the production adapter by default, which requests the store's wallet bootstrap", async () => {
    // Answer the bootstrap as the store answers an unknown token, so the test never reaches it.
    const fetch = vi.fn(async () => new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetch);
    overrideWalletAdapterFactoryForTesting(undefined);
    const element = createElement();
    const rendered = vi.fn();
    element.addEventListener("render", rendered);

    configureProduct(element);
    document.body.append(element);

    // Node can't import PW's bundle from its CDN either, so the element can't set wallets up.
    await vi.waitFor(() => expect(element.availability.state).toBe("unavailable"));
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://example.myshopify.com/api/v1/wallets/bootstrap",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "X-Shopify-Storefront-Access-Token": "test-storefront-token",
        }),
      }),
    );
    expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" });
    expect(element.error).toStrictEqual({ code: "sdk_error" });
    expect(rendered).toHaveBeenCalledOnce();
  });

  it("publishes ready state before the render event", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    const observations: Array<string> = [];

    configureProduct(element, {
      walletCount: 2,
      layout: "vertical",
    });
    element.addEventListener("render", () => {
      observations.push(`event:${element.availability.state}`);
    });
    document.body.append(element);

    expect(element.availability).toEqual({ state: "loading" });
    await expectStarts(adapter, 1);
    expect(adapter.start).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "buy_now",
        inputs: expect.objectContaining({
          variantId: "gid://shopify/ProductVariant/1",
          cartId: undefined,
        }),
        walletCount: 2,
        layout: "vertical",
        getCart: expect.any(Function),
        mount: expect.any(HTMLElement),
        signal: expect.any(AbortSignal),
      }),
    );

    outcome.resolve({ status: "ready", wallets: ["apple_pay"], failed: ["paypal"] });

    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    expect(element.availability).toEqual({
      state: "ready",
      wallets: ["apple_pay"],
      failed: ["paypal"],
    });
    expect(observations).toEqual(["event:ready"]);
    const root = element.shadowRoot?.querySelector<HTMLElement>(".wallets");
    expect(root?.getAttribute("data-state")).toBe("ready");
    expect(root?.getAttribute("aria-busy")).toBe("false");
  });

  it("puts the country and language attributes in the Buy now inputs", async () => {
    const adapter = createAdapter(deferred<WalletAdapterOutcome>());
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    element.setAttribute("store-domain", "example.myshopify.com");
    element.storefrontAccessToken = "test-storefront-token";
    element.setAttribute("country", "FR");
    element.setAttribute("language", "FR");
    element.setAttribute("variant-id", "gid://shopify/ProductVariant/1");
    element.onCartRequest = onCartRequest;
    document.body.append(element);
    await expectStarts(adapter, 1);

    // The adapter hands these inputs to the Portable Wallets datasource, which passes it to
    // onCartRequest; wallets-portable-adapter.test.ts pins that handoff.
    const request = adapter.start.mock.calls[0]![0];
    expect(request.mode).toBe("buy_now");
    expect(request.inputs).toEqual(expect.objectContaining({ country: "FR", language: "FR" }));
  });

  it("does not restart the session when inherited styling properties change", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);

    const request = adapter.start.mock.calls[0]![0];
    const walletPresentation = document.createElement("div");
    request.mount.append(walletPresentation);
    outcome.resolve({ status: "ready", wallets: ["apple_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    element.style.setProperty("--shopify-accelerated-checkout-button-block-size", "48px");
    element.style.setProperty("--shopify-accelerated-checkout-button-border-radius", "6px");
    await Promise.resolve();

    // Styling reaches wallets through CSS inheritance, never through a session restart.
    expect(adapter.start).toHaveBeenCalledOnce();
    expect(adapter.stop).not.toHaveBeenCalled();
    expect(request.signal.aborted).toBe(false);
    expect(request.mount.firstElementChild).toBe(walletPresentation);
    expect(element.availability.state).toBe("ready");
  });

  it("keeps the running buttons when onCartRequest is replaced, and calls the new one", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);
    outcome.resolve({ status: "ready", wallets: ["apple_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    // A re-rendering host hands the element a new function on every render.
    const replacement: AcceleratedCheckoutCartRequestHandler = vi
      .fn()
      .mockResolvedValue({ cartId: "replacement-cart-reference" });
    element.configure({
      onCartRequest: vi.fn().mockResolvedValue({ cartId: "unused-cart-reference" }),
    });
    element.onCartRequest = replacement;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(adapter.start).toHaveBeenCalledOnce();
    expect(adapter.stop).not.toHaveBeenCalled();
    expect(element.availability.state).toBe("ready");
    expect(element.onCartRequest).toBe(replacement);

    const request = adapter.start.mock.calls[0]![0];
    if (request.mode !== "buy_now") throw new Error("Expected a Buy now request");
    expect(request.signal.aborted).toBe(false);
    const attempt = {
      inputs: {
        storeDomain: "example.myshopify.com",
        country: "CA",
        language: "EN",
        variantId: "gid://shopify/ProductVariant/1",
      },
      wallet: "apple_pay",
      signal: new AbortController().signal,
    };
    await expect(request.getCart(attempt)).resolves.toBe("replacement-cart-reference");
    // The merchant receives the inputs flat, with the wallet and signal.
    expect(replacement).toHaveBeenCalledWith({
      ...attempt.inputs,
      wallet: attempt.wallet,
      signal: attempt.signal,
    });
  });

  it.each([
    ["a cart ID string, as getCart returned", "gid://shopify/Cart/1"],
    ["an object without cartId", { id: "gid://shopify/Cart/1" }],
    ["nothing", undefined],
  ])("hands the adapter no cart ID when onCartRequest resolves with %s", async (_name, result) => {
    const adapter = createAdapter(deferred<WalletAdapterOutcome>());
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    configureProduct(element);
    element.onCartRequest = vi.fn().mockResolvedValue(result);
    document.body.append(element);
    await expectStarts(adapter, 1);

    const request = adapter.start.mock.calls[0]![0];
    if (request.mode !== "buy_now") throw new Error("Expected a Buy now request");
    // The adapter reports `invalid_cart_id` for anything but a cart ID string.
    await expect(
      request.getCart({
        inputs: request.inputs,
        wallet: "shop_pay",
        signal: new AbortController().signal,
      }),
    ).resolves.toBeUndefined();
  });

  it("passes onCartRequest a frozen, flat context with only the inputs, wallet and signal, leaving out an unset selling plan", async () => {
    const adapter = createAdapter(deferred<WalletAdapterOutcome>());
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    configureProduct(element);
    const handler = vi.fn().mockResolvedValue({ cartId: "gid://shopify/Cart/1" });
    element.onCartRequest = handler;
    document.body.append(element);
    await expectStarts(adapter, 1);
    const request = adapter.start.mock.calls[0]![0];
    if (request.mode !== "buy_now") throw new Error("Expected a Buy now request");
    const signal = new AbortController().signal;

    await request.getCart({
      inputs: request.inputs,
      wallet: "more_payment_options",
      signal,
    });

    const context = handler.mock.calls[0]![0];
    expect(Object.isFrozen(context)).toBe(true);
    expect(new Set(Object.keys(context))).toEqual(
      new Set(["storeDomain", "country", "language", "variantId", "wallet", "signal"]),
    );
    expect(context).toMatchObject({ wallet: "more_payment_options", signal });
  });

  it("aborts the attempt when onCartRequest becomes invalid", async () => {
    const adapter = createAdapter(deferred<WalletAdapterOutcome>());
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);
    const request = adapter.start.mock.calls[0]![0];
    if (request.mode !== "buy_now") throw new Error("Expected a Buy now request");

    (element as unknown as { onCartRequest: unknown }).onCartRequest = "not a function";

    await expect(
      request.getCart({
        inputs: request.inputs,
        wallet: "shop_pay",
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("retries a setup error only for a real change, however it is made", async () => {
    const outcomes = Array.from({ length: 2 }, () => deferred<WalletAdapterOutcome>());
    const adapter = createAdapter(...outcomes);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);
    outcomes[0]!.resolve({
      status: "unavailable",
      reason: "setup_error",
      error: { code: "wallet_provider_unavailable" },
    });
    await vi.waitFor(() =>
      expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" }),
    );

    // Setup doesn't use onCartRequest, so a new one can't fix it: a patch and a property write agree.
    element.configure({ onCartRequest: vi.fn().mockResolvedValue("patched-cart-reference") });
    element.onCartRequest = vi.fn().mockResolvedValue("assigned-cart-reference");
    configureProduct(element);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(adapter.start).toHaveBeenCalledOnce();

    changeLayout(element);
    await expectStarts(adapter, 2);
  });

  it("stops the buttons when onCartRequest is cleared", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);
    outcome.resolve({ status: "ready", wallets: ["apple_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    element.onCartRequest = null;

    await vi.waitFor(() => expect(adapter.stop).toHaveBeenCalledOnce());
    expect(adapter.start.mock.calls[0]![0].signal.aborted).toBe(true);
  });

  it.each([
    [
      { status: "ready", wallets: ["apple_pay"] },
      { state: "ready", wallets: ["apple_pay"], failed: [] },
    ],
    [
      { status: "unavailable", reason: "no_wallet" },
      { state: "unavailable", reason: "no_wallet" },
    ],
    [
      {
        status: "unavailable",
        reason: "setup_error",
        error: { code: "wallet_provider_unavailable" },
      },
      { state: "unavailable", reason: "setup_error" },
    ],
  ] as const)(
    "publishes each outcome's availability in the render event (%o)",
    async (adapterOutcome, availability) => {
      const outcome = deferred<WalletAdapterOutcome>();
      const adapter = createAdapter(outcome);
      setWalletAdapterFactoryForTesting(() => adapter);
      const element = createElement();
      const observations: Array<[string, unknown]> = [];

      configureProduct(element, {});
      element.addEventListener("render", (event) => {
        observations.push(["event", event.detail.availability]);
      });
      document.body.append(element);
      await expectStarts(adapter, 1);
      outcome.resolve(adapterOutcome as WalletAdapterOutcome);
      await vi.waitFor(() => expect(observations).toHaveLength(1));

      expect(observations).toEqual([["event", availability]]);
    },
  );

  it("publishes render events only for terminal availability outcomes", async () => {
    const first = deferred<WalletAdapterOutcome>();
    const second = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(first, second);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    const states: Array<"ready" | "unavailable"> = [];

    configureProduct(element);
    element.addEventListener("render", (event) => {
      states.push(event.detail.availability.state);
    });
    document.body.append(element);
    await expectStarts(adapter, 1);

    first.resolve({ status: "ready", wallets: ["apple_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    expect(states).toEqual(["ready"]);

    element.configure({ variantId: "gid://shopify/ProductVariant/2" });
    await expectStarts(adapter, 2);
    expect(element.availability).toEqual({ state: "loading" });
    expect(states).toEqual(["ready"]);

    second.resolve({ status: "unavailable", reason: "no_wallet" });
    await vi.waitFor(() => expect(element.availability.state).toBe("unavailable"));
    expect(states).toEqual(["ready", "unavailable"]);

    element.configure({
      storeDomain: undefined,
      country: undefined,
      language: undefined,
      variantId: undefined,
      onCartRequest: undefined,
    });
    await vi.waitFor(() => expect(element.availability.state).toBe("loading"));
    expect(states).toEqual(["ready", "unavailable"]);
  });

  it("starts the loading block at one row before bootstrap, even with a cart walletCount", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    element.configure({
      storeDomain: "example.myshopify.com",
      storefrontAccessToken: "test-storefront-token",
      country: "CA",
      language: "EN",
      cartId: "existing-cart-reference",
      walletCount: 8,
      layout: "horizontal",
    });
    document.body.append(element);
    await expectStarts(adapter, 1);

    const grid = element.shadowRoot?.querySelector<HTMLElement>(".skeleton-grid");
    expect(grid?.getAttribute("data-slot-count")).toBe("1");
    expect(grid?.querySelectorAll(".skeleton-slot")).toHaveLength(1);
    expect(grid?.classList.contains("skeleton-grid--wrap")).toBe(true);
  });

  it("resizes the loading block to the reported count, capped by walletCount", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    element.configure({
      storeDomain: "example.myshopify.com",
      storefrontAccessToken: "test-storefront-token",
      country: "CA",
      language: "EN",
      cartId: "existing-cart-reference",
      walletCount: 8,
      layout: "horizontal",
    });
    document.body.append(element);
    await expectStarts(adapter, 1);
    const request = adapter.start.mock.calls[0]![0];
    const grid = () => element.shadowRoot?.querySelector<HTMLElement>(".skeleton-grid");

    request.reportExpectedWalletCount?.(8);
    expect(grid()?.getAttribute("data-slot-count")).toBe("8");
    expect(grid()?.querySelectorAll(".skeleton-slot")).toHaveLength(8);
    // Seven or more wallets stack one per row.
    expect(grid()?.classList.contains("skeleton-grid--wrap")).toBe(false);

    request.reportExpectedWalletCount?.(12);
    expect(grid()?.getAttribute("data-slot-count")).toBe("8");
  });

  it("sizes product skeletons by walletCount, like cart", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    element.walletCount = 4;
    document.body.append(element);
    await expectStarts(adapter, 1);
    const grid = () => element.shadowRoot?.querySelector<HTMLElement>(".skeleton-grid");

    expect(grid()?.getAttribute("data-slot-count")).toBe("1");
    expect(grid()?.classList.contains("skeleton-grid--wrap")).toBe(true);

    adapter.start.mock.calls[0]![0].reportExpectedWalletCount?.(3);
    expect(grid()?.getAttribute("data-slot-count")).toBe("3");
  });

  it("sizes one wallet's skeleton like the grid, as Portable Wallets sizes its button", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    element.configure({
      storeDomain: "example.myshopify.com",
      storefrontAccessToken: "test-storefront-token",
      country: "CA",
      language: "EN",
      cartId: "existing-cart-reference",
      walletCount: 1,
    });
    document.body.append(element);
    await expectStarts(adapter, 1);
    const grid = () => element.shadowRoot?.querySelector<HTMLElement>(".skeleton-grid");

    // Portable Wallets' cart container sizes every button to its grid, one wallet included.
    expect(grid()?.classList.contains("skeleton-grid--wrap")).toBe(true);

    // The production adapter can list a recommended and a fallback wallet; only one renders.
    adapter.start.mock.calls[0]![0].reportExpectedWalletCount?.(2);
    expect(grid()?.getAttribute("data-slot-count")).toBe("1");
  });

  it("ignores expected counts once loading has finished", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);
    const request = adapter.start.mock.calls[0]![0];

    outcome.resolve({ status: "ready", wallets: ["shop_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    expect(element.shadowRoot?.querySelector(".skeleton-grid")).toBeNull();

    request.reportExpectedWalletCount?.(4);
    expect(element.shadowRoot?.querySelector(".skeleton-grid")).toBeNull();
  });

  it("removes the loading block when no wallet is available", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);
    adapter.start.mock.calls[0]![0].reportExpectedWalletCount?.(3);
    expect(element.shadowRoot?.querySelector(".skeleton-grid")).not.toBeNull();

    outcome.resolve({ status: "unavailable", reason: "no_wallet" });

    await vi.waitFor(() => expect(element.availability.state).toBe("unavailable"));
    expect(element.shadowRoot?.querySelector(".skeleton-grid")).toBeNull();
  });

  it("keeps the loading block beside the adapter's mount until ready", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    element.walletCount = 4;
    document.body.append(element);
    await expectStarts(adapter, 1);
    const request = adapter.start.mock.calls[0]![0];
    const grid = () => element.shadowRoot?.querySelector<HTMLElement>(".skeleton-grid");
    const slot = element.shadowRoot?.querySelector("slot");

    expect(grid()?.nextElementSibling).toBe(slot);
    expect(slot?.assignedElements()).toEqual([request.mount]);

    request.mount.replaceChildren(document.createElement("button"));
    request.reportExpectedWalletCount?.(3);
    expect(grid()?.getAttribute("data-slot-count")).toBe("3");

    outcome.resolve({ status: "ready", wallets: ["shop_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    expect(grid()).toBeNull();
    expect(request.mount.isConnected).toBe(true);
  });

  it("clears adapter content on disconnect even when adapter stop throws", async () => {
    const adapter = {
      start: vi.fn(async (request: WalletAdapterRequest) => {
        const marker = document.createElement("button");
        marker.textContent = "Fixture wallet";
        request.mount.append(marker);
        return { status: "ready" as const, wallets: ["fixture_wallet"] };
      }),
      stop: vi.fn(() => {
        throw new Error("private adapter stop failure");
      }),
    } satisfies WalletAdapter;
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    const root = element.shadowRoot?.querySelector<HTMLElement>(".wallets");
    const mount = adapter.start.mock.calls[0]![0].mount;
    expect(mount.parentElement).toBe(element);
    expect(element.textContent).toContain("Fixture wallet");

    element.remove();

    expect(adapter.stop).toHaveBeenCalledOnce();
    expect(mount.parentElement).toBeNull();
    expect(element.childElementCount).toBe(0);
    expect(root?.childElementCount).toBe(0);
    expect(root?.getAttribute("data-state")).toBe("loading");
    expect(root?.getAttribute("aria-busy")).toBe("true");
  });

  it("retries thrown initialization when adapter stop also throws", async () => {
    const adapter = {
      start: vi
        .fn()
        .mockImplementationOnce(async (request: WalletAdapterRequest) => {
          request.mount.append(document.createElement("button"));
          throw new Error("private adapter failure");
        })
        .mockResolvedValueOnce({ status: "ready" as const, wallets: ["apple_pay"] }),
      stop: vi.fn(() => {
        throw new Error("private adapter stop failure");
      }),
    } satisfies WalletAdapter;
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);
    await vi.waitFor(() => expect(element.availability.state).toBe("unavailable"));

    const root = element.shadowRoot?.querySelector<HTMLElement>(".wallets");
    const failedSignal = adapter.start.mock.calls[0]![0].signal;
    expect(failedSignal.aborted).toBe(true);
    expect(adapter.stop).toHaveBeenCalledOnce();
    expect(root?.childElementCount).toBe(0);
    expect(element.childElementCount).toBe(0);
    expect(element.error).toEqual({ code: "sdk_error" });

    changeLayout(element);

    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    expect(adapter.start).toHaveBeenCalledTimes(2);
    expect(adapter.stop).toHaveBeenCalledOnce();
  });

  it("retries resolved setup failures when adapter stop also throws", async () => {
    const adapter = {
      start: vi
        .fn()
        .mockImplementationOnce(async (request: WalletAdapterRequest) => {
          request.mount.append(document.createElement("button"));
          return {
            status: "unavailable" as const,
            reason: "setup_error" as const,
            error: { code: "sdk_error" as const },
          };
        })
        .mockResolvedValueOnce({ status: "ready" as const, wallets: ["apple_pay"] }),
      stop: vi.fn(() => {
        throw new Error("private adapter stop failure");
      }),
    } satisfies WalletAdapter;
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);
    await vi.waitFor(() => expect(element.availability.state).toBe("unavailable"));

    const root = element.shadowRoot?.querySelector<HTMLElement>(".wallets");
    const failedSignal = adapter.start.mock.calls[0]![0].signal;
    expect(failedSignal.aborted).toBe(true);
    expect(adapter.stop).toHaveBeenCalledOnce();
    expect(root?.childElementCount).toBe(0);
    expect(element.childElementCount).toBe(0);

    changeLayout(element);

    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    expect(adapter.start).toHaveBeenCalledTimes(2);
    expect(adapter.stop).toHaveBeenCalledOnce();
  });

  it("replaces an active session when adapter stop throws", async () => {
    const adapter = {
      start: vi.fn(async (request: WalletAdapterRequest) => {
        const wallet = request.inputs.variantId?.endsWith("/2") ? "second_wallet" : "first_wallet";
        const marker = document.createElement("button");
        marker.textContent = wallet;
        request.mount.append(marker);
        return { status: "ready" as const, wallets: [wallet] };
      }),
      stop: vi.fn(() => {
        throw new Error("private adapter stop failure");
      }),
    } satisfies WalletAdapter;
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    const firstSignal = adapter.start.mock.calls[0]![0].signal;

    element.configure({ variantId: "gid://shopify/ProductVariant/2" });

    await vi.waitFor(() => {
      expect(adapter.start).toHaveBeenCalledTimes(2);
      expect(element.availability).toMatchObject({
        state: "ready",
        wallets: ["second_wallet"],
      });
    });
    expect(firstSignal.aborted).toBe(true);
    expect(adapter.stop).toHaveBeenCalledOnce();
    expect(element.childElementCount).toBe(1);
    expect(element.textContent).toBe("second_wallet");
  });

  it("isolates stale adapter writes in a detached session mount", async () => {
    const first = deferred<WalletAdapterOutcome>();
    const second = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(first, second);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);
    const firstMount = adapter.start.mock.calls[0]![0].mount;

    element.configure({ variantId: "gid://shopify/ProductVariant/2" });
    await expectStarts(adapter, 2);
    const secondMount = adapter.start.mock.calls[1]![0].mount;

    expect(firstMount).not.toBe(secondMount);
    expect(firstMount.parentElement).toBeNull();
    expect(secondMount.parentElement).toBe(element);

    const staleWallet = document.createElement("button");
    staleWallet.textContent = "stale_wallet";
    firstMount.append(staleWallet);
    const currentWallet = document.createElement("button");
    currentWallet.textContent = "current_wallet";
    secondMount.append(currentWallet);

    first.resolve({ status: "ready", wallets: ["stale_wallet"] });
    second.resolve({ status: "ready", wallets: ["current_wallet"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    expect(firstMount.textContent).toBe("stale_wallet");
    expect(element.contains(staleWallet)).toBe(false);
    expect(element.textContent).toBe("current_wallet");
    expect(element.availability).toMatchObject({
      state: "ready",
      wallets: ["current_wallet"],
    });
  });

  it("renders the wallets in the page's document, shown through its shadow root", async () => {
    const adapter = createAdapter(deferred<WalletAdapterOutcome>());
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);
    const { mount } = adapter.start.mock.calls[0]![0];
    const slot = element.shadowRoot?.querySelector("slot");

    expect(mount.parentElement).toBe(element);
    expect(mount.getRootNode()).toBe(document);
    expect(slot?.assignedElements()).toEqual([mount]);
    // A wallet SDK that looks up its container with `document.querySelector` finds it.
    const container = document.createElement("div");
    container.id = "fixture-wallet-container";
    mount.append(container);
    expect(document.querySelector("#fixture-wallet-container")).toBe(container);
  });

  it("adds nothing to its light DOM until a session starts", async () => {
    const adapter = createAdapter(deferred<WalletAdapterOutcome>());
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    expect(element.childNodes).toHaveLength(0);

    // Connected, but without the required token, so no session can start.
    configureProduct(element, { storefrontAccessToken: undefined });
    document.body.append(element);
    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(adapter.start).not.toHaveBeenCalled();
    expect(element.childNodes).toHaveLength(0);
  });

  it("removes the wallets from its light DOM when none are available", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);
    expect(element.childElementCount).toBe(1);

    outcome.resolve({ status: "unavailable", reason: "no_wallet" });
    await vi.waitFor(() => expect(element.availability.state).toBe("unavailable"));
    expect(element.childElementCount).toBe(0);
    expect(element.shadowRoot?.querySelector(".wallets")?.childElementCount).toBe(0);
  });

  it("leaves the page's own children in place, and doesn't show them", async () => {
    const adapter = createAdapter(deferred<WalletAdapterOutcome>());
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    const pageChild = document.createElement("span");
    pageChild.textContent = "page content";
    // With a `slot` attribute, which a slot that assigns by name would show.
    const namedChild = document.createElement("div");
    namedChild.slot = "wallets";
    element.append(pageChild, namedChild);

    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);
    const { mount } = adapter.start.mock.calls[0]![0];
    const slot = element.shadowRoot?.querySelector("slot");

    // The only slot shows only the mount.
    expect(element.shadowRoot?.querySelectorAll("slot")).toHaveLength(1);
    expect(slot?.assignedElements()).toEqual([mount]);

    element.remove();
    expect(Array.from(element.children)).toEqual([pageChild, namedChild]);
  });

  it("coalesces updates, cancels stale work, and ignores stale outcomes", async () => {
    const first = deferred<WalletAdapterOutcome>();
    const second = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(first, second);
    setWalletAdapterFactoryForTesting(() => adapter);
    const renderListener = vi.fn();
    const element = createElement();

    listenToWallets(element, { render: renderListener });
    configureProduct(element, {});
    document.body.append(element);
    await expectStarts(adapter, 1);
    const firstSignal = adapter.start.mock.calls[0]![0].signal;

    element.configure({
      variantId: "gid://shopify/ProductVariant/2",
      sellingPlanId: "gid://shopify/SellingPlan/3",
    });
    await expectStarts(adapter, 2);

    expect(firstSignal.aborted).toBe(true);
    expect(adapter.stop).toHaveBeenCalledTimes(1);
    expect(adapter.start.mock.calls[1]![0].inputs).toMatchObject({
      variantId: "gid://shopify/ProductVariant/2",
      sellingPlanId: "gid://shopify/SellingPlan/3",
    });

    element.configure({
      variantId: "gid://shopify/ProductVariant/2",
      sellingPlanId: "gid://shopify/SellingPlan/3",
    });
    await Promise.resolve();
    expect(adapter.start).toHaveBeenCalledTimes(2);

    // A selling plan is selected, so the bootstrap's consent notice comes with the wallets.
    second.resolve({ status: "ready", wallets: ["paypal"], buyerConsent: TEST_BUYER_CONSENT });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    first.resolve({ status: "ready", wallets: ["apple_pay"] });
    await Promise.resolve();

    expect(element.availability).toMatchObject({ state: "ready", wallets: ["paypal"] });
    expect(renderListener).toHaveBeenCalledTimes(1);
  });

  it("invalidates a settling session as soon as its configuration changes", async () => {
    const adapter = {
      start: vi.fn((request: WalletAdapterRequest) =>
        Promise.resolve({
          status: "ready" as const,
          wallets: [request.inputs.variantId?.endsWith("/2") ? "second_wallet" : "first_wallet"],
        }),
      ),
      stop: vi.fn(),
    } satisfies WalletAdapter;
    setWalletAdapterFactoryForTesting(() => adapter);
    const renderListener = vi.fn();
    const renderedWallets: Array<string> = [];
    const element = createElement();

    listenToWallets(element, { render: renderListener });
    configureProduct(element, {});
    element.addEventListener("render", (event) => {
      if (event.detail.availability.state === "ready") {
        renderedWallets.push(...event.detail.availability.wallets);
      }
    });
    document.body.append(element);
    queueMicrotask(() => {
      element.variantId = "gid://shopify/ProductVariant/2";
    });

    await vi.waitFor(() => {
      expect(adapter.start).toHaveBeenCalledTimes(2);
      expect(element.availability).toMatchObject({
        state: "ready",
        wallets: ["second_wallet"],
      });
    });

    expect(adapter.start.mock.calls[0]![0].signal.aborted).toBe(true);
    expect(adapter.stop).toHaveBeenCalledOnce();
    expect(renderListener).toHaveBeenCalledOnce();
    expect(renderedWallets).toEqual(["second_wallet"]);
  });

  it("finishes a ready notification before reconciling a listener's changes", async () => {
    const adapter = {
      start: vi.fn((request: WalletAdapterRequest) =>
        Promise.resolve({
          status: "ready" as const,
          wallets: [request.inputs.variantId?.endsWith("/2") ? "second_wallet" : "first_wallet"],
        }),
      ),
      stop: vi.fn(),
    } satisfies WalletAdapter;
    setWalletAdapterFactoryForTesting(() => adapter);
    const observations: Array<string> = [];
    const element = createElement();

    listenToWallets(element, {
      render: () => {
        if (element.availability.state !== "ready") return;
        const wallet = element.availability.wallets[0];
        observations.push(`listener:${wallet}`);
        if (wallet === "first_wallet") {
          element.variantId = "gid://shopify/ProductVariant/2";
        }
      },
    });
    configureProduct(element, {});
    element.addEventListener("render", (event) => {
      if (event.detail.availability.state !== "ready") return;
      const currentWallet =
        element.availability.state === "ready" ? element.availability.wallets[0] : undefined;
      observations.push(`event:${event.detail.availability.wallets[0]}:current:${currentWallet}`);
    });
    document.body.append(element);

    await vi.waitFor(() => {
      expect(adapter.start).toHaveBeenCalledTimes(2);
      expect(element.availability).toMatchObject({
        state: "ready",
        wallets: ["second_wallet"],
      });
    });

    expect(adapter.start.mock.calls[0]![0].signal.aborted).toBe(true);
    expect(adapter.stop).toHaveBeenCalledOnce();
    expect(observations).toEqual([
      "listener:first_wallet",
      "event:first_wallet:current:first_wallet",
      "listener:second_wallet",
      "event:second_wallet:current:second_wallet",
    ]);
  });

  it("finishes an error notification when its listener disconnects the element", async () => {
    const adapter = createAdapter();
    setWalletAdapterFactoryForTesting(() => adapter);
    const listenerErrors: AcceleratedCheckoutError[] = [];
    const eventErrors: AcceleratedCheckoutError[] = [];
    const element = createElement();

    element.addEventListener("error", (event) => {
      eventErrors.push(event.detail.error);
    });
    listenToWallets(element, {
      error: (error) => {
        listenerErrors.push(error);
        element.remove();
      },
    });
    configureProduct(element, {
      onCartRequest: undefined,
    });
    document.body.append(element);

    await vi.waitFor(() => expect(listenerErrors).toHaveLength(1));
    expect(listenerErrors).toEqual([expect.objectContaining({ code: "configuration_invalid" })]);
    expect(eventErrors).toEqual(listenerErrors);
    expect(element.isConnected).toBe(false);
    expect(element.error).toBeUndefined();
    expect(element.availability).toEqual({ state: "loading" });
    expect(adapter.start).not.toHaveBeenCalled();
  });

  it("keeps a new unconfigured element loading without reporting an error", async () => {
    const adapter = createAdapter(deferred<WalletAdapterOutcome>());
    setWalletAdapterFactoryForTesting(() => adapter);
    const error = vi.fn();
    const element = createElement();

    listenToWallets(element, { error });
    element.configure({
      walletCount: 2,
      layout: "horizontal",
    });
    document.body.append(element);
    await Promise.resolve();

    expect(element.availability).toEqual({ state: "loading" });
    expect(element.error).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
    expect(adapter.start).not.toHaveBeenCalled();
  });

  it("reports persistent partial cart or Buy now configuration once", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const errors = vi.fn();
    const element = createElement();

    listenToWallets(element, { error: errors });
    element.configure({
      storeDomain: "example.myshopify.com",
      storefrontAccessToken: "test-storefront-token",
    });
    document.body.append(element);

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(adapter.start).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledOnce();

    element.configure({
      country: "CA",
      language: "EN",
      variantId: "gid://shopify/ProductVariant/1",
    });
    await Promise.resolve();
    expect(adapter.start).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledOnce();

    element.configure({ onCartRequest });
    await expectStarts(adapter, 1);
    expect(errors).toHaveBeenCalledOnce();
  });

  it("coalesces complete same-turn configuration without a transient error", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const error = vi.fn();
    const element = createElement();

    listenToWallets(element, { error });
    document.body.append(element);
    element.storeDomain = "example.myshopify.com";
    element.storefrontAccessToken = "test-storefront-token";
    element.country = "CA";
    element.language = "EN";
    element.variantId = "gid://shopify/ProductVariant/1";
    element.onCartRequest = onCartRequest;

    await expectStarts(adapter, 1);
    expect(error).not.toHaveBeenCalled();
    expect(element.error).toBeUndefined();
  });

  it("rejects a selling plan after its product variant is cleared", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element, { sellingPlanId: "gid://shopify/SellingPlan/2" });
    document.body.append(element);
    await expectStarts(adapter, 1);
    const signal = adapter.start.mock.calls[0]![0].signal;

    element.configure({ variantId: undefined });

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(signal.aborted).toBe(true);
    expect(adapter.stop).toHaveBeenCalledOnce();
    expect(adapter.start).toHaveBeenCalledOnce();
  });

  it("reports invalid product configuration once and resets it before recovery", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const errors: AcceleratedCheckoutError[] = [];
    const errorEvents: AcceleratedCheckoutError[] = [];
    const element = createElement();

    element.addEventListener("error", (event) => {
      errorEvents.push(event.detail.error);
    });
    listenToWallets(element, {
      error: (error) => {
        expect(element.error).toBe(error);
        errors.push(error);
      },
    });
    configureProduct(element, {
      onCartRequest: undefined,
    });
    document.body.append(element);

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" });
    expect(adapter.start).not.toHaveBeenCalled();

    element.configure({ variantId: "gid://shopify/ProductVariant/1" });
    await Promise.resolve();
    expect(errors).toHaveLength(1);

    element.configure({ onCartRequest });
    await expectStarts(adapter, 1);
    expect(errors).toEqual([expect.objectContaining({ code: "configuration_invalid" })]);
    expect(errorEvents).toEqual(errors);

    outcome.resolve({ status: "ready", wallets: ["shop_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
  });

  it("reports the same invalid configuration again after remount", async () => {
    const adapter = createAdapter();
    setWalletAdapterFactoryForTesting(() => adapter);
    const errorListener = vi.fn();
    const errorEvent = vi.fn();
    const element = createElement();

    listenToWallets(element, { error: errorListener });
    configureProduct(element, {
      onCartRequest: undefined,
    });
    element.addEventListener("error", errorEvent);
    document.body.append(element);

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(errorListener).toHaveBeenCalledTimes(1);
    expect(errorEvent).toHaveBeenCalledTimes(1);

    element.remove();
    expect(element.availability).toEqual({ state: "loading" });
    expect(element.error).toBeUndefined();

    document.body.append(element);
    await vi.waitFor(() => expect(errorListener).toHaveBeenCalledTimes(2));
    expect(errorEvent).toHaveBeenCalledTimes(2);
    expect(element.error?.code).toBe("configuration_invalid");
    expect(adapter.start).not.toHaveBeenCalled();
  });

  it("rejects padded configuration before adapter work", async () => {
    const adapter = createAdapter();
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    element.country = "CA ";
    document.body.append(element);

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(adapter.start).not.toHaveBeenCalled();

    element.country = "CA";
    await expectStarts(adapter, 1);
  });

  it("rejects an invalid layout attribute before adapter work", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    element.setAttribute("layout", "diagonal");
    document.body.append(element);

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(element.layout).toBe("horizontal");
    expect(adapter.start).not.toHaveBeenCalled();

    element.layout = "vertical";
    await expectStarts(adapter, 1);
  });

  it("rejects mixed cart and product inputs before adapter work", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const errors = vi.fn();
    const element = createElement();

    const mixedConfiguration = {
      storeDomain: "example.myshopify.com",
      storefrontAccessToken: "test-storefront-token",
      country: "CA",
      language: "EN",
      cartId: "existing-cart-reference",
      variantId: "gid://shopify/ProductVariant/1",
      sellingPlanId: "gid://shopify/SellingPlan/2",
    } as unknown as AcceleratedCheckoutConfiguration;

    listenToWallets(element, { error: errors });
    element.configure(mixedConfiguration);
    document.body.append(element);

    await vi.waitFor(() => expect(element.error).toEqual({ code: "configuration_invalid" }));
    expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" });
    expect(adapter.start).not.toHaveBeenCalled();
    expect(JSON.stringify(element.error)).not.toContain("existing-cart-reference");

    element.configure({ variantId: undefined });
    await Promise.resolve();
    expect(adapter.start).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledOnce();

    element.configure({ sellingPlanId: undefined });
    await expectStarts(adapter, 1);
    expect(errors).toHaveBeenCalledOnce();
    expect(adapter.start.mock.calls[0]![0]).toMatchObject({
      mode: "cart",
      inputs: {
        cartId: "existing-cart-reference",
        variantId: undefined,
        sellingPlanId: undefined,
      },
    });
    expect(adapter.start.mock.calls[0]![0].getCart).toBeUndefined();
  });

  it("rejects a Buy now cart supplier on an existing-cart flow", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    element.configure({
      storeDomain: "example.myshopify.com",
      storefrontAccessToken: "test-storefront-token",
      country: "CA",
      language: "EN",
      cartId: "existing-cart-reference",
    });
    element.onCartRequest = onCartRequest;
    document.body.append(element);

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" });
    expect(adapter.start).not.toHaveBeenCalled();

    element.onCartRequest = undefined;
    await expectStarts(adapter, 1);
    expect(element.error).toBeUndefined();
  });

  it("releases an empty ready outcome without retrying equivalent input", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    adapter.stop.mockImplementation(() => {
      throw new Error("private adapter stop failure");
    });
    setWalletAdapterFactoryForTesting(() => adapter);
    const renderListener = vi.fn();
    const render = vi.fn();
    const element = createElement();

    listenToWallets(element, { render: renderListener });
    configureProduct(element, {});
    element.addEventListener("render", render);
    document.body.append(element);
    await expectStarts(adapter, 1);
    outcome.resolve({ status: "ready", wallets: [] });

    await vi.waitFor(() =>
      expect(element.availability).toEqual({ state: "unavailable", reason: "no_wallet" }),
    );
    expect(adapter.stop).toHaveBeenCalledOnce();
    // The listener receives the event's availability.
    expect(renderListener).toHaveBeenCalledExactlyOnceWith({
      state: "unavailable",
      reason: "no_wallet",
    });
    expect(render).toHaveBeenCalledTimes(1);

    configureProduct(element);
    await Promise.resolve();
    expect(adapter.start).toHaveBeenCalledOnce();
  });

  it("normalizes adapter failures and reports contained merchant listener errors", async () => {
    const adapter = {
      start: vi.fn().mockRejectedValue(new Error("private adapter details")),
      stop: vi.fn(),
    } satisfies WalletAdapter;
    setWalletAdapterFactoryForTesting(() => adapter);
    const reportError = vi.fn((_error: unknown) => {
      throw new Error("platform reporting failure");
    });
    vi.stubGlobal("reportError", reportError);
    const errorEvent = vi.fn();
    const element = createElement();

    // First: happy-dom stops calling later listeners after one throws, though browsers don't.
    element.addEventListener("error", errorEvent);
    listenToWallets(element, {
      error: () => {
        throw new Error("merchant listener failure");
      },
    });
    configureProduct(element, {});
    document.body.append(element);

    await vi.waitFor(() => expect(element.error?.code).toBe("sdk_error"));
    expect(element.error).toEqual({ code: "sdk_error" });
    expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" });
    expect(errorEvent).toHaveBeenCalledOnce();
    expect(reportError).toHaveBeenCalledOnce();
    expect(reportError.mock.calls[0]![0]).toEqual(new Error("merchant listener failure"));
    expect(JSON.stringify(element.error)).not.toContain("private adapter details");
  });

  it("cancels on disconnect and restarts cleanly on remount", async () => {
    const first = deferred<WalletAdapterOutcome>();
    const second = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(first, second);
    setWalletAdapterFactoryForTesting(() => adapter);
    const renderListener = vi.fn();
    const element = createElement();

    listenToWallets(element, { render: renderListener });
    configureProduct(element, {});
    document.body.append(element);
    await expectStarts(adapter, 1);
    const firstSignal = adapter.start.mock.calls[0]![0].signal;

    element.remove();
    expect(firstSignal.aborted).toBe(true);
    expect(element.availability).toEqual({ state: "loading" });

    first.resolve({ status: "ready", wallets: ["stale_wallet"] });
    await Promise.resolve();
    expect(renderListener).not.toHaveBeenCalled();

    document.body.append(element);
    await expectStarts(adapter, 2);
    second.resolve({ status: "ready", wallets: ["apple_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    expect(renderListener).toHaveBeenCalledTimes(1);
  });

  it("isolates lifecycle, context, and listener failures between element instances", async () => {
    const firstOutcome = deferred<WalletAdapterOutcome>();
    const firstReplacement = deferred<WalletAdapterOutcome>();
    const secondOutcome = deferred<WalletAdapterOutcome>();
    const firstAdapter = createAdapter(firstOutcome, firstReplacement);
    const secondAdapter = createAdapter(secondOutcome);
    const adapters = [firstAdapter, secondAdapter];
    setWalletAdapterFactoryForTesting(() => adapters.shift()!);
    const first = createElement();
    const second = createElement();
    const secondReady = vi.fn();

    listenToWallets(first, {
      render: () => {
        throw new Error("merchant listener failure");
      },
    });
    configureProduct(first, {});
    listenToWallets(second, { render: secondReady });
    configureProduct(second, {
      variantId: "gid://shopify/ProductVariant/2",
    });
    document.body.append(first, second);

    await vi.waitFor(() => {
      expect(firstAdapter.start).toHaveBeenCalledOnce();
      expect(secondAdapter.start).toHaveBeenCalledOnce();
    });

    const firstRequest = firstAdapter.start.mock.calls[0]![0];
    const secondRequest = secondAdapter.start.mock.calls[0]![0];
    expect(firstRequest.inputs.variantId).toBe("gid://shopify/ProductVariant/1");
    expect(secondRequest.inputs.variantId).toBe("gid://shopify/ProductVariant/2");
    expect(firstRequest.mount).not.toBe(secondRequest.mount);

    first.configure({ variantId: "gid://shopify/ProductVariant/3" });
    await expectStarts(firstAdapter, 2);

    expect(firstRequest.signal.aborted).toBe(true);
    expect(secondRequest.signal.aborted).toBe(false);
    expect(firstAdapter.stop).toHaveBeenCalledOnce();
    expect(secondAdapter.stop).not.toHaveBeenCalled();

    firstOutcome.resolve({ status: "ready", wallets: ["stale_wallet"] });
    firstReplacement.resolve({ status: "ready", wallets: ["apple_pay"] });
    secondOutcome.resolve({ status: "ready", wallets: ["paypal"] });

    await vi.waitFor(() => {
      expect(first.availability).toMatchObject({ state: "ready", wallets: ["apple_pay"] });
      expect(second.availability).toMatchObject({ state: "ready", wallets: ["paypal"] });
    });
    expect(secondReady).toHaveBeenCalledOnce();
  });

  it("stops re-bootstrapping a bootstrap request that keeps failing setup after three attempts", async () => {
    const outcomes = Array.from({ length: 5 }, () => deferred<WalletAdapterOutcome>());
    const adapter = createAdapter(...outcomes);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);

    // A persistent setup error aborts each session. A change outside the bootstrap
    // request, such as `layout`, re-enters reconcile with the same request; without a
    // cap, a host that keeps changing it would re-bootstrap forever.
    const failAttempt = async (attempt: number): Promise<void> => {
      await expectStarts(adapter, attempt);
      outcomes[attempt - 1]!.resolve({
        status: "unavailable",
        reason: "setup_error",
        error: { code: "wallet_provider_unavailable" },
      });
      await vi.waitFor(() =>
        expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" }),
      );
      changeLayout(element);
    };

    await failAttempt(1);
    await failAttempt(2);
    await failAttempt(3);

    // The fourth reconcile is over budget: the bootstrap endpoint is not hit again.
    changeLayout(element);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(adapter.start).toHaveBeenCalledTimes(3);
    expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" });

    // A changed bootstrap request earns a fresh budget and bootstraps again.
    element.configure({ variantId: "gid://shopify/ProductVariant/2" });
    await expectStarts(adapter, 4);
    outcomes[3]!.resolve({ status: "ready", wallets: ["apple_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
  });

  it("counts rejected starts against the retry budget", async () => {
    const adapter = createAdapter();
    adapter.start.mockRejectedValue(new Error("adapter failure"));
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);
    for (const attempt of [1, 2, 3]) {
      await expectStarts(adapter, attempt);
      await vi.waitFor(() =>
        expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" }),
      );
      changeLayout(element);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(adapter.start).toHaveBeenCalledTimes(3);
    expect(element.error).toMatchObject({ code: "sdk_error" });
  });

  it("gives the same bootstrap request a fresh budget once a start is ready", async () => {
    const outcomes = Array.from({ length: 6 }, () => deferred<WalletAdapterOutcome>());
    const adapter = createAdapter(...outcomes);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    const settle = async (attempt: number, outcome: WalletAdapterOutcome): Promise<void> => {
      await expectStarts(adapter, attempt);
      outcomes[attempt - 1]!.resolve(outcome);
      await vi.waitFor(() => expect(element.availability.state).not.toBe("loading"));
      changeLayout(element);
    };
    const setupError: WalletAdapterOutcome = {
      status: "unavailable",
      reason: "setup_error",
      error: { code: "wallet_provider_unavailable" },
    };

    configureProduct(element);
    document.body.append(element);
    await settle(1, setupError);
    await settle(2, setupError);
    await settle(3, { status: "ready", wallets: ["apple_pay"] });
    // Without the reset, the second failure below would spend the budget.
    await settle(4, setupError);
    await settle(5, setupError);
    await settle(6, setupError);

    expect(adapter.start).toHaveBeenCalledTimes(6);
  });

  it("publishes the spent bootstrap's setup error again after it is replaced", async () => {
    const outcomes = Array.from({ length: 3 }, () => deferred<WalletAdapterOutcome>());
    const adapter = createAdapter(...outcomes);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    const renders: unknown[] = [];
    element.addEventListener("render", (event) => {
      renders.push(event.detail.availability);
    });

    configureProduct(element);
    document.body.append(element);
    for (const attempt of [1, 2, 3]) {
      await expectStarts(adapter, attempt);
      outcomes[attempt - 1]!.resolve({
        status: "unavailable",
        reason: "setup_error",
        error: { code: "wallet_provider_unavailable" },
      });
      await vi.waitFor(() => expect(renders).toHaveLength(attempt));
      changeLayout(element);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(renders).toHaveLength(3);

    // Reconnecting resets the element to `loading`; it reports the spent setup error
    // again instead of staying there, without another bootstrap.
    element.remove();
    document.body.append(element);
    await vi.waitFor(() =>
      expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" }),
    );
    expect(element.error).toMatchObject({ code: "wallet_provider_unavailable" });
    expect(renders).toHaveLength(4);

    // An invalid input replaces the error; the same valid input restores it.
    element.configure({ onCartRequest: undefined });
    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    element.configure({ onCartRequest: vi.fn().mockResolvedValue("created-cart-reference") });
    await vi.waitFor(() => expect(element.error?.code).toBe("wallet_provider_unavailable"));
    expect(renders).toHaveLength(4);
    expect(adapter.start).toHaveBeenCalledTimes(3);
  });

  it("does not count an attempt the host aborts against the retry budget", async () => {
    const outcomes = Array.from({ length: 4 }, () => deferred<WalletAdapterOutcome>());
    const adapter = createAdapter(...outcomes);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);

    for (const attempt of [1, 2]) {
      await expectStarts(adapter, attempt);
      outcomes[attempt - 1]!.resolve({
        status: "unavailable",
        reason: "setup_error",
        error: { code: "wallet_provider_unavailable" },
      });
      await vi.waitFor(() =>
        expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" }),
      );
      changeLayout(element);
    }

    // The third attempt is still running when the host changes the layout. The
    // aborted attempt is not a failure, so a new one starts instead of leaving the
    // element in `loading` with no session.
    await expectStarts(adapter, 3);
    changeLayout(element);
    await expectStarts(adapter, 4);
    outcomes[3]!.resolve({ status: "ready", wallets: ["apple_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
  });

  it.each([
    [
      "property",
      (element: ShopifyAcceleratedCheckoutButtons) => {
        element.storefrontAccessToken = " token";
      },
    ],
    [
      "configure()",
      (element: ShopifyAcceleratedCheckoutButtons) => {
        element.configure({ customerAccessToken: " token" });
      },
    ],
  ])("reports a malformed token set alone through %s", async (_name, setToken) => {
    const adapter = createAdapter(deferred<WalletAdapterOutcome>());
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    document.body.append(element);

    setToken(element);

    await vi.waitFor(() => expect(element.error).toEqual({ code: "configuration_invalid" }));
    expect(element.availability).toEqual({ state: "unavailable", reason: "setup_error" });
    expect(adapter.start).not.toHaveBeenCalled();
  });

  it("restarts the session with the new storefront access token", async () => {
    const outcomes = Array.from({ length: 2 }, () => deferred<WalletAdapterOutcome>());
    const adapter = createAdapter(...outcomes);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    element.storefrontAccessToken = "token-1";
    document.body.append(element);
    await expectStarts(adapter, 1);
    expect(adapter.start.mock.calls[0]![0].credentials).toEqual({
      storefrontAccessToken: "token-1",
    });
    // The inputs snapshot is what the merchant's onCartRequest receives.
    expect(adapter.start.mock.calls[0]![0].inputs).not.toHaveProperty("storefrontAccessToken");
    outcomes[0]!.resolve({ status: "ready", wallets: ["apple_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    element.storefrontAccessToken = "token-2";
    await expectStarts(adapter, 2);
    expect(adapter.start.mock.calls[1]![0].credentials).toEqual({
      storefrontAccessToken: "token-2",
    });
  });

  it("sends tokens set before the element upgraded, reading back only the public one", async () => {
    const outcomes = [deferred<WalletAdapterOutcome>()];
    const adapter = createAdapter(...outcomes);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    // A framework can assign properties before the element is defined or upgraded.
    Object.defineProperties(element, {
      storefrontAccessToken: { configurable: true, value: "storefront-token", writable: true },
      customerAccessToken: { configurable: true, value: "customer-token", writable: true },
    });
    document.body.append(element);
    await expectStarts(adapter, 1);

    expect(adapter.start.mock.calls[0]![0].credentials).toEqual({
      storefrontAccessToken: "storefront-token",
      customerAccessToken: "customer-token",
    });
    expect(element.storefrontAccessToken).toBe("storefront-token");
    expect(element.customerAccessToken).toBeUndefined();
  });

  it("re-bootstraps with the buyer's customer access token on login and logout", async () => {
    const outcomes = Array.from({ length: 3 }, () => deferred<WalletAdapterOutcome>());
    const adapter = createAdapter(...outcomes);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();

    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);
    expect(adapter.start.mock.calls[0]![0].credentials).not.toHaveProperty("customerAccessToken");
    outcomes[0]!.resolve({ status: "ready", wallets: ["apple_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    element.customerAccessToken = "customer-token";
    await expectStarts(adapter, 2);
    expect(adapter.start.mock.calls[1]![0].credentials).toEqual({
      storefrontAccessToken: "test-storefront-token",
      customerAccessToken: "customer-token",
    });
    expect(adapter.start.mock.calls[1]![0].inputs).not.toHaveProperty("customerAccessToken");
    expect(element.customerAccessToken).toBeUndefined();
    expect(element.outerHTML).not.toContain("customer-token");

    element.customerAccessToken = null;
    await expectStarts(adapter, 3);
    expect(adapter.start.mock.calls[2]![0].credentials).not.toHaveProperty("customerAccessToken");
  });
});

describe("disabled", () => {
  function createDisableableAdapter(...outcomes: Array<Deferred<WalletAdapterOutcome>>) {
    return { ...createAdapter(...outcomes), setDisabled: vi.fn() } satisfies WalletAdapter;
  }

  async function readyProduct(
    adapter: ReturnType<typeof createDisableableAdapter>,
    outcome: Deferred<WalletAdapterOutcome>,
  ) {
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);
    outcome.resolve({ status: "ready", wallets: ["apple_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    return element;
  }

  it("starts the buttons disabled when the attribute is present", async () => {
    const adapter = createDisableableAdapter(deferred<WalletAdapterOutcome>());
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    element.setAttribute("disabled", "");
    configureProduct(element);
    document.body.append(element);

    await expectStarts(adapter, 1);

    expect(element.disabled).toBe(true);
    expect(adapter.start.mock.calls[0]![0].disabled).toBe(true);
  });

  it.each([
    [
      "the attribute",
      (element: ShopifyAcceleratedCheckoutButtons, on: boolean) =>
        element.toggleAttribute("disabled", on),
    ],
    [
      "the property",
      (element: ShopifyAcceleratedCheckoutButtons, on: boolean) => {
        element.disabled = on;
      },
    ],
    [
      "configure()",
      (element: ShopifyAcceleratedCheckoutButtons, on: boolean) =>
        element.configure({ disabled: on }),
    ],
  ])("disables and re-enables the running buttons in place through %s", async (_name, set) => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createDisableableAdapter(outcome);
    const element = await readyProduct(adapter, outcome);

    set(element, true);
    set(element, false);
    await Promise.resolve();

    expect(adapter.setDisabled.mock.calls).toEqual([[true], [false]]);
    expect(adapter.start).toHaveBeenCalledOnce();
    expect(adapter.stop).not.toHaveBeenCalled();
    expect(element.availability.state).toBe("ready");
  });

  it("reflects the property to the attribute", () => {
    const element = createElement();

    element.disabled = true;
    expect(element.getAttribute("disabled")).toBe("");
    element.disabled = false;
    expect(element.hasAttribute("disabled")).toBe(false);
    element.disabled = true;
    element.disabled = null;
    expect(element.hasAttribute("disabled")).toBe(false);
  });

  it.each([
    ['the string "false"', "false"],
    ["a number", 1],
  ])("reports %s as an invalid configuration, then recovers", async (_name, value) => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createDisableableAdapter(outcome, deferred<WalletAdapterOutcome>());
    const element = await readyProduct(adapter, outcome);

    (element as unknown as { disabled: unknown }).disabled = value;

    await vi.waitFor(() => expect(element.error).toEqual({ code: "configuration_invalid" }));
    expect(element.disabled).toBe(false);

    element.disabled = true;
    await expectStarts(adapter, 2);
    expect(adapter.start.mock.calls[1]![0].disabled).toBe(true);
    expect(element.error).toBeUndefined();
  });
});

describe("hideMorePaymentOptions", () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  afterEach(() => {
    setWalletAdapterFactoryForTesting();
    document.body.replaceChildren();
  });

  async function readyProduct(
    adapter: ReturnType<typeof createAdapter>,
    outcome: Deferred<WalletAdapterOutcome>,
  ) {
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);
    outcome.resolve({ status: "ready", wallets: ["apple_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    return element;
  }

  it("shows More payment options in Buy now by default", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    const element = await readyProduct(adapter, outcome);

    expect(element.hideMorePaymentOptions).toBe(false);
    expect(adapter.start.mock.calls[0]![0]).toMatchObject({
      mode: "buy_now",
      hideMorePaymentOptions: false,
    });
  });

  it("hides it from the first render when the attribute is present", async () => {
    const adapter = createAdapter(deferred<WalletAdapterOutcome>());
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    element.setAttribute("hide-more-payment-options", "");
    configureProduct(element);
    document.body.append(element);

    await expectStarts(adapter, 1);

    expect(element.hideMorePaymentOptions).toBe(true);
    expect(adapter.start.mock.calls[0]![0].hideMorePaymentOptions).toBe(true);
  });

  it.each([
    [
      "the attribute",
      (element: ShopifyAcceleratedCheckoutButtons, on: boolean) =>
        element.toggleAttribute("hide-more-payment-options", on),
    ],
    [
      "the property",
      (element: ShopifyAcceleratedCheckoutButtons, on: boolean) => {
        element.hideMorePaymentOptions = on;
      },
    ],
    [
      "configure()",
      (element: ShopifyAcceleratedCheckoutButtons, on: boolean) =>
        element.configure({ hideMorePaymentOptions: on }),
    ],
  ])("rebuilds the Buy now buttons when it changes through %s", async (_name, set) => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(
      outcome,
      deferred<WalletAdapterOutcome>(),
      deferred<WalletAdapterOutcome>(),
    );
    const element = await readyProduct(adapter, outcome);

    set(element, true);
    await expectStarts(adapter, 2);
    expect(adapter.start.mock.calls[1]![0].hideMorePaymentOptions).toBe(true);

    set(element, false);
    await expectStarts(adapter, 3);
    expect(adapter.start.mock.calls[2]![0].hideMorePaymentOptions).toBe(false);
  });

  it("ignores it in cart mode, which never shows the link", async () => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    element.configure({
      storeDomain: "example.myshopify.com",
      storefrontAccessToken: "test-storefront-token",
      country: "CA",
      language: "EN",
      cartId: "existing-cart-reference",
    });
    document.body.append(element);
    await expectStarts(adapter, 1);
    outcome.resolve({ status: "ready", wallets: ["apple_pay"] });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    element.hideMorePaymentOptions = true;
    // Let the scheduled reconcile run.
    await new Promise((resolve) => setTimeout(resolve));

    expect(adapter.start.mock.calls[0]![0]).not.toHaveProperty("hideMorePaymentOptions");
    expect(adapter.start).toHaveBeenCalledOnce();
    expect(adapter.stop).not.toHaveBeenCalled();
    expect(element.availability.state).toBe("ready");
  });

  it("reflects the property to the attribute", () => {
    const element = createElement();

    element.hideMorePaymentOptions = true;
    expect(element.getAttribute("hide-more-payment-options")).toBe("");
    element.hideMorePaymentOptions = false;
    expect(element.hasAttribute("hide-more-payment-options")).toBe(false);
    element.hideMorePaymentOptions = true;
    element.hideMorePaymentOptions = null;
    expect(element.hasAttribute("hide-more-payment-options")).toBe(false);
  });

  it.each([
    ['the string "false"', "false"],
    ["a number", 1],
  ])("reports %s as an invalid configuration, then recovers", async (_name, value) => {
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome, deferred<WalletAdapterOutcome>());
    const element = await readyProduct(adapter, outcome);

    (element as unknown as { hideMorePaymentOptions: unknown }).hideMorePaymentOptions = value;

    await vi.waitFor(() => expect(element.error).toEqual({ code: "configuration_invalid" }));
    expect(element.hideMorePaymentOptions).toBe(false);

    element.hideMorePaymentOptions = true;
    await expectStarts(adapter, 2);
    expect(adapter.start.mock.calls[1]![0].hideMorePaymentOptions).toBe(true);
    expect(element.error).toBeUndefined();
  });
});

describe("Buy now updates", () => {
  afterEach(() => {
    setWalletAdapterFactoryForTesting();
    document.body.replaceChildren();
  });

  async function readyProduct(adapter: ReturnType<typeof createAdapter>) {
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = createElement();
    configureProduct(element);
    document.body.append(element);
    await expectStarts(adapter, 1);
    return element;
  }

  function readyOutcome(): Deferred<WalletAdapterOutcome> {
    const outcome = deferred<WalletAdapterOutcome>();
    outcome.resolve({ status: "ready", wallets: ["apple_pay"] });
    return outcome;
  }

  it("hands the adapter the new inputs and keeps the session when it applies it", async () => {
    const adapter = {
      ...createAdapter(readyOutcome()),
      updateBuyNow: vi.fn((_inputs: unknown) => true),
    };
    const element = await readyProduct(adapter);
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    element.configure({ variantId: "gid://shopify/ProductVariant/2" });
    element.sellingPlanId = "gid://shopify/SellingPlan/1";
    await new Promise((resolve) => setTimeout(resolve));

    expect(adapter.updateBuyNow.mock.calls.map(([inputs]) => inputs)).toEqual([
      expect.objectContaining({
        variantId: "gid://shopify/ProductVariant/2",
        sellingPlanId: undefined,
      }),
      expect.objectContaining({
        variantId: "gid://shopify/ProductVariant/2",
        sellingPlanId: "gid://shopify/SellingPlan/1",
      }),
    ]);
    expect(adapter.start).toHaveBeenCalledOnce();
    expect(adapter.stop).not.toHaveBeenCalled();
  });

  it("resets an interaction error when it applies new Buy now inputs, as a rebuild does", async () => {
    const adapter = { ...createAdapter(readyOutcome()), updateBuyNow: vi.fn(() => true) };
    const element = await readyProduct(adapter);
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    adapter.start.mock.calls[0]![0].onError?.({ code: "merchandise_unavailable" });
    expect(element.error).toEqual({ code: "merchandise_unavailable" });
    const errors: AcceleratedCheckoutError[] = [];
    element.addEventListener("error", (event) => errors.push(event.detail.error));

    element.variantId = "gid://shopify/ProductVariant/2";

    await vi.waitFor(() => expect(element.error).toBeUndefined());
    expect(errors).toEqual([]);
    expect(adapter.start).toHaveBeenCalledOnce();
  });

  it("resets it after the error's own event when its listener picks another variant", async () => {
    const adapter = { ...createAdapter(readyOutcome()), updateBuyNow: vi.fn(() => true) };
    const element = await readyProduct(adapter);
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    const notified: Array<string> = [];
    listenToWallets(element, {
      error: (error) => {
        notified.push(`listener:${error.code}`);
        element.variantId = "gid://shopify/ProductVariant/2";
      },
    });
    element.addEventListener("error", (event) => notified.push(`event:${event.detail.error.code}`));

    adapter.start.mock.calls[0]![0].onError?.({ code: "merchandise_unavailable" });

    await vi.waitFor(() => expect(element.error).toBeUndefined());
    // The error resets without an event, as in `<shopify-checkout>`.
    expect(notified).toEqual(["listener:merchandise_unavailable", "event:merchandise_unavailable"]);
    expect(adapter.updateBuyNow).toHaveBeenCalledOnce();
    expect(adapter.start).toHaveBeenCalledOnce();
  });

  it("keeps an interaction error published after the Buy now inputs changed", async () => {
    const adapter = { ...createAdapter(readyOutcome()), updateBuyNow: vi.fn(() => true) };
    const element = await readyProduct(adapter);
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    const { onError } = adapter.start.mock.calls[0]![0];
    onError?.({ code: "merchandise_unavailable" });

    element.variantId = "gid://shopify/ProductVariant/2";
    onError?.({ code: "sdk_error" });
    await new Promise((resolve) => setTimeout(resolve));

    expect(element.error).toEqual({ code: "sdk_error" });
  });

  it.each([
    ["refuses it", () => false],
    [
      "throws",
      () => {
        throw new Error("private adapter failure");
      },
    ],
  ])("sets the buttons up again when the adapter %s", async (_name, update) => {
    const adapter = {
      ...createAdapter(readyOutcome(), deferred<WalletAdapterOutcome>()),
      updateBuyNow: vi.fn(update),
    };
    const element = await readyProduct(adapter);
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    element.variantId = "gid://shopify/ProductVariant/99";

    await expectStarts(adapter, 2);
    expect(adapter.start.mock.calls[1]![0].inputs.variantId).toBe(
      "gid://shopify/ProductVariant/99",
    );
    expect(element.error).toBeUndefined();
  });

  it("sets the buttons up again when another input changes with the variant", async () => {
    const adapter = {
      ...createAdapter(readyOutcome(), deferred<WalletAdapterOutcome>()),
      updateBuyNow: vi.fn(() => true),
    };
    const element = await readyProduct(adapter);
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    element.configure({ variantId: "gid://shopify/ProductVariant/2", language: "FR" });

    await expectStarts(adapter, 2);
    expect(adapter.start.mock.calls[1]![0].inputs).toMatchObject({
      language: "FR",
      variantId: "gid://shopify/ProductVariant/2",
    });
  });

  it("sets the buttons up again for an adapter without in-place updates", async () => {
    const adapter = createAdapter(readyOutcome(), deferred<WalletAdapterOutcome>());
    const element = await readyProduct(adapter);
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    element.variantId = "gid://shopify/ProductVariant/2";

    await expectStarts(adapter, 2);
  });
});
