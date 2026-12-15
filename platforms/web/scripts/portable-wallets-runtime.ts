/**
 * Where builds tell the component to load Portable Wallets (PW) from. PW isn't bundled:
 * the component imports PW's own bundle for the buyer's language at runtime, from the
 * folder Online Store loads it from.
 */
export const PORTABLE_WALLETS_PRODUCTION_BASE_URL =
  "https://cdn.shopify.com/cdn/shopifycloud/portable-wallets/latest/";

/**
 * Set to a PW build's `portable-wallets.en.js` URL to load that build instead of
 * production, for example to try unreleased PW changes. Its other locales and its
 * `assets/` folder must sit next to it, as in PW's `dist/` output.
 */
export const PORTABLE_WALLETS_URL_ENV = "CHECKOUT_KIT_PORTABLE_WALLETS_URL";

/** The compile-time constant the component reads its PW base URL from. */
export const PORTABLE_WALLETS_BASE_URL_DEFINE = "CHECKOUT_KIT_PORTABLE_WALLETS_BASE_URL";

const OVERRIDE_ENTRY = /\/portable-wallets\.[a-z-]+\.js$/;

/**
 * PW's base URL: production, or the folder of the build named by
 * `CHECKOUT_KIT_PORTABLE_WALLETS_URL`.
 */
export function portableWalletsBaseUrl(override: string | undefined): string {
  if (!override) return PORTABLE_WALLETS_PRODUCTION_BASE_URL;

  let url: URL;
  try {
    url = new URL(override);
  } catch {
    throw new Error(`${PORTABLE_WALLETS_URL_ENV} must be a URL.`);
  }
  if (!["http:", "https:", "file:"].includes(url.protocol) || !OVERRIDE_ENTRY.test(url.pathname)) {
    throw new Error(
      `${PORTABLE_WALLETS_URL_ENV} must name a PW build's portable-wallets.<locale>.js.`,
    );
  }
  return new URL(".", url).href;
}

/**
 * A JSON object naming the PW builds a page may select at runtime with
 * `<meta name="checkout-kit:portable-wallets" content="...">`, for testing unreleased PW.
 * Set only for internal builds, from private configuration; release builds leave it unset, so
 * they never read the tag. Keys: `staging`, `local` (folders ending in `/`) and `pr` (a folder
 * containing `{branch}`, for PW's per-branch preview builds). `latest` is always
 * `PORTABLE_WALLETS_PRODUCTION_BASE_URL`, the folder builds load by default, so it isn't listed.
 */
export const PORTABLE_WALLETS_SOURCES_ENV = "CHECKOUT_KIT_PORTABLE_WALLETS_SOURCES";

/** The compile-time constant holding those builds, or `null`. */
export const PORTABLE_WALLETS_SOURCES_DEFINE = "CHECKOUT_KIT_PORTABLE_WALLETS_SOURCES";

export type PortableWalletsSources = Partial<Record<"latest" | "staging" | "local" | "pr", string>>;

const SOURCE_KEYS = new Set(["staging", "local", "pr"]);

/** Parses and checks `CHECKOUT_KIT_PORTABLE_WALLETS_SOURCES`; `null` when unset. */
export function portableWalletsSources(json: string | undefined): PortableWalletsSources | null {
  if (!json) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error(`${PORTABLE_WALLETS_SOURCES_ENV} must be JSON.`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${PORTABLE_WALLETS_SOURCES_ENV} must be a JSON object.`);
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (key === "latest") {
      throw new Error(
        `${PORTABLE_WALLETS_SOURCES_ENV}.latest is always PW's production folder; remove it.`,
      );
    }
    if (!SOURCE_KEYS.has(key)) {
      throw new Error(`${PORTABLE_WALLETS_SOURCES_ENV} has an unknown key: ${key}.`);
    }
    let url: URL | undefined;
    try {
      url = typeof value === "string" ? new URL(value.replace("{branch}", "branch")) : undefined;
    } catch {
      url = undefined;
    }
    const folder = typeof value === "string" && value.endsWith("/");
    const branch = typeof value === "string" && value.includes("{branch}");
    if (
      !url ||
      !["http:", "https:"].includes(url.protocol) ||
      !folder ||
      branch !== (key === "pr")
    ) {
      throw new Error(
        `${PORTABLE_WALLETS_SOURCES_ENV}.${key} must be an http(s) folder URL ending in "/"` +
          (key === "pr" ? ' and containing "{branch}".' : "."),
      );
    }
  }
  return { latest: PORTABLE_WALLETS_PRODUCTION_BASE_URL, ...(parsed as PortableWalletsSources) };
}

/** Vite `define` entries for the component's PW base URL and its selectable builds. */
export function portableWalletsRuntimeDefine(
  override: string | undefined = process.env[PORTABLE_WALLETS_URL_ENV],
  sources: string | undefined = process.env[PORTABLE_WALLETS_SOURCES_ENV],
): Record<string, string> {
  return {
    [PORTABLE_WALLETS_BASE_URL_DEFINE]: JSON.stringify(portableWalletsBaseUrl(override)),
    [PORTABLE_WALLETS_SOURCES_DEFINE]: JSON.stringify(portableWalletsSources(sources)),
  };
}
