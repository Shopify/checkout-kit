import { describe, expect, it } from "vitest";

import { shopOf } from "./shop";

/** A checkout whose Shop Pay handlers have these configs. */
const handlers = (...configs: unknown[]) => ({
  id: "order-1",
  ucp: {
    payment_handlers: {
      "dev.shopify.shop_pay": configs.map((config) => ({ id: "shop_pay", config })),
    },
  },
});

describe("shopOf()", () => {
  it("reads the shop from the first Shop Pay handler that has a shop_id, as Shopify does", () => {
    expect(shopOf(handlers({ shop_id: "1001" }))).toBe("1001");
    expect(shopOf(handlers({}, { shop_id: "2002" }, { shop_id: "3003" }))).toBe("2002");
    expect(shopOf(handlers({ shop_id: null }, { shop_id: false }, { shop_id: "2002" }))).toBe(
      "2002",
    );
    expect(shopOf(handlers({ shop_id: "" }, { shop_id: "2002" }))).toBeNull();
    expect(shopOf(handlers({ shop_id: 0 }, { shop_id: "2002" }))).toBeNull();
  });

  it("reads a number, or a string of digits, as one shop however it's written", () => {
    expect(shopOf(handlers({ shop_id: 1001 }))).toBe("1001");
    expect(shopOf(handlers({ shop_id: "01001" }))).toBe("1001");
    expect(shopOf(handlers({ shop_id: "12345678901234567890" }))).toBe("12345678901234567890");
  });

  it.each([
    ["a negative number", -1001],
    ["a fraction", 1001.5],
    ["an exponent", 1e21],
    ["zero", "000"],
    ["a string that isn't digits", "1001a"],
    ["a signed string", "+1001"],
    ["true", true],
    ["an object", { id: "1001" }],
    ["an array", ["1001"]],
  ])("is null for a shop_id that's %s", (_, shopId) => {
    expect(shopOf(handlers({ shop_id: shopId }))).toBeNull();
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "order-1"],
    ["an array", [{ id: "order-1" }]],
  ])("is null for a copy that's %s", (_, copy) => {
    expect(shopOf(copy)).toBeNull();
  });

  it("is null when no Shop Pay handler names a shop", () => {
    expect(shopOf({ id: "order-1" })).toBeNull();
    expect(shopOf({ id: "order-1", ucp: { payment_handlers: {} } })).toBeNull();
    expect(shopOf(handlers({ business_entity_id: "1" }))).toBeNull();
    expect(
      shopOf({
        id: "order-1",
        ucp: { payment_handlers: { other: [{ config: { shop_id: "1" } }] } },
      }),
    ).toBeNull();
  });
});
