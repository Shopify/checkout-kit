// Inlined at build time. Not imported from ./version so the loader stays a
// single request with no shared chunk of its own.
declare const CHECKOUT_KIT_PACKAGE_VERSION: string;
// Injected by the CDN build (see vite.cdn.config.ts) with the hashed URL of
// this component's chunk, relative to this module. Undefined when running from
// source (tests), in which case retries re-import the static specifier.
declare const CHECKOUT_KIT_SHOPIFY_CHECKOUT_CHUNK: string | undefined;
declare const CHECKOUT_KIT_SHOPIFY_UNIVERSAL_CHECKOUT_CHUNK: string | undefined;
declare const CHECKOUT_KIT_SHOP_PAY_CHUNK: string | undefined;
declare const CHECKOUT_KIT_SHOPIFY_ACCELERATED_CHECKOUT_BUTTONS_CHUNK: string | undefined;
// The CDN channel the build is for (components.json). Unset outside the CDN build.
declare const CHECKOUT_KIT_CDN_CHANNEL: string | undefined;

/**
 * The Checkout Kit version this loader was built from.
 *
 * CDN URLs are evergreen within a major and cached at the edge and in the
 * browser, so use this to confirm which build a page actually received.
 */
export const version: string = CHECKOUT_KIT_PACKAGE_VERSION;

interface ComponentSource {
  /** Static import the bundler can see and chunk. */
  load: () => Promise<unknown>;
  /** Build-time URL of the chunk, for cache-busting retries. */
  url: string | undefined;
}

// Components on the `unstable` channel only (components.json). In other builds this folds to
// `false`, so their names and imports leave the loader entirely.
const UNSTABLE_CHANNEL =
  typeof CHECKOUT_KIT_CDN_CHANNEL === "string" && CHECKOUT_KIT_CDN_CHANNEL === "unstable";

const stableComponents = ["shopify-checkout", "shopify-universal-checkout", "shop-pay"] as const;
const unstableOnlyComponents = ["shopify-accelerated-checkout-buttons"] as const;

export const supportedComponents: readonly CheckoutKitComponent[] = UNSTABLE_CHANNEL
  ? [...stableComponents, ...unstableOnlyComponents]
  : stableComponents;

export type CheckoutKitComponent =
  | (typeof stableComponents)[number]
  | (typeof unstableOnlyComponents)[number];

// This is the CDN component manifest. Each promoted component adds a supported
// name and one static registration import here. Keeping imports static lets
// Vite emit a separate, content-hashed chunk for every component. An `unstable`-only
// component's entry exists only in `unstable` builds.
const componentSources: Partial<Record<CheckoutKitComponent, ComponentSource>> = {
  "shopify-checkout": {
    load: () => import("@shopify/checkout-kit-checkout/register"),
    url:
      typeof CHECKOUT_KIT_SHOPIFY_CHECKOUT_CHUNK === "string"
        ? CHECKOUT_KIT_SHOPIFY_CHECKOUT_CHUNK
        : undefined,
  },
  "shopify-universal-checkout": {
    load: () => import("@shopify/checkout-kit-universal-checkout/register"),
    url:
      typeof CHECKOUT_KIT_SHOPIFY_UNIVERSAL_CHECKOUT_CHUNK === "string"
        ? CHECKOUT_KIT_SHOPIFY_UNIVERSAL_CHECKOUT_CHUNK
        : undefined,
  },
  "shop-pay": {
    load: () => import("@shopify/checkout-kit-shop-pay/register"),
    url: typeof CHECKOUT_KIT_SHOP_PAY_CHUNK === "string" ? CHECKOUT_KIT_SHOP_PAY_CHUNK : undefined,
  },
  ...(UNSTABLE_CHANNEL
    ? {
        "shopify-accelerated-checkout-buttons": {
          load: () => import("@shopify/checkout-kit-accelerated-checkout-buttons/register"),
          url:
            typeof CHECKOUT_KIT_SHOPIFY_ACCELERATED_CHECKOUT_BUTTONS_CHUNK === "string"
              ? CHECKOUT_KIT_SHOPIFY_ACCELERATED_CHECKOUT_BUTTONS_CHUNK
              : undefined,
        },
      }
    : {}),
};

