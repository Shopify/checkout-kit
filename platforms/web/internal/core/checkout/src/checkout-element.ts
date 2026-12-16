import {
  windowOpenRejected,
  windowOpenSuccess,
  type WindowOpenRequest,
  type WindowOpenResult,
} from "@shopify/embedded-checkout-protocol";

import stylesText from "./checkout.css?inline";
import { supportsShadowDOM } from "./browser-capabilities";
import type { CheckoutTarget, MessageRejectedDetail } from "./checkout.types";
import type { Logger } from "./logger";
import { createTemplate, html, safe } from "./utils";

export const DEFAULT_POPUP_WIDTH = 600;
export const DEFAULT_POPUP_HEIGHT = 600;
export const SHOP_APP_ORIGIN = "https://shop.app";
export const WINDOW_OPEN_INVALID_URL_WARNING =
  "ec.window.open_request received without a valid url";
const OVERLAY_ROUNDS = 5;
export const OVERLAY_UNSETTLED_WARNING: string = `overlay came down unsettled after ${OVERLAY_ROUNDS} rounds`;

const SHOP_APP_ORIGIN_PATTERNS = [
  SHOP_APP_ORIGIN,
  "https://*.shop.app",
  "https://shop.com",
  "https://*.shop.com",
];
const WILDCARD_ORIGIN_PATTERN = /^(https?):\/\/\*\.([^/:]+)(?::(\d+))?\/?$/i;

// Both slots keep independent fallback content so merchants can replace either state. The markup
// ships as it's written, so it's left unindented and unformatted.
function overlaySlot(blocked: boolean) {
  const name = blocked ? "overlay-blocked" : "overlay";
  const actionId = blocked ? "overlay-retry-button" : "overlay-link";
  const message = blocked
    ? "Your browser blocked the checkout window from opening."
    : "Continue your purchase in the";
  // oxfmt-ignore
  return html`<slot name="${safe(name)}"><div class="overlay-content-wrapper"><div class="overlay-content">${safe(message)}<br><button class="overlay-focus-button" id="${safe(actionId)}" type="button">${safe(blocked ? "Open checkout" : "checkout window")}</button></div><button class="overlay-close-button" id="${safe(`${name}-close-button`)}" type="button">Close<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M15.1 2.3L13.7.9 8 6.6 2.3.9.9 2.3 6.6 8 .9 13.7l1.4 1.4L8 9.4l5.7 5.7 1.4-1.4L9.4 8"/></svg></button></div></slot>`;
}

const CHECKOUT_APPEARANCES = new Map<string, readonly [colorScheme: string, branding: string]>([
  ["app:light", ["light", "app"]],
  ["app:dark", ["dark", "app"]],
  ["app:automatic", ["automatic", "app"]],
  ["storefront", ["web_default", "shop"]],
]);

// Built on first use rather than on import: server rendering has no document. Left unindented and
// unformatted, like the overlay's slots.
let shadowTemplate: HTMLTemplateElement | undefined;
const checkoutShadowTemplate = () =>
  // oxfmt-ignore
  (shadowTemplate ??= createTemplate(html`<div id="shopify-element-wrapper"><style>${safe(stylesText)}</style><div class="Shopify-target"><dialog class="overlay" id="overlay" aria-label="Checkout"><div class="overlay-background" part="overlay" id="overlay-background">${overlaySlot(false)}${overlaySlot(true)}</div></dialog></div></div>`));

