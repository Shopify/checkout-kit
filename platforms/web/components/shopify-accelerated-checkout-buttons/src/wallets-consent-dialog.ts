import type { WalletConsentLink } from "./wallets-buyer-consent";

/**
 * `unstable`, as Portable Wallets uses: `subscriptionPolicy(sanitized: true)` isn't in a dated
 * version yet (2026-10 rejects the argument). Move to the first dated version that has it. If
 * `unstable` changes under the query, the dialog falls back to the policy's page.
 */
export const STOREFRONT_API_VERSION = "unstable";

/** The Storefront API's only regional `LanguageCode` values; any other tag uses its language. */
const REGIONAL_LANGUAGE_CODES: ReadonlySet<string> = new Set(["PT_BR", "PT_PT", "ZH_CN", "ZH_TW"]);

/** A BCP 47 tag or `LanguageCode` as a Storefront API `LanguageCode`: `fr-CA` → `FR`. */
export function storefrontLanguageCode(language: string): string {
  const code = language.toUpperCase().replace("-", "_");
  return REGIONAL_LANGUAGE_CODES.has(code) ? code : (code.split("_")[0] ?? code);
}

/** The close button's label when the bootstrap doesn't send a translated one. */
export const DEFAULT_CLOSE_LABEL = "Close";

/** A shop policy's body, as HTML the Storefront API has sanitized. */
export interface ShopPolicy {
  readonly body: string;
}

export interface SubscriptionPolicyRequest {
  readonly storeDomain: string;
  readonly storefrontAccessToken: string;
  readonly country: string;
  /** A BCP 47 tag (`pt-BR`) or a Storefront API `LanguageCode` (`PT_BR`). */
  readonly language: string;
  readonly signal: AbortSignal;
}

const SUBSCRIPTION_POLICY_QUERY = `query SubscriptionPolicy($country: CountryCode, $language: LanguageCode) @inContext(country: $country, language: $language) {
  shop { subscriptionPolicy(sanitized: true) { body } }
}`;

/**
 * The shop's subscription policy, in the buyer's country and language, from the Storefront API
 * with the element's own store domain and token. `undefined` when it can't be read, for whatever
 * reason, so the dialog offers the policy's page instead.
 */
export async function fetchSubscriptionPolicy(
  request: SubscriptionPolicyRequest,
): Promise<ShopPolicy | undefined> {
  try {
    const response = await fetch(
      `https://${request.storeDomain}/api/${STOREFRONT_API_VERSION}/graphql.json`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Shopify-Storefront-Access-Token": request.storefrontAccessToken,
        },
        body: JSON.stringify({
          query: SUBSCRIPTION_POLICY_QUERY,
          variables: {
            country: request.country.toUpperCase(),
            language: storefrontLanguageCode(request.language),
          },
        }),
        signal: request.signal,
      },
    );
    if (!response.ok) return undefined;
    const payload = (await response.json()) as {
      data?: { shop?: { subscriptionPolicy?: { body?: unknown } | null } };
    };
    const body = payload.data?.shop?.subscriptionPolicy?.body;
    if (typeof body !== "string" || body.trim() === "") return undefined;
    return { body };
  } catch {
    return undefined;
  }
}

export interface PolicyDialogOptions {
  /** The link the buyer clicked: its label titles the dialog, as on Online Store. */
  readonly link: WalletConsentLink;
  readonly closeLabel: string;
  /** Gets focus back when the dialog closes. */
  readonly trigger: HTMLElement;
  /** Loads the policy; aborted when the dialog closes first. Not used when `framed`. */
  readonly load?: (signal: AbortSignal) => Promise<ShopPolicy | undefined>;
  /**
   * Shows the link's page in a frame instead, as Portable Wallets shows Managed Markets' pages on
   * Online Store.
   */
  readonly framed?: boolean;
}

/** How long a framed page has to load before the dialog offers the page's link instead. */
export const FRAME_TIMEOUT_MS = 10_000;

/** An open policy dialog. `dispose` tears it down at once, also when it wasn't closed. */
export interface PolicyDialog {
  readonly element: HTMLDialogElement;
  dispose(): void;
}

