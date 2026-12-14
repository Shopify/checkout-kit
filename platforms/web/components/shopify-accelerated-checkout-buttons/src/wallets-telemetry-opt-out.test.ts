import {
  createCheckoutKitTelemetryForTesting,
  type CheckoutKitTelemetry,
  type TelemetryProduct,
} from "@shopify/checkout-kit-telemetry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
const ready: WalletAdapterOutcome = { status: "ready", wallets: ["apple_pay"] };
const setupError: WalletAdapterOutcome = {
  status: "unavailable",
  reason: "setup_error",
  error: { code: "wallet_provider_unavailable" },
};

type Deferred<T> = { promise: Promise<T>; resolve(value: T): void };

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function createAdapter(...outcomes: Array<WalletAdapterOutcome | Deferred<WalletAdapterOutcome>>) {
  let index = 0;
  return {
    start: vi.fn(async (_request: WalletAdapterRequest) => {
      const outcome = outcomes[index++]!;
      return "promise" in outcome ? outcome.promise : outcome;
    }),
    stop: vi.fn(),
  } satisfies WalletAdapter;
}

// An adapter whose setup reports a bootstrap and a setup error, so every report path records.
function createReportingAdapter() {
  return {
    start: vi.fn(async (request: WalletAdapterRequest) => {
      request.reportBootstrap?.({ result: "failure", milliseconds: 12 });
      request.reportSetupError?.({ code: "bootstrap_transport_failed" });
      return setupError;
    }),
    stop: vi.fn(),
  } satisfies WalletAdapter;
}

function configureProduct(
  element: ShopifyAcceleratedCheckoutButtons,
  variantId = "gid://shopify/ProductVariant/1",
): void {
  element.configure({
    storeDomain: "example.myshopify.com",
    storefrontAccessToken: "test-storefront-token",
    country: "CA",
    language: "EN",
    variantId,
    onCartRequest,
  });
}

function mountButtons(
  adapter: WalletAdapter,
  prepare: (element: ShopifyAcceleratedCheckoutButtons) => void = () => {},
): ShopifyAcceleratedCheckoutButtons {
  setWalletAdapterFactoryForTesting(() => adapter);
  const element = document.createElement(tagName);
  prepare(element);
  configureProduct(element);
  document.body.append(element);
  return element;
}

async function settled(element: ShopifyAcceleratedCheckoutButtons): Promise<void> {
  await vi.waitFor(() => expect(element.availability.state).not.toBe("loading"));
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

interface OtlpDataPoint {
  attributes: Array<{ key: string; value: { stringValue?: string } }>;
  asInt?: string;
  count?: string;
}

interface OtlpRequest {
  resourceMetrics: Array<{
    scopeMetrics: Array<{
      metrics: Array<{
        name: string;
        sum?: { dataPoints: OtlpDataPoint[] };
        histogram?: { dataPoints: OtlpDataPoint[] };
      }>;
    }>;
  }>;
}

// Clients built like production ones, whose OTLP requests go to a fake `fetch`.
function exportTelemetry() {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true }));
  const clients: CheckoutKitTelemetry[] = [];
  const createTelemetry = vi.fn((product?: TelemetryProduct) => {
    const client = createCheckoutKitTelemetryForTesting({
      sdkVersion: "test",
      exportIntervalMs: 0,
      fetch,
      ...(product ? { product } : {}),
    });
    vi.spyOn(client, "start");
    clients.push(client);
    return client;
  });
  overrideTelemetryFactoryForTesting(createTelemetry);

  // Every exported data point, as its metric name, `mode` label and count.
  const exported = () =>
    fetch.mock.calls.flatMap(([, init]) =>
      (JSON.parse(String(init.body)) as OtlpRequest).resourceMetrics
        .flatMap(({ scopeMetrics }) => scopeMetrics)
        .flatMap(({ metrics }) => metrics)
        .flatMap(({ name, sum, histogram }) =>
          [...(sum?.dataPoints ?? []), ...(histogram?.dataPoints ?? [])].map(
            ({ attributes, asInt, count }) => ({
              name,
              mode: attributes.find(({ key }) => key === "mode")?.value.stringValue,
              count: asInt ?? count,
            }),
          ),
        ),
    );
  return { fetch, clients, createTelemetry, exported };
}