// Each element's overlay covers the page for its checkout of the moment, while the page shows it.
// Its checkout changes in steps, as when an element closes one and opens the next, and the overlay
// and any windows that closed checkouts leave settle as the outermost step ends. So the overlay
// stays up from one checkout to the next, a window both use stays open, and the page's listeners
// that run in a step are part of it. Its controls act on the checkout it covers when they're used.
interface Overlay {
  readonly dialog: HTMLDialogElement;
  /** The `overlay` part, which the page can hide. */
  readonly scrim: HTMLElement;
  /**
   * True while the page hides the element, an element it's in, or its overlay, and so opts out of
   * it. An overlay hidden with `::part(overlay)` reads as shown until its `display` transition ends.
   */
  readonly hidden: () => boolean;
  checkout?: ShownCheckout;
  /** Up for its checkout when it last settled, rather than down for one the page hides. */
  covered?: boolean;
  /** Element to return keyboard focus to once checkout closes. */
  focus?: HTMLElement;
  steps: number;
  readonly windows: (WindowProxy | null)[];
  /** Stops it following the screen, while it's up. */
  screenWatch?: AbortController;
  /** Settles it again as it or its scrim starts or stops showing on the screen, while it's up. */
  boxWatch?: IntersectionObserver;
}

const overlays = new WeakMap<HTMLElement, Overlay>();
const loggers = new WeakMap<HTMLElement, Logger>();

export interface CheckoutPresentation {
  readonly checkoutWindow: WindowProxy | null;
  /** True only while this particular presentation is still open. */
  isActive(): boolean;
  /** Covers the page with the element's overlay, and closes the checkout it covered before. */
  show(): void;
  /** Closes it, without telling the element when it's closed for a retry. */
  close(reason?: "retry"): void;
  focus(): void;
}

interface ShownCheckout extends CheckoutPresentation {
  readonly blocked: boolean;
  readonly retry?: () => void;
  /** Closes it, with the error that kept the overlay from showing it if there was one. */
  close(reason?: unknown): void;
}

interface OpenCheckoutPresentationOptions {
  readonly element: HTMLElement;
  readonly src: string;
  readonly target: CheckoutTarget | string;
  readonly onUnsafeTarget: (target: string) => void;
  /** Called with the error when the overlay couldn't show it. */
  readonly onClose: (error?: unknown) => void;
  readonly onRetry?: () => void;
  /**
   * Sizes a `popup` target against the screen instead of the browser window, from these default
   * lengths. Without it, a popup defaults to 600 × 600 within 90% of the browser window.
   */
  readonly screenFittedPopup?: ScreenFittedPopupDefaults;
}

/** Default lengths, in pixels, for a popup sized against the screen it opens on. */
export interface ScreenFittedPopupDefaults {
  readonly width: number;
  readonly height: number;
}

interface PresentCheckoutWindowOptions {
  readonly element: HTMLElement;
  readonly checkoutWindow: WindowProxy | null;
  readonly onClose: (error?: unknown) => void;
  readonly onRetry?: () => void;
}

/** Gives the element its shadow, whose overlay logs with the element's `logger`. */
export function attachCheckoutShadow(element: HTMLElement, logger: Logger): void {
  if (supportsShadowDOM()) {
    element
      .attachShadow({ mode: "open" })
      .appendChild(checkoutShadowTemplate().content.cloneNode(true));
    loggers.set(element, logger);
  }
}

export function checkoutSourceURL(source: string): URL | undefined {
  try {
    const url = new URL(source);
    return url.protocol === "https:" ? url : undefined;
  } catch {
    return undefined;
  }
}

export function setCheckoutAttribute(
  element: HTMLElement,
  name: string,
  value: string | boolean | undefined,
): void {
  if (value === true) {
    element.setAttribute(name, "");
  } else if (value != null && value !== false) {
    element.setAttribute(name, value);
  } else {
    element.removeAttribute(name);
  }
}

export function applyCheckoutAppearance(
  url: URL,
  appearance: string,
  logger: Logger,
  warnInvalidAppearance: boolean,
): void {
  url.searchParams.delete("ec_color_scheme");
  url.searchParams.delete("ck_branding");
  const params = CHECKOUT_APPEARANCES.get(appearance);
  if (!params && appearance !== "" && warnInvalidAppearance) {
    logger.warn(`appearance="${appearance}" is not supported and will be ignored`);
  }
  if (params) {
    url.searchParams.set("ec_color_scheme", params[0]);
    url.searchParams.set("ck_branding", params[1]);
  }
}