/**
 * Shows a policy in a modal dialog, so the buyer stays on the page, laid out like Portable
 * Wallets' policy modal on Online Store. The body is the Storefront API's sanitized HTML, inserted
 * as Portable Wallets inserts it, inside the element's shadow root so page styles don't reach it;
 * its links open in a new tab. A `framed` dialog shows the link's page in a frame instead. If
 * either can't load, the dialog offers the page's link.
 * The dialog removes itself when it closes. Call `dispose` when its container goes away without
 * closing it (removing an open dialog fires no `close`), so the page can scroll again.
 */
export function openPolicyDialog(container: Node, options: PolicyDialogOptions): PolicyDialog {
  const { link, closeLabel, trigger } = options;
  const dialog = document.createElement("dialog");
  dialog.className = "buyer-consent-dialog";
  const titleId = `buyer-consent-dialog-title-${Math.random().toString(36).slice(2)}`;
  dialog.setAttribute("aria-labelledby", titleId);

  const header = document.createElement("div");
  header.className = "buyer-consent-dialog__header";
  const title = document.createElement("h2");
  title.id = titleId;
  title.textContent = link.label;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "buyer-consent-dialog__close";
  close.setAttribute("aria-label", closeLabel);
  // A thin cross, like Portable Wallets' modal; the label above names the button.
  close.innerHTML =
    '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 2l12 12M14 2L2 14" stroke="currentColor" stroke-width="1.5" fill="none"/></svg>';
  header.append(title, close);

  const content = document.createElement("div");
  content.className = "buyer-consent-dialog__content";
  content.setAttribute("aria-busy", "true");
  // A text skeleton while the policy loads.
  for (let line = 0; line < 3; line += 1) {
    content.append(Object.assign(document.createElement("span"), { className: "skeleton" }));
  }
  dialog.append(header, content);

  const controller = new AbortController();
  // A modal dialog makes the page inert but doesn't stop it scrolling under a wheel or touch, so
  // the page is held still while the dialog is open, and the buyer keeps their place.
  // Each axis is saved and restored on its own, so a lock another script set on one axis survives.
  const page = document.documentElement;
  const { overflowX, overflowY } = page.style;
  page.style.overflowX = "hidden";
  page.style.overflowY = "hidden";
  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    controller.abort();
    dialog.remove();
    page.style.overflowX = overflowX;
    page.style.overflowY = overflowY;
  };
  close.addEventListener("click", () => dialog.close());
  // A click on the backdrop targets the dialog itself; its contents fill the inside.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener(
    "close",
    () => {
      dispose();
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    },
    { once: true },
  );

  container.appendChild(dialog);
  dialog.showModal();
  close.focus();

  const showFrame = (): void => {
    const frame = document.createElement("iframe");
    frame.className = "buyer-consent-dialog__frame";
    frame.title = link.label;
    frame.src = link.url;
    // Loads behind the skeleton, as on Online Store.
    frame.hidden = true;
    const timeout = setTimeout(() => {
      content.removeAttribute("aria-busy");
      content.replaceChildren(policyPageLink(link));
    }, FRAME_TIMEOUT_MS);
    controller.signal.addEventListener("abort", () => clearTimeout(timeout));
    frame.addEventListener(
      "load",
      () => {
        clearTimeout(timeout);
        if (controller.signal.aborted || !frame.isConnected) return;
        content.removeAttribute("aria-busy");
        // Moving a frame reloads it, so the skeleton goes around it.
        for (const line of content.querySelectorAll(".skeleton")) line.remove();
        frame.hidden = false;
      },
      { once: true },
    );
    content.append(frame);
  };

  const showPolicy = async (): Promise<void> => {
    const policy = await options.load?.(controller.signal);
    if (controller.signal.aborted) return;
    content.removeAttribute("aria-busy");
    if (policy) {
      content.innerHTML = policy.body;
      for (const anchor of content.querySelectorAll("a")) {
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
      }
    } else {
      content.replaceChildren(policyPageLink(link));
    }
  };
  if (options.framed) showFrame();
  else void showPolicy();
  return { element: dialog, dispose };
}

function policyPageLink(link: WalletConsentLink): HTMLParagraphElement {
  const paragraph = document.createElement("p");
  paragraph.className = "buyer-consent-dialog__fallback";
  const anchor = document.createElement("a");
  anchor.href = link.url;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.textContent = link.label;
  paragraph.append(anchor);
  return paragraph;
}
