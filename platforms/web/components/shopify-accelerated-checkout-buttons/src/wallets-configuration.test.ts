import { describe, expect, it, vi } from "vitest";

import {
  INVALID_INPUT,
  parseBooleanInput,
  resolveWalletConfiguration,
  onlyBuyNowVariantOrPlanChanged,
  sameWalletConfiguration,
  parseGetCart,
  parseIdentifier,
  parseWalletCount,
  parseWalletLayout,
  type WalletConfigurationInput,
} from "./wallets-configuration";
import type { GetCart } from "./shopify-accelerated-checkout-buttons.types";

const getCart: GetCart = vi.fn().mockResolvedValue("created-cart-reference");
// Their `problems` are checked in "problems for the log".
const problems = expect.any(Array) as unknown as ReadonlyArray<string>;
const CART = {
  status: "invalid",
  code: "configuration_invalid",
  input: "cart",
  problems,
} as const;
const CONTEXT = {
  status: "invalid",
  code: "configuration_invalid",
  input: "context",
  problems,
} as const;
const CREDENTIALS = {
  status: "invalid",
  code: "configuration_invalid",
  input: "credentials",
  problems,
} as const;
const PRESENTATION = {
  status: "invalid",
  code: "configuration_invalid",
  input: "presentation",
  problems,
} as const;

function context(overrides: Partial<WalletConfigurationInput> = {}): WalletConfigurationInput {
  return {
    storeDomain: "example.myshopify.com",
    storefrontAccessToken: "test-storefront-token",
    country: "CA",
    language: "EN",
    ...overrides,
  };
}

function cart(overrides: Partial<WalletConfigurationInput> = {}): WalletConfigurationInput {
  return context({ cartId: "opaque-cart-reference", ...overrides });
}

function buyNow(overrides: Partial<WalletConfigurationInput> = {}): WalletConfigurationInput {
  return context({ variantId: "gid://shopify/ProductVariant/1", getCart, ...overrides });
}

