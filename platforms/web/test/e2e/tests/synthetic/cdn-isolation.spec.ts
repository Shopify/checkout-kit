import { readFileSync } from "node:fs";

import { expect, test } from "../../support";

const channel = process.env.CHECKOUT_KIT_CDN_CHANNEL || "stable";
const manifest = JSON.parse(
  readFileSync(new URL("../../../../components.json", import.meta.url), "utf8"),
) as Array<{ name: string; channels: string[] }>;
const channelComponents = manifest
  .filter(({ channels }) => channels.includes(channel))
  .map(({ name }) => name);

test("importing the CDN loader alone fetches no component chunks and registers nothing", async ({
  page,
}) => {
  await page.goto("/cdn");
  const requests: string[] = [];
  page.on("request", (request) => {
    requests.push(new URL(request.url()).pathname);
  });

  const registered = await page.evaluate(async () => {
    const loaderUrl = "/cdn/checkout-kit.js";
    // Import in the browser realm to exercise native ESM loading of the built CDN loader.
    const { supportedComponents } = await import(loaderUrl);
    return supportedComponents.filter((name: string) => customElements.get(name) !== undefined);
  });

  expect(requests).toEqual(["/cdn/checkout-kit.js"]);
  expect(registered).toEqual([]);
});

for (const component of channelComponents) {
  test(`loadComponents(["${component}"]) fetches only its own chunk and registers no siblings`, async ({
    page,
  }) => {
    await page.goto("/cdn");
    const requests: string[] = [];
    page.on("request", (request) => {
      requests.push(new URL(request.url()).pathname);
    });

    const result = await page.evaluate(async (name) => {
      const loaderUrl = "/cdn/checkout-kit.js";
      // Import in the browser realm to exercise native ESM loading and chunk isolation.
      const { loadComponents, supportedComponents } = await import(loaderUrl);
      await loadComponents([name]);
      return {
        supportedComponents: [...supportedComponents],
        registered: supportedComponents.filter(
          (candidate: string) => customElements.get(candidate) !== undefined,
        ),
      };
    }, component);

    expect(result.supportedComponents).toEqual(channelComponents);
    expect(result.registered).toEqual([component]);
    expect(requests).toHaveLength(2);
    expect(requests[0]).toBe("/cdn/checkout-kit.js");
    expect(requests[1]).toMatch(new RegExp(`^/cdn/assets/${component}/[^/]+\\.js$`));
  });
}
