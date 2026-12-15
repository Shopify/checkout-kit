import { afterEach, describe, expect, it, vi } from "vitest";

const importPortableWalletsRuntimeModule = vi.hoisted(() => vi.fn());

vi.mock("./wallets-runtime-source", () => ({
  importPortableWalletsRuntimeModule,
  portableWalletsRuntimeUrl: (locale: string) => `https://fixture.example/${locale}.js`,
}));

describe("accelerated checkout server import", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("does not require browser globals or load PW during module evaluation", async () => {
    vi.stubGlobal("HTMLElement", undefined);
    vi.stubGlobal("customElements", undefined);
    vi.resetModules();

    await expect(import("./register")).resolves.toBeDefined();
    await expect(import("./shopify-accelerated-checkout-buttons")).resolves.toEqual(
      expect.objectContaining({ ShopifyAcceleratedCheckoutButtons: expect.any(Function) }),
    );
    expect(importPortableWalletsRuntimeModule).not.toHaveBeenCalled();
  });

  it("leaves browser registration to the component entry", async () => {
    const define = vi.fn();
    vi.stubGlobal("customElements", { get: () => undefined, define });
    vi.resetModules();

    await import("./index");

    expect(define).not.toHaveBeenCalled();
  });

  it("registers the class itself from the component entry", async () => {
    const define = vi.fn();
    vi.stubGlobal("customElements", { get: () => undefined, define });
    vi.resetModules();

    await import("./register");
    const { ShopifyAcceleratedCheckoutButtons } =
      await import("./shopify-accelerated-checkout-buttons");

    expect(define).toHaveBeenCalledOnce();
    expect(define).toHaveBeenCalledWith(
      "shopify-accelerated-checkout-buttons",
      ShopifyAcceleratedCheckoutButtons,
    );
    expect(importPortableWalletsRuntimeModule).not.toHaveBeenCalled();
  });
});
