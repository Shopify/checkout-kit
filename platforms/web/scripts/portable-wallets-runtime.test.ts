import { describe, expect, it } from "vitest";

import {
  PORTABLE_WALLETS_BASE_URL_DEFINE,
  PORTABLE_WALLETS_PRODUCTION_BASE_URL,
  PORTABLE_WALLETS_SOURCES_DEFINE,
  portableWalletsBaseUrl,
  portableWalletsRuntimeDefine,
  portableWalletsSources,
} from "./portable-wallets-runtime";

describe("portableWalletsBaseUrl", () => {
  it("defaults to PW's production folder", () => {
    expect(portableWalletsBaseUrl(undefined)).toBe(PORTABLE_WALLETS_PRODUCTION_BASE_URL);
    expect(portableWalletsBaseUrl("")).toBe(PORTABLE_WALLETS_PRODUCTION_BASE_URL);
  });

  it.each([
    ["https://pw.example/dist/latest/portable-wallets.en.js", "https://pw.example/dist/latest/"],
    ["http://127.0.0.1:8000/portable-wallets.fr.js", "http://127.0.0.1:8000/"],
    ["file:///tmp/pw/portable-wallets.pt-br.js", "file:///tmp/pw/"],
  ])("uses the folder of the PW build %j", (override, base) => {
    expect(portableWalletsBaseUrl(override)).toBe(base);
  });

  it.each([
    "not a url",
    "https://pw.example/dist/latest/",
    "https://pw.example/src/index.ts",
    "ftp://pw.example/portable-wallets.en.js",
  ])("rejects %j", (override) => {
    expect(() => portableWalletsBaseUrl(override)).toThrow("CHECKOUT_KIT_PORTABLE_WALLETS_URL");
  });
});

describe("portableWalletsRuntimeDefine", () => {
  it("defines the base URL as a string literal, and no selectable builds", () => {
    expect(portableWalletsRuntimeDefine("", "")).toEqual({
      [PORTABLE_WALLETS_BASE_URL_DEFINE]: JSON.stringify(PORTABLE_WALLETS_PRODUCTION_BASE_URL),
      [PORTABLE_WALLETS_SOURCES_DEFINE]: "null",
    });
  });
});

describe("portableWalletsSources", () => {
  it("is null when unset, so release builds can't select a PW build", () => {
    expect(portableWalletsSources(undefined)).toBeNull();
    expect(portableWalletsSources("")).toBeNull();
    expect(portableWalletsRuntimeDefine("", "")[PORTABLE_WALLETS_SOURCES_DEFINE]).toBe("null");
  });

  it("accepts the selectable PW folders and adds latest, the production folder", () => {
    const sources = {
      staging: "https://pw.example/staging/",
      local: "https://pw-local.example/",
      pr: "https://pw.example/preview/{branch}/",
    };
    const selectable = { latest: PORTABLE_WALLETS_PRODUCTION_BASE_URL, ...sources };
    expect(portableWalletsSources(JSON.stringify(sources))).toEqual(selectable);
    expect(
      JSON.parse(
        portableWalletsRuntimeDefine("", JSON.stringify(sources))[PORTABLE_WALLETS_SOURCES_DEFINE]!,
      ),
    ).toEqual(selectable);
  });

  it.each([
    ["not JSON", "{"],
    ["not an object", "[]"],
    ["an unknown key", JSON.stringify({ canary: "https://pw.example/canary/" })],
    [
      "latest, which is always production",
      JSON.stringify({ latest: "https://pw.example/latest/" }),
    ],
    [
      "a folder without a trailing slash",
      JSON.stringify({ staging: "https://pw.example/staging" }),
    ],
    ["a non-http URL", JSON.stringify({ local: "file:///tmp/pw/" })],
    ["a pr folder without {branch}", JSON.stringify({ pr: "https://pw.example/preview/" })],
    ["{branch} outside pr", JSON.stringify({ staging: "https://pw.example/{branch}/" })],
    ["a non-string folder", JSON.stringify({ staging: 1 })],
  ])("rejects %s", (_name, json) => {
    expect(() => portableWalletsSources(json)).toThrow("CHECKOUT_KIT_PORTABLE_WALLETS_SOURCES");
  });
});