describe("resolveWalletConfiguration", () => {
  describe("incomplete", () => {
    it("is incomplete with no input", () => {
      expect(resolveWalletConfiguration({})).toEqual({ status: "incomplete" });
    });

    it.each(["storefrontAccessToken", "customerAccessToken"] as const)(
      "stays incomplete with only a valid %s",
      (field) => {
        expect(resolveWalletConfiguration({ [field]: "token" })).toEqual({ status: "incomplete" });
      },
    );

    it.each(["storefrontAccessToken", "customerAccessToken"] as const)(
      "reports a malformed %s before configuration starts",
      (field) => {
        for (const value of [5, " token", INVALID_INPUT]) {
          expect(resolveWalletConfiguration({ [field]: value })).toEqual(CREDENTIALS);
        }
      },
    );

    it("stays incomplete with only valid presentation input", () => {
      expect(
        resolveWalletConfiguration({
          walletCount: 2,
          layout: "vertical",
        }),
      ).toEqual({ status: "incomplete" });
    });

    // Only undefined leaves getCart unset, so any other value starts configuration.
    it.each([
      ["an empty-string", ""],
      ["a non-function", 5],
    ])("rejects %s getCart as the only input", (_name, value) => {
      expect(resolveWalletConfiguration({ getCart: value })).toEqual(CART);
    });
  });

  describe("ready", () => {
    it("resolves an immutable existing-cart configuration", () => {
      const result = resolveWalletConfiguration(cart({ walletCount: 2, layout: "vertical" }));

      expect(result).toMatchObject({
        status: "ready",
        configuration: {
          mode: "cart",
          inputs: {
            cartId: "opaque-cart-reference",
            variantId: undefined,
            sellingPlanId: undefined,
          },
          walletCount: 2,
          layout: "vertical",
        },
      });
      if (result.status !== "ready") throw new Error("Expected a ready configuration");
      expect(Object.isFrozen(result.configuration)).toBe(true);
      expect(Object.isFrozen(result.configuration.inputs)).toBe(true);
    });

    it("resolves Buy now with an optional selling plan", () => {
      expect(
        resolveWalletConfiguration(buyNow({ sellingPlanId: "gid://shopify/SellingPlan/1" })),
      ).toMatchObject({
        status: "ready",
        configuration: {
          mode: "buy_now",
          inputs: {
            cartId: undefined,
            variantId: "gid://shopify/ProductVariant/1",
            sellingPlanId: "gid://shopify/SellingPlan/1",
          },
          getCart,
        },
      });
    });

    it("defaults absent presentation input", () => {
      expect(resolveWalletConfiguration(buyNow())).toMatchObject({
        status: "ready",
        // Unset shows every wallet.
        configuration: { walletCount: undefined, layout: "horizontal" },
      });
    });

    it("parses attribute strings for presentation input", () => {
      expect(
        resolveWalletConfiguration(
          cart({
            walletCount: "3",
            layout: "horizontal",
          }),
        ),
      ).toMatchObject({
        status: "ready",
        configuration: {
          walletCount: 3,
          layout: "horizontal",
        },
      });
    });
  });

  describe("empty input is unset", () => {
    it("is incomplete when every input is empty", () => {
      expect(
        resolveWalletConfiguration({
          storeDomain: "",
          country: "",
          language: "",
          cartId: "",
          variantId: "",
          sellingPlanId: "",
          walletCount: "",
          layout: "",
        }),
      ).toEqual({ status: "incomplete" });
    });

    it("reads every optional input's default", () => {
      expect(
        resolveWalletConfiguration(buyNow({ sellingPlanId: "", walletCount: "", layout: "" })),
      ).toMatchObject({
        status: "ready",
        configuration: {
          inputs: { sellingPlanId: undefined },
          walletCount: undefined,
          layout: "horizontal",
        },
      });
    });

    it("lets an empty cart identifier sit next to Buy now input", () => {
      expect(resolveWalletConfiguration(buyNow({ cartId: "" }))).toMatchObject({
        status: "ready",
        configuration: { mode: "buy_now" },
      });
    });

    it("lets empty Buy now input sit next to a cart", () => {
      expect(resolveWalletConfiguration(cart({ variantId: "", sellingPlanId: "" }))).toMatchObject({
        status: "ready",
        configuration: { mode: "cart" },
      });
    });

    // A cart integration whose identifier ends up empty does not fall back to Buy now:
    // Buy now also needs a product variant and getCart, which cart integrations never set.
    it("rejects store context whose only cart or Buy now input is an empty cart identifier", () => {
      expect(resolveWalletConfiguration(cart({ cartId: "" }))).toEqual(CART);
    });

    it("rejects an empty product variant next to getCart", () => {
      expect(resolveWalletConfiguration(buyNow({ variantId: "" }))).toEqual(CART);
    });
  });

  describe("cart rules (configuration_invalid, input cart)", () => {
    it("rejects a cart combined with a product variant", () => {
      expect(
        resolveWalletConfiguration(cart({ variantId: "gid://shopify/ProductVariant/1" })),
      ).toEqual(CART);
    });

    it("rejects a cart combined with a selling plan", () => {
      expect(
        resolveWalletConfiguration(cart({ sellingPlanId: "gid://shopify/SellingPlan/1" })),
      ).toEqual(CART);
    });

    it("rejects a cart combined with getCart", () => {
      expect(resolveWalletConfiguration(cart({ getCart }))).toEqual(CART);
    });

    // getCart is only a property, so a string is invalid even when empty.
    it.each([
      ["a non-function", "created-cart-reference"],
      ["an empty-string", ""],
    ])("rejects a cart combined with %s getCart", (_name, value) => {
      expect(resolveWalletConfiguration(cart({ getCart: value }))).toEqual(CART);
    });

    it.each([
      ["padded", " opaque-cart-reference"],
      ["non-string", 42],
    ])("rejects a %s cart identifier", (_name, cartId) => {
      expect(resolveWalletConfiguration(cart({ cartId }))).toEqual(CART);
    });

    it("rejects context without a cart or product variant", () => {
      expect(resolveWalletConfiguration(context())).toEqual(CART);
    });

    it.each([
      ["padded", " gid://shopify/ProductVariant/1"],
      ["non-string", 1],
    ])("rejects a %s product variant", (_name, variantId) => {
      expect(resolveWalletConfiguration(buyNow({ variantId }))).toEqual(CART);
    });

    it("rejects Buy now without getCart", () => {
      expect(resolveWalletConfiguration(buyNow({ getCart: undefined }))).toEqual(CART);
    });

    it("rejects Buy now with a non-function getCart", () => {
      expect(resolveWalletConfiguration(buyNow({ getCart: "created-cart-reference" }))).toEqual(
        CART,
      );
    });

    it("requires a storefrontAccessToken and rejects a non-string or padded one", () => {
      const set = resolveWalletConfiguration(cart({ storefrontAccessToken: "token" }));
      expect(set.status === "ready" && set.configuration.credentials).toEqual({
        storefrontAccessToken: "token",
      });
      // Kept off the inputs snapshot, which the merchant's getCart receives.
      expect(set.status === "ready" && set.configuration.inputs).not.toHaveProperty(
        "storefrontAccessToken",
      );

      for (const value of [undefined, "", 5, " token", INVALID_INPUT]) {
        expect(resolveWalletConfiguration(cart({ storefrontAccessToken: value }))).toEqual(
          CREDENTIALS,
        );
        expect(resolveWalletConfiguration(buyNow({ storefrontAccessToken: value }))).toEqual(
          CREDENTIALS,
        );
      }
    });

    it("names the cart input before a missing storefrontAccessToken", () => {
      expect(
        resolveWalletConfiguration(
          buyNow({ storefrontAccessToken: undefined, getCart: undefined }),
        ),
      ).toEqual(CART);
    });

    it("accepts an unset customerAccessToken and rejects a non-string or padded one", () => {
      const unset = resolveWalletConfiguration(cart());
      expect(unset.status).toBe("ready");
      expect(unset.status === "ready" && unset.configuration.credentials).not.toHaveProperty(
        "customerAccessToken",
      );

      const set = resolveWalletConfiguration(cart({ customerAccessToken: "token" }));
      expect(set.status === "ready" && set.configuration.credentials).toEqual({
        storefrontAccessToken: "test-storefront-token",
        customerAccessToken: "token",
      });
      expect(set.status === "ready" && set.configuration.inputs).not.toHaveProperty(
        "customerAccessToken",
      );

      for (const value of [5, " token", INVALID_INPUT]) {
        expect(resolveWalletConfiguration(cart({ customerAccessToken: value }))).toEqual(
          CREDENTIALS,
        );
      }
    });

    it("rejects a selling plan without a product variant", () => {
      expect(
        resolveWalletConfiguration(
          buyNow({ variantId: undefined, sellingPlanId: "gid://shopify/SellingPlan/1" }),
        ),
      ).toEqual(CART);
    });

    it.each([
      ["blank", " "],
      ["padded", "gid://shopify/SellingPlan/1 "],
      ["non-string", 1],
    ])("rejects a %s selling plan", (_name, sellingPlanId) => {
      expect(resolveWalletConfiguration(buyNow({ sellingPlanId }))).toEqual(CART);
    });
  });

  describe("setup rules (configuration_invalid, input context, credentials or presentation)", () => {
    it.each([
      ["walletCount", { walletCount: -1 }],
      ["layout", { layout: "grid" }],
    ])("rejects an invalid %s even when it is the only input", (_name, input) => {
      expect(resolveWalletConfiguration(input)).toEqual(PRESENTATION);
    });

    it("has no currency input: the inputs leave it out", () => {
      const resolution = resolveWalletConfiguration(buyNow());
      expect(resolution).toMatchObject({ status: "ready" });
      expect(resolution.status === "ready" && resolution.configuration.inputs).not.toHaveProperty(
        "currency",
      );
    });

    describe.each(["storeDomain", "country", "language"] as const)("%s", (field) => {
      it("is required", () => {
        expect(resolveWalletConfiguration(buyNow({ [field]: undefined }))).toEqual(CONTEXT);
      });

      it("rejects an empty string", () => {
        expect(resolveWalletConfiguration(buyNow({ [field]: "" }))).toEqual(CONTEXT);
      });

      it("rejects surrounding whitespace", () => {
        expect(resolveWalletConfiguration(buyNow({ [field]: " CA" }))).toEqual(CONTEXT);
      });

      it("rejects a non-string value", () => {
        expect(resolveWalletConfiguration(buyNow({ [field]: 1 }))).toEqual(CONTEXT);
      });

      // The format is not checked, so a lowercase or regional value passes unchanged.
      it.each(["ca", "pt-BR", "PT_BR", "en"])("accepts the unpadded string %s", (value) => {
        expect(resolveWalletConfiguration(buyNow({ [field]: value }))).toMatchObject({
          status: "ready",
          configuration: { inputs: { [field]: value } },
        });
      });
    });

    it.each([
      ["negative", -1],
      ["fractional", 1.5],
      ["NaN", Number.NaN],
      ["infinite", Number.POSITIVE_INFINITY],
      ["unsafe", Number.MAX_SAFE_INTEGER + 1],
      ["non-numeric attribute", "two"],
      ["fractional attribute", "1.5"],
      ["negative attribute", "-1"],
      ["exponent attribute", "1e3"],
      ["padded attribute", " 2"],
      ["signed attribute", "+2"],
      ["decimal-point attribute", "2.0"],
      ["non-number value", true],
    ])("rejects a %s walletCount", (_name, walletCount) => {
      expect(resolveWalletConfiguration(buyNow({ walletCount }))).toEqual(PRESENTATION);
    });

    it.each([0, "0"])("resolves walletCount %j to zero wallets", (walletCount) => {
      expect(resolveWalletConfiguration(buyNow({ walletCount }))).toMatchObject({
        status: "ready",
        configuration: { walletCount: 0 },
      });
    });

    it.each([
      ["unknown", "grid"],
      ["differently cased", "Vertical"],
      ["non-string", 1],
    ])("rejects a %s layout", (_name, layout) => {
      expect(resolveWalletConfiguration(buyNow({ layout }))).toEqual(PRESENTATION);
    });

    it("rejects a value marked invalid by an entry point", () => {
      expect(resolveWalletConfiguration(buyNow({ layout: INVALID_INPUT }))).toEqual(PRESENTATION);
    });
  });

  describe("precedence", () => {
    it("names the cart input when cart and setup input are both invalid", () => {
      expect(
        resolveWalletConfiguration(
          cart({ variantId: "gid://shopify/ProductVariant/1", country: " CA" }),
        ),
      ).toEqual(CART);
    });

    it("names the cart input over invalid presentation input", () => {
      expect(resolveWalletConfiguration(buyNow({ getCart: undefined, layout: "grid" }))).toEqual(
        CART,
      );
    });

    it("names a setup input only once the cart input is valid", () => {
      expect(resolveWalletConfiguration(cart({ layout: "grid" }))).toEqual(PRESENTATION);
    });

    // The setup groups are named in a fixed order: context, credentials, then presentation.
    it("names the store context over invalid credentials and presentation input", () => {
      expect(
        resolveWalletConfiguration(
          cart({ country: undefined, storefrontAccessToken: undefined, layout: "grid" }),
        ),
      ).toEqual(CONTEXT);
    });

    it("names the credentials over invalid presentation input", () => {
      expect(
        resolveWalletConfiguration(cart({ storefrontAccessToken: undefined, walletCount: -1 })),
      ).toEqual(CREDENTIALS);
    });

    it("names malformed credentials over invalid presentation input before configuration starts", () => {
      expect(
        resolveWalletConfiguration({ storefrontAccessToken: " token", layout: "grid" }),
      ).toEqual(CREDENTIALS);
    });
  });
});

