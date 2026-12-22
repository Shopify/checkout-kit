import type { CheckoutPresentation } from "@shopify/checkout-kit-core/checkout/presentation";

// Telemetry-only threshold for an inline iframe that never sends `ec.ready` (for example,
// when the browser blocks framing via CSP `frame-ancestors` before checkout scripts run).
const INLINE_READY_TIMEOUT_MS = 15_000;

let readyTimeouts: WeakMap<object, ReturnType<typeof setTimeout>> | undefined;

export function startInlineReadyTimeout(host: object, onTimeout: () => void): void {
  clearInlineReadyTimeout(host);
  readyTimeouts ??= new WeakMap();
  const timer = setTimeout(() => {
    if (readyTimeouts?.get(host) === timer) {
      readyTimeouts.delete(host);
    }
    onTimeout();
  }, INLINE_READY_TIMEOUT_MS);
  readyTimeouts.set(host, timer);
}

export function clearInlineReadyTimeout(host: object): void {
  const timer = readyTimeouts?.get(host);
  if (timer === undefined) return;
  clearTimeout(timer);
  readyTimeouts?.delete(host);
}

export function openInlineCheckoutPresentation({
  element,
  src,
  onClose,
}: {
  element: HTMLElement;
  src: string;
  onClose: () => void;
}): CheckoutPresentation {
  const container = element.shadowRoot?.querySelector(".Shopify-target");
  if (!element.isConnected || !container) {
    throw new Error("Inline checkout requires a connected element with a shadow root.");
  }

  // Keep all experiment styles here so ordinary builds remove them with this module.
  // The placeholder sits behind the frame, which stays transparent until checkout paints its own
  // skeleton over it. Its colors match checkout's default light and dark backgrounds.
  // The two share one grid cell, and the frame paints over the placeholder because it comes later.
  // Nothing is positioned, so page UI that comes earlier, such as a sticky header with
  // z-index: auto, still paints over checkout.
  // The indicator copies checkout's own Spinner at its "large" size (checkout-web-ui
  // components/Spinner): its geometry, keyframes and timing, in checkout's default accent colors.
  // Checkout turns its <svg>; this turns a group inside it, because a transform on the <svg> box
  // would paint the indicator in the positioned layer, over the frame and over that page UI.
  // Like checkout's unlabeled Spinner, it keeps turning when the user prefers reduced motion, and
  // assistive technology skips it. A visually hidden status says that checkout is loading instead.
  const style = document.createElement("style");
  style.textContent = `
    :host(:not([hidden])) {
      display: block;
      box-sizing: border-box;
      inline-size: 400px;
      max-inline-size: min(480px, 100%);
      block-size: 600px;
    }
    @media (max-width: 480px) {
      :host(:not([hidden])) { inline-size: 100%; }
    }
    .Shopify-target {
      display: grid;
      grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    }
    iframe[data-experimental-inline] {
      grid-area: 1 / 1;
      display: block;
      inline-size: 100%;
      block-size: 100%;
      border: 0;
    }
    [data-experimental-inline-loading] {
      grid-area: 1 / 1;
      display: grid;
      place-items: center;
      background: #ffffff;
      color: #005bd1;
    }
    [data-experimental-inline-loading] > * { grid-area: 1 / 1; }
    [data-experimental-inline-loading] svg {
      display: block;
      stroke: currentColor;
      stroke-width: 2.3;
    }
    [data-experimental-inline-loading] g {
      transform-box: fill-box;
      transform-origin: center;
      animation: shopify-checkout-inline-loading-turn 1600ms infinite;
    }
    [data-experimental-inline-loading] circle:first-child { stroke-opacity: 0.16; }
    [data-experimental-inline-loading] circle:last-child {
      stroke-linecap: round;
      stroke-dasharray: 5.67 100;
      animation: shopify-checkout-inline-loading-arc 1600ms infinite;
    }
    [data-experimental-inline-loading-status] {
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    @keyframes shopify-checkout-inline-loading-turn {
      0% {
        transform: rotate(-16.8deg);
        animation-timing-function: cubic-bezier(0.51, 0.2, 0.59, 0.77);
      }
      50% {
        transform: rotate(347.3deg);
        animation-timing-function: cubic-bezier(0.48, 0.04, 0.6, 0.81);
      }
      100% { transform: rotate(1063.2deg); }
    }
    @keyframes shopify-checkout-inline-loading-arc {
      0% {
        stroke-dasharray: 5.67 100;
        animation-timing-function: cubic-bezier(0.36, -0.04, 0.54, 1.13);
      }
      50% {
        stroke-dasharray: 73.53 100;
        animation-timing-function: cubic-bezier(0.55, -0.18, 0.57, 0.63);
      }
      100% { stroke-dasharray: 5.67 100; }
    }
    :host([appearance="app:dark"]) [data-experimental-inline-loading] {
      background: #1d1d1f;
      color: #0b96f1;
    }
    @media (prefers-color-scheme: dark) {
      :host([appearance="app:automatic"]) [data-experimental-inline-loading] {
        background: #1d1d1f;
        color: #0b96f1;
      }
    }
  `;
  const loading = document.createElement("div");
  loading.setAttribute("data-experimental-inline-loading", "");
  // Built with DOM calls, not markup, so hosts that enforce Trusted Types accept it.
  const svgNamespace = "http://www.w3.org/2000/svg";
  const indicator = document.createElementNS(svgNamespace, "svg");
  indicator.setAttribute("viewBox", "0.85 0.85 22.3 22.3");
  // Attributes, not styles, so a page whose CSP blocks inline styles gets a small empty box.
  indicator.setAttribute("width", "32");
  indicator.setAttribute("height", "32");
  indicator.setAttribute("fill", "none");
  indicator.setAttribute("focusable", "false");
  indicator.setAttribute("aria-hidden", "true");
  const turn = document.createElementNS(svgNamespace, "g");
  for (const part of ["track", "arc"]) {
    const circle = document.createElementNS(svgNamespace, "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "10");
    if (part === "arc") circle.setAttribute("pathLength", "100");
    turn.append(circle);
  }
  indicator.append(turn);
  const status = document.createElement("span");
  status.setAttribute("data-experimental-inline-loading-status", "");
  status.setAttribute("role", "status");
  loading.append(indicator, status);
  // A live region announces a change, not the content it has when it appears, so the text comes
  // once the region is in the accessibility tree. A checkout that loads first gets no announcement.
  const announcement = setTimeout(() => {
    status.textContent = "Loading checkout";
  }, 100);
  // The first of checkout's first document load and checkout's first message (its ec.ready
  // handshake) ends the placeholder. A slow image in checkout delays the load, not the handshake.
  // A later navigation has no placeholder.
  const loadingEnds = new AbortController();
  const endLoading = () => {
    loadingEnds.abort();
    clearTimeout(announcement);
    loading.remove();
  };
  const iframe = document.createElement("iframe");
  iframe.setAttribute("data-experimental-inline", "");
  iframe.title = "Checkout";
  iframe.allow = "payment";
  iframe.addEventListener("load", endLoading, { signal: loadingEnds.signal });
  iframe.src = src;
  container.append(style, loading, iframe);

  const checkoutWindow = iframe.contentWindow;
  if (!checkoutWindow) {
    endLoading();
    iframe.remove();
    style.remove();
    throw new Error("Inline checkout could not create a browsing context.");
  }
  // A message from checkout's window and origin shows that its document runs. The listener reads no
  // data and only ends the placeholder. A message from another origin, such as a page that checkout
  // redirects to, leaves the end to the load event.
  const checkoutOrigin = new URL(src).origin;
  window.addEventListener(
    "message",
    (event) => {
      if (event.origin === checkoutOrigin && event.source === checkoutWindow) {
        endLoading();
      }
    },
    { signal: loadingEnds.signal },
  );

  let active = true;
  return {
    checkoutWindow,
    isActive: () => active,
    show() {
      // Attaching the iframe to obtain its browsing context already shows it.
    },
    close: () => {
      if (!active) return;
      active = false;
      // Removing the frame destroys its browsing context; Window.close() cannot close frames.
      endLoading();
      iframe.remove();
      style.remove();
      onClose();
    },
    focus: () => {
      if (active) iframe.focus();
    },
  };
}
