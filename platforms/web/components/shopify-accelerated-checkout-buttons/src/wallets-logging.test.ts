import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WalletAdapter, WalletAdapterOutcome, WalletAdapterRequest } from "./wallets-adapter";
import { setWalletAdapterFactoryForTesting } from "./wallets-adapter.test-helpers";
import "./register";
import type { ShopifyAcceleratedCheckoutButtons } from "./index";
import type { AcceleratedCheckoutCartRequestHandler } from "./shopify-accelerated-checkout-buttons.types";
import { listenToWallets } from "./wallets-events.test-helpers";

const tagName = "shopify-accelerated-checkout-buttons";
const prefix = "<shopify-accelerated-checkout-buttons>: ";
const onCartRequest: AcceleratedCheckoutCartRequestHandler = vi
  .fn()
  .mockResolvedValue({ cartId: "created-cart-reference" });
const ready: WalletAdapterOutcome = { status: "ready", wallets: ["apple_pay"] };

const product = {
  storeDomain: "example.myshopify.com",
  storefrontAccessToken: "test-storefront-token",
  country: "CA",
  language: "EN",
  variantId: "gid://shopify/ProductVariant/1",
  onCartRequest,
} as const;

function installAdapter(outcome: WalletAdapterOutcome = ready) {
  const adapter = {
    start: vi.fn(async (_request: WalletAdapterRequest) => outcome),
    stop: vi.fn(),
  } satisfies WalletAdapter;
  setWalletAdapterFactoryForTesting(() => adapter);
  return adapter;
}

function mount(properties: Partial<ShopifyAcceleratedCheckoutButtons> = {}) {
  const element = document.createElement(tagName);
  Object.assign(element, product, properties);
  document.body.append(element);
  return element;
}

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  setWalletAdapterFactoryForTesting();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("logLevel", () => {
  it("defaults to error, reflects valid levels, and reads the default otherwise", () => {
    const element = document.createElement(tagName);
    expect(element.logLevel).toBe("error");

    element.logLevel = "warn";
    expect(element.getAttribute("log-level")).toBe("warn");
    expect(element.logLevel).toBe("warn");

    element.setAttribute("log-level", "verbose");
    expect(element.logLevel).toBe("error");

    element.logLevel = null;
    expect(element.hasAttribute("log-level")).toBe(false);
    expect(element.logLevel).toBe("error");
  });

  it("upgrades an own property that would otherwise shadow the accessor", () => {
    const element = document.createElement(tagName);
    Object.defineProperty(element, "logLevel", {
      configurable: true,
      value: "debug",
      writable: true,
    });
    document.body.append(element);

    expect(Object.hasOwn(element, "logLevel")).toBe(false);
    expect(element.logLevel).toBe("debug");
    expect(element.getAttribute("log-level")).toBe("debug");
  });

  it("does not restart setup when it changes", async () => {
    const adapter = installAdapter();
    const element = mount();
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    element.logLevel = "debug";
    element.setAttribute("log-level", "none");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(adapter.start).toHaveBeenCalledOnce();
    expect(element.availability.state).toBe("ready");
  });
});

describe("setup error logging", () => {
  const failed: WalletAdapterOutcome = {
    status: "unavailable",
    reason: "setup_error",
    error: { code: "sdk_error", message: "Bootstrap failed.", wallet: "apple_pay" },
  };

  it("logs nothing at the default level", async () => {
    installAdapter(failed);
    const element = mount();

    await vi.waitFor(() => expect(element.error?.code).toBe("sdk_error"));
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns once at log-level warn, before the error event", async () => {
    installAdapter(failed);
    const order: string[] = [];
    warn.mockImplementation(() => order.push("warn"));
    const element = document.createElement(tagName);
    listenToWallets(element, { error: () => order.push("error event") });
    Object.assign(element, product, { logLevel: "warn" });
    document.body.append(element);

    await vi.waitFor(() => expect(element.error?.code).toBe("sdk_error"));
    expect(order).toEqual(["warn", "error event"]);
    expect(warn).toHaveBeenCalledWith(
      `${prefix}Wallet buttons are unavailable (apple_pay). Setup failed with sdk_error: Bootstrap failed.`,
    );
  });

  it("warns about an invalid configuration", async () => {
    installAdapter();
    const element = mount({ logLevel: "warn", layout: "grid" as never });

    await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      `${prefix}Wallet buttons are unavailable. Setup failed with configuration_invalid: layout is invalid`,
    );
  });

  it("logs the next input to fix without repeating the error event", async () => {
    installAdapter();
    const errors: unknown[] = [];
    const element = document.createElement(tagName);
    listenToWallets(element, { error: (error) => errors.push(error) });
    Object.assign(element, product, {
      logLevel: "warn",
      onCartRequest: undefined,
      layout: "grid" as never,
    });
    document.body.append(element);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
    expect(warn.mock.calls[0]![0]).toContain("onCartRequest");

    element.onCartRequest = onCartRequest;

    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
    expect(warn).toHaveBeenLastCalledWith(
      `${prefix}Wallet buttons are unavailable. Setup failed with configuration_invalid: layout is invalid`,
    );
    expect(errors).toEqual([{ code: "configuration_invalid" }]);
  });

  it("does not log interaction errors", async () => {
    const adapter = installAdapter();
    const element = mount({ logLevel: "debug" });
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    adapter.start.mock.calls[0]![0].onError?.({ code: "merchandise_unavailable" });

    expect(element.error).toEqual({ code: "merchandise_unavailable" });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("adapter warnings", () => {
  it("go through the element's logger", async () => {
    const adapter = installAdapter();
    const element = mount();
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
    const request = adapter.start.mock.calls[0]![0];

    // Says whether it logged, so a page-wide "warn once" doesn't count a hidden warning.
    expect(request.warn?.("Wallet text isn't translated.")).toBe(false);
    expect(warn).not.toHaveBeenCalled();

    element.logLevel = "warn";
    expect(request.warn?.("Wallet text isn't translated.")).toBe(true);
    expect(warn).toHaveBeenCalledWith(`${prefix}Wallet text isn't translated.`);

    element.logLevel = "none";
    expect(request.warn?.("Wallet text isn't translated.")).toBe(false);
  });
});
