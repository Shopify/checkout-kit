import { describe, expect, it } from "vitest";

import { mapPortableWalletsError } from "./wallets-error-mapping";

describe("mapPortableWalletsError", () => {
  it.each([
    ["wallet_out_of_stock_error", "merchandise_unavailable"],
    ["wallet_custom_validation_error", "cart_validation_rejected"],
    ["wallet_gift_card_recipient_invalid_error", "cart_validation_rejected"],
    ["wallet_generic_error", "unknown"],
    ["wallet_eligibility_error", "unknown"],
    ["wallet_data_source_error", "sdk_error"],
  ] as const)("maps %s to %s", (code, publicCode) => {
    expect(mapPortableWalletsError({ code })).toStrictEqual({ code: publicCode });
  });

  it("passes the merchant's validation message through unchanged", () => {
    expect(
      mapPortableWalletsError({
        code: "wallet_custom_validation_error",
        localizedMessage: "Limit of 2 per customer.",
      }),
    ).toStrictEqual({
      code: "cart_validation_rejected",
      message: "Limit of 2 per customer.",
    });
  });

  it("passes localized text through as the suggested message", () => {
    expect(
      mapPortableWalletsError({
        code: "wallet_out_of_stock_error",
        localizedMessage: "Cet article n'est plus disponible.",
      }),
    ).toStrictEqual({
      code: "merchandise_unavailable",
      message: "Cet article n'est plus disponible.",
    });
  });

  it.each([undefined, "", "   ", 42])(
    "omits a blank or non-text message (%j)",
    (localizedMessage) => {
      expect(
        mapPortableWalletsError({
          code: "wallet_out_of_stock_error",
          localizedMessage: localizedMessage as string | undefined,
        }),
      ).toStrictEqual({ code: "merchandise_unavailable" });
    },
  );

  it("maps an unknown code to unknown and keeps localized text", () => {
    expect(
      mapPortableWalletsError({
        code: "wallet_some_future_error",
        localizedMessage: "Try again later.",
      }),
    ).toStrictEqual({
      code: "unknown",
      message: "Try again later.",
    });
  });

  it("keeps a supported wallet and ignores unused terminal error fields", () => {
    const context = { code: "wallet_generic_error", wallet: "shop_pay", title: "Unused" };
    expect(mapPortableWalletsError(context)).toStrictEqual({
      code: "unknown",
      wallet: "shop_pay",
    });
  });

  it.each([
    "apple_pay",
    "shop_pay",
    "paypal",
    "google_pay",
    "amazon_pay",
    "buy_with_prime",
    "buy_it_now",
    "more_payment_options",
  ])("preserves the supported wallet %s", (wallet) => {
    expect(mapPortableWalletsError({ code: "wallet_generic_error", wallet })).toStrictEqual({
      code: "unknown",
      wallet,
    });
  });

  it.each([
    ["ApplePay", "apple_pay"],
    ["ShopPay", "shop_pay"],
    ["PayPal", "paypal"],
    ["GooglePay", "google_pay"],
    ["AmazonPay", "amazon_pay"],
    ["BuyWithPrime", "buy_with_prime"],
    ["BuyItNow", "buy_it_now"],
    ["MoreOptions", "more_payment_options"],
  ])("maps PW's instrument name %s to %s", (instrument, wallet) => {
    expect(
      mapPortableWalletsError({ code: "wallet_generic_error", wallet: instrument }),
    ).toStrictEqual({ code: "unknown", wallet });
  });

  it.each([
    undefined,
    "",
    "Venmo",
    "future_wallet",
    "none",
    "unknown",
    "APPLE_PAY",
    "toString",
    "constructor",
    "__proto__",
    42,
  ])("drops an unsupported wallet %j", (wallet) => {
    expect(
      mapPortableWalletsError({
        code: "wallet_generic_error",
        wallet: wallet as string | undefined,
      }),
    ).toStrictEqual({ code: "unknown" });
  });

  it("maps a non-string code to unknown", () => {
    expect(mapPortableWalletsError({ code: 7 as unknown as string })).toStrictEqual({
      code: "unknown",
    });
  });

  it("maps a missing error to unknown", () => {
    expect(mapPortableWalletsError(undefined)).toStrictEqual({ code: "unknown" });
  });
});

describe("lookups", () => {
  it.each(["toString", "constructor", "__proto__", "hasOwnProperty"])(
    "never resolve the inherited name %s",
    (name) => {
      expect(mapPortableWalletsError({ code: name }).code).toBe("unknown");
    },
  );
});
