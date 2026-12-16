import { afterEach, describe, expect, it, vi } from "vitest";
import "./register";
import { ShopifyUniversalCheckoutCloseEvent } from "./shopify-universal-checkout";
import {
  ShopifyUniversalCheckoutStartEvent,
  ShopifyUniversalCheckoutUpdateEvent,
  ShopifyUniversalCheckoutCompleteEvent,
} from "./session";

describe("universal presentation conventions", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });
  it("keeps lifecycle events on the component", () => {
    const parent = document.createElement("div");
    const element = document.createElement("shopify-universal-checkout");
    parent.append(element);
    const listener = vi.fn();
    for (const name of ["start", "update", "complete", "close"])
      parent.addEventListener(name, listener);
    element.dispatchEvent(new ShopifyUniversalCheckoutStartEvent([]));
    element.dispatchEvent(new ShopifyUniversalCheckoutUpdateEvent([]));
    element.dispatchEvent(new ShopifyUniversalCheckoutCompleteEvent([]));
    element.dispatchEvent(new ShopifyUniversalCheckoutCloseEvent());
    expect(listener).not.toHaveBeenCalled();
  });
  it("reports unsupported browsers before opening a window", () => {
    const element = document.createElement("shopify-universal-checkout");
    element.src = "https://shop.example.com/checkouts/uc/test";
    const open = vi.spyOn(window, "open");
    vi.stubGlobal("HTMLDialogElement", undefined);
    const error = vi.fn();
    element.addEventListener("error", error);
    element.open();
    expect(open).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledOnce();
    expect(error.mock.calls[0]![0].detail).toEqual([
      { error: { code: "unsupported_browser", message: expect.any(String) } },
    ]);
  });
});

describe("universal popup size", () => {
  const restores: (() => void)[] = [];

  afterEach(() => {
    // Undo in reverse, so a property defined twice gets its first original back.
    while (restores.length > 0) restores.pop()!();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  function define(target: object, values: Record<string, number | undefined>) {
    for (const [key, value] of Object.entries(values)) {
      const original = Object.getOwnPropertyDescriptor(target, key);
      Object.defineProperty(target, key, { value, configurable: true, writable: true });
      restores.push(() =>
        original
          ? Object.defineProperty(target, key, original)
          : Reflect.deleteProperty(target, key),
      );
    }
  }

  function layout({
    screen,
    window: browser,
  }: {
    screen: { availLeft?: number; availTop?: number; availWidth: number; availHeight: number };
    window: { screenLeft: number; screenTop: number; outerWidth: number; outerHeight: number };
  }) {
    define(window.screen, screen);
    define(window, browser);
  }

  function openPopup(): Record<string, number> {
    const element = document.createElement("shopify-universal-checkout");
    element.setAttribute("target", "popup");
    element.src = "https://shop.example.com/checkouts/uc/test";
    document.body.append(element);
    const open = vi.spyOn(window, "open").mockReturnValue({
      addEventListener: vi.fn(),
      close: vi.fn(),
      closed: false,
      focus: vi.fn(),
      postMessage: vi.fn(),
    } as unknown as Window);
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
    vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});
    element.open();
    expect(open).toHaveBeenCalledOnce();
    const features = String(open.mock.calls[0]![2]);
    return Object.fromEntries(
      features
        .split(",")
        .map((feature) => feature.split("="))
        .filter(([key]) => ["width", "height", "left", "top"].includes(key!))
        .map(([key, value]) => [key!, Number(value)]),
    );
  }

  it("opens a 480 × 820 popup centred on the screen, regardless of where the browser window sits", () => {
    layout({
      screen: { availLeft: 0, availTop: 25, availWidth: 1920, availHeight: 1055 },
      window: { screenLeft: 0, screenTop: 25, outerWidth: 600, outerHeight: 700 },
    });

    expect(openPopup()).toEqual({ width: 480, height: 820, left: 720, top: 142 });
  });

  it("keeps the popup within 90% of a short screen's height", () => {
    layout({
      screen: { availLeft: 0, availTop: 0, availWidth: 1280, availHeight: 720 },
      window: { screenLeft: 0, screenTop: 0, outerWidth: 1280, outerHeight: 720 },
    });

    expect(openPopup()).toEqual({ width: 480, height: 648, left: 400, top: 36 });
  });

  it("sizes against and centres on a second monitor, even when the browser window is at its edge", () => {
    layout({
      screen: { availLeft: 1920, availTop: 0, availWidth: 1440, availHeight: 900 },
      window: { screenLeft: 3220, screenTop: 700, outerWidth: 400, outerHeight: 300 },
    });

    expect(openPopup()).toEqual({ width: 480, height: 810, left: 2400, top: 45 });
  });

  it("takes the page's lengths, within the screen", () => {
    layout({
      screen: { availLeft: 0, availTop: 0, availWidth: 1440, availHeight: 900 },
      window: { screenLeft: 0, screenTop: 0, outerWidth: 1440, outerHeight: 900 },
    });
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      getPropertyValue: (property: string) =>
        ({ "--shopify-checkout-dialog-width": "2000", "--shopify-checkout-dialog-height": "700" })[
          property
        ] ?? "",
    } as CSSStyleDeclaration);

    expect(openPopup()).toEqual({ width: 1440, height: 700, left: 0, top: 100 });
  });

  it("ignores invalid CSS length overrides and falls back to the defaults", () => {
    layout({
      screen: { availLeft: 0, availTop: 0, availWidth: 1440, availHeight: 1000 },
      window: { screenLeft: 0, screenTop: 0, outerWidth: 1440, outerHeight: 1000 },
    });
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      getPropertyValue: (property: string) =>
        ({ "--shopify-checkout-dialog-width": "auto", "--shopify-checkout-dialog-height": "-10" })[
          property
        ] ?? "",
    } as CSSStyleDeclaration);

    expect(openPopup()).toEqual({ width: 480, height: 820, left: 480, top: 90 });
  });

  it("falls back to the browser window when the screen reports no area", () => {
    layout({
      screen: { availLeft: 0, availTop: 0, availWidth: 0, availHeight: 0 },
      window: { screenLeft: 100, screenTop: 50, outerWidth: 1200, outerHeight: 1000 },
    });

    expect(openPopup()).toEqual({ width: 480, height: 820, left: 460, top: 140 });
  });

  it("stays on the opener's monitor when screen.availLeft or availTop is unavailable", () => {
    layout({
      screen: { availLeft: undefined, availTop: undefined, availWidth: 1440, availHeight: 900 },
      window: { screenLeft: -1440, screenTop: 0, outerWidth: 1440, outerHeight: 900 },
    });

    expect(openPopup()).toEqual({ width: 480, height: 810, left: -960, top: 45 });
  });
});
