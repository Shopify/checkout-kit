import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createCheckoutKitTelemetryForTesting } from "@shopify/checkout-kit-telemetry";
import { overrideTelemetryFactoryForTesting } from "./telemetry";
import { installTestTelemetryFactory } from "../test/telemetry.test-helpers";
import type { WalletAdapter, WalletAdapterOutcome, WalletAdapterRequest } from "./wallets-adapter";
import { setWalletAdapterFactoryForTesting } from "./wallets-adapter.test-helpers";
import "./register";
import type { ShopifyAcceleratedCheckoutButtons } from "./index";
import type { AcceleratedCheckoutCartRequestHandler } from "./shopify-accelerated-checkout-buttons.types";

const tagName = "shopify-accelerated-checkout-buttons";
const onCartRequest: AcceleratedCheckoutCartRequestHandler = vi
  .fn()
  .mockResolvedValue({ cartId: "created-cart-reference" });
const unsettled = "checkout_kit_wallets_setup_unsettled";

interface OtlpDataPoint {
  readonly attributes: ReadonlyArray<{ key: string; value: { stringValue?: string } }>;
  readonly asInt?: string;
  readonly count?: string;
}

interface OtlpRequest {
  readonly resourceMetrics: ReadonlyArray<{
    readonly scopeMetrics: ReadonlyArray<{
      readonly metrics: ReadonlyArray<{
        readonly name: string;
        readonly sum?: { readonly dataPoints: ReadonlyArray<OtlpDataPoint> };
        readonly histogram?: { readonly dataPoints: ReadonlyArray<OtlpDataPoint> };
      }>;
    }>;
  }>;
}

interface ExportedPoint {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string | undefined>>;
  readonly count: string | undefined;
}

// Gives the element a real client with a fake transport, so each test reads the OTLP
// requests the element would send.
function captureExports() {
  const fetch = vi
    .fn<(url: string, init: RequestInit) => Promise<{ ok: boolean }>>()
    .mockResolvedValue({ ok: true });
  const client = createCheckoutKitTelemetryForTesting({ sdkVersion: "test", fetch });
  overrideTelemetryFactoryForTesting(() => client);

  function points(init: RequestInit): ExportedPoint[] {
    const request = JSON.parse(String(init.body)) as OtlpRequest;
    return request.resourceMetrics.flatMap(({ scopeMetrics }) =>
      scopeMetrics.flatMap(({ metrics }) =>
        metrics.flatMap(({ name, sum, histogram }) =>
          (sum ?? histogram)!.dataPoints.map((point) => ({
            name,
            attributes: Object.fromEntries(
              point.attributes.map(({ key, value }) => [key, value.stringValue]),
            ),
            count: point.asInt ?? point.count,
          })),
        ),
      ),
    );
  }

  return {
    client,
    /** Keeps the next request in flight until the returned function settles it. */
    holdNextExport(): () => void {
      let release: (() => void) | undefined;
      fetch.mockImplementationOnce(
        () => new Promise((resolve) => (release = () => resolve({ ok: true }))),
      );
      return () => release?.();
    },
    /** Each request sent so far: whether it was a `keepalive` request, and its data points. */
    requests() {
      return fetch.mock.calls.map(([, init]) => ({
        keepalive: init.keepalive,
        points: points(init),
      }));
    },
    /** The data points of `name` in every request sent so far. */
    sent(name: string): ExportedPoint[] {
      return fetch.mock.calls.flatMap(([, init]) => points(init)).filter((p) => p.name === name);
    },
  };
}

function deferredAdapter() {
  const outcomes: Array<(outcome: WalletAdapterOutcome) => void> = [];
  const adapter = {
    start: vi.fn(
      (_request: WalletAdapterRequest) =>
        new Promise<WalletAdapterOutcome>((resolve) => outcomes.push(resolve)),
    ),
    stop: vi.fn(),
  } satisfies WalletAdapter;
  return {
    adapter,
    settle(outcome: WalletAdapterOutcome = { status: "ready", wallets: ["apple_pay"] }): void {
      outcomes.at(-1)!(outcome);
    },
  };
}

const baseConfiguration = {
  storeDomain: "example.myshopify.com",
  storefrontAccessToken: "test-storefront-token",
  country: "CA",
  language: "EN",
} as const;

function mountProduct(adapter: WalletAdapter): ShopifyAcceleratedCheckoutButtons {
  setWalletAdapterFactoryForTesting(() => adapter);
  const element = document.createElement(tagName);
  element.configure({
    ...baseConfiguration,
    variantId: "gid://shopify/ProductVariant/1",
    onCartRequest,
  });
  document.body.append(element);
  return element;
}

function mountCart(adapter: WalletAdapter): ShopifyAcceleratedCheckoutButtons {
  setWalletAdapterFactoryForTesting(() => adapter);
  const element = document.createElement(tagName);
  element.configure({ ...baseConfiguration, cartId: "existing-cart-reference" });
  document.body.append(element);
  return element;
}