describe("problems for the log", () => {
  function problemsOf(input: WalletConfigurationInput): ReadonlyArray<string> | undefined {
    const resolution = resolveWalletConfiguration(input);
    return resolution.status === "invalid" ? resolution.problems : undefined;
  }

  it.each([
    [
      "a missing storefront token",
      buyNow({ storefrontAccessToken: undefined }),
      ["storefront-access-token is missing"],
    ],
    [
      "a padded storefront token",
      buyNow({ storefrontAccessToken: " token" }),
      ["storefront-access-token is invalid"],
    ],
    [
      "a malformed customer token",
      buyNow({ customerAccessToken: 42 }),
      ["customerAccessToken is invalid"],
    ],
    [
      "missing store context",
      buyNow({ country: undefined, language: undefined }),
      ["country is missing", "language is missing"],
    ],
    [
      "a padded store domain",
      buyNow({ storeDomain: " example.myshopify.com" }),
      ["store-domain is invalid"],
    ],
    [
      "no cart or Buy now input",
      context(),
      ["set cart-id for a cart, or variant-id and onCartRequest for Buy now"],
    ],
    [
      "a variant without onCartRequest",
      buyNow({ getCart: undefined }),
      ["onCartRequest is missing for Buy now"],
    ],
    [
      "onCartRequest without a variant",
      buyNow({ variantId: undefined }),
      ["variant-id is missing for Buy now"],
    ],
    [
      "a non-function onCartRequest",
      buyNow({ getCart: "cart" }),
      ["onCartRequest isn't a function"],
    ],
    [
      "a cart with Buy now input",
      cart({ variantId: "gid://shopify/ProductVariant/1" }),
      ["cart-id can't be combined with variant-id, selling-plan-id or onCartRequest"],
    ],
    ["an invalid wallet count", buyNow({ walletCount: -1 }), ["wallet-count is invalid"]],
  ] as const)("names the input for %s", (_name, input, expected) => {
    expect(problemsOf(input)).toEqual(expected);
  });

  it("lists every invalid group, while the first names the error", () => {
    const resolution = resolveWalletConfiguration(
      buyNow({ storefrontAccessToken: undefined, layout: "diagonal", country: undefined }),
    );

    expect(resolution).toEqual({
      status: "invalid",
      code: "configuration_invalid",
      input: "context",
      problems: ["country is missing", "storefront-access-token is missing", "layout is invalid"],
    });
  });

  it("names a malformed credential before configuration starts", () => {
    expect(problemsOf({ customerAccessToken: " token" })).toEqual([
      "customerAccessToken is invalid",
    ]);
  });

  it("never includes an input's value", () => {
    const secret = " secret-storefront-token";

    expect(problemsOf(buyNow({ storefrontAccessToken: secret }))?.join()).not.toContain("secret");
  });
});

