// Set by the build (see `platforms/web/scripts/portable-wallets-runtime.ts`): the folder PW's
// per-locale bundles are loaded from, ending in `/`.
declare const CHECKOUT_KIT_PORTABLE_WALLETS_BASE_URL: string;
// Set by the build: the PW builds a page may select, for internal testing builds only. `null` in
// release builds, which then never read the page.
declare const CHECKOUT_KIT_PORTABLE_WALLETS_SOURCES: Readonly<
  Partial<Record<"latest" | "staging" | "local" | "pr", string>>
> | null;

/** The meta tag a page uses to select a PW build in internal testing builds. */
export const PORTABLE_WALLETS_SOURCE_META = "checkout-kit:portable-wallets";

// As storefront reads `X-Wallets-Version`: `l` is short for latest and `s` for staging.
const SHORT_VALUES = new Map([
  ["l", "latest"],
  ["s", "staging"],
]);

// As storefront cleans `X-Wallets-Version: pr:<branch>` for PW's preview folders.
const PREVIEW_UNSAFE_CHARS = /[^a-zA-Z0-9-]/g;

let selectedBaseUrl: string | undefined;

/**
 * The folder PW is loaded from: the build's, unless an internal testing build finds
 * `<meta name="checkout-kit:portable-wallets" content="staging">` (or `latest`, `local`,
 * `pr:<branch>`, and storefront's short `l` and `s`) on the page. Chosen once, when PW first
 * loads: a loaded PW can't be swapped.
 */
export function portableWalletsBaseUrl(): string {
  selectedBaseUrl ??= selectBaseUrl();
  return selectedBaseUrl;
}

function selectBaseUrl(): string {
  const sources =
    typeof CHECKOUT_KIT_PORTABLE_WALLETS_SOURCES === "undefined"
      ? null
      : CHECKOUT_KIT_PORTABLE_WALLETS_SOURCES;
  if (!sources) return CHECKOUT_KIT_PORTABLE_WALLETS_BASE_URL;

  const content = globalThis.document
    ?.querySelector(`meta[name="${PORTABLE_WALLETS_SOURCE_META}"]`)
    ?.getAttribute("content")
    ?.trim();
  if (!content) return CHECKOUT_KIT_PORTABLE_WALLETS_BASE_URL;
  const value = SHORT_VALUES.get(content) ?? content;

  const baseUrl = sourceBaseUrl(sources, value);
  if (!baseUrl) {
    // oxlint-disable-next-line no-console -- Internal testing builds only.
    console.warn(`[Checkout Kit] Unknown Portable Wallets build "${value}"; loading the default.`);
    return CHECKOUT_KIT_PORTABLE_WALLETS_BASE_URL;
  }
  // oxlint-disable-next-line no-console -- Internal testing builds only.
  console.warn(`[Checkout Kit] Loading Portable Wallets "${value}" from ${baseUrl}`);
  return baseUrl;
}

function sourceBaseUrl(
  sources: NonNullable<typeof CHECKOUT_KIT_PORTABLE_WALLETS_SOURCES>,
  value: string,
): string | undefined {
  if (value.startsWith("pr:")) {
    const branch = value.slice("pr:".length).replace(PREVIEW_UNSAFE_CHARS, "-");
    return branch && sources.pr ? sources.pr.replace("{branch}", branch) : undefined;
  }
  if (value !== "latest" && value !== "staging" && value !== "local") return undefined;
  return sources[value];
}

export function resetPortableWalletsBaseUrlForTesting(): void {
  selectedBaseUrl = undefined;
}

/**
 * The URL of PW's bundle for `locale`, a file id such as `en` or `pt-br`. A retry gets
 * its own query string: browsers remember a failed module import for its URL.
 */
export function portableWalletsRuntimeUrl(locale: string, attempt = 0): string {
  const url = new URL(`portable-wallets.${locale}.js`, portableWalletsBaseUrl());
  if (attempt > 0) url.searchParams.set("retry", String(attempt));
  return url.href;
}

/** Imports PW's bundle, which registers its elements; it has no exports. */
export function importPortableWalletsRuntimeModule(url: string): Promise<unknown> {
  return import(/* @vite-ignore */ url);
}
