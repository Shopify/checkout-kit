// Verifies `dist/` via `pnpm verify` after `pnpm build`. See vitest.package.config.ts.
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { documentedConnectSrcHosts, shopifysvcHosts } from "./content-security-policy.test-helpers";
import {
  PORTABLE_WALLETS_BASE_URL_DEFINE,
  PORTABLE_WALLETS_PRODUCTION_BASE_URL,
  PORTABLE_WALLETS_SOURCES_ENV,
  PORTABLE_WALLETS_URL_ENV,
} from "../../../scripts/portable-wallets-runtime";

const packagePath = (name: string) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const distDir = packagePath("dist");
const fileUrl = (directory: string, name: string) =>
  JSON.stringify(pathToFileURL(join(directory, name)).href);
const distEntry = (name: string) => fileUrl(distDir, name);

const PW_LOCALES = ["en", "fr"] as const;

// Strings only PW's own bundle contains: its error-reporting endpoint and Monorail host.
const PW_BUNDLE_MARKERS = [
  "error-analytics-production.shopifysvc.com",
  "monorail-edge.shopifysvc.com",
];

// Native ESM uses a fresh registry for each run.
function runWithBrowser(script: string): unknown {
  const happyDomUrl = import.meta.resolve("happy-dom");
  const stdout = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
      import { Window } from ${JSON.stringify(happyDomUrl)};
      const window = new Window({ url: "https://example.com/" });
      // PW's bundle reaches for many browser globals, not only the custom element ones.
      for (const name of Object.getOwnPropertyNames(window)) {
        if (!(name in globalThis)) globalThis[name] = window[name];
      }
      globalThis.window = window;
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

describe("built package", () => {
  it("registers the element only from the register entry", () => {
    const result = runWithBrowser(`
      const { ShopifyAcceleratedCheckoutButtons } = await import(${distEntry("index.js")});
      const afterRoot = customElements.get("shopify-accelerated-checkout-buttons") !== undefined;
      await import(${distEntry("register.js")});
      return {
        afterRoot,
        registered:
          customElements.get("shopify-accelerated-checkout-buttons") === ShopifyAcceleratedCheckoutButtons,
      };
    `);

    expect(result).toEqual({ afterRoot: false, registered: true });
  });

  it("never bundles Portable Wallets", async () => {
    const output = await readTree(distDir);
    for (const marker of PW_BUNDLE_MARKERS) expect(output).not.toContain(marker);
  });

  it("never ships the dev-mode console telemetry client", async () => {
    // Source maps embed whole source files, including the folded-out branch.
    const output = await readTree(distDir, (name) => !name.endsWith(".map"));

    // Protect the build rule's fold (`import.meta.env.DEV` and `VITE_CK_TELEMETRY`) that removes
    // the console client from a release build.
    expect(output).not.toContain("[Checkout Kit telemetry]");
  });

  it("is never verified against a non-production Portable Wallets build", async () => {
    // The override changes where every build loads PW from, so check the environment too.
    expect(process.env[PORTABLE_WALLETS_URL_ENV] ?? "").toBe("");
    expect(await readTree(distDir)).not.toContain("localhost");
  });
});

describe("built package, PW build selection", () => {
  it("can't select a PW build from the page: only internal testing builds read the tag", async () => {
    expect(process.env[PORTABLE_WALLETS_SOURCES_ENV] ?? "").toBe("");
    const output = await readTree(distDir, (name) => !name.endsWith(".map"));
    expect(output).not.toContain("checkout-kit:portable-wallets");
  });
});

// The package entries select the PW adapter, so this builds an entry that loads PW the way
// the adapter does, with the package's own Vite config, and drives PW's cart container.
// Node can't import an https: URL, so PW's production bundles are downloaded and loaded
// from disk instead.
describe("package build with Portable Wallets selected", () => {
  let outDir = "";
  let runtimeDir = "";

  beforeAll(async () => {
    runtimeDir = await mkdtemp(join(tmpdir(), "checkout-kit-pw-runtime-"));
    await Promise.all(
      PW_LOCALES.map(async (locale) => {
        const name = `portable-wallets.${locale}.js`;
        const response = await fetch(new URL(name, PORTABLE_WALLETS_PRODUCTION_BASE_URL));
        if (!response.ok) throw new Error(`Downloading ${name} failed (HTTP ${response.status}).`);
        await writeFile(join(runtimeDir, name), await response.text());
      }),
    );

    outDir = await mkdtemp(join(tmpdir(), "checkout-kit-pw-package-"));
    await build({
      configFile: packagePath("vite.config.ts"),
      logLevel: "warn",
      define: {
        [PORTABLE_WALLETS_BASE_URL_DEFINE]: JSON.stringify(pathToFileURL(`${runtimeDir}/`).href),
      },
      build: {
        outDir,
        emptyOutDir: true,
        lib: { entry: { "pw-fixture": packagePath("test/fixtures/portable-wallets-entry.ts") } },
      },
    });
  }, 120_000);

  afterAll(async () => {
    await Promise.all(
      [outDir, runtimeDir].filter(Boolean).map((dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it("lists exactly the hosts the element and PW report to in the CSP page", async () => {
    // PW deploys to `latest/` without a Kit change, so this fails at the first `pnpm verify`
    // after PW starts or stops reporting to a host. Fix it in the connect-src table of
    // documentation/content-security-policy.md.
    const element = await readTree(distDir, (name) => !name.endsWith(".map"));
    const bundles = await Promise.all(
      PW_LOCALES.map((locale) =>
        readFile(join(runtimeDir, `portable-wallets.${locale}.js`), "utf8"),
      ),
    );

    expect(documentedConnectSrcHosts()).toEqual(shopifysvcHosts([element, ...bundles].join("\n")));
  });

  it("loads PW at runtime instead of bundling it", async () => {
    const output = await readTree(outDir);
    for (const marker of PW_BUNDLE_MARKERS) expect(output).not.toContain(marker);
  });

  it("registers PW's cart container when the loader runs", () => {
    const result = runWithBrowser(`
      const { loadPortableWallets } = await import(${fileUrl(outDir, "pw-fixture.js")});
      return await loadPortableWallets("EN");
    `);

    expect(result).toBe("shopify-accelerated-checkout-cart");
  });

  it("uses the element's language for PW's Storefront API requests", () => {
    const result = runWithBrowser(`
      const languages = [];
      globalThis.fetch = async (url, options) => {
        if (String(url).includes("/graphql.json")) {
          languages.push(JSON.parse(options.body).variables.language);
        }
        return new Response(JSON.stringify({ data: { cart: {
          id: "fixture-cart",
          cost: { totalAmount: { amount: "1.00", currencyCode: "EUR" } },
          lines: { edges: [] },
          deliveryGroups: { edges: [] },
          discountApplications: [],
          checkoutUrl: "https://fixture-store.example/checkouts/fixture",
        } } }), {
          headers: { "Content-Type": "application/json" },
        });
      };
      const { fetchCartForLanguage } = await import(${fileUrl(outDir, "pw-fixture.js")});
      await fetchCartForLanguage("FR");
      return languages;
    `);

    expect(result).toEqual(["FR"]);
  });
});

async function readTree(
  directory: string,
  include: (name: string) => boolean = () => true,
): Promise<string> {
  const entries = await readdir(directory, { withFileTypes: true });
  const contents = await Promise.all(
    entries
      .filter((entry) => include(entry.name))
      .map((entry) => {
        const path = join(directory, entry.name);
        return entry.isDirectory() ? readTree(path, include) : readFile(path, "utf8");
      }),
  );
  return contents.join("\n");
}
