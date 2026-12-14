import { afterEach, describe, expect, it, vi } from "vitest";

import { createWalletAdapter, overrideWalletAdapterFactoryForTesting } from "./wallets-adapter";
import { createProductionWalletAdapterFactory } from "./wallets-production-adapter";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the production wallet adapter", () => {
  it("creates a fresh adapter each time", () => {
    const factory = createProductionWalletAdapterFactory();

    expect(factory()).not.toBe(factory());
  });

  it("is the default adapter when nothing overrides it", () => {
    overrideWalletAdapterFactoryForTesting(undefined);
    try {
      expect(typeof createWalletAdapter().start).toBe("function");
    } finally {
      overrideWalletAdapterFactoryForTesting(undefined);
    }
  });

  it("rejects a request without a storefront token and never calls the network", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const reportSetupError = vi.fn();
    const adapter = createProductionWalletAdapterFactory()();

    const outcome = adapter.start({
      mode: "cart",
      // The element never sends this; a JavaScript caller of the adapter could.
      credentials: {} as never,
      inputs: {
        storeDomain: "example.myshopify.com",
        country: "CA",
        language: "EN",
        cartId: "gid://shopify/Cart/1",
      },
      walletCount: 0,
      layout: "horizontal",
      disabled: false,
      mount: document.createElement("div"),
      signal: new AbortController().signal,
      reportSetupError,
    });

    await expect(outcome).rejects.toMatchObject({ code: "runtime_initialization_failed" });
    expect(reportSetupError).toHaveBeenCalledWith({ code: "bootstrap_request_invalid" });
    expect(fetch).not.toHaveBeenCalled();
  });
});
