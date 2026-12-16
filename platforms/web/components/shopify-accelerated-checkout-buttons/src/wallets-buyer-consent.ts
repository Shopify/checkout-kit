/** A link inside a consent notice: its text and the page it opens. */
export interface WalletConsentLink {
  readonly label: string;
  /** Absolute `https:` URL. */
  readonly url: string;
}

/**
 * A notice the buyer must see next to the wallets: plain text with `{placeholder}` markers. The
 * first marker of each link becomes the link; a repeat stays as text.
 */
export interface WalletConsentNotice {
  readonly text: string;
  readonly links: Readonly<Record<string, WalletConsentLink>>;
}

/** The consent notices the wallet bootstrap returned, already translated for the buyer. */
export interface WalletBuyerConsent {
  /** Shown while the cart or Buy now variant has a selling plan (a subscription or deferred purchase). */
  readonly subscription?: WalletConsentNotice;
  /**
   * Returned only for a Managed Markets buyer: shown in every case, in place of the
   * subscription notice. `null` when it was returned but couldn't be read.
   */
  readonly managedMarkets?: WalletConsentNotice | null;
  /** The translated label of the policy dialog's close button. */
  readonly closeLabel?: string;
}

/**
 * Reads the bootstrap's `buyerConsent`. Lenient: a missing or malformed notice is left out rather
 * than failing the bootstrap, so a cart or Buy now variant without a selling plan never loses its
 * wallets over it. The session controller decides what a missing notice means when one is needed.
 * A malformed Managed Markets notice reads as `null`, since that buyer always needs it.
 */
export function parseBuyerConsent(value: unknown): WalletBuyerConsent {
  if (!isRecord(value)) return {};
  const subscription = parseNotice(value.subscription, {
    cancellationPolicyLink: ["cancellationPolicyLabel", "cancellationPolicyUrl"],
  });
  const managedMarkets =
    value.managedMarkets === undefined
      ? undefined
      : (parseNotice(value.managedMarkets, {
          termsAndConditionsLink: ["termsAndConditionsLabel", "termsAndConditionsUrl"],
          privacyPolicyLink: ["privacyPolicyLabel", "privacyPolicyUrl"],
        }) ?? null);
  const closeLabel = isNonEmptyString(value.closeLabel) ? value.closeLabel : undefined;
  return {
    ...(subscription ? { subscription } : {}),
    ...(managedMarkets === undefined ? {} : { managedMarkets }),
    ...(closeLabel === undefined ? {} : { closeLabel }),
  };
}

/** Each placeholder name, with the response fields holding its label and URL. */
type LinkFields = Readonly<Record<string, readonly [label: string, url: string]>>;

/**
 * Reads a notice in the response's shape (a label and URL field per link) or in its own parsed
 * shape (`links`), so a second parse keeps it: the adapter parses the transport's result again.
 */
function parseNotice(value: unknown, fields: LinkFields): WalletConsentNotice | undefined {
  if (!isRecord(value) || !isNonEmptyString(value.text)) return undefined;
  const parsed = isRecord(value.links) ? value.links : undefined;
  const links: Record<string, WalletConsentLink> = {};
  for (const [placeholder, [labelField, urlField]] of Object.entries(fields)) {
    const link = parsed?.[placeholder];
    const label = parsed ? (isRecord(link) ? link.label : undefined) : value[labelField];
    const url = parsed ? (isRecord(link) ? link.url : undefined) : value[urlField];
    if (!isNonEmptyString(label) || !isHttpsUrl(url)) return undefined;
    // A marker the text lacks would drop the link. A repeat is possible: the server puts the shop
    // name in after the markers, so a name holding one adds another, which stays as text.
    if (!value.text.includes(`{${placeholder}}`)) return undefined;
    links[placeholder] = { label, url };
  }
  return { text: value.text, links };
}

const PLACEHOLDER = /\{(\w+)\}/g;

/**
 * Builds the notice as DOM nodes: text nodes and links, never parsed HTML. A marker without a link,
 * or a repeat of one, stays as text. Links open in a new tab, so the product page and its
 * selections stay put.
 */
export function renderConsentNotice(
  notice: WalletConsentNotice,
  container: HTMLElement,
  onLinkClick?: (link: WalletConsentLink, anchor: HTMLAnchorElement) => void,
): void {
  const nodes: Node[] = [];
  const linked = new Set<string>();
  let index = 0;
  for (const match of notice.text.matchAll(PLACEHOLDER)) {
    const name = match[1];
    if (name === undefined || linked.has(name)) continue;
    const link = notice.links[name];
    if (!link) continue;
    linked.add(name);
    nodes.push(document.createTextNode(notice.text.slice(index, match.index)));
    const anchor = document.createElement("a");
    anchor.setAttribute("part", "buyer-consent-link");
    anchor.href = link.url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.textContent = link.label;
    if (onLinkClick) {
      anchor.addEventListener("click", (event) => {
        // A modified or middle click keeps the link's own behaviour: a new tab or window.
        if (
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();
        onLinkClick(link, anchor);
      });
    }
    nodes.push(anchor);
    index = match.index + match[0].length;
  }
  nodes.push(document.createTextNode(notice.text.slice(index)));
  container.replaceChildren(...nodes);
}

function isHttpsUrl(value: unknown): value is string {
  if (!isNonEmptyString(value)) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
