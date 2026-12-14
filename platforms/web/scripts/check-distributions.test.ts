// @vitest-environment node
import { describe, expect, it } from "vitest";

import { distributionProblems } from "./check-distributions.mjs";

// A synthetic stable build of one npm component and one CDN-only, unstable-only component.
const components = [
  { name: "shopify-example", channels: ["stable", "unstable"] },
  { name: "shopify-preview", channels: ["unstable"], npm: false },
];
const stableBuild = {
  components,
  channel: "stable",
  exports: [".", "./shopify-example", "./package.json"],
  npmFiles: new Map([
    ["index.js", "export { ShopifyExample } from './chunks/example.js';"],
    ["shopify-example.js", "customElements.define('shopify-example', ShopifyExample);"],
  ]),
  cdnFiles: ["checkout-kit.js", "assets/shopify-example/a1b2c3d4.js"],
  loaderComponents: ["shopify-example"],
};
const unstableBuild = {
  ...stableBuild,
  channel: "unstable",
  cdnFiles: [...stableBuild.cdnFiles, "assets/shopify-preview/e5f6a7b8.js"],
  loaderComponents: ["shopify-example", "shopify-preview"],
};

describe("distributionProblems", () => {
  it("passes builds that match the manifest", () => {
    expect(distributionProblems(stableBuild)).toEqual([]);
    expect(distributionProblems(unstableBuild)).toEqual([]);
  });

  it("requires an npm component's subpath and entry", () => {
    expect(
      distributionProblems({
        ...stableBuild,
        exports: [".", "./package.json"],
        npmFiles: new Map(),
      }),
    ).toEqual([
      "shopify-example is on npm but has no ./shopify-example export.",
      "shopify-example is on npm but dist/ has no shopify-example.js.",
    ]);
  });

  it("refuses a CDN-only component's subpath, entry, or code in the npm build", () => {
    expect(
      distributionProblems({
        ...stableBuild,
        exports: [...stableBuild.exports, "./shopify-preview"],
        npmFiles: new Map([
          ...stableBuild.npmFiles,
          ["shopify-preview.js", "export {};"],
          ["chunks/shared.js", "const tag = 'shopify-preview';"],
          // Every dist/ file counts, source maps included.
          ["chunks/shared.js.map", '{"sourcesContent":["shopify-preview"]}'],
        ]),
      }),
    ).toEqual([
      "shopify-preview is CDN-only but has a ./shopify-preview export.",
      "shopify-preview is CDN-only but dist/shopify-preview.js contains it.",
      "shopify-preview is CDN-only but dist/chunks/shared.js contains it.",
      "shopify-preview is CDN-only but dist/chunks/shared.js.map contains it.",
    ]);
  });

  it("refuses a stable build that carries an unstable-only component", () => {
    expect(
      distributionProblems({
        ...stableBuild,
        cdnFiles: unstableBuild.cdnFiles,
        loaderComponents: unstableBuild.loaderComponents,
      }),
    ).toEqual([
      "shopify-preview doesn't ship on stable but dist-cdn/ has assets/shopify-preview/.",
      "shopify-preview doesn't ship on stable but the CDN loader lists it.",
    ]);
  });

  it("requires every component of the channel in the CDN build", () => {
    expect(
      distributionProblems({
        ...unstableBuild,
        cdnFiles: ["checkout-kit.js"],
        loaderComponents: [],
      }),
    ).toEqual([
      "shopify-example ships on unstable but dist-cdn/ has no assets/shopify-example/.",
      "shopify-example ships on unstable but the CDN loader doesn't list it.",
      "shopify-preview ships on unstable but dist-cdn/ has no assets/shopify-preview/.",
      "shopify-preview ships on unstable but the CDN loader doesn't list it.",
    ]);
  });

  it("refuses a loader entry or chunk directory for a component the manifest doesn't list", () => {
    expect(
      distributionProblems({
        ...stableBuild,
        cdnFiles: [...stableBuild.cdnFiles, "assets/shopify-extra/c9d0e1f2.js"],
        loaderComponents: [...stableBuild.loaderComponents, "shopify-extra"],
      }),
    ).toEqual([
      "The CDN loader lists shopify-extra, which components.json doesn't.",
      "dist-cdn/ has assets/shopify-extra/, which components.json doesn't list.",
    ]);
  });
});
