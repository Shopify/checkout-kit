import { describe, expect, it } from "vitest";

import { parseWalletBootstrapResponse, portableWalletsContext } from "./wallets-bootstrap-response";

// The shape a Buy now bootstrap returned from the storefront, with synthetic values.
const productResponse = {
  walletConfigs: [
    { name: "shop_pay", supports_subs: true, wallet_params: { merchantName: "Example" } },
    { name: "paypal", supports_subs: false, wallet_params: {} },
  ],
  recommendedWallet: { name: "shop_pay" },
  fallbackWallet: { name: "buy_it_now" },
  flags: ["a1b2c3d4"],
  variantConfigs: [
    { id: 1, requiresShipping: true },
    { id: 2, requiresShipping: false },
  ],
  cart: null,
  buyerCountry: "US",
  buyerCurrency: "USD",
};

describe("parseWalletBootstrapResponse", () => {
  it("reads the fields Checkout Kit uses and passes wallet configs through unchanged", () => {
    const response = parseWalletBootstrapResponse(productResponse);

    expect(response.walletConfigs).toBe(productResponse.walletConfigs);
    expect(response).toMatchObject({
      flags: ["a1b2c3d4"],
      cart: null,
      buyerCountry: "US",
      buyerCurrency: "USD",
      variantConfigs: [
        { id: "1", requiresShipping: true },
        { id: "2", requiresShipping: false },
      ],
    });
  });

  it("reads the buyer consent notice, and a malformed one doesn't fail the bootstrap", () => {
    const subscription = {
      text: "I agree to the {cancellationPolicyLink}.",
      cancellationPolicyLabel: "cancellation policy",
      cancellationPolicyUrl: "https://checkout.example.com/1/policies/subscription-policy.html",
    };

    expect(
      parseWalletBootstrapResponse({ ...productResponse, buyerConsent: { subscription } })
        .buyerConsent.subscription?.links.cancellationPolicyLink?.label,
    ).toBe("cancellation policy");
    expect(
      parseWalletBootstrapResponse({
        ...productResponse,
        buyerConsent: { subscription: { ...subscription, cancellationPolicyUrl: 7 } },
      }).buyerConsent,
    ).toEqual({});
    expect(parseWalletBootstrapResponse(productResponse).buyerConsent).toEqual({});
  });

  it("reads the shop ID, and leaves out a missing or invalid one", () => {
    expect(parseWalletBootstrapResponse({ ...productResponse, shopId: 1 }).shopId).toBe("1");
    // A parsed response is parsed again on the way to PW, so its string form reads the same.
    expect(parseWalletBootstrapResponse({ ...productResponse, shopId: "1" }).shopId).toBe("1");
    expect(parseWalletBootstrapResponse(productResponse)).not.toHaveProperty("shopId");
    for (const shopId of ["01", "1.0", " 1", "", 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, null]) {
      expect(parseWalletBootstrapResponse({ ...productResponse, shopId })).not.toHaveProperty(
        "shopId",
      );
    }
  });

  it("reads a Managed Markets buyer's notice from the server's field names", () => {
    const { buyerConsent } = parseWalletBootstrapResponse({
      ...productResponse,
      buyerConsent: {
        managedMarkets: {
          text: "You agree to the {termsAndConditionsLink} and {privacyPolicyLink}.",
          termsAndConditionsLabel: "Terms and Conditions",
          termsAndConditionsUrl: "https://merchant-of-record.example.com/terms",
          privacyPolicyLabel: "Privacy Policy",
          privacyPolicyUrl: "https://merchant-of-record.example.com/privacy",
        },
        closeLabel: "Close",
      },
    });

    expect(buyerConsent.managedMarkets?.links).toEqual({
      termsAndConditionsLink: {
        label: "Terms and Conditions",
        url: "https://merchant-of-record.example.com/terms",
      },
      privacyPolicyLink: {
        label: "Privacy Policy",
        url: "https://merchant-of-record.example.com/privacy",
      },
    });
    expect(buyerConsent.closeLabel).toBe("Close");
  });

  it("defaults flags and variant configs, and a missing cart is a product bootstrap", () => {
    const { flags, variantConfigs, cart } = parseWalletBootstrapResponse({
      walletConfigs: [],
      buyerCountry: "CA",
      buyerCurrency: "CAD",
    });

    expect({ flags, variantConfigs, cart }).toEqual({ flags: [], variantConfigs: [], cart: null });
  });

  it("treats an unknown shipping flag as requiring shipping", () => {
    const response = parseWalletBootstrapResponse({
      ...productResponse,
      variantConfigs: [{ id: "3" }],
      cart: {},
    });

    expect(response.variantConfigs).toEqual([{ id: "3", requiresShipping: true }]);
    expect(response.cart).toEqual({ requiresShipping: true, hasSellingPlan: false });
  });

  it.each([
    ["a non-object response", "nope"],
    ["an array response", []],
    ["missing wallet configs", { ...productResponse, walletConfigs: undefined }],
    ["a wallet config without a name", { ...productResponse, walletConfigs: [{}] }],
    ["a non-array wallet config list", { ...productResponse, walletConfigs: {} }],
    ["non-string flags", { ...productResponse, flags: [1] }],
    ["a variant without an ID", { ...productResponse, variantConfigs: [{}] }],
    ["a non-object cart", { ...productResponse, cart: "cart" }],
    ["a missing buyer country", { ...productResponse, buyerCountry: undefined }],
    ["an empty buyer currency", { ...productResponse, buyerCurrency: "" }],
  ])("rejects %s", (_name, payload) => {
    expect(() => parseWalletBootstrapResponse(payload)).toThrow(/wallet bootstrap response/);
  });
});

describe("portableWalletsContext", () => {
  const response = parseWalletBootstrapResponse(productResponse);

  it("takes shipping from the selected variant and a selling plan when selected", () => {
    expect(
      portableWalletsContext(response, {
        variantId: "gid://shopify/ProductVariant/2",
        sellingPlanId: "gid://shopify/SellingPlan/9",
      }),
    ).toEqual({ requiresShipping: false, hasSellingPlan: true });
    expect(portableWalletsContext(response, { variantId: "1" })).toEqual({
      requiresShipping: true,
      hasSellingPlan: false,
    });
  });

  it("requires shipping when the variant is unlisted and any listed variant needs it", () => {
    expect(
      portableWalletsContext(response, { variantId: "gid://shopify/ProductVariant/3" })
        .requiresShipping,
    ).toBe(true);
  });

  it("requires shipping when no variant is listed", () => {
    const unlisted = parseWalletBootstrapResponse({ ...productResponse, variantConfigs: [] });

    expect(portableWalletsContext(unlisted, { variantId: "2" }).requiresShipping).toBe(true);
  });

  it("uses a cart bootstrap's own flags", () => {
    const cart = parseWalletBootstrapResponse({
      ...productResponse,
      cart: { requiresShipping: false, hasSellingPlan: true },
    });

    expect(portableWalletsContext(cart)).toEqual({ requiresShipping: false, hasSellingPlan: true });
  });
});
