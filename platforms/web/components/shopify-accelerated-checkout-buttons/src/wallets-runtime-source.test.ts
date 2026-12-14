import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  PORTABLE_WALLETS_SOURCE_META,
  portableWalletsBaseUrl,
  portableWalletsRuntimeUrl,
  resetPortableWalletsBaseUrlForTesting,
} from "./wallets-runtime-source";
import { PORTABLE_WALLETS_PRODUCTION_BASE_URL } from "../../../scripts/portable-wallets-runtime";

const SOURCES = {
  latest: "https://pw.example/latest/",
  staging: "https://pw.example/staging/",
  local: "https://pw-local.example/",
  pr: "https://pw.example/preview/{branch}/",
};

function selectOnPage(content: string | null) {
  document.head.querySelector(`meta[name="${PORTABLE_WALLETS_SOURCE_META}"]`)?.remove();
  if (content === null) return;
  const meta = document.createElement("meta");
  meta.name = PORTABLE_WALLETS_SOURCE_META;
  meta.content = content;
  document.head.append(meta);
}

beforeEach(() => {
  resetPortableWalletsBaseUrlForTesting();
  selectOnPage(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  selectOnPage(null);
  resetPortableWalletsBaseUrlForTesting();
});

describe("portableWalletsRuntimeUrl", () => {
  it("names PW's bundle for the locale under the build's base URL", () => {
    expect(portableWalletsRuntimeUrl("pt-br")).toBe(
      `${PORTABLE_WALLETS_PRODUCTION_BASE_URL}portable-wallets.pt-br.js`,
    );
  });

  it("gives each retry a URL of its own", () => {
    expect(portableWalletsRuntimeUrl("en", 2)).toBe(
      `${PORTABLE_WALLETS_PRODUCTION_BASE_URL}portable-wallets.en.js?retry=2`,
    );
  });
});

describe("selecting a PW build with the page's meta tag", () => {
  it("is ignored by release builds, which have no selectable builds", () => {
    selectOnPage("local");

    expect(portableWalletsBaseUrl()).toBe(PORTABLE_WALLETS_PRODUCTION_BASE_URL);
  });

  describe("in an internal testing build", () => {
    const warn = vi.fn();

    beforeEach(() => {
      vi.stubGlobal("CHECKOUT_KIT_PORTABLE_WALLETS_SOURCES", SOURCES);
      warn.mockClear();
      vi.spyOn(console, "warn").mockImplementation(warn);
    });

    it.each([
      ["latest", SOURCES.latest],
      ["l", SOURCES.latest],
      ["staging", SOURCES.staging],
      ["s", SOURCES.staging],
      ["local", SOURCES.local],
      [" local ", SOURCES.local],
      ["pr:my-branch", "https://pw.example/preview/my-branch/"],
      ["pr:feature/disabled_cart", "https://pw.example/preview/feature-disabled-cart/"],
    ])("loads %j from its folder and says so", (content, baseUrl) => {
      selectOnPage(content);

      expect(portableWalletsBaseUrl()).toBe(baseUrl);
      expect(portableWalletsRuntimeUrl("en")).toBe(`${baseUrl}portable-wallets.en.js`);
      expect(warn).toHaveBeenCalledOnce();
      expect(warn.mock.calls[0]![0]).toContain(baseUrl);
    });

    it.each(["https://evil.example/", "pr", "pr:", "canary", "LOCAL", "S", "constructor"])(
      "loads the default for an unknown value %j and says so",
      (content) => {
        selectOnPage(content);

        expect(portableWalletsBaseUrl()).toBe(PORTABLE_WALLETS_PRODUCTION_BASE_URL);
        expect(warn).toHaveBeenCalledOnce();
        expect(warn.mock.calls[0]![0]).toContain("Unknown");
      },
    );

    it.each([null, "", "  "])("loads the default quietly without a value (%j)", (content) => {
      selectOnPage(content);

      expect(portableWalletsBaseUrl()).toBe(PORTABLE_WALLETS_PRODUCTION_BASE_URL);
      expect(warn).not.toHaveBeenCalled();
    });

    it("loads the default for a value its build has no folder for", () => {
      vi.stubGlobal("CHECKOUT_KIT_PORTABLE_WALLETS_SOURCES", { latest: SOURCES.latest });
      selectOnPage("staging");

      expect(portableWalletsBaseUrl()).toBe(PORTABLE_WALLETS_PRODUCTION_BASE_URL);
    });

    it("chooses once, so a later change to the tag can't swap a loaded PW", () => {
      selectOnPage("staging");
      expect(portableWalletsBaseUrl()).toBe(SOURCES.staging);

      selectOnPage("local");

      expect(portableWalletsBaseUrl()).toBe(SOURCES.staging);
      expect(portableWalletsRuntimeUrl("en", 1)).toBe(
        `${SOURCES.staging}portable-wallets.en.js?retry=1`,
      );
      expect(warn).toHaveBeenCalledOnce();
    });
  });
});
