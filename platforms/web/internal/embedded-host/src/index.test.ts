import { afterEach, describe, expect, it, vi } from "vitest";

import { EmbeddedProtocolLoader, embeddedProtocol, sessionIdFromUrl } from "./index";

describe("sessionIdFromUrl", () => {
  it("is the last path segment of the session's URL", () => {
    expect(sessionIdFromUrl(new URL("https://shop.example.com/checkouts/uc/abc123?key=k"))).toBe(
      "abc123",
    );
    expect(sessionIdFromUrl(new URL("https://shop.example.com/checkouts/uc/abc123/"))).toBe(
      "abc123",
    );
  });

  it("falls back for a URL without a path", () => {
    expect(sessionIdFromUrl(new URL("https://shop.example.com"))).toBe("session");
  });
});

describe("EmbeddedProtocolLoader", () => {
  afterEach(() => {
    vi.doUnmock("./host");
    vi.resetModules();
  });

  it("loads the host once, and reports it only when loaded", async () => {
    const loader = new EmbeddedProtocolLoader();
    expect(loader.loaded).toBeUndefined();

    const loading = loader.load();
    expect(loader.load()).toBe(loading);
    const module = await loading;

    expect(loader.loaded).toBe(module);
    expect(module.createHost).toBeTypeOf("function");
    expect(await embeddedProtocol.load()).toHaveProperty("createHost");
  });

  it("forgets a failed load so the next call tries again", async () => {
    vi.resetModules();
    vi.doMock("./host", () => {
      throw new Error("offline");
    });
    const { EmbeddedProtocolLoader: Fresh } = await import("./index");
    const loader = new Fresh();

    await expect(loader.load()).rejects.toThrow(/mocking a module/);
    expect(loader.loaded).toBeUndefined();

    vi.doUnmock("./host");
    vi.resetModules();
    await expect(loader.load()).resolves.toHaveProperty("createHost");
  });
});