describe("configuration parsers", () => {
  it("parses a boolean input, and rejects anything else", () => {
    expect(parseBooleanInput(undefined)).toBe(false);
    expect(parseBooleanInput(true)).toBe(true);
    expect(parseBooleanInput(false)).toBe(false);
    for (const value of ["false", "", 1, INVALID_INPUT])
      expect(parseBooleanInput(value)).toBe(INVALID_INPUT);
  });

  it("reports an invalid disabled as a setup problem", () => {
    expect(resolveWalletConfiguration(cart({ disabled: INVALID_INPUT }))).toEqual(PRESENTATION);
    expect(resolveWalletConfiguration({ disabled: INVALID_INPUT })).toEqual(PRESENTATION);
  });

  it("shows More payment options in Buy now unless hidden", () => {
    expect(resolveWalletConfiguration(buyNow())).toMatchObject({
      status: "ready",
      configuration: { mode: "buy_now", hideMorePaymentOptions: false },
    });
    expect(resolveWalletConfiguration(buyNow({ hideMorePaymentOptions: true }))).toMatchObject({
      status: "ready",
      configuration: { mode: "buy_now", hideMorePaymentOptions: true },
    });
  });

  it("leaves hideMorePaymentOptions out of a cart configuration", () => {
    const result = resolveWalletConfiguration(cart({ hideMorePaymentOptions: true }));
    if (result.status !== "ready") throw new Error("Expected a ready configuration");

    expect(result.configuration).not.toHaveProperty("hideMorePaymentOptions");
  });

  it("reports an invalid hideMorePaymentOptions as a setup problem in either mode", () => {
    for (const input of [
      buyNow({ hideMorePaymentOptions: INVALID_INPUT }),
      cart({ hideMorePaymentOptions: INVALID_INPUT }),
      { hideMorePaymentOptions: INVALID_INPUT },
    ]) {
      expect(resolveWalletConfiguration(input)).toEqual(PRESENTATION);
    }
  });

  it("leaves an unset walletCount unset, for every wallet, in both modes", () => {
    expect(resolveWalletConfiguration(buyNow())).toMatchObject({
      configuration: { mode: "buy_now", walletCount: undefined },
    });
    expect(resolveWalletConfiguration(buyNow({ walletCount: 3 }))).toMatchObject({
      configuration: { walletCount: 3 },
    });
    expect(resolveWalletConfiguration(cart())).toMatchObject({
      configuration: { mode: "cart", walletCount: undefined },
    });
  });

  it.each([undefined, ""])("reads the default for an unset input (%j)", (value) => {
    expect(parseWalletCount(value)).toBeUndefined();
    expect(parseWalletLayout(value)).toBe("horizontal");
    expect(parseIdentifier(value)).toBeUndefined();
  });

  it("treats only undefined as an unset getCart", () => {
    expect(parseGetCart(undefined)).toBeUndefined();
    expect(parseGetCart("")).toBe(INVALID_INPUT);
  });

  it("does not treat a blank string as unset", () => {
    expect(parseIdentifier(" ")).toBe(INVALID_INPUT);
    expect(parseWalletLayout(" ")).toBe(INVALID_INPUT);
    expect(parseWalletCount(" ")).toBe(INVALID_INPUT);
  });

  it("parses walletCount numbers and decimal attribute strings", () => {
    expect(parseWalletCount(0)).toBe(0);
    expect(parseWalletCount(3)).toBe(3);
    expect(parseWalletCount("3")).toBe(3);
    expect(parseWalletCount("03")).toBe(3);
    expect(parseWalletCount(" 3")).toBe(INVALID_INPUT);
    expect(parseWalletCount(-2)).toBe(INVALID_INPUT);
    expect(parseWalletCount("-2")).toBe(INVALID_INPUT);
  });

  it("parses only the known layouts", () => {
    expect(parseWalletLayout("horizontal")).toBe("horizontal");
    expect(parseWalletLayout("vertical")).toBe("vertical");
    expect(parseWalletLayout("grid")).toBe(INVALID_INPUT);
  });

  it("accepts only functions for getCart", () => {
    expect(parseGetCart(getCart)).toBe(getCart);
    expect(parseGetCart("created-cart-reference")).toBe(INVALID_INPUT);
  });
});