const MAX_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 100;

const loaded = new Set<CheckoutKitComponent>();
const pending = new Map<CheckoutKitComponent, Promise<void>>();

// Browsers remember a failed import per URL for the life of the page, so a
// retry URL must never be reused: each load sequence gets its own token, and
// each attempt within it a suffix. Otherwise a sequence that fails outright
// during an outage would leave every retry URL poisoned for later calls.
let retrySequence = 0;

// Each component tries its static import once, on its first attempt, so the
// browser can share that request with any preload. Every later attempt needs a
// URL the browser has never seen fail. This is tracked per component because
// component bundles are self-contained: loading one never touches another's URL.
const staticImportTried = new Set<CheckoutKitComponent>();

/**
 * Loads Checkout Kit components and registers their custom elements.
 *
 * Nothing is loaded implicitly: an empty list is rejected, and every name is
 * validated before anything is fetched, so a typo cannot leave the page
 * half-loaded. Loading a component more than once is safe: the
 * browser caches the module, custom-element registration happens once, and
 * concurrent requests share one in-flight load. The returned promise rejects
 * if any component fails; a later call retries only what has not loaded.
 *
 * A failed dynamic import is remembered by the browser for that URL, so a
 * transient network error would otherwise make the component unloadable for
 * the rest of the page. CDN component bundles are self-contained: retrying
 * their URL with a cache-busting query retries the entire dependency graph.
 */
export async function loadComponents(components: readonly string[]): Promise<void> {
  // An empty list is almost certainly a mistake, and silently resolving would
  // leave it unclear whether nothing or everything was loaded. Nothing is ever
  // loaded implicitly; name every component you need.
  if (components.length === 0) {
    throw new Error("loadComponents() requires at least one component name.");
  }

  // Validate everything first, then load each distinct component once.
  const names = new Set(components.map(toComponentName));
  await Promise.all([...names].map(loadOne));
}

function toComponentName(component: string): CheckoutKitComponent {
  // Own-property check so inherited names like "constructor" are rejected.
  if (!Object.hasOwn(componentSources, component)) {
    throw new Error(`Unsupported Checkout Kit component: ${component}`);
  }
  return component as CheckoutKitComponent;
}

async function loadOne(name: CheckoutKitComponent) {
  if (loaded.has(name)) return;

  let inflight = pending.get(name);
  if (inflight === undefined) {
    inflight = loadAndRemember(name).finally(() => pending.delete(name));
    pending.set(name, inflight);
  }
  await inflight;
}

async function loadAndRemember(name: CheckoutKitComponent) {
  await loadWithRetries(name);
  loaded.add(name);
}

async function loadWithRetries(name: CheckoutKitComponent) {
  const source = componentSources[name];
  // `toComponentName` already rejected names this build has no entry for.
  if (!source) throw new Error(`Unsupported Checkout Kit component: ${name}`);
  let lastError: unknown;
  retrySequence += 1;
  const sequence = `${Date.now().toString(36)}-${retrySequence}`;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    try {
      if (source.url === undefined || (attempt === 0 && !staticImportTried.has(name))) {
        staticImportTried.add(name);
        await source.load();
      } else {
        const retryUrl = new URL(`${source.url}?retry=${sequence}.${attempt}`, import.meta.url)
          .href;
        await import(/* @vite-ignore */ retryUrl);
      }
      return;
    } catch (error) {
      lastError = error;
      if (attempt < MAX_ATTEMPTS - 1) {
        await delay(RETRY_BASE_DELAY_MS * 2 ** attempt);
      }
    }
  }

  throw lastError;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