export function setCheckoutTelemetry(element: HTMLElement, value: boolean | undefined): void {
  // The general attribute helper removes false, which would restore the enabled default.
  if (value == null) {
    element.removeAttribute("telemetry");
    return;
  }
  // JavaScript and React can assign values outside the public boolean type.
  // Strings follow the attribute contract; other values coerce as booleans.
  const input: unknown = value;
  const enabled = typeof input === "string" ? input.toLowerCase() !== "false" : Boolean(input);
  element.setAttribute("telemetry", String(enabled));
}

export function checkoutAllowedOrigins(element: HTMLElement): string[] {
  const attribute = element.getAttribute("allowed-origins");
  return attribute ? attribute.split(/[\s,]+/).filter(Boolean) : [];
}

export function openCheckoutPresentation({
  element,
  src,
  target,
  onUnsafeTarget,
  onClose,
  onRetry,
  screenFittedPopup,
}: OpenCheckoutPresentationOptions): CheckoutPresentation {
  const unsafe = target === "_self" || target === "_parent" || target === "_top";
  if (unsafe) onUnsafeTarget(target);
  // A popup opens a window of its own. Any other target, such as `auto`, opens the one it names.
  const checkoutWindow =
    target === "popup"
      ? window.open(
          src,
          "",
          screenFittedPopup
            ? getScreenFittedPopupFeatures(element, screenFittedPopup)
            : getPopupFeatures(element),
        )
      : window.open(src, unsafe ? "auto" : target);

  return presentCheckoutWindow({ element, checkoutWindow, onClose, onRetry });
}

/**
 * A checkout in `checkoutWindow`, opened elsewhere, to show with the element's overlay. A null
 * window shows the blocked overlay when `onRetry` is set. Closing it closes the window.
 */
export function presentCheckoutWindow({
  element,
  checkoutWindow,
  onClose,
  onRetry,
}: PresentCheckoutWindowOptions): CheckoutPresentation {
  const abortController = new AbortController();
  const { signal } = abortController;
  const overlay = overlayOf(element);
  const presentation: ShownCheckout = {
    checkoutWindow,
    blocked: checkoutWindow === null && onRetry !== undefined,
    retry: onRetry,
    isActive: () => !signal.aborted,
    focus: () => {
      if (!signal.aborted) checkoutWindow?.focus();
    },
    show() {
      if (signal.aborted || !overlay) return;
      changeCheckout(element, () => {
        if (!overlay.focus) {
          const active = activeControl(element);
          overlay.focus = active instanceof HTMLElement ? active : element;
        }
        // The checkout it covered, such as another of the element's, closes as for `open()`.
        const previous = overlay.checkout;
        overlay.checkout = presentation;
        if (previous !== presentation) previous?.close();
      });
    },
    close(reason) {
      if (signal.aborted) return;
      // The page hears once the overlay has settled, unless an outer step, as open()'s is, has yet
      // to settle it.
      changeCheckout(element, () => {
        abortController.abort();
        if (overlay?.checkout === presentation) overlay.checkout = undefined;
        if (overlay) overlay.windows.push(checkoutWindow);
        else if (checkoutWindow && !checkoutWindow.closed) checkoutWindow.close();
      });
      if (reason !== "retry") onClose(reason);
    },
  };

  window.addEventListener(
    "focus",
    () => {
      const timer = setTimeout(() => {
        if (checkoutWindow?.closed) presentation.close();
      }, 50);
      signal.addEventListener("abort", () => clearTimeout(timer));
    },
    { signal },
  );

  return presentation;
}

/** Changes the element's checkout in one step, as when it closes one and opens the next. */
export function changeCheckout(element: HTMLElement, change: () => void): void {
  const overlay = overlayOf(element);
  if (!overlay) return change();
  overlay.steps++;
  let restore: HTMLElement | undefined;
  try {
    change();
  } finally {
    try {
      if (overlay.steps === 1) {
        settle(overlay, element);
        if (!overlay.checkout) {
          restore = overlay.focus;
          overlay.focus = undefined;
        }
      }
    } finally {
      overlay.steps--;
    }
  }
  if (restore && element.isConnected) {
    const active = activeControl(element);
    if (!active || element.contains(active)) {
      (restore.isConnected ? restore : element).focus();
    }
  }
}