describe("sameWalletConfiguration", () => {
  it("ignores disabled, which the element applies in place", () => {
    const enabled = resolveWalletConfiguration(cart());
    const disabled = resolveWalletConfiguration(cart({ disabled: true }));
    if (enabled.status !== "ready" || disabled.status !== "ready") {
      throw new Error("Expected ready configurations");
    }

    expect(enabled.configuration.disabled).toBe(false);
    expect(disabled.configuration.disabled).toBe(true);
    expect(sameWalletConfiguration(enabled.configuration, disabled.configuration)).toBe(true);
  });

  it("treats a changed hideMorePaymentOptions as a different Buy now configuration", () => {
    const shown = resolveWalletConfiguration(buyNow());
    const hidden = resolveWalletConfiguration(buyNow({ hideMorePaymentOptions: true }));
    if (shown.status !== "ready" || hidden.status !== "ready") {
      throw new Error("Expected ready configurations");
    }

    expect(sameWalletConfiguration(shown.configuration, hidden.configuration)).toBe(false);
  });

  it("ignores hideMorePaymentOptions in cart mode, which never shows the link", () => {
    const shown = resolveWalletConfiguration(cart());
    const hidden = resolveWalletConfiguration(cart({ hideMorePaymentOptions: true }));
    if (shown.status !== "ready" || hidden.status !== "ready") {
      throw new Error("Expected ready configurations");
    }

    expect(sameWalletConfiguration(shown.configuration, hidden.configuration)).toBe(true);
  });

  it("compares runtime identity explicitly, including the cart supplier", () => {
    const first = resolveWalletConfiguration(buyNow());
    const replacementGetCart: GetCart = vi.fn().mockResolvedValue("replacement-cart-reference");
    const second = resolveWalletConfiguration(buyNow({ getCart: replacementGetCart }));
    if (first.status !== "ready" || second.status !== "ready") {
      throw new Error("Expected ready configurations");
    }

    expect(sameWalletConfiguration(first.configuration, first.configuration)).toBe(true);
    expect(sameWalletConfiguration(first.configuration, second.configuration)).toBe(false);
  });

  it.each(["storefrontAccessToken", "customerAccessToken"] as const)(
    "treats a changed %s as a different configuration",
    (field) => {
      const first = resolveWalletConfiguration(cart({ [field]: "token-1" }));
      const second = resolveWalletConfiguration(cart({ [field]: "token-2" }));
      const same = resolveWalletConfiguration(cart({ [field]: "token-1" }));
      if (first.status !== "ready" || second.status !== "ready" || same.status !== "ready") {
        throw new Error("Expected ready configurations");
      }

      expect(sameWalletConfiguration(first.configuration, same.configuration)).toBe(true);
      expect(sameWalletConfiguration(first.configuration, second.configuration)).toBe(false);
    },
  );
});

