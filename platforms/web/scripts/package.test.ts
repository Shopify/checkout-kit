// Verifies `dist/` and `dist-cdn/` via `pnpm verify` after `pnpm build`.
// See vitest.package.config.ts.
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  allCdnComponents,
  cdnComponentsFor,
  npmComponents,
  resolveCdnChannel,
} from "./components.mjs";
import { distributionProblems } from "./check-distributions.mjs";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const distDir = join(packageRoot, "dist");
const cdnDistDir = join(packageRoot, "dist-cdn");
// `pnpm verify` checks the build `pnpm build` made: for stable unless CHECKOUT_KIT_CDN_CHANNEL
// asked for another channel.
const channel = resolveCdnChannel();
const npmComponentNames = npmComponents().map(({ name }) => name);

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1));
}

// Native ESM preserves relative imports and uses a fresh registry for each test.
function runWithBrowser(script: string): unknown {
  const happyDomUrl = import.meta.resolve("happy-dom");
  const stdout = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
      import { Window } from ${JSON.stringify(happyDomUrl)};
      const window = new Window();
      globalThis.window = window;
      globalThis.document = window.document;
      globalThis.HTMLElement = window.HTMLElement;
      globalThis.CustomEvent = window.CustomEvent;
      globalThis.customElements = window.customElements;
      try {
        const result = await (async () => { ${script} })();
        console.log(JSON.stringify(result));
      } finally {
        await window.happyDOM.close();
      }
      `,
    ],
    { stdio: "pipe", encoding: "utf8" },
  );
  return JSON.parse(stdout.trim().split("\n").at(-1) ?? "null");
}

describe("built distributions", () => {
  it("exports exactly the approved runtime entry points", () => {
    const entries = npmComponentNames.map(
      (name) => pathToFileURL(join(distDir, `${name}.js`)).href,
    );
    const result = runWithBrowser(`
      const root = await import(${JSON.stringify(pathToFileURL(join(distDir, "index.js")).href)});
      const registrations = await Promise.all(${JSON.stringify(entries)}.map((entry) => import(entry)));
      return { root: Object.keys(root).sort(), registrations: registrations.map((entry) => Object.keys(entry)) };
    `);
    expect(result).toEqual({
      root: ["ShopPay", "ShopifyCheckout", "ShopifyUniversalCheckout"],
      registrations: npmComponentNames.map(() => []),
    });
  });

  it("matches components.json: npm subpaths, CDN-only components and the build's channel", async () => {
    const packageJson = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8")) as {
      exports: Record<string, unknown>;
    };
    const npmPaths = await filesUnder(distDir);
    const npmFiles = new Map(
      await Promise.all(
        npmPaths.map(async (path) => [path, await readFile(join(distDir, path), "utf8")] as const),
      ),
    );
    const loaderComponents = runWithBrowser(`
      const { supportedComponents } = await import(${JSON.stringify(pathToFileURL(join(cdnDistDir, "checkout-kit.js")).href)});
      return supportedComponents;
    `) as string[];

    expect(
      distributionProblems({
        components: allCdnComponents(),
        channel,
        exports: Object.keys(packageJson.exports),
        npmFiles,
        cdnFiles: await filesUnder(cdnDistDir),
        loaderComponents,
      }),
    ).toEqual([]);
  });

  const fixtures: string[] = [];

  afterEach(async () => {
    await Promise.all(fixtures.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function createFixture(prefix: string): Promise<string> {
    const fixture = await mkdtemp(join(tmpdir(), prefix));
    fixtures.push(fixture);
    return fixture;
  }

  const cdnComponents = cdnComponentsFor(channel).map(({ name }) => name);

  it.each(
    ["v4", "v4/unstable"].flatMap((prefix) =>
      cdnComponents.map((component) => [prefix, component]),
    ),
  )("CDN loader resolves its own chunks from %s for %s", async (prefix, component) => {
    const fixture = await createFixture("checkout-kit-cdn-");
    await writeFile(join(fixture, "package.json"), JSON.stringify({ type: "module" }));
    const channelDir = join(fixture, prefix);
    await mkdir(channelDir, { recursive: true });
    await cp(join(cdnDistDir, "checkout-kit.js"), join(channelDir, "checkout-kit.js"));
    await cp(join(cdnDistDir, "assets"), join(channelDir, "assets"), { recursive: true });

    // Only this channel's artifacts are present, so imports into the npm
    // output or another CDN channel would fail.
    const loaderUrl = pathToFileURL(join(channelDir, "checkout-kit.js")).href;
    const result = runWithBrowser(`
      const api = await import(${JSON.stringify(loaderUrl)});
      const { loadComponents, version } = api;
      const name = ${JSON.stringify(component)};
      const registeredBefore = customElements.get(name) !== undefined;
      await loadComponents([name]);
      await loadComponents([name]);
      // Registration, not any method: components share no instance API.
      const registered = customElements.get(name) !== undefined;
      const siblings = ${JSON.stringify(cdnComponents)}.filter((sibling) => sibling !== name);
      const siblingRegistered = siblings.some((sibling) => customElements.get(sibling) !== undefined);
      return { version, registeredBefore, registered, siblingRegistered, exports: Object.keys(api).sort() };
    `);
    expect(result).toEqual({
      version: expect.stringMatching(/^\d+\.\d+\.\d+/),
      registeredBefore: false,
      registered: true,
      siblingRegistered: false,
      exports: ["loadComponents", "supportedComponents", "version"],
    });
  });

  async function distributionUrls() {
    const fixture = await createFixture("checkout-kit-distributions-");
    await writeFile(join(fixture, "package.json"), JSON.stringify({ type: "module" }));
    await cp(distDir, join(fixture, "npm"), { recursive: true });
    await cp(cdnDistDir, join(fixture, "cdn"), { recursive: true });
    return {
      npm: (entry: string) => pathToFileURL(join(fixture, "npm", entry)).href,
      cdn: pathToFileURL(join(fixture, "cdn/checkout-kit.js")).href,
    };
  }

  it.each(["npm", "cdn"].flatMap((kind) => ["inline"].map((target) => [kind, target])))(
    "%s preserves %s as a named target in the shipped component",
    async (kind, target) => {
      const urls = await distributionUrls();
      const result = runWithBrowser(`
      globalThis.HTMLDialogElement = window.HTMLDialogElement;
      globalThis.Event = window.Event;
      globalThis.AbortController = window.AbortController;
      if (${JSON.stringify(kind)} === "npm") {
        await import(${JSON.stringify(urls.npm("shopify-checkout.js"))});
      } else {
        const { loadComponents } = await import(${JSON.stringify(urls.cdn)});
        await loadComponents(["shopify-checkout"]);
      }
      const calls = [];
      window.open = (...args) => { calls.push(args); return { close() {}, closed: false }; };
      const checkout = document.createElement("shopify-checkout");
      checkout.telemetry = false;
      checkout.src = "https://example.com/checkouts/example";
      checkout.target = ${JSON.stringify(target)};
      document.body.append(checkout);
      checkout.open();
      const overlayOpen = checkout.shadowRoot.querySelector("dialog").open;
      checkout.remove();
      return { arguments: calls.map((call) => call.slice(1)), overlayOpen,
        iframe: checkout.shadowRoot.querySelector("iframe") !== null };
    `);
      expect(result).toEqual({ arguments: [[target]], overlayOpen: true, iframe: false });
    },
  );

  it("preserves the NODE_ENV expression consumer bundlers replace in npm telemetry", async () => {
    const telemetry = await readFile(join(distDir, "chunks/telemetry.js"), "utf8");
    expect(telemetry).toMatch(/(?<![\w$.])process\.env\.NODE_ENV\b/);
  });

  it.each([
    ["npm", "development", "development"],
    ["npm", "production", "production"],
    ["npm", "custom", "unknown"],
    ["npm", null, "unknown"],
    ["cdn", "development", "unknown"],
  ])("exports %s telemetry with host NODE_ENV=%s as %s", async (distribution, mode, buildType) => {
    const urls = await distributionUrls();
    const result = runWithBrowser(`
      const nodeProcess = process;
      const mode = ${JSON.stringify(mode)};
      if (mode === null) globalThis.process = undefined;
      else process.env.NODE_ENV = mode;
      globalThis.HTMLDialogElement = window.HTMLDialogElement;
      globalThis.Event = window.Event;
      const requests = [];
      globalThis.fetch = async (url, init) => {
        requests.push({ url, body: JSON.parse(init.body) });
        return { ok: true };
      };
      const logs = [];
      console.info = (...args) => logs.push(args);
      if (${JSON.stringify(distribution)} === "npm") {
        await import(${JSON.stringify(urls.npm("shopify-checkout.js"))});
      } else {
        const { loadComponents } = await import(${JSON.stringify(urls.cdn)});
        await loadComponents(["shopify-checkout"]);
      }
      const checkout = document.createElement("shopify-checkout");
      checkout.logLevel = "none";
      document.body.append(checkout);
      const errors = [];
      checkout.addEventListener("error", (event) => errors.push(event.detail.error.code));
      // An empty source records invalid_url without opening a checkout or making a real request.
      checkout.open();
      checkout.remove();
      await Promise.resolve();
      globalThis.process = nodeProcess;
      return { requests, logs, errors };
    `);

    expect(result).toEqual({
      requests: [
        {
          url: "https://otlp-http-production.shopifysvc.com/v1/metrics",
          body: expect.objectContaining({
            resourceMetrics: [
              expect.objectContaining({
                resource: {
                  attributes: expect.arrayContaining([
                    { key: "build_type", value: { stringValue: buildType } },
                  ]),
                },
              }),
            ],
          }),
        },
      ],
      logs: [],
      errors: ["sdk_error"],
    });
  });

  it.each(["npm", "cdn"])(
    "keeps the first registration when the npm component entry and CDN loader both load (%s first)",
    async (first) => {
      const urls = await distributionUrls();
      const result = runWithBrowser(`
        const loads = {
          npm: () => import(${JSON.stringify(urls.npm("shopify-checkout.js"))}),
          cdn: async () => {
            const { loadComponents } = await import(${JSON.stringify(urls.cdn)});
            await loadComponents(["shopify-checkout"]);
          },
        };
        await loads[${JSON.stringify(first)}]();
        const registered = customElements.get("shopify-checkout");
        await loads[${JSON.stringify(first === "npm" ? "cdn" : "npm")}]();
        return {
          sameConstructor: registered !== undefined && registered === customElements.get("shopify-checkout"),
          open: typeof document.createElement("shopify-checkout").open,
        };
      `);

      expect(result).toEqual({ sameConstructor: true, open: "function" });
    },
  );

  it.each(["npm", "cdn"])(
    "leaves registration to the CDN loader when the npm root loads alongside it (%s first)",
    async (first) => {
      const urls = await distributionUrls();
      const result = runWithBrowser(`
        const loads = {
          npm: () => import(${JSON.stringify(urls.npm("index.js"))}),
          cdn: async () => {
            const { loadComponents } = await import(${JSON.stringify(urls.cdn)});
            await loadComponents(["shopify-checkout"]);
          },
        };
        await loads[${JSON.stringify(first)}]();
        const afterFirst = customElements.get("shopify-checkout") !== undefined;
        await loads[${JSON.stringify(first === "npm" ? "cdn" : "npm")}]();
        return {
          afterFirst,
          open: typeof document.createElement("shopify-checkout").open,
        };
      `);

      // The root registers nothing, so only the CDN loader defines the element.
      expect(result).toEqual({ afterFirst: first === "cdn", open: "function" });
    },
  );
});