function activeControl(stop: HTMLElement): Element | undefined {
  let active = document.activeElement;
  for (let inner: Element | null | undefined; active && active !== stop; active = inner) {
    inner = active.shadowRoot?.activeElement;
    if (!inner) break;
  }
  return active && !active.matches("body,html") ? active : undefined;
}

// The overlay covers its checkout unless the page hides it. Opening or closing it runs the page's
// listeners, which may change the checkout or hide it, so it settles again until they leave both as
// they were. A page that never does gets it down on the last round, rather than an overlay up with
// nothing to close. Then the windows closed checkouts left close, unless its checkout uses one, and
// the element warns of a page that never settled, unless it left no checkout or hides the one left.
function settle(overlay: Overlay, element: HTMLElement): void {
  const { dialog, windows } = overlay;
  const covers = () => !!overlay.checkout && !overlay.hidden();
  let checkout;
  let covered;
  let rounds = 0;
  do {
    checkout = overlay.checkout;
    covered = rounds < OVERLAY_ROUNDS - 1 && covers();
    overlay.covered = covered;
    dialog.dataset.state = checkout?.blocked ? "blocked" : "";
    try {
      if (!covered) dialog.close();
      else {
        followScreen(overlay);
        if (!dialog.open) dialog.showModal();
      }
    } catch (error) {
      checkout?.close(error);
    }
  } while ((overlay.checkout !== checkout || covers() !== covered) && ++rounds < OVERLAY_ROUNDS);
  // Now that it's up, its box can show a zoom that its first fit missed.
  if (dialog.open) {
    followScreen(overlay);
    followBox(overlay, element);
  } else {
    overlay.screenWatch?.abort();
    overlay.screenWatch = undefined;
    overlay.boxWatch?.disconnect();
    overlay.boxWatch = undefined;
  }
  for (const each of windows.splice(0)) {
    if (each && !each.closed && each !== overlay.checkout?.checkoutWindow) each.close();
  }
  if (rounds === OVERLAY_ROUNDS && covers()) loggers.get(element)?.warn(OVERLAY_UNSETTLED_WARNING);
}

// On a phone, a page wider than the screen makes the area that fixed boxes fill larger than the
// screen, and the buyer scrolls within that area. So the overlay takes the screen's box before it
// opens, which keeps the button it focuses in view, and follows the screen as it zooms or moves.
// CSS zoom on the page or the overlay scales the lengths the overlay gets, but not the screen's box.
// A page can move the element into a frame, whose screen the overlay then covers.
function followScreen(overlay: Overlay): void {
  const { dialog } = overlay;
  const viewport = dialog.ownerDocument.defaultView?.visualViewport;
  if (!viewport) {
    dialog.style.cssText = "";
    return;
  }
  const fit = () => {
    const zoom = zoomOf(dialog);
    const [top, left, width, height] = [
      viewport.offsetTop,
      viewport.offsetLeft,
      viewport.width,
      viewport.height,
    ].map((length) => length / zoom);
    dialog.style.cssText = `inset:${top}px auto auto ${left}px;width:${width}px;height:${height}px`;
  };
  fit();
  if (overlay.screenWatch) return;
  const { signal } = (overlay.screenWatch = new AbortController());
  for (const type of ["resize", "scroll"]) viewport.addEventListener(type, fit, { signal });
}

// The page can hide an element that the element is in at any time, as a listener's later update
// does, and the overlay that's up then stops showing: a modal that can't be seen leaves the page
// inert with nothing to close. Content that the page skips, as a closed `<details>` does, keeps the
// size it had, so only its showing tells. The page can hide the scrim with `::part(overlay)` too,
// which stops showing only as its `display` transition ends, after a settle that read it as shown,
// while the dialog still shows. So while it's up, it settles again when either starts or stops
// showing and the page hides it, as when the page hides it as it opens.
function followBox(overlay: Overlay, element: HTMLElement): void {
  const { dialog, scrim } = overlay;
  const Observer = dialog.ownerDocument.defaultView?.IntersectionObserver;
  if (overlay.boxWatch || typeof Observer !== "function") return;
  overlay.boxWatch = new Observer(() => {
    if (overlay.covered && overlay.hidden()) changeCheckout(element, () => {});
  });
  overlay.boxWatch.observe(dialog);
  overlay.boxWatch.observe(scrim);
}