describe("onlyBuyNowVariantOrPlanChanged", () => {
  function ready(input: WalletConfigurationInput) {
    const resolution = resolveWalletConfiguration(input);
    if (resolution.status !== "ready") throw new Error("Expected a ready configuration");
    return resolution.configuration;
  }

  const plan = "gid://shopify/SellingPlan/1";

  it.each([
    ["a new variant", {}, { variantId: "gid://shopify/ProductVariant/2" }],
    ["a selected selling plan", {}, { sellingPlanId: plan }],
    ["a cleared selling plan", { sellingPlanId: plan }, {}],
    [
      "a new variant and selling plan",
      { sellingPlanId: plan },
      { variantId: "gid://shopify/ProductVariant/2", sellingPlanId: "gid://shopify/SellingPlan/2" },
    ],
  ])("accepts %s", (_name, before, after) => {
    expect(onlyBuyNowVariantOrPlanChanged(ready(buyNow(before)), ready(buyNow(after)))).toBe(true);
  });

  it.each([
    ["the store", { storeDomain: "other.myshopify.com" }],
    ["the language", { language: "FR" }],
    ["the customer token", { customerAccessToken: "customer-token" }],
    ["the wallet count", { walletCount: 2 }],
    ["the layout", { layout: "vertical" }],
    ["the cart supplier", { getCart: vi.fn() }],
    ["hideMorePaymentOptions", { hideMorePaymentOptions: true }],
  ])("rejects a variant change that also changes %s", (_name, overrides) => {
    const before = ready(buyNow());
    const after = ready(buyNow({ variantId: "gid://shopify/ProductVariant/2", ...overrides }));

    expect(onlyBuyNowVariantOrPlanChanged(before, after)).toBe(false);
  });

  it("rejects cart mode and a switch between modes", () => {
    expect(onlyBuyNowVariantOrPlanChanged(ready(cart()), ready(cart()))).toBe(false);
    expect(onlyBuyNowVariantOrPlanChanged(ready(buyNow()), ready(cart()))).toBe(false);
    expect(onlyBuyNowVariantOrPlanChanged(ready(cart()), ready(buyNow()))).toBe(false);
  });
});
