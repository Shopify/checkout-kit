import { describe, expect, it } from "vitest";

import { upgradeProperties } from "./custom-element";

class Fixture {
  readonly applied: string[] = [];
  #first = "";
  #second = "";

  get first(): string {
    return this.#first;
  }

  set first(value: string) {
    this.#first = value;
    this.applied.push(`first=${value}`);
  }

  get second(): string {
    return this.#second;
  }

  set second(value: string) {
    this.#second = value;
    this.applied.push(`second=${value}`);
  }
}

// A property set before the class applied: an own property that hides the setter.
function setEarly(fixture: Fixture, name: "first" | "second", value: string): void {
  Object.defineProperty(fixture, name, {
    configurable: true,
    enumerable: true,
    writable: true,
    value,
  });
}

describe("upgradeProperties", () => {
  it("applies properties set early through their setters, in the order given", () => {
    const fixture = new Fixture();
    setEarly(fixture, "second", "b");
    setEarly(fixture, "first", "a");

    upgradeProperties(fixture, ["first", "second"]);

    expect(fixture.applied).toEqual(["first=a", "second=b"]);
    expect(Object.hasOwn(fixture, "first")).toBe(false);
    expect(Object.hasOwn(fixture, "second")).toBe(false);
    expect([fixture.first, fixture.second]).toEqual(["a", "b"]);
  });

  it("leaves properties that weren't set early alone", () => {
    const fixture = new Fixture();
    setEarly(fixture, "second", "b");

    upgradeProperties(fixture, ["first", "second"]);

    expect(fixture.applied).toEqual(["second=b"]);
    expect(fixture.first).toBe("");
  });

  it("applies an early `undefined`, so the setter can clear its value", () => {
    const fixture = new Fixture();
    Object.defineProperty(fixture, "first", {
      configurable: true,
      writable: true,
      value: undefined,
    });

    upgradeProperties(fixture, ["first"]);

    expect(fixture.applied).toEqual(["first=undefined"]);
  });
});