// Element.currentCSSZoom gives the zoom of an element with a box, also the zoom of an ancestor in a
// closed shadow root that the flat tree walk can't reach. It gives 1 for an element without a box,
// as the overlay is before it opens. So the walk multiplies the zoom of each element until one with
// a box gives its currentCSSZoom. Safari doesn't have it, nor Chrome before 128 or Firefox before
// 126. There, the box of the open overlay is the lengths it has times its zoom, also a zoom in a
// closed shadow root. Before it opens, a popover beside it gives that box (zoomBeside). A browser
// that gives a box in its own lengths gives 1 there, as a box without a zoom does, and then the
// walk goes to the root, as it does in a browser without popovers.
function zoomOf(dialog: HTMLDialogElement): number {
  if (typeof dialog.currentCSSZoom !== "number") {
    const zoom = dialog.open ? zoomOfBox(dialog) : zoomBeside(dialog);
    if (zoom > 0 && Math.abs(zoom - 1) > 0.001) return zoom;
  }
  let zoom = 1;
  for (let each: Element | null = dialog; each; each = flatTreeParent(each)) {
    if ("currentCSSZoom" in each && each.getClientRects().length > 0) {
      return zoom * each.currentCSSZoom;
    }
    zoom *= Number(window.getComputedStyle(each).zoom) || 1;
  }
  return zoom;
}

/** The box of an element, divided by the lengths it has. */
function zoomOfBox(element: HTMLElement): number {
  const { width, height } = element.getBoundingClientRect();
  return (width + height) / (parseFloat(element.style.width) + parseFloat(element.style.height));
}

// The overlay focuses its button as it opens, and the browser scrolls the page to a button off the
// screen. So its first fit needs its zoom before it has a box. A popover beside it, with the zoom
// the overlay has of its own, takes the same zoom, and its box in the top layer, where the overlay
// opens, is out of reach of the page's transforms. It shows no content and takes no focus, and it
// is gone before the page paints.
function zoomBeside(dialog: HTMLDialogElement): number {
  const probe = dialog.ownerDocument.createElement("div");
  if (typeof probe.showPopover !== "function") return NaN;
  probe.popover = "manual";
  probe.style.cssText = "visibility:hidden;border:0;padding:0;width:100px;height:100px";
  probe.style.zoom = window.getComputedStyle(dialog).zoom;
  dialog.after(probe);
  try {
    probe.showPopover();
    return zoomOfBox(probe);
  } catch {
    return NaN;
  } finally {
    probe.remove();
  }
}

function flatTreeParent(element: Element): Element | null {
  const { host } = element.getRootNode() as Partial<ShadowRoot>;
  return element.assignedSlot ?? element.parentElement ?? host ?? null;
}