const hidePage = () => window.dispatchEvent(new Event("pagehide"));

// The three ways a merchant sets telemetry.
const setTelemetry = [
  [
    "the attribute",
    (element: ShopifyAcceleratedCheckoutButtons, value: boolean) =>
      element.setAttribute("telemetry", String(value)),
  ],
  [
    "the property",
    (element: ShopifyAcceleratedCheckoutButtons, value: boolean) => (element.telemetry = value),
  ],
  [
    "configure()",
    (element: ShopifyAcceleratedCheckoutButtons, value: boolean) =>
      element.configure({ telemetry: value }),
  ],
] as const;

describe("accelerated checkout telemetry opt-out", () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  afterEach(() => {
    setWalletAdapterFactoryForTesting();
    installTestTelemetryFactory();
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  describe("telemetry property", () => {
    function createElement(): ShopifyAcceleratedCheckoutButtons {
      return document.createElement(tagName);
    }

    it("defaults to true", () => {
      expect(createElement().telemetry).toBe(true);
    });

    it("reflects false between the property and attribute", () => {
      const element = createElement();

      element.telemetry = false;

      expect(element.getAttribute("telemetry")).toBe("false");
      expect(element.telemetry).toBe(false);
    });

    it.each([undefined, null])("resets to the enabled default when assigned %s", (value) => {
      const element = createElement();
      element.setAttribute("telemetry", "false");

      element.telemetry = value;

      expect(element.hasAttribute("telemetry")).toBe(false);
      expect(element.telemetry).toBe(true);
    });

    it("normalizes untyped property values to canonical attribute strings", () => {
      const element = createElement();

      // React sets the property, so JSX telemetry="false" arrives as a string.
      element.telemetry = "false" as unknown as boolean;
      expect(element.getAttribute("telemetry")).toBe("false");
      expect(element.telemetry).toBe(false);

      element.telemetry = "yes" as unknown as boolean;
      expect(element.getAttribute("telemetry")).toBe("true");
      expect(element.telemetry).toBe(true);

      element.telemetry = 0 as unknown as boolean;
      expect(element.getAttribute("telemetry")).toBe("false");
      expect(element.telemetry).toBe(false);
    });

    it.each([
      ["FALSE", false],
      ["False", false],
      ["", true],
      ["no", true],
      ["0", true],
    ])("reads the attribute %j as %s", (value, expected) => {
      const element = createElement();

      element.setAttribute("telemetry", value);

      expect(element.telemetry).toBe(expected);
    });

    it("is set, kept and cleared through configure()", () => {
      const element = createElement();

      element.configure({ telemetry: false });
      expect(element.getAttribute("telemetry")).toBe("false");
      expect(element.telemetry).toBe(false);

      element.configure({ layout: "vertical" });
      expect(element.telemetry).toBe(false);

      element.configure({ telemetry: true });
      expect(element.getAttribute("telemetry")).toBe("true");

      element.configure({ telemetry: false });
      element.configure({ telemetry: null });
      expect(element.hasAttribute("telemetry")).toBe(false);
      expect(element.telemetry).toBe(true);
    });

    it("upgrades a property set before the element is defined", () => {
      const { createTelemetry } = exportTelemetry();
      const element = createElement();
      Object.defineProperty(element, "telemetry", {
        configurable: true,
        value: false,
        writable: true,
      });

      document.body.append(element);

      expect(Object.hasOwn(element, "telemetry")).toBe(false);
      expect(element.getAttribute("telemetry")).toBe("false");
      expect(createTelemetry).not.toHaveBeenCalled();
    });
  });

  it.each(setTelemetry)(
    "creates no client and exports nothing when %s is false, including pagehide and reconnect",
    async (_, set) => {
      const { fetch, createTelemetry } = exportTelemetry();
      const adapter = createReportingAdapter();
      const element = mountButtons(adapter, (next) => set(next, false));

      await settled(element);
      hidePage();
      element.remove();
      document.body.append(element);
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(2));
      await settled(element);
      hidePage();
      element.remove();
      await nextTask();

      expect(createTelemetry).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("exports the same setup when telemetry is on", async () => {
    const { exported } = exportTelemetry();
    const element = mountButtons(createReportingAdapter());

    await settled(element);
    hidePage();
    await nextTask();

    const names = exported().map(({ name }) => name);
    expect(names).toHaveLength(5);
    expect(new Set(names)).toEqual(
      new Set([
        "checkout_kit_wallets_availability",
        "checkout_kit_wallets_bootstrap_duration_ms",
        "checkout_kit_wallets_error",
        "checkout_kit_wallets_setup_duration_ms",
        "checkout_kit_wallets_setup_error",
      ]),
    );
  });

  it.each(setTelemetry)(
    "discards pending measurements and exports nothing more when %s turns it off mid-setup",
    async (_, set) => {
      const { fetch, clients, createTelemetry } = exportTelemetry();
      const outcome = deferred<WalletAdapterOutcome>();
      const adapter = createAdapter(outcome);
      const element = mountButtons(adapter);
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
      const [request] = adapter.start.mock.calls[0]!;
      request.reportBootstrap!({ result: "success", milliseconds: 5 });
      const shutdown = vi.spyOn(clients[0]!, "shutdown");

      set(element, false);
      request.reportSetupError!({ code: "runtime_import_failed" });
      outcome.resolve(ready);
      await settled(element);
      hidePage();
      element.remove();
      await nextTask();

      expect(shutdown).toHaveBeenCalledExactlyOnceWith({ discardPending: true });
      expect(createTelemetry).toHaveBeenCalledOnce();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each(setTelemetry)("keeps the running setup when %s changes telemetry", async (_, set) => {
    exportTelemetry();
    const outcome = deferred<WalletAdapterOutcome>();
    const adapter = createAdapter(outcome);
    const element = mountButtons(adapter);
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

    set(element, false);
    await nextTask();
    set(element, true);
    outcome.resolve(ready);
    await settled(element);

    expect(adapter.start).toHaveBeenCalledOnce();
    expect(adapter.stop).not.toHaveBeenCalled();
    expect(element.availability).toEqual({ state: "ready", wallets: ["apple_pay"], failed: [] });
  });

  it("discards pending measurements when turned off and starts fresh when turned back on", async () => {
    const { fetch, clients, createTelemetry, exported } = exportTelemetry();
    const adapter = createAdapter(ready, ready);
    const element = mountButtons(adapter);
    await settled(element);

    element.setAttribute("telemetry", "false");
    hidePage();
    await nextTask();
    expect(fetch).not.toHaveBeenCalled();

    element.removeAttribute("telemetry");
    expect(createTelemetry).toHaveBeenCalledTimes(2);
    expect(clients[1]!.start).toHaveBeenCalledOnce();
    hidePage();
    await nextTask();
    expect(fetch).not.toHaveBeenCalled();

    configureProduct(element, "gid://shopify/ProductVariant/2");
    await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(2));
    await settled(element);
    hidePage();
    await nextTask();

    expect(exported()).toHaveLength(2);
    expect(exported()).toEqual(
      expect.arrayContaining([
        { name: "checkout_kit_wallets_availability", mode: "buy_now", count: "1" },
        { name: "checkout_kit_wallets_setup_duration_ms", mode: "buy_now", count: "1" },
      ]),
    );
  });

  it.each([
    ["turns off and on again", true],
    ["starts off and turns on", false],
  ])(
    "counts a running setup's outcome, without its duration, when telemetry %s before it settles",
    async (_, startsOn) => {
      const { exported } = exportTelemetry();
      const outcome = deferred<WalletAdapterOutcome>();
      const adapter = createAdapter(outcome);
      const element = mountButtons(adapter, (next) => {
        next.telemetry = startsOn;
      });
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

      if (startsOn) element.telemetry = false;
      element.telemetry = true;
      outcome.resolve(ready);
      await settled(element);
      hidePage();
      await nextTask();

      expect(exported()).toEqual([
        { name: "checkout_kit_wallets_availability", mode: "buy_now", count: "1" },
      ]);
    },
  );

  it.each([
    ["turns off and on again", true],
    ["starts off and turns on", false],
  ])(
    "doesn't count a running setup as unsettled when telemetry %s before the page hides",
    async (_, startsOn) => {
      const { exported } = exportTelemetry();
      const adapter = createAdapter(deferred<WalletAdapterOutcome>());
      const element = mountButtons(adapter, (next) => {
        next.telemetry = startsOn;
      });
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

      if (startsOn) element.telemetry = false;
      element.telemetry = true;
      hidePage();
      await nextTask();

      expect(exported()).toEqual([]);
    },
  );

  it("creates a client on connect, not before, when turned back on while disconnected", () => {
    const { clients, createTelemetry } = exportTelemetry();
    const element = document.createElement(tagName);

    element.telemetry = false;
    element.telemetry = true;
    expect(createTelemetry).not.toHaveBeenCalled();

    document.body.append(element);
    expect(createTelemetry).toHaveBeenCalledOnce();
    expect(clients).toHaveLength(1);
  });

  describe("after a disconnect whose shutdown is pending", () => {
    // Holds the next export open, then fails it: a failed export gives its measurements back to
    // the client, and the pending shutdown sends them again unless the client was discarded.
    function holdNextExport(fetch: ReturnType<typeof exportTelemetry>["fetch"]): () => void {
      const response = deferred<{ ok: boolean }>();
      fetch.mockImplementationOnce(() => response.promise);
      return () => response.resolve({ ok: false });
    }

    it.each(setTelemetry)(
      "discards the removed element's client when %s turns telemetry off",
      async (_, set) => {
        const { fetch, exported } = exportTelemetry();
        const adapter = createAdapter(deferred<WalletAdapterOutcome>());
        const element = mountButtons(adapter);
        await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
        const failExport = holdNextExport(fetch);

        element.remove();
        set(element, false);
        failExport();
        await nextTask();

        expect(fetch).toHaveBeenCalledOnce();
        expect(exported()).toEqual([
          { name: "checkout_kit_wallets_setup_unsettled", mode: "buy_now", count: "1" },
        ]);
      },
    );

    it.each(setTelemetry)(
      "discards it with the reconnected element's client when %s turns telemetry off",
      async (_, set) => {
        const { fetch, clients } = exportTelemetry();
        const adapter = createAdapter(
          deferred<WalletAdapterOutcome>(),
          deferred<WalletAdapterOutcome>(),
        );
        const element = mountButtons(adapter);
        await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
        const failExport = holdNextExport(fetch);

        element.remove();
        document.body.append(element);
        await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(2));
        set(element, false);
        failExport();
        hidePage();
        element.remove();
        await nextTask();

        expect(clients).toHaveLength(2);
        expect(fetch).toHaveBeenCalledOnce();
      },
    );

    it("discards only the current client once that shutdown has settled", async () => {
      const { fetch, clients } = exportTelemetry();
      const adapter = createAdapter(ready, ready);
      const element = mountButtons(adapter);
      await settled(element);
      const firstShutdown = vi.spyOn(clients[0]!, "shutdown");
      element.remove();
      await nextTask();
      expect(fetch).toHaveBeenCalledOnce();

      document.body.append(element);
      const secondShutdown = vi.spyOn(clients[1]!, "shutdown");
      element.telemetry = false;
      await nextTask();

      expect(firstShutdown).toHaveBeenCalledExactlyOnceWith({ keepalive: true });
      expect(secondShutdown).toHaveBeenCalledExactlyOnceWith({ discardPending: true });
      expect(fetch).toHaveBeenCalledOnce();
    });
  });
});
