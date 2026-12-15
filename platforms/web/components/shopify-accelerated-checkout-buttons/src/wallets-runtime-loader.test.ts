import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createPortableWalletsRuntimeLoader,
  PORTABLE_WALLETS_CART_ELEMENT,
  PortableWalletsRuntimeError,
} from "./wallets-runtime-loader";

// Like PW's production cart container: the public methods Checkout Kit calls.
class FixtureCartElement extends HTMLElement {
  setDataSource(): void {}
  setTopLevelErrorHandler(): void {}
}
customElements.define("fixture-pw-cart", FixtureCartElement);

function registryWith(constructor: CustomElementConstructor | undefined) {
  return {
    get: vi.fn((name: string) =>
      name === PORTABLE_WALLETS_CART_ELEMENT ? constructor : undefined,
    ),
  };
}

// Names each attempt, so tests can see which locale and retry an import used.
const runtimeUrl = (locale: string, attempt: number) => `${locale}#${attempt}`;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createPortableWalletsRuntimeLoader", () => {
  it("does not import the bundle until load is called", () => {
    const importModule = vi.fn();

    createPortableWalletsRuntimeLoader({ importModule });

    expect(importModule).not.toHaveBeenCalled();
  });

  it("creates PW's registered cart container after importing the bundle", async () => {
    const registry = registryWith(undefined);
    const importModule = vi.fn(async () => {
      registry.get.mockImplementation((name: string) =>
        name === PORTABLE_WALLETS_CART_ELEMENT ? FixtureCartElement : undefined,
      );
      return {};
    });
    const loader = createPortableWalletsRuntimeLoader({ importModule, customElements: registry });

    const elements = await loader.load("en");
    const first = elements.createCartElement();
    const second = elements.createCartElement();

    expect(first).toBeInstanceOf(FixtureCartElement);
    expect(second).not.toBe(first);
    expect(registry.get).toHaveBeenCalledWith(PORTABLE_WALLETS_CART_ELEMENT);
  });

  it("uses the page's registry by default", async () => {
    const get = vi.spyOn(customElements, "get").mockReturnValue(FixtureCartElement);
    const loader = createPortableWalletsRuntimeLoader({ importModule: vi.fn(async () => ({})) });

    const elements = await loader.load("en");

    expect(get).toHaveBeenCalledWith(PORTABLE_WALLETS_CART_ELEMENT);
    expect(elements.createCartElement()).toBeInstanceOf(FixtureCartElement);
  });

  it("caches a compatible bundle", async () => {
    const importModule = vi.fn(async () => ({}));
    const loader = createPortableWalletsRuntimeLoader({
      importModule,
      customElements: registryWith(FixtureCartElement),
    });

    const first = await loader.load("en");
    await expect(loader.load("en")).resolves.toBe(first);

    expect(importModule).toHaveBeenCalledOnce();
  });

  it("deduplicates concurrent imports", async () => {
    const importModule = vi.fn(async () => ({}));
    const loader = createPortableWalletsRuntimeLoader({
      importModule,
      customElements: registryWith(FixtureCartElement),
    });

    const first = loader.load("en");
    const second = loader.load("en");

    expect(first).toBe(second);
    await first;
    expect(importModule).toHaveBeenCalledOnce();
  });

  it("retries a failed import once, through a URL the browser hasn't seen fail", async () => {
    const importModule = vi
      .fn()
      .mockRejectedValueOnce(new Error("transient"))
      .mockResolvedValueOnce({});
    const loader = createPortableWalletsRuntimeLoader({
      importModule,
      runtimeUrl,
      customElements: registryWith(FixtureCartElement),
    });

    await loader.load("en");

    expect(importModule.mock.calls).toEqual([["en#0"], ["en#1"]]);
  });

  it("forgets a failed load, so a later load fetches the bundle again", async () => {
    const importModule = vi.fn().mockRejectedValue(new Error("private module transport details"));
    const registry = registryWith(undefined);
    const loader = createPortableWalletsRuntimeLoader({
      importModule,
      runtimeUrl,
      customElements: registry,
    });

    const failure = await loader.load("en").catch((error: unknown) => error);
    importModule.mockResolvedValue({});
    registry.get.mockImplementation((name: string) =>
      name === PORTABLE_WALLETS_CART_ELEMENT ? FixtureCartElement : undefined,
    );
    const elements = await loader.load("en");

    expect(failure).toMatchObject({ code: "runtime_import_failed" });
    expect(elements.createCartElement()).toBeInstanceOf(FixtureCartElement);
    // Every attempt, across loads, gets a new URL.
    expect(importModule.mock.calls).toEqual([["en#0"], ["en#1"], ["en#2"]]);
  });

  it("uses the page's compatible PW when importing the bundle fails", async () => {
    const importModule = vi.fn().mockRejectedValue(new Error("already defined"));
    const loader = createPortableWalletsRuntimeLoader({
      importModule,
      customElements: registryWith(FixtureCartElement),
    });

    const elements = await loader.load("en");

    expect(elements.createCartElement()).toBeInstanceOf(FixtureCartElement);
  });

  it("reports a failed import when the page's PW is incompatible", async () => {
    const importModule = vi.fn().mockRejectedValue(new Error("already defined"));
    const loader = createPortableWalletsRuntimeLoader({
      importModule,
      customElements: registryWith(class extends HTMLElement {}),
    });

    await expect(loader.load("en")).rejects.toMatchObject({ code: "runtime_import_failed" });
  });

  it("normalizes synchronous importer failures", async () => {
    const importModule = vi.fn(() => {
      throw new Error("private synchronous details");
    });
    const loader = createPortableWalletsRuntimeLoader({ importModule });

    await expect(loader.load("en")).rejects.toMatchObject({
      code: "runtime_import_failed",
      message: "Portable Wallets is unavailable.",
    });
  });

  it("does not expose import failure details", async () => {
    const importModule = vi.fn().mockRejectedValue(new Error("sensitive transport details"));
    const loader = createPortableWalletsRuntimeLoader({ importModule });

    const failure = await loader.load("en").catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(PortableWalletsRuntimeError);
    expect((failure as PortableWalletsRuntimeError).message).not.toContain(
      "sensitive transport details",
    );
    expect(failure).not.toHaveProperty("cause");
  });

  it.each([
    ["an unregistered cart container", undefined],
    [
      "a cart container without setDataSource",
      class extends HTMLElement {
        setTopLevelErrorHandler(): void {}
      },
    ],
    [
      "a cart container without setTopLevelErrorHandler",
      class extends HTMLElement {
        setDataSource(): void {}
      },
    ],
  ])("rejects %s as incompatible", async (_name, constructor) => {
    const loader = createPortableWalletsRuntimeLoader({
      importModule: vi.fn(async () => ({})),
      customElements: registryWith(constructor),
    });

    await expect(loader.load("en")).rejects.toMatchObject({
      code: "runtime_incompatible",
      message: "Portable Wallets is incompatible.",
    });
  });

  it("does not re-check an incompatible bundle", async () => {
    const importModule = vi.fn(async () => ({}));
    const registry = registryWith(undefined);
    const loader = createPortableWalletsRuntimeLoader({ importModule, customElements: registry });

    const firstFailure = await loader.load("en").catch((error: unknown) => error);
    const secondFailure = await loader.load("en").catch((error: unknown) => error);

    expect(firstFailure).toMatchObject({ code: "runtime_incompatible" });
    expect(secondFailure).toBe(firstFailure);
    expect(importModule).toHaveBeenCalledOnce();
    expect(registry.get).toHaveBeenCalledOnce();
  });

  it("does not expose errors thrown while inspecting the registry", async () => {
    const loader = createPortableWalletsRuntimeLoader({
      importModule: vi.fn(async () => ({})),
      customElements: {
        get: () => {
          throw new Error("sensitive registry details");
        },
      },
    });

    const failure = await loader.load("en").catch((error: unknown) => error);

    expect(failure).toMatchObject({
      code: "runtime_incompatible",
      message: "Portable Wallets is incompatible.",
    });
    expect(failure).not.toHaveProperty("cause");
  });

  it("imports PW's bundle for the buyer's language", async () => {
    const importModule = vi.fn(async () => ({}));
    const loader = createPortableWalletsRuntimeLoader({
      importModule,
      runtimeUrl,
      customElements: registryWith(FixtureCartElement),
    });

    await loader.load("PT_BR");

    expect(importModule).toHaveBeenCalledWith("pt-br#0");
  });

  it("keeps the page's first language, and warns when another is asked for", async () => {
    const warn = vi.fn((_message: string) => true);
    const importModule = vi.fn(async () => ({}));
    const loader = createPortableWalletsRuntimeLoader({
      importModule,
      runtimeUrl,
      customElements: registryWith(FixtureCartElement),
    });

    const first = await loader.load("fr", warn);
    await expect(loader.load("de", warn)).resolves.toBe(first);
    await loader.load("de", warn);
    await loader.load("fr-CA", warn);

    expect(importModule.mock.calls).toEqual([["fr#0"]]);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toContain('"de"');
  });

  it("warns about the page's language again when an earlier warning didn't log", async () => {
    const loader = createPortableWalletsRuntimeLoader({
      importModule: vi.fn(async () => ({})),
      runtimeUrl,
      customElements: registryWith(FixtureCartElement),
    });
    const silenced = vi.fn((_message: string) => false);
    const shown = vi.fn((_message: string) => true);

    await loader.load("fr", shown);
    await loader.load("de", silenced);
    await loader.load("de", shown);
    await loader.load("de", shown);

    expect(silenced).toHaveBeenCalledOnce();
    expect(shown).toHaveBeenCalledOnce();
    expect(shown.mock.calls[0]?.[0]).toContain('"de"');
  });
});