// The overlay's listeners, added once, act on its checkout of the moment.
function overlayOf(element: HTMLElement): Overlay | undefined {
  const existing = overlays.get(element);
  if (existing) return existing;
  const root = element.shadowRoot;
  const dialog = root?.getElementById("overlay") as HTMLDialogElement | null | undefined;
  const background = root?.getElementById("overlay-background");
  if (!dialog || !background) return;
  const shown: Overlay = {
    dialog,
    scrim: background,
    // A modal in a hidden element can't be seen, yet it leaves the page inert.
    hidden: () =>
      !displayed(element, dialog) || window.getComputedStyle(background).display === "none",
    steps: 0,
    windows: [],
  };
  overlays.set(element, shown);
  // A checkout the page hides has opted out of the overlay, and of its controls.
  const covered = () => (shown.covered ? shown.checkout : undefined);
  // Close events are queued, so the overlay may be up again for another checkout by then.
  dialog.addEventListener("close", () => {
    if (!dialog.open) covered()?.close();
  });
  for (const button of dialog.querySelectorAll(".overlay-close-button")) {
    button.addEventListener("click", () => covered()?.close());
  }
  for (const button of dialog.querySelectorAll(".overlay-focus-button")) {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      const checkout = covered();
      if (checkout?.blocked) checkout.retry?.();
      else checkout?.focus();
    });
  }
  // A click on the overlay brings the open window back to the front. A blocked overlay has no
  // window to bring back. A drag's click goes to where it started and ended in common, so a press
  // on slotted content or a button that ends on the scrim, as when selecting text, isn't the
  // overlay's. The press is noted on its way down, before content can stop it.
  let pressedElsewhere = false;
  dialog.addEventListener(
    "pointerdown",
    (event) => {
      pressedElsewhere = !isOnOverlay(event, dialog);
    },
    { capture: true },
  );
  dialog.addEventListener("click", (event) => {
    const pressedOverlay = !pressedElsewhere;
    pressedElsewhere = false;
    const checkoutWindow = covered()?.checkoutWindow;
    if (pressedOverlay && checkoutWindow && !checkoutWindow.closed && isOnOverlay(event, dialog)) {
      checkoutWindow.focus();
    }
  });
  return shown;
}

// Shown unless the page hides it, or an element it's in as the page renders it, with `display: none`.
// The walk can't reach an element in a closed shadow root that the element is slotted into, and it
// doesn't see content that the page skips, as a closed `<details>`, `hidden="until-found"` and
// `content-visibility: hidden` do. There, the browser's layout shows it: on the page, the box that
// the overlay opens in goes with the element's, and checkVisibility() reads skipped content as
// hidden. A `visibility` that hides the element doesn't hide the overlay, as browsers show a modal
// dialog as `visible`, nor does an element with `display: contents`, whose own box is gone.
function displayed(element: Element, dialog: HTMLDialogElement): boolean {
  for (let each: Element | null = element; each; each = flatTreeParent(each)) {
    if (window.getComputedStyle(each).display === "none") return false;
  }
  const box = dialog.parentElement;
  if (!element.isConnected || !box) return true;
  return box.getClientRects().length !== 0 && box.checkVisibility?.() !== false;
}

// An event on the scrim or its built-in text. The built-in buttons act for themselves, and so does
// whatever the page slots in, which may be selected, edited or have controls of its own.
function isOnOverlay(event: Event, dialog: HTMLDialogElement): boolean {
  const root = dialog.getRootNode();
  for (const target of event.composedPath()) {
    if (target === dialog) return true;
    // What comes before the dialog is in it, so is a node, but not necessarily one of this
    // window's: the page may slot nodes made in another.
    const node = target as Node;
    if (node.getRootNode() !== root || node instanceof HTMLButtonElement) return false;
  }
  return false;
}

export function updateCheckoutTargetClass(
  element: HTMLElement,
  target: string,
  previousTarget: string | null = null,
): void {
  const wrapper = element.shadowRoot?.querySelector<HTMLDivElement>(".Shopify-target");
  if (previousTarget && !/\s/.test(previousTarget)) {
    wrapper?.classList.remove(`Shopify-target--${previousTarget}`);
  }
  if (target && !/\s/.test(target)) {
    wrapper?.classList.add(`Shopify-target--${target}`);
  }
}

/** A blocked popup has no sender and must never authenticate a null source. */
export function isCheckoutMessageFromPresentation(
  event: MessageEvent,
  presentation: CheckoutPresentation | undefined,
): presentation is CheckoutPresentation {
  return Boolean(
    presentation?.isActive() &&
    presentation.checkoutWindow &&
    event.source === presentation.checkoutWindow,
  );
}

