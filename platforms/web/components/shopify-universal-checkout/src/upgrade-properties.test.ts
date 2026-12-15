import { describe, expect, it, vi } from "vitest";

import type * as CustomElement from "@shopify/checkout-kit-core/checkout/custom-element";

// Captures the property list the element hands to core, so it can be compared with the class.
const upgraded = vi.hoisted(() => [] as Array<ReadonlyArray<string>>);
vi.mock("@shopify/checkout-kit-core/checkout/custom-element", async (importOriginal) => {
  const actual = await importOriginal<typeof CustomElement>();
  return {
    ...actual,
    upgradeProperties: (element: object, names: ReadonlyArray<string>) => {
      upgraded.push([...names]);
      actual.upgradeProperties(element as never, names as never);
    },
  };
});

import { ShopifyUniversalCheckout } from "./shopify-universal-checkout";

// The class's public setters, up to HTMLElement: the properties a page can set early.
function publicSetters(prototype: object): Set<string> {
  const names = new Set<string>();
  for (
    let current: object | null = prototype;
    current && current !== HTMLElement.prototype;
    current = Object.getPrototypeOf(current)
  ) {
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(current))) {
      if (descriptor.set) names.add(name);
    }
  }
  return names;
}

describe("<shopify-universal-checkout> property upgrade", () => {
  // Every public setter must be replayed: a property set before definition otherwise hides it.
  it("replays exactly the class's public setters", async () => {
    ShopifyUniversalCheckout.register("upgrade-list-universal-checkout");
    const element = document.createElement("upgrade-list-universal-checkout");
    document.body.append(element);
    await Promise.resolve();

    expect(upgraded.length).toBeGreaterThan(0);
    for (const names of upgraded) {
      expect(new Set(names)).toEqual(publicSetters(ShopifyUniversalCheckout.prototype));
      expect(names).toHaveLength(new Set(names).size);
    }
    element.remove();
  });

  // A public class field would replace a value set before the element was defined.
  it("has no own properties after construction", () => {
    expect(Object.keys(document.createElement("upgrade-list-universal-checkout"))).toEqual([]);
  });
});
