// @vitest-environment node
import { describe, expect, it } from "vitest";

import { allCdnComponents, cdnOnlySourceGlobs, isOnNpm, npmComponents } from "./components.mjs";

describe("components.json", () => {
  it("puts a component on npm unless it sets npm to false", () => {
    expect(isOnNpm({ name: "shopify-example", channels: ["stable"] })).toBe(true);
    expect(isOnNpm({ name: "shopify-example", channels: ["stable"], npm: true })).toBe(true);
    expect(isOnNpm({ name: "shopify-preview", channels: ["unstable"], npm: false })).toBe(false);
  });

  it("refuses an npm value that isn't a boolean", () => {
    expect(() =>
      allCdnComponents([
        // An invalid value, on purpose.
        { name: "shopify-preview", channels: ["unstable"], npm: "no" as unknown as boolean },
      ]),
    ).toThrow('CDN component shopify-preview has an invalid npm value: "no".');
  });

  it("lets only a CDN-only component list no channels yet", () => {
    const listed = { name: "shopify-preview", channels: [], npm: false };
    expect(allCdnComponents([listed])).toEqual([listed]);
    expect(() => allCdnComponents([{ name: "shopify-example", channels: [] }])).toThrow(
      "CDN component shopify-example has invalid channels: [].",
    );
  });

  it("gives the source globs the npm manifest leaves out: CDN-only components'", () => {
    expect(
      cdnOnlySourceGlobs([
        { name: "shopify-example", channels: ["stable", "unstable"] },
        { name: "shopify-preview", channels: ["unstable"], npm: false },
      ]),
    ).toEqual(["components/shopify-preview/**"]);
    expect(cdnOnlySourceGlobs([{ name: "shopify-example", channels: ["stable"] }])).toEqual([]);
  });

  it("lists only the npm components of a mixed manifest, in build order", () => {
    const example = { name: "shopify-example", channels: ["stable", "unstable"] };
    const preview = { name: "shopify-preview", channels: ["unstable"], npm: false };
    const other = { name: "shopify-other", channels: ["stable"], npm: true };
    expect(npmComponents([example, preview, other])).toEqual([example, other]);
    expect(allCdnComponents([example, preview, other])).toEqual([example, preview, other]);
  });
});