export function validateCheckoutMessageOrigin(
  event: MessageEvent,
  src: URL | undefined,
  configuredOrigins: readonly string[],
  warn: (message: string) => void,
): void {
  if (!src) {
    throw new Error("Dropped message because src is invalid or unset");
  }

  const origin = checkoutSourceURL(event.origin);
  if (!origin) {
    throw new Error(`Dropped message from non-HTTPS origin "${event.origin}"`);
  }

  if (configuredOrigins.includes("*")) return;

  const patterns = [src.origin, ...SHOP_APP_ORIGIN_PATTERNS];
  for (const entry of configuredOrigins) {
    if (isValidOriginPattern(entry)) {
      patterns.push(entry);
    } else {
      warn(`Ignoring invalid allowed origin "${entry}"`);
    }
  }

  if (!patterns.some((pattern) => originMatchesPattern(pattern, origin))) {
    throw new Error(`Dropped message from origin "${origin.origin}" not in allowlist`);
  }
}

export function rejectCheckoutMessage(
  element: { onMessageRejected?: (detail: MessageRejectedDetail) => void },
  event: MessageEvent,
  error: unknown,
  logger: Logger,
): void {
  const reason = error instanceof Error ? error.message : String(error);
  if (element.onMessageRejected) {
    try {
      element.onMessageRejected({ origin: event.origin, data: event.data, reason });
    } catch (callbackError) {
      logger.error(
        "onMessageRejected callback threw",
        callbackError instanceof Error ? callbackError.message : String(callbackError),
      );
    }
    return;
  }
  logger.warn(reason);
}

/** Schemes, besides `https:`, that open in a new window: the buyer's mail client or dialer. */
const CONTACT_LINK_PROTOCOLS: ReadonlySet<string> = new Set(["mailto:", "tel:"]);

/**
 * Opens a `mailto:` or `tel:` URL through a detached anchor instead of
 * `window.open`: WebKit creates and focuses an empty tab for `window.open`
 * before handing off external schemes, whereas anchor activation checks the
 * scheme first, honors `target="_blank"` for webmail handlers, and keeps the
 * synthetic click off the host DOM.
 */
function openContactLink(href: string): void {
  const link = document.createElement("a");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.click();
}

/**
 * Handles an `ec.window.open_request` delegation and returns a UCP result for
 * the negotiated `version`. A validated `https:`, `mailto:` or `tel:` URL opens
 * in a new window or external handler, never the host page, which may be framing
 * checkout. Invalid URLs and other schemes are rejected (and warned about)
 * rather than opened.
 */
export function handleWindowOpenRequest(
  request: WindowOpenRequest,
  version: string,
  logger: Logger,
): WindowOpenResult {
  const reject = (message: string) => {
    logger.warn(WINDOW_OPEN_INVALID_URL_WARNING);
    return windowOpenRejected(message, version);
  };
  let targetUrl: URL;
  try {
    targetUrl = new URL(request.url);
  } catch {
    return reject("url is not a valid URL");
  }

  if (targetUrl.protocol === "https:") {
    window.open(targetUrl.href, "_blank", "noopener");
    return windowOpenSuccess(version);
  }

  if (CONTACT_LINK_PROTOCOLS.has(targetUrl.protocol)) {
    openContactLink(targetUrl.href);
    return windowOpenSuccess(version);
  }

  return reject("url must use https, mailto, or tel scheme");
}

function getPopupFeatures(element: HTMLElement): string {
  const style = window.getComputedStyle(element);
  // Each side is the page's length for it, or the default, within 90% of the browser window, and
  // the popup is centred along it.
  const side = (
    length: "width" | "height",
    start: "left" | "top",
    fallback: number,
    windowLength: number,
    screenOffset: number,
  ) => {
    const custom = style.getPropertyValue(`--shopify-checkout-dialog-${length}`);
    const size = Math.min(
      custom ? Number.parseInt(custom, 10) : fallback,
      Math.floor(windowLength * 0.9),
    );
    return `${length}=${size},${start}=${Math.floor((windowLength - size) / 2) + screenOffset}`;
  };
  const { outerWidth, outerHeight, screenLeft, screenTop } = window;
  return `${side("width", "left", DEFAULT_POPUP_WIDTH, outerWidth, screenLeft)},${side(
    "height",
    "top",
    DEFAULT_POPUP_HEIGHT,
    outerHeight,
    screenTop,
  )},${POPUP_CHROME_FEATURES}`;
}

