import { afterEach, describe, expect, it, vi } from "vitest";

import "./register";

import { LIGHT_DOM_STYLES_ID, addLightDomStyles } from "./wallets-light-dom-styles";
import { setWalletAdapterFactoryForTesting } from "./wallets-adapter.test-helpers";
import type { WalletAdapter, WalletAdapterOutcome } from "./wallets-adapter";

function styles(): HTMLStyleElement[] {
  return [...document.querySelectorAll<HTMLStyleElement>(`style#${LIGHT_DOM_STYLES_ID}`)];
}

describe("addLightDomStyles", () => {
  afterEach(() => {
    for (const style of styles()) style.remove();
    document.head.replaceChildren();
    document.body.replaceChildren();
    setWalletAdapterFactoryForTesting();
  });

  it("adds the styles once, first in the head, so the page's own rules win ties", () => {
    const pageStyle = document.createElement("style");
    document.head.append(pageStyle);

    addLightDomStyles(document);
    addLightDomStyles(document);

    expect(styles()).toHaveLength(1);
    expect(document.head.firstElementChild).toBe(styles()[0]);
  });

  it("is added when the buttons start a session, and leaves the element's light DOM alone", async () => {
    const adapter = {
      start: vi.fn(
        async (): Promise<WalletAdapterOutcome> => ({ status: "ready", wallets: ["apple_pay"] }),
      ),
      stop: vi.fn(),
    } satisfies WalletAdapter;
    setWalletAdapterFactoryForTesting(() => adapter);
    const element = document.createElement("shopify-accelerated-checkout-buttons");
    element.configure({
      storeDomain: "example.myshopify.com",
      storefrontAccessToken: "test-storefront-token",
      country: "CA",
      language: "EN",
      cartId: "existing-cart-reference",
    });
    expect(styles()).toHaveLength(0);

    document.body.append(element);
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    expect(styles()).toHaveLength(1);
    expect(element.childElementCount).toBe(1);
  });
});
