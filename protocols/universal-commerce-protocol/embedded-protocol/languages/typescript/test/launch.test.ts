import { describe, expect, test } from "vitest";

import { SPEC_VERSION, isEmbeddedProtocolFrame, url } from "../src";

describe("url", () => {
  test("declares the pinned version beside the parameters the URL already has", () => {
    const launch = new URL(
      url("https://shop.example.com/checkouts/uc/abc?key=k&ec_version=2026-08-25#top"),
    );

    expect(launch.origin + launch.pathname).toBe("https://shop.example.com/checkouts/uc/abc");
    expect(launch.searchParams.get("key")).toBe("k");
    expect(launch.searchParams.get("ec_version")).toBe("2026-08-25");
    expect(launch.searchParams.getAll("ep_version")).toEqual([SPEC_VERSION]);
    expect(launch.hash).toBe("#top");
  });

  test("keeps the rest of the URL as it is written", () => {
    expect(
      url("https://shop.example.com/c?key=a%20b&flag&q=it's&%=1&ep%5Fauth=x&ep_version=old#top"),
    ).toBe(`https://shop.example.com/c?key=a%20b&flag&q=it's&%=1&ep_version=${SPEC_VERSION}#top`);
    expect(url("https://shop.example.com/c#top")).toBe(
      `https://shop.example.com/c?ep_version=${SPEC_VERSION}#top`,
    );
  });

  test("replaces every ep_ parameter, which the page or the contract decides", () => {
    const launch = new URL(
      url(
        "https://shop.example.com/?ep_version=old&ep_auth=secret&ep_finalizer=true&ep_capabilities=x&other=1",
      ),
    );

    expect([...launch.searchParams.keys()]).toEqual(["other", "ep_version"]);
    expect(launch.searchParams.get("ep_version")).toBe(SPEC_VERSION);
  });

  test("is idempotent, and takes a URL as well as a string", () => {
    const once = url("https://shop.example.com/a?x=1&x=2");

    expect(url(once)).toBe(once);
    expect(url(new URL("https://shop.example.com/a?x=1&x=2"))).toBe(once);
    expect(new URL(once).searchParams.getAll("x")).toEqual(["1", "2"]);
  });

  test("rejects what is not an absolute https URL", () => {
    for (const input of [
      "/checkouts/uc/abc",
      "http://shop.example.com/",
      "data:text/html,hi",
      "javascript:alert(1)",
    ]) {
      expect(() => url(input)).toThrow(TypeError);
    }
  });
});

describe("isEmbeddedProtocolFrame", () => {
  test("is true for a message with an ep. method, alone or in an array", () => {
    expect(isEmbeddedProtocolFrame({ jsonrpc: "2.0", id: 1, method: "ep.ready_request" })).toBe(
      true,
    );
    expect(isEmbeddedProtocolFrame([{ method: "ec.start" }, { method: "ep.update" }])).toBe(true);
  });

  test("is false for every other message", () => {
    for (const data of [
      undefined,
      null,
      "ep.ready_request",
      1,
      [],
      {},
      { method: 1 },
      { method: "ec.ready" },
      { method: "step.one" },
      [{ method: "ec.start" }, "ep.update", null],
    ]) {
      expect(isEmbeddedProtocolFrame(data)).toBe(false);
    }
  });
});
