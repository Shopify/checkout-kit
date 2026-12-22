import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmbeddedCheckoutProtocol } from "@shopify/embedded-checkout-protocol";
import { createCheckoutKitTelemetryForTesting } from "@shopify/checkout-kit-telemetry";
import { overrideTelemetryFactoryForTesting } from "@shopify/checkout-kit-core/checkout/telemetry";
import "../register";
import type { ShopifyCheckout } from "../shopify-checkout";

declare const __CHECKOUT_EXPERIMENT_INLINE__: boolean;

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
  // Happy DOM disables remote iframe loads (and otherwise leaves contentWindow
  // null). Keep the real frame/window relationship using an empty local document.
  const setSrc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!.set!;
  vi.spyOn(HTMLIFrameElement.prototype, "src", "set").mockImplementation(function (
    this: HTMLIFrameElement,
    src: string,
  ) {
    setSrc.call(this, src);
    this.srcdoc = "";
  });
});
afterEach(() => {
  overrideTelemetryFactoryForTesting(undefined);
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function setup() {
  const checkout = document.createElement("shopify-checkout") as ShopifyCheckout;
  checkout.telemetry = false;
  checkout.src = "https://example.com/checkouts/example?keep=value";
  checkout.target = "inline";
  document.body.append(checkout);
  const popup = { close: vi.fn(), focus: vi.fn(), postMessage: vi.fn() };
  const open = vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal");
  return { checkout, open, showModal };
}

function frame(checkout: ShopifyCheckout) {
  return checkout.shadowRoot!.querySelector<HTMLIFrameElement>("iframe")!;
}

function loading(checkout: ShopifyCheckout) {
  return checkout.shadowRoot!.querySelector("[data-experimental-inline-loading]");
}

// Happy DOM loads the empty test document on a timer. A test that holds that load back at the
// shadow root decides when checkout's document loads.
function holdLoad(event: Event) {
  event.stopPropagation();
}

function send(
  source: Window,
  method: string,
  params: unknown,
  id?: string,
  origin = "https://example.com",
) {
  window.dispatchEvent(
    new MessageEvent("message", {
      source,
      origin,
      data: { jsonrpc: "2.0", method, params, ...(id ? { id } : {}) },
    }),
  );
}

function snapshot(status = "incomplete") {
  return {
    ucp: { version: EmbeddedCheckoutProtocol.specVersion, payment_handlers: {} },
    id: "example",
    currency: "USD",
    line_items: [],
    totals: [],
    status,
    links: [],
  };
}

it("reserves inline for enabled builds and preserves named windows otherwise", () => {
  const { checkout, open, showModal } = setup();
  expect(frame(checkout)).toBeNull();
  checkout.open();
  expect(checkout.target).toBe("inline");
  expect(frame(checkout) !== null).toBe(__CHECKOUT_EXPERIMENT_INLINE__);
  expect(open.mock.calls.map((call) => call.slice(1))).toEqual(
    __CHECKOUT_EXPERIMENT_INLINE__ ? [] : [["inline"]],
  );
  expect(showModal).toHaveBeenCalledTimes(__CHECKOUT_EXPERIMENT_INLINE__ ? 0 : 1);
});

describe.skipIf(!__CHECKOUT_EXPERIMENT_INLINE__)("inline checkout", () => {
  it("loads a titled payment-enabled frame with the existing URL negotiation", () => {
    const { checkout } = setup();
    checkout.appearance = "app:dark";
    checkout.open();
    const iframe = frame(checkout);
    expect(iframe.title).toBe("Checkout");
    expect(iframe.allow).toBe("payment");
    const url = new URL(iframe.src);
    expect(url.origin).toBe("https://example.com");
    expect(url.searchParams.get("keep")).toBe("value");
    expect(url.searchParams.get("ec_version")).toBe(EmbeddedCheckoutProtocol.specVersion);
    expect(url.searchParams.get("ec_delegate")).toContain("window.open");
    expect(url.searchParams.get("ec_color_scheme")).toBe("dark");
    expect(url.searchParams.get("ck_version")).toBeTruthy();
    expect(iframe.parentElement?.querySelector("style")?.textContent).toContain(
      "block-size: 600px",
    );
    const focus = vi.spyOn(iframe, "focus");
    checkout.focus();
    expect(focus).toHaveBeenCalledOnce();
  });

  it("shows a loading placeholder behind the frame until checkout's document loads", () => {
    vi.useFakeTimers();
    try {
      const { checkout } = setup();
      checkout.shadowRoot!.addEventListener("load", holdLoad, true);
      checkout.open();
      const iframe = frame(checkout);
      const placeholder = loading(checkout)!;
      // The browser tests check that the frame paints over the placeholder.
      expect(placeholder.nextElementSibling).toBe(iframe);
      expect(placeholder.hasAttribute("aria-hidden")).toBe(false);
      expect(placeholder.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
      // The status says that checkout is loading, so the frame is not marked busy.
      expect(iframe.hasAttribute("aria-busy")).toBe(false);
      // The status region is empty when it appears, so screen readers announce the text it gets.
      const status = placeholder.querySelector('[role="status"]')!;
      expect(status.textContent).toBe("");
      vi.advanceTimersByTime(100);
      expect(loading(checkout)).toBe(placeholder);
      expect(status.textContent).toBe("Loading checkout");
      checkout.shadowRoot!.removeEventListener("load", holdLoad, true);
      iframe.dispatchEvent(new Event("load"));
      expect(loading(checkout)).toBeNull();
      expect(iframe.isConnected).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends the placeholder at checkout's first message, before its document loads", () => {
    vi.useFakeTimers();
    try {
      const { checkout } = setup();
      checkout.shadowRoot!.addEventListener("load", holdLoad, true);
      checkout.open();
      const placeholder = loading(checkout)!;
      const status = placeholder.querySelector('[role="status"]')!;
      // A message from another window is not checkout's.
      send(window, "ec.ready", { delegate: [] }, "unrelated");
      expect(loading(checkout)).toBe(placeholder);
      const source = frame(checkout).contentWindow!;
      vi.spyOn(source, "postMessage").mockImplementation(() => {});
      // A message from checkout's window but from another origin is not checkout's either.
      send(source, "ec.ready", { delegate: [] }, "untrusted", "https://untrusted.example");
      expect(loading(checkout)).toBe(placeholder);
      send(source, "ec.ready", { delegate: [] }, "ready-inline");
      expect(loading(checkout)).toBeNull();
      vi.advanceTimersByTime(100);
      expect(status.textContent).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not announce loading for a checkout that loads or closes first", () => {
    vi.useFakeTimers();
    try {
      const { checkout } = setup();
      checkout.open();
      const status = loading(checkout)!.querySelector('[role="status"]')!;
      frame(checkout).dispatchEvent(new Event("load"));
      vi.advanceTimersByTime(100);
      expect(status.textContent).toBe("");

      checkout.close();
      checkout.open();
      const reopened = loading(checkout)!.querySelector('[role="status"]')!;
      // Happy DOM still loads a removed frame. Stop that load before the frame's own listener,
      // so only close() can stop the announcement, as in a browser.
      frame(checkout).addEventListener("load", (event) => event.stopImmediatePropagation(), true);
      checkout.close();
      vi.advanceTimersByTime(100);
      expect(reopened.textContent).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("has no reduced-motion rule that stops the spinner", () => {
    const { checkout } = setup();
    checkout.open();
    const css = checkout.shadowRoot!.querySelector(".Shopify-target style")!.textContent!;
    // Checkout's unlabeled Spinner ignores reduced motion, so the placeholder has no rule for it.
    // The browser tests check the colors for each appearance and that the spinner keeps turning.
    expect(css).not.toContain("prefers-reduced-motion");
  });

  it("draws checkout's large Spinner: a faint track and an arc on its 1.6 s cycle", () => {
    const { checkout } = setup();
    checkout.open();
    const svg = loading(checkout)!.querySelector("svg")!;
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(svg.getAttribute("viewBox")).toBe("0.85 0.85 22.3 22.3");
    // A page whose CSP blocks inline styles still gets a small empty indicator.
    expect([svg.getAttribute("width"), svg.getAttribute("height")]).toEqual(["32", "32"]);
    expect(svg.getAttribute("fill")).toBe("none");
    const [track, arc] = Array.from(svg.querySelectorAll("circle"));
    expect(track!.hasAttribute("pathLength")).toBe(false);
    expect(arc!.getAttribute("pathLength")).toBe("100");
    const css = checkout.shadowRoot!.querySelector(".Shopify-target style")!.textContent!;
    expect(css).toContain("animation: shopify-checkout-inline-loading-turn 1600ms infinite;");
    expect(css).toContain("animation: shopify-checkout-inline-loading-arc 1600ms infinite;");
    expect(css).toContain("stroke-opacity: 0.16;");
  });

  it("closes once, removes its styles, and can open a fresh browsing context", () => {
    const { checkout } = setup();
    const close = vi.fn();
    checkout.addEventListener("close", close);
    checkout.open();
    const first = frame(checkout);
    const source = first.contentWindow!;
    const windowClose = vi.spyOn(source, "close");
    checkout.close();
    checkout.close();
    expect(close).toHaveBeenCalledOnce();
    expect(first.isConnected).toBe(false);
    expect(checkout.shadowRoot!.querySelector(".Shopify-target style")).toBeNull();
    expect(loading(checkout)).toBeNull();
    expect(windowClose).not.toHaveBeenCalled();
    checkout.open();
    expect(frame(checkout).contentWindow).not.toBe(source);
  });

  it.each(["src", "target", "disconnect", "reopen"])(
    "tears down the previous iframe on %s",
    (action) => {
      const { checkout } = setup();
      const close = vi.fn();
      checkout.addEventListener("close", close);
      checkout.open();
      const first = frame(checkout);
      if (action === "src") checkout.src = "https://example.com/checkouts/replacement";
      if (action === "target") checkout.target = "popup";
      if (action === "disconnect") checkout.remove();
      if (action === "reopen") checkout.open();
      expect(first.isConnected).toBe(false);
      expect(close).toHaveBeenCalledOnce();
      expect(checkout.shadowRoot!.querySelectorAll("iframe")).toHaveLength(
        action === "reopen" ? 1 : 0,
      );
    },
  );

  it("switches from inline to popup and back without leaving either presentation open", () => {
    const { checkout, open } = setup();
    checkout.open();
    checkout.target = "popup";
    checkout.open();
    const popup = open.mock.results[0]!.value as Window;
    expect(open).toHaveBeenCalledOnce();
    checkout.target = "inline";
    expect(popup.close).toHaveBeenCalledOnce();
    checkout.open();
    expect(open).toHaveBeenCalledOnce();
    expect(frame(checkout)).not.toBeNull();
    expect(checkout.shadowRoot!.querySelector<HTMLDialogElement>("dialog")!.open).toBe(false);
  });

  it("replies to the iframe handshake and preserves start, update, and completion events", async () => {
    const { checkout } = setup();
    checkout.open();
    const iframe = frame(checkout);
    const source = iframe.contentWindow!;
    const reply = vi.spyOn(source, "postMessage").mockImplementation(() => {});
    send(source, "ec.ready", { delegate: [] }, "ready-inline");
    await vi.waitFor(() =>
      expect(reply).toHaveBeenCalledWith(
        expect.objectContaining({ id: "ready-inline", result: expect.any(Object) }),
        "https://example.com",
      ),
    );
    const start = vi.fn();
    const update = vi.fn();
    const complete = vi.fn();
    checkout.addEventListener("start", start);
    checkout.addEventListener("update", update);
    checkout.addEventListener("complete", complete);
    send(source, "ec.start", { checkout: snapshot() });
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    const changed = { ...snapshot(), currency: "CAD" };
    send(source, "ec.totals.change", { checkout: changed });
    await vi.waitFor(() => expect(update).toHaveBeenCalledOnce());
    send(source, "ec.complete", { checkout: snapshot("completed") });
    await vi.waitFor(() => expect(complete).toHaveBeenCalledOnce());
    expect(checkout.checkout?.status).toBe("completed");
    expect(iframe.isConnected).toBe(true);
  });

  it("rejects unrelated sources, untrusted origins, and messages from a replaced frame", async () => {
    const { checkout } = setup();
    checkout.open();
    const oldSource = frame(checkout).contentWindow!;
    checkout.open();
    const source = frame(checkout).contentWindow!;
    const reply = vi.spyOn(source, "postMessage").mockImplementation(() => {});
    const rejected = vi.fn();
    checkout.onMessageRejected = rejected;
    send(window, "ec.ready", { delegate: [] }, "unrelated");
    send(oldSource, "ec.ready", { delegate: [] }, "stale");
    send(source, "ec.ready", { delegate: [] }, "untrusted", "https://untrusted.example");
    send(source, "ec.ready", { delegate: [] }, "accepted");
    await vi.waitFor(() => expect(reply).toHaveBeenCalledOnce());
    expect(reply.mock.calls[0]?.[0]).toMatchObject({ id: "accepted" });
    expect(rejected).toHaveBeenCalledOnce();
  });

  it("does not deliver an asynchronous response after the frame is replaced", async () => {
    const { checkout } = setup();
    checkout.open();
    const source = frame(checkout).contentWindow!;
    const reply = vi.spyOn(source, "postMessage").mockImplementation(() => {});
    send(source, "ec.ready", { delegate: [] }, "stale-response");
    checkout.open();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reply).not.toHaveBeenCalled();
  });

  it("emits a terminal error before removing the frame", async () => {
    const { checkout } = setup();
    checkout.open();
    const events: string[] = [];
    checkout.addEventListener("error", () => {
      expect(frame(checkout)).not.toBeNull();
      events.push("error");
    });
    checkout.addEventListener("close", () => events.push("close"));
    send(frame(checkout).contentWindow!, "ec.error", {
      error: {
        ucp: { version: EmbeddedCheckoutProtocol.specVersion, status: "error" },
        messages: [
          {
            type: "error",
            code: "invalid_cart",
            content: "Cart unavailable",
            severity: "unrecoverable",
          },
        ],
      },
    });
    await vi.waitFor(() => expect(events).toEqual(["error", "close"]));
    expect(frame(checkout)).toBeNull();
  });

  it.each(["invalid-url", "detached", "missing-window"])(
    "reports %s as a local failure without a blocked popup",
    (failure) => {
      const { checkout, open } = setup();
      const error = vi.fn();
      const blocked = vi.fn();
      checkout.addEventListener("error", error);
      checkout.addEventListener("blocked", blocked);
      if (failure === "invalid-url") checkout.src = "javascript:alert(1)";
      if (failure === "detached") checkout.remove();
      if (failure === "missing-window") {
        vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(null);
      }
      checkout.open();
      expect(error).toHaveBeenCalledOnce();
      expect(blocked).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
      expect(frame(checkout)).toBeNull();
      expect(checkout.shadowRoot!.querySelector(".Shopify-target style")).toBeNull();
      expect(loading(checkout)).toBeNull();
    },
  );

  it("tags inline ready, navigation, decode, and error metrics with presentation inline", async () => {
    const telemetry = createCheckoutKitTelemetryForTesting({
      sdkVersion: "test",
      exportIntervalMs: 0,
      fetch: vi.fn().mockResolvedValue({ ok: true }),
    });
    overrideTelemetryFactoryForTesting(() => telemetry);
    const readySpy = vi.spyOn(telemetry, "recordReadyDuration");
    const navigationSpy = vi.spyOn(telemetry, "recordNavigationDuration");
    const decodeSpy = vi.spyOn(telemetry, "recordProtocolDecodeError");
    const errorSpy = vi.spyOn(telemetry, "recordError");

    const { checkout } = setup();
    checkout.telemetry = true;
    checkout.open();
    const source = frame(checkout).contentWindow!;
    vi.spyOn(source, "postMessage").mockImplementation(() => {});

    send(source, "ec.ready", { delegate: [] }, "ready-1");
    send(source, "ec.start", { checkout: snapshot() });
    send(source, "ec.start", { checkout: { invalid: true } });
    send(source, "ec.error", {
      error: {
        ucp: { version: EmbeddedCheckoutProtocol.specVersion, status: "error" },
        messages: [
          {
            type: "error",
            code: "invalid_cart",
            content: "Cart unavailable",
            severity: "unrecoverable",
          },
        ],
      },
    });

    await vi.waitFor(() => expect(errorSpy).toHaveBeenCalledOnce());
    expect(readySpy).toHaveBeenCalledWith({
      milliseconds: expect.any(Number),
      result: "ready",
      preloaded: false,
      presentation: "inline",
    });
    expect(navigationSpy).toHaveBeenCalledWith({
      milliseconds: expect.any(Number),
      result: "success",
      preloaded: false,
      presentation: "inline",
    });
    expect(decodeSpy).toHaveBeenCalledWith({
      method: "ec.start",
      failureType: "params",
      presentation: "inline",
    });
    expect(errorSpy).toHaveBeenCalledWith({
      category: "protocol",
      stage: "message",
      code: "terminal_error",
      reason: "invalid_cart",
      retryable: false,
      isRetry: false,
      presentation: "inline",
    });
  });

  it("records a telemetry-only timeout when an inline frame never sends ec.ready", () => {
    vi.useFakeTimers();
    try {
      const telemetry = createCheckoutKitTelemetryForTesting({
        sdkVersion: "test",
        exportIntervalMs: 0,
        fetch: vi.fn().mockResolvedValue({ ok: true }),
      });
      overrideTelemetryFactoryForTesting(() => telemetry);
      const errorSpy = vi.spyOn(telemetry, "recordError");
      const readySpy = vi.spyOn(telemetry, "recordReadyDuration");
      const errorEvent = vi.fn();
      const closeEvent = vi.fn();

      const { checkout } = setup();
      checkout.telemetry = true;
      checkout.addEventListener("error", errorEvent);
      checkout.addEventListener("close", closeEvent);
      checkout.open();

      // Simulate a CSP frame-ancestors block: load fires on the error document, ec.ready never arrives.
      frame(checkout).dispatchEvent(new Event("load"));
      expect(loading(checkout)).toBeNull();

      vi.advanceTimersByTime(14_999);
      expect(errorSpy).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(errorSpy).toHaveBeenCalledExactlyOnceWith({
        category: "navigation",
        stage: "load",
        code: "timeout",
        retryable: true,
        isRetry: false,
        presentation: "inline",
      });
      expect(errorEvent).not.toHaveBeenCalled();
      expect(closeEvent).not.toHaveBeenCalled();
      expect(frame(checkout)).not.toBeNull();

      checkout.close();
      expect(readySpy).toHaveBeenCalledExactlyOnceWith({
        milliseconds: expect.any(Number),
        result: "not_ready",
        preloaded: false,
        presentation: "inline",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["ready", "start", "close", "disconnect", "telemetry-off"] as const)(
    "cancels the inline readiness timeout on %s",
    async (action) => {
      vi.useFakeTimers();
      try {
        const telemetry = createCheckoutKitTelemetryForTesting({
          sdkVersion: "test",
          exportIntervalMs: 0,
          fetch: vi.fn().mockResolvedValue({ ok: true }),
        });
        overrideTelemetryFactoryForTesting(() => telemetry);
        const errorSpy = vi.spyOn(telemetry, "recordError");

        const { checkout } = setup();
        checkout.telemetry = true;
        checkout.open();

        if (action === "ready") {
          const source = frame(checkout).contentWindow!;
          vi.spyOn(source, "postMessage").mockImplementation(() => {});
          send(source, "ec.ready", { delegate: [] }, "ready-1");
          await vi.advanceTimersByTimeAsync(0);
        } else if (action === "start") {
          send(frame(checkout).contentWindow!, "ec.start", { checkout: snapshot() });
          await vi.advanceTimersByTimeAsync(0);
        } else if (action === "close") {
          checkout.close();
        } else if (action === "disconnect") {
          checkout.remove();
        } else {
          checkout.telemetry = false;
        }

        vi.advanceTimersByTime(20_000);
        expect(errorSpy).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("cancels the inline readiness timeout on ec.error", async () => {
    vi.useFakeTimers();
    try {
      const telemetry = createCheckoutKitTelemetryForTesting({
        sdkVersion: "test",
        exportIntervalMs: 0,
        fetch: vi.fn().mockResolvedValue({ ok: true }),
      });
      overrideTelemetryFactoryForTesting(() => telemetry);
      const errorSpy = vi.spyOn(telemetry, "recordError");

      const { checkout } = setup();
      checkout.telemetry = true;
      checkout.open();

      send(frame(checkout).contentWindow!, "ec.error", {
        error: {
          ucp: { version: EmbeddedCheckoutProtocol.specVersion, status: "error" },
          messages: [
            {
              type: "error",
              code: "invalid_cart",
              content: "Cart unavailable",
              severity: "unrecoverable",
            },
          ],
        },
      });
      await vi.advanceTimersByTimeAsync(0);

      vi.advanceTimersByTime(20_000);
      expect(errorSpy).toHaveBeenCalledExactlyOnceWith({
        category: "protocol",
        stage: "message",
        code: "terminal_error",
        reason: "invalid_cart",
        retryable: false,
        isRetry: false,
        presentation: "inline",
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
