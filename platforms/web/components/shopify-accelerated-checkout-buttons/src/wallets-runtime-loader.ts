import type { PortableWalletsTerminalErrorContext } from "./wallets-error-mapping";
import { walletLocaleFor } from "./wallets-locale";
import {
  importPortableWalletsRuntimeModule,
  portableWalletsRuntimeUrl,
} from "./wallets-runtime-source";

export type PortableWalletsRuntimeFailureCode = "runtime_import_failed" | "runtime_incompatible";

export class PortableWalletsRuntimeError extends Error {
  readonly code: PortableWalletsRuntimeFailureCode;

  constructor(code: PortableWalletsRuntimeFailureCode) {
    super(
      code === "runtime_import_failed"
        ? "Portable Wallets is unavailable."
        : "Portable Wallets is incompatible.",
    );
    this.name = "PortableWalletsRuntimeError";
    this.code = code;
  }
}

/** The cart container PW's production bundle registers. */
export const PORTABLE_WALLETS_CART_ELEMENT = "shopify-accelerated-checkout-cart";

/**
 * Builds the container's DataSource. PW calls it once, when the element connects,
 * with the container's own services (such as its Storefront API client).
 */
export type PortableWalletsDataSourceFactory = (dependencies: unknown) => unknown;

/**
 * The slice of PW's public cart container API Checkout Kit uses. PW's types are private.
 * `wallets-render-outcome.ts` owns how its render outcome is read.
 */
export interface PortableWalletsCartElement extends HTMLElement {
  /** Must be called before the element connects; PW rejects it afterwards. */
  setDataSource(factory: PortableWalletsDataSourceFactory): void;
  setTopLevelErrorHandler(handler: {
    onTerminalError(context: PortableWalletsTerminalErrorContext): void;
  }): void;
}

export interface PortableWalletsElements {
  createCartElement(): PortableWalletsCartElement;
}

/** Imports the PW bundle at `url`. */
export type PortableWalletsRuntimeImporter = (url: string) => Promise<unknown>;

export interface PortableWalletsRuntimeLoader {
  /** Loads PW's bundle for the buyer's `language`, such as `en`, `pt-BR` or `PT_BR`. */
  /** `warn` logs for the merchant, through the element's logger, and returns whether it logged. */
  load(language: string, warn?: (message: string) => boolean): Promise<PortableWalletsElements>;
}

export interface PortableWalletsRuntimeLoaderOptions {
  /** Internal test/build seam. It is not part of the merchant package API. */
  readonly importModule?: PortableWalletsRuntimeImporter;
  /** Internal test seam. Defaults to PW's bundle for `locale` under the build's base URL. */
  readonly runtimeUrl?: (locale: string, attempt: number) => string;
  /** Internal test seam. Defaults to the page's registry. */
  readonly customElements?: Pick<CustomElementRegistry, "get">;
}

// Each import of a bundle fetches it twice at most: a retry gets a URL the browser hasn't
// seen fail.
const MAX_ATTEMPTS = 2;

/**
 * Loads PW's bundle for the buyer's language from PW's CDN at runtime. Importing it
 * registers PW's custom elements; then the loader checks that the cart container has the
 * public methods Checkout Kit calls.
 *
 * A page registers PW's elements once, so the first language loaded is the page's: later
 * loads reuse it, and warn if they asked for another. If the page already registered PW,
 * Checkout Kit uses that registration, including when the page's copy makes this bundle's
 * own registration fail. A failed load isn't kept, so a later one tries again.
 */
export function createPortableWalletsRuntimeLoader(
  options: PortableWalletsRuntimeLoaderOptions = {},
): PortableWalletsRuntimeLoader {
  const importModule = options.importModule ?? importPortableWalletsRuntimeModule;
  const runtimeUrl = options.runtimeUrl ?? portableWalletsRuntimeUrl;
  const registry = (): Pick<CustomElementRegistry, "get"> | undefined =>
    options.customElements ?? globalThis.customElements;
  let page:
    | { readonly locale: string; readonly elements: Promise<PortableWalletsElements> }
    | undefined;
  let attempts = 0;
  const warned = new Set<string>();

  async function importBundle(locale: string): Promise<void> {
    let lastError: unknown;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      try {
        // Deferred, so synchronous importer failures take the same path as rejections.
        await Promise.resolve().then(() => importModule(runtimeUrl(locale, attempts++)));
        return;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }

  return {
    load(language: string, warn?: (message: string) => boolean): Promise<PortableWalletsElements> {
      const locale = walletLocaleFor(language, warn);
      if (page) {
        // PW's text can't change language without a reload. Only a warning that logged counts
        // as given, so an element whose log level hides it doesn't use it up for the page.
        if (
          page.locale !== locale &&
          warn &&
          !warned.has(locale) &&
          warn(
            `Wallet text stays in "${page.locale}" until the page reloads; "${language}" was requested.`,
          )
        ) {
          warned.add(locale);
        }
        return page.elements;
      }

      const elements = importBundle(locale).then(
        () => resolveElements(registry()),
        () => {
          try {
            return resolveElements(registry());
          } catch {
            throw new PortableWalletsRuntimeError("runtime_import_failed");
          }
        },
      );
      const current = { locale, elements };
      page = current;
      // Keep a working bundle, or an incompatible one (importing again won't change it).
      // Forget a failed import, so a later load can fetch it again.
      elements.catch((error: unknown) => {
        const failedToImport =
          error instanceof PortableWalletsRuntimeError && error.code === "runtime_import_failed";
        if (failedToImport && page === current) page = undefined;
      });
      return elements;
    },
  };
}

function resolveElements(
  registry: Pick<CustomElementRegistry, "get"> | undefined,
): PortableWalletsElements {
  let CartElement: CustomElementConstructor | undefined;
  try {
    const candidate = registry?.get(PORTABLE_WALLETS_CART_ELEMENT);
    const prototype = candidate?.prototype as Record<string, unknown> | undefined;
    if (
      typeof prototype?.setDataSource === "function" &&
      typeof prototype.setTopLevelErrorHandler === "function"
    ) {
      CartElement = candidate;
    }
  } catch {
    // Throwing registries or getters are incompatible too; their details stay private.
  }
  if (!CartElement) throw new PortableWalletsRuntimeError("runtime_incompatible");

  const RegisteredCartElement = CartElement;
  return {
    createCartElement: () => new RegisteredCartElement() as PortableWalletsCartElement,
  };
}

/**
 * The page's PW loader. Adapters use it unless their services bring their own.
 */
export const portableWalletsRuntimeLoader: PortableWalletsRuntimeLoader =
  createPortableWalletsRuntimeLoader();