const POPUP_CHROME_FEATURES = "scrollbars=yes,status=no,toolbar=no,resizable=yes";

/**
 * Each side is the page's length for it, or the default, within the screen's available area: all of
 * its width, and 90% of its height. The popup is centred on that screen when its origin is known,
 * or over the browser window on any axis without a screen origin so it stays on the opener's monitor.
 */
function getScreenFittedPopupFeatures(
  element: HTMLElement,
  defaults: ScreenFittedPopupDefaults,
): string {
  const style = window.getComputedStyle(element);
  const screen: Screen & { availLeft?: number; availTop?: number } = window.screen;
  const side = (
    length: "width" | "height",
    start: "left" | "top",
    fallback: number,
    maxLength: number,
    centerStart: number,
    centerLength: number,
  ) => {
    const custom = style.getPropertyValue(`--shopify-checkout-dialog-${length}`);
    const parsed = custom ? Number.parseInt(custom, 10) : Number.NaN;
    const desired = Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
    const size = Math.min(desired, maxLength);
    const position = centerStart + Math.floor((centerLength - size) / 2);
    return `${length}=${size},${start}=${position}`;
  };
  // A screen reporting no area of its own (a headless browser) falls back to the browser window.
  const screenWidth = screen.availWidth > 0 ? screen.availWidth : window.outerWidth;
  const screenHeight = screen.availHeight > 0 ? screen.availHeight : window.outerHeight;
  const availLeft = screen.availLeft;
  const availTop = screen.availTop;
  const hasScreenX =
    screen.availWidth > 0 && typeof availLeft === "number" && Number.isFinite(availLeft);
  const hasScreenY =
    screen.availHeight > 0 && typeof availTop === "number" && Number.isFinite(availTop);
  const centerLeft = hasScreenX ? availLeft : window.outerWidth > 0 ? window.screenLeft : 0;
  const centerWidth = hasScreenX
    ? screen.availWidth
    : window.outerWidth > 0
      ? window.outerWidth
      : screenWidth;
  const centerTop = hasScreenY ? availTop : window.outerHeight > 0 ? window.screenTop : 0;
  const centerHeight = hasScreenY
    ? screen.availHeight
    : window.outerHeight > 0
      ? window.outerHeight
      : screenHeight;
  return `${side("width", "left", defaults.width, screenWidth, centerLeft, centerWidth)},${side(
    "height",
    "top",
    defaults.height,
    Math.round(screenHeight * 0.9),
    centerTop,
    centerHeight,
  )},${POPUP_CHROME_FEATURES}`;
}

function isValidOriginPattern(pattern: string): boolean {
  if (pattern === "*") return true;
  if (pattern.includes("*")) return WILDCARD_ORIGIN_PATTERN.test(pattern);
  try {
    const url = new URL(pattern);
    return (
      /^https?:$/.test(url.protocol) &&
      url.pathname === "/" &&
      url.username + url.password + url.search + url.hash === ""
    );
  } catch {
    return false;
  }
}

function originMatchesPattern(pattern: string, origin: URL): boolean {
  if (pattern === "*") return true;

  if (!pattern.includes("*")) {
    try {
      return isValidOriginPattern(pattern) && new URL(pattern).origin === origin.origin;
    } catch {
      return false;
    }
  }

  const match = WILDCARD_ORIGIN_PATTERN.exec(pattern);
  if (!match) return false;
  const [, scheme, suffix, port] = match;
  if (scheme === undefined || suffix === undefined) return false;

  if (`${scheme.toLowerCase()}:` !== origin.protocol) return false;
  if (normalizedOriginPort(scheme.toLowerCase(), port) !== origin.port) return false;

  const host = origin.hostname.toLowerCase();
  const suffixHost = suffix.toLowerCase();
  return host !== suffixHost && host.endsWith(`.${suffixHost}`);
}

function normalizedOriginPort(protocol: string, port = ""): string {
  return (protocol === "http" && port === "80") || (protocol === "https" && port === "443")
    ? ""
    : port;
}