let visibility: DocumentVisibilityState = "visible";

function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
}

// Lets the element's async flush and shutdown reach the fake transport.
function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("accelerated checkout telemetry when the page hides", () => {
  beforeEach(() => {
    document.body.replaceChildren();
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  });

  afterEach(() => {
    document.body.replaceChildren();
    setWalletAdapterFactoryForTesting();
    installTestTelemetryFactory();
    vi.restoreAllMocks();
  });

  it("makes one keepalive export when the page becomes hidden, which a later pagehide doesn't resend", async () => {
    const exports = captureExports();
    const { adapter, settle } = deferredAdapter();
    const element = mountProduct(adapter);
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
    settle();
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));

    setVisibility("hidden");
    await nextTask();

    expect(exports.requests()).toEqual([
      {
        keepalive: true,
        points: expect.arrayContaining([
          expect.objectContaining({ name: "checkout_kit_wallets_availability", count: "1" }),
          expect.objectContaining({ name: "checkout_kit_wallets_setup_duration_ms", count: "1" }),
        ]),
      },
    ]);

    window.dispatchEvent(new Event("pagehide"));
    setVisibility("visible");
    await nextTask();

    expect(exports.requests()).toHaveLength(1);
  });

  it("doesn't flush when the page becomes visible", async () => {
    const exports = captureExports();
    const flush = vi.spyOn(exports.client, "flush");
    mountProduct(deferredAdapter().adapter);

    setVisibility("visible");
    await nextTask();

    expect(flush).not.toHaveBeenCalled();
  });

  it("records a setup that hasn't settled when the page becomes hidden once, in the keepalive export", async () => {
    const exports = captureExports();
    const { adapter, settle } = deferredAdapter();
    const element = mountProduct(adapter);
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

    setVisibility("hidden");
    await nextTask();

    expect(exports.requests()).toEqual([
      {
        keepalive: true,
        points: [
          {
            name: unsettled,
            attributes: {
              elapsed: "under_1s",
              surface: "headless",
              mode: "buy_now",
              product: "accelerated_checkouts",
              platform: "web",
            },
            count: "1",
          },
        ],
      },
    ]);

    setVisibility("visible");
    setVisibility("hidden");
    window.dispatchEvent(new Event("pagehide"));
    await nextTask();

    expect(exports.sent(unsettled)).toHaveLength(1);

    // The setup goes on, and records its outcome when it settles after the page comes back.
    setVisibility("visible");
    settle();
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    element.remove();
    await nextTask();

    expect(exports.sent(unsettled)).toHaveLength(1);
    expect(exports.sent("checkout_kit_wallets_availability")).toHaveLength(1);
  });

  it("records how long the setup had run when the page hid", async () => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const exports = captureExports();
    const { adapter } = deferredAdapter();
    mountProduct(adapter);
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

    now += 6000;
    setVisibility("hidden");
    await nextTask();

    expect(exports.sent(unsettled)).toEqual([
      expect.objectContaining({ attributes: expect.objectContaining({ elapsed: "5_to_15s" }) }),
    ]);
  });

  it("records a cart setup with mode cart", async () => {
    const exports = captureExports();
    const { adapter } = deferredAdapter();
    mountCart(adapter);
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

    window.dispatchEvent(new Event("pagehide"));
    await nextTask();

    expect(exports.sent(unsettled)).toEqual([
      expect.objectContaining({ attributes: expect.objectContaining({ mode: "cart" }) }),
    ]);
  });

  it.each([
    ["ready", { status: "ready", wallets: ["apple_pay"] }],
    ["no wallet", { status: "ready", wallets: [] }],
    ["setup error", { status: "unavailable", reason: "setup_error", error: { code: "sdk_error" } }],
  ] as const)("records nothing for a setup that settled as %s", async (_name, outcome) => {
    const exports = captureExports();
    const { adapter, settle } = deferredAdapter();
    const element = mountProduct(adapter);
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
    settle(outcome);
    await vi.waitFor(() => expect(element.availability.state).not.toBe("loading"));

    setVisibility("hidden");
    element.remove();
    await nextTask();

    expect(exports.requests().length).toBeGreaterThan(0);
    expect(exports.sent(unsettled)).toEqual([]);
  });

  it("exports a setup's outcome at once when the element disconnects while the hidden page's export is in flight", async () => {
    const exports = captureExports();
    const { adapter, settle } = deferredAdapter();
    const element = mountProduct(adapter);
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
    const release = exports.holdNextExport();
    setVisibility("hidden");
    await nextTask();

    // A merchant's listener can remove the element when the setup settles.
    settle();
    await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
    element.remove();
    await nextTask();

    expect(exports.requests()).toEqual([
      { keepalive: true, points: [expect.objectContaining({ name: unsettled })] },
      {
        keepalive: true,
        points: expect.arrayContaining([
          expect.objectContaining({ name: "checkout_kit_wallets_availability", count: "1" }),
          expect.objectContaining({ name: "checkout_kit_wallets_setup_duration_ms", count: "1" }),
        ]),
      },
    ]);

    release();
    await nextTask();

    expect(exports.requests()).toHaveLength(2);
  });

  it("records a setup once when the element disconnects during it", async () => {
    const exports = captureExports();
    const shutdown = vi.spyOn(exports.client, "shutdown");
    const { adapter } = deferredAdapter();
    const element = mountProduct(adapter);
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

    element.remove();
    await nextTask();

    expect(shutdown).toHaveBeenCalledWith({ keepalive: true });
    expect(exports.requests()).toEqual([
      {
        keepalive: true,
        points: [expect.objectContaining({ name: unsettled, count: "1" })],
      },
    ]);
  });

  it("doesn't record a setup again when the element disconnects after the page hid", async () => {
    const exports = captureExports();
    const { adapter } = deferredAdapter();
    const element = mountProduct(adapter);
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

    setVisibility("hidden");
    element.remove();
    await nextTask();

    expect(exports.sent(unsettled)).toEqual([expect.objectContaining({ count: "1" })]);
  });

  it("records only the current setup when a new configuration replaces one that hasn't settled", async () => {
    const exports = captureExports();
    const { adapter } = deferredAdapter();
    const element = mountProduct(adapter);
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

    element.variantId = "gid://shopify/ProductVariant/2";
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(2));
    setVisibility("hidden");
    await nextTask();

    expect(exports.sent(unsettled)).toEqual([expect.objectContaining({ count: "1" })]);
  });

  it("records nothing when an invalid configuration replaces a setup before the page hides", async () => {
    const exports = captureExports();
    const { adapter } = deferredAdapter();
    const element = mountProduct(adapter);
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

    element.removeAttribute("store-domain");
    await vi.waitFor(() => expect(adapter.stop).toHaveBeenCalled());
    setVisibility("hidden");
    element.remove();
    await nextTask();

    expect(exports.sent(unsettled)).toEqual([]);
  });

  it("records nothing when the merchant clears the configuration during a setup", async () => {
    const exports = captureExports();
    const { adapter } = deferredAdapter();
    const element = mountProduct(adapter);
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

    element.configure({
      storeDomain: undefined,
      country: undefined,
      language: undefined,
      variantId: undefined,
      onCartRequest: undefined,
    });
    await vi.waitFor(() => expect(adapter.stop).toHaveBeenCalled());
    setVisibility("hidden");
    element.remove();
    await nextTask();

    expect(element.availability.state).toBe("loading");
    expect(exports.sent(unsettled)).toEqual([]);
  });

  describe("an invalid configuration", () => {
    const availability = "checkout_kit_wallets_availability";
    const error = "checkout_kit_wallets_error";
    const unknown = {
      surface: "headless",
      mode: "unknown",
      product: "accelerated_checkouts",
      platform: "web",
    };

    // Server-rendered markup holds the store context. The token and the cart are
    // property-only, so the page's script sets them, here in later tasks.
    function renderStoreContext(adapter: WalletAdapter): ShopifyAcceleratedCheckoutButtons {
      setWalletAdapterFactoryForTesting(() => adapter);
      const element = document.createElement(tagName);
      element.setAttribute("store-domain", baseConfiguration.storeDomain);
      element.setAttribute("country", baseConfiguration.country);
      element.setAttribute("language", baseConfiguration.language);
      document.body.append(element);
      return element;
    }

    it("counts nothing for input that the page's script completes in a later task", async () => {
      const exports = captureExports();
      const { adapter, settle } = deferredAdapter();
      const element = renderStoreContext(adapter);
      await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));

      element.cartId = "existing-cart-reference";
      await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
      element.storefrontAccessToken = baseConfiguration.storefrontAccessToken;
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
      settle();
      await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
      setVisibility("hidden");
      await nextTask();

      expect(exports.sent(availability)).toEqual([
        {
          name: availability,
          attributes: { ...unknown, mode: "cart", state: "ready", reason: "none" },
          count: "1",
        },
      ]);
      expect(exports.sent(error)).toEqual([]);
    });

    it("counts a configuration that stays invalid once, when the page first hides", async () => {
      const exports = captureExports();
      const record = vi.spyOn(exports.client, "record");
      const { adapter } = deferredAdapter();
      const element = renderStoreContext(adapter);
      element.cartId = "existing-cart-reference";
      await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
      await nextTask();
      expect(record).not.toHaveBeenCalled();

      setVisibility("hidden");
      await nextTask();
      setVisibility("visible");
      setVisibility("hidden");
      window.dispatchEvent(new Event("pagehide"));
      element.remove();
      await nextTask();

      expect(exports.sent(availability)).toEqual([
        {
          name: availability,
          attributes: { ...unknown, state: "unavailable", reason: "setup_error" },
          count: "1",
        },
      ]);
      expect(exports.sent(error)).toEqual([
        {
          name: error,
          attributes: {
            ...unknown,
            code: "configuration_invalid",
            phase: "initialization",
            wallet: "none",
            input: "credentials",
          },
          count: "1",
        },
      ]);
      expect(adapter.start).not.toHaveBeenCalled();
    });

    it("counts the error that the element reports when the page hides, not an earlier one", async () => {
      const exports = captureExports();
      const element = renderStoreContext(deferredAdapter().adapter);
      await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
      element.cartId = "existing-cart-reference";
      await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));

      setVisibility("hidden");
      await nextTask();

      expect(exports.sent(error)).toEqual([
        expect.objectContaining({
          attributes: expect.objectContaining({
            code: "configuration_invalid",
            input: "credentials",
          }),
          count: "1",
        }),
      ]);
    });

    it("counts an invalid configuration when the element is removed", async () => {
      const exports = captureExports();
      const element = renderStoreContext(deferredAdapter().adapter);
      await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));

      element.remove();
      await nextTask();

      expect(exports.requests()).toEqual([
        {
          keepalive: true,
          points: [
            {
              name: availability,
              attributes: { ...unknown, state: "unavailable", reason: "setup_error" },
              count: "1",
            },
            {
              name: error,
              attributes: {
                ...unknown,
                code: "configuration_invalid",
                phase: "initialization",
                wallet: "none",
                input: "cart",
              },
              count: "1",
            },
          ],
        },
      ]);
    });

    it("counts an invalid configuration again after the element reconnects", async () => {
      const exports = captureExports();
      // The test client stays shut down after the disconnect, so read what the element records.
      const record = vi.spyOn(exports.client, "record");
      const element = renderStoreContext(deferredAdapter().adapter);
      await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
      setVisibility("hidden");
      setVisibility("visible");

      element.remove();
      document.body.append(element);
      await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
      setVisibility("hidden");

      expect(record.mock.calls.map(([{ name }]) => name)).toEqual([
        availability,
        error,
        availability,
        error,
      ]);
    });

    it("counts an invalid configuration when telemetry changes but stays on", async () => {
      const exports = captureExports();
      const element = renderStoreContext(deferredAdapter().adapter);
      element.cartId = "existing-cart-reference";
      await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));

      element.configure({ telemetry: true });
      await nextTask();
      setVisibility("hidden");
      await nextTask();

      expect(element.getAttribute("telemetry")).toBe("true");
      expect(exports.sent(error)).toEqual([
        expect.objectContaining({
          attributes: expect.objectContaining({
            code: "configuration_invalid",
            input: "credentials",
          }),
          count: "1",
        }),
      ]);
      expect(exports.sent(availability)).toEqual([
        expect.objectContaining({
          attributes: expect.objectContaining({ state: "unavailable", reason: "setup_error" }),
        }),
      ]);
    });

    it("counts nothing while telemetry is off, and nothing it held before then", async () => {
      const exports = captureExports();
      // The test client stays shut down once telemetry turns off, so read what the element records.
      const record = vi.spyOn(exports.client, "record");
      const element = renderStoreContext(deferredAdapter().adapter);
      await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));

      element.telemetry = false;
      element.telemetry = true;
      setVisibility("hidden");
      element.remove();
      await nextTask();

      expect(record).not.toHaveBeenCalled();
    });
  });

  it("flushes once when the page becomes hidden after the element reconnects", () => {
    const exports = captureExports();
    const flush = vi.spyOn(exports.client, "flush");
    const element = mountProduct(deferredAdapter().adapter);

    element.connectedCallback();
    setVisibility("hidden");

    expect(flush).toHaveBeenCalledOnce();
    expect(flush).toHaveBeenCalledWith({ keepalive: true });
  });

  it("removes its visibilitychange and pagehide listeners when the element disconnects", () => {
    captureExports();
    const onDocument = vi.spyOn(document, "addEventListener");
    const onWindow = vi.spyOn(window, "addEventListener");
    const element = mountProduct(deferredAdapter().adapter);
    const signals = [
      ...onDocument.mock.calls.filter(([type]) => type === "visibilitychange"),
      ...onWindow.mock.calls.filter(([type]) => type === "pagehide"),
    ].map(([, , options]) => (options as AddEventListenerOptions | undefined)?.signal);

    expect(signals).toHaveLength(2);
    expect(signals.map((signal) => signal?.aborted)).toEqual([false, false]);

    element.remove();

    expect(signals.map((signal) => signal?.aborted)).toEqual([true, true]);
  });
});
