import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";

import { createCheckoutKitTelemetryForTesting } from "@shopify/checkout-kit-telemetry";
import { overrideTelemetryFactoryForTesting } from "./telemetry";
import * as walletsTelemetry from "./wallets-metrics";
import type {
  TelemetryWalletsErrorCode,
  TelemetryWalletsErrorInput,
  TelemetryWalletsSetupErrorCode,
} from "./wallets-metrics";
import {
  captureTelemetryExports,
  createTestTelemetry,
  installTestTelemetryFactory,
  mockTelemetry,
} from "../test/telemetry.test-helpers";
import {
  type WalletAdapter,
  type WalletAdapterError,
  type WalletAdapterOutcome,
  type WalletAdapterRequest,
} from "./wallets-adapter";
import { setWalletAdapterFactoryForTesting } from "./wallets-adapter.test-helpers";
import "./register";
import type { ShopifyAcceleratedCheckoutButtons } from "./index";
import type {
  AcceleratedCheckoutCartRequestHandler,
  AcceleratedCheckoutErrorCode,
} from "./shopify-accelerated-checkout-buttons.types";
import type { WalletBootstrapFailureCode } from "./wallets-bootstrap-client";
import * as walletsConfiguration from "./wallets-configuration";
import type { WalletConfigurationInputGroup } from "./wallets-configuration";
import type { PortableWalletsAdapterFailureCode } from "./wallets-portable-adapter";
import type { PortableWalletsRuntimeFailureCode } from "./wallets-runtime-loader";
import { TEST_BUYER_CONSENT } from "../test/fixtures/buyer-consent";
import { listenToWallets } from "./wallets-events.test-helpers";

const createWalletsTelemetry = walletsTelemetry.createWalletsTelemetry;

const tagName = "shopify-accelerated-checkout-buttons";
const onCartRequest: AcceleratedCheckoutCartRequestHandler = vi
  .fn()
  .mockResolvedValue({ cartId: "created-cart-reference" });

function createAdapter(outcome: WalletAdapterOutcome) {
  return {
    start: vi.fn(async (_request: WalletAdapterRequest) => outcome),
    stop: vi.fn(),
  } satisfies WalletAdapter;
}

function renderButtons(attributes: Record<string, string> = {}): ShopifyAcceleratedCheckoutButtons {
  const element = document.createElement(tagName);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  return element;
}

const ready: WalletAdapterOutcome = { status: "ready", wallets: ["apple_pay"] };
// With the consent copy the real bootstrap always sends.
const readyWithConsent: WalletAdapterOutcome = { ...ready, buyerConsent: TEST_BUYER_CONSENT };
const buyNow = { surface: "headless", mode: "buy_now" } as const;

type Deferred<T> = {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(reason?: unknown): void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((next, fail) => {
    resolve = next;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function createDeferredAdapter(...outcomes: Array<Deferred<WalletAdapterOutcome>>) {
  let index = 0;
  return {
    start: vi.fn((_request: WalletAdapterRequest) => outcomes[index++]!.promise),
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

function configureCart(element: ShopifyAcceleratedCheckoutButtons): void {
  element.configure({
    storeDomain: "example.myshopify.com",
    storefrontAccessToken: "test-storefront-token",
    country: "CA",
    language: "EN",
    cartId: "existing-cart-reference",
  });
}

function mountButtons(
  adapter: WalletAdapter,
  configure: (element: ShopifyAcceleratedCheckoutButtons) => void = configureProduct,
): ShopifyAcceleratedCheckoutButtons {
  setWalletAdapterFactoryForTesting(() => adapter);
  const element = document.createElement(tagName);
  configure(element);
  document.body.append(element);
  return element;
}

async function settled(element: ShopifyAcceleratedCheckoutButtons): Promise<void> {
  await vi.waitFor(() => expect(element.availability.state).not.toBe("loading"));
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// An invalid configuration is counted once it lasts until the page hides.
function hidePage(): void {
  window.dispatchEvent(new Event("pagehide"));
}

type Report = Record<string, string | number>;

// Groups the metrics the element records by report, so each test can assert one report's labels.
function spyOnReports(client = mockTelemetry()) {
  const telemetry = createWalletsTelemetry(client);
  vi.spyOn(walletsTelemetry, "createWalletsTelemetry").mockReturnValue(telemetry);
  const reports = {
    availability: vi.fn<(report: Report) => void>(),
    setupDuration: vi.fn<(report: Report & { milliseconds: number }) => void>(),
    error: vi.fn<(report: Report) => void>(),
    bootstrapDuration: vi.fn<(report: Report & { milliseconds: number }) => void>(),
    setupError: vi.fn<(report: Report) => void>(),
    getCart: vi.fn<(report: Report) => void>(),
  };
  vi.spyOn(telemetry, "recordWalletsAvailability").mockImplementation((metric) =>
    reports.availability({ ...metric }),
  );
  vi.spyOn(telemetry, "recordWalletsSetupDuration").mockImplementation((metric) =>
    reports.setupDuration({ ...metric }),
  );
  vi.spyOn(telemetry, "recordWalletsError").mockImplementation((metric) =>
    reports.error({ ...metric }),
  );
  vi.spyOn(telemetry, "recordWalletsBootstrapDuration").mockImplementation((metric) =>
    reports.bootstrapDuration({ ...metric }),
  );
  vi.spyOn(telemetry, "recordWalletsSetupError").mockImplementation((metric) =>
    reports.setupError({ ...metric }),
  );
  vi.spyOn(telemetry, "recordWalletsGetCartResult").mockImplementation((metric) =>
    reports.getCart({ ...metric }),
  );
  return reports;
}

function watchRenders(element: ShopifyAcceleratedCheckoutButtons): unknown[] {
  const renders: unknown[] = [];
  element.addEventListener("render", (event) => renders.push(event.detail.availability));
  return renders;
}

// A real client with a fake transport, so a test reads the OTLP request the element exports.
function exportTelemetry() {
  const fetch = vi
    .fn<(url: string, init: RequestInit) => Promise<{ ok: boolean }>>()
    .mockResolvedValue({ ok: true });
  const client = createCheckoutKitTelemetryForTesting({
    sdkVersion: "test",
    product: "accelerated_checkouts",
    fetch,
    now: () => BigInt(1),
  });
  const createClient = vi.fn(() => client);
  overrideTelemetryFactoryForTesting(createClient);
  const telemetry = createWalletsTelemetry(client);
  vi.spyOn(walletsTelemetry, "createWalletsTelemetry").mockReturnValue(telemetry);

  async function exportedExceptions(): Promise<Array<Record<string, string>>> {
    await client.flush();
    return fetch.mock.calls.flatMap(([, init]) => {
      const body = JSON.parse(String(init.body)) as {
        resourceMetrics: Array<{ scopeMetrics: Array<{ metrics: ExportedMetric[] }> }>;
      };
      return body.resourceMetrics[0]!.scopeMetrics[0]!.metrics.filter(
        (metric) => metric.name === "checkout_kit_exception",
      ).flatMap((metric) =>
        metric.sum.dataPoints.map((point) => ({
          ...Object.fromEntries(
            point.attributes.map(({ key, value }) => [key, value.stringValue ?? ""]),
          ),
          count: point.asInt,
        })),
      );
    });
  }

  return { telemetry, exportedExceptions, createClient };
}

function failWith(error: Error): () => never {
  return () => {
    throw error;
  };
}

interface ExportedMetric {
  name: string;
  sum: {
    dataPoints: Array<{
      asInt: string;
      attributes: Array<{ key: string; value: { stringValue?: string } }>;
    }>;
  };
}

describe("accelerated checkout telemetry", () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  afterEach(() => {
    setWalletAdapterFactoryForTesting();
    installTestTelemetryFactory();
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("keeps the public error codes in step with the telemetry error codes", () => {
    // `consent_unavailable` is telemetry only: the fail-safe publishes `no_wallet` or disables.
    expectTypeOf<AcceleratedCheckoutErrorCode>().toEqualTypeOf<
      Exclude<TelemetryWalletsErrorCode, "consent_unavailable">
    >();
  });

  it("keeps the configuration input groups in step with the telemetry input groups", () => {
    expectTypeOf<WalletConfigurationInputGroup>().toEqualTypeOf<
      Exclude<TelemetryWalletsErrorInput, "none">
    >();
  });

  it("keeps the setup failure codes in step with the telemetry setup error codes", () => {
    expectTypeOf<
      | WalletBootstrapFailureCode
      | PortableWalletsRuntimeFailureCode
      | PortableWalletsAdapterFailureCode
    >().toEqualTypeOf<Exclude<TelemetryWalletsSetupErrorCode, "unknown">>();
  });

  describe("lifecycle", () => {
    it("starts an accelerated_checkouts telemetry client when connected", () => {
      const products: Array<string | undefined> = [];
      const client = createTestTelemetry();
      const startSpy = vi.spyOn(client, "start");
      overrideTelemetryFactoryForTesting((product) => {
        products.push(product);
        return client;
      });

      renderButtons();

      expect(products).toEqual(["accelerated_checkouts"]);
      expect(startSpy).toHaveBeenCalledOnce();
    });

    it("uses a separate telemetry client for each connected element", () => {
      const clients = new Set();
      overrideTelemetryFactoryForTesting(() => {
        const client = createTestTelemetry();
        clients.add(client);
        return client;
      });

      renderButtons();
      renderButtons();

      expect(clients.size).toBe(2);
    });

    it("starts a new telemetry client when reconnected after removal", () => {
      const clients: Array<ReturnType<typeof createTestTelemetry>> = [];
      overrideTelemetryFactoryForTesting(() => {
        const client = createTestTelemetry();
        vi.spyOn(client, "start");
        vi.spyOn(client, "shutdown").mockResolvedValue(true);
        clients.push(client);
        return client;
      });

      const element = renderButtons();
      element.remove();
      expect(clients[0]!.shutdown).toHaveBeenCalledOnce();
      expect(clients[0]!.shutdown).toHaveBeenCalledWith({ keepalive: true });
      document.body.append(element);

      expect(clients).toHaveLength(2);
      expect(clients[1]!.start).toHaveBeenCalledOnce();
    });

    it("flushes and shuts down telemetry when disconnected", () => {
      const shutdownSpy = vi.spyOn(mockTelemetry(), "shutdown").mockResolvedValue(true);
      const element = renderButtons();

      element.remove();

      expect(shutdownSpy).toHaveBeenCalledWith({ keepalive: true });
    });

    it("flushes the existing telemetry client on pagehide", () => {
      const flushSpy = vi.spyOn(mockTelemetry(), "flush").mockResolvedValue(true);
      renderButtons();

      window.dispatchEvent(new Event("pagehide"));

      expect(flushSpy).toHaveBeenCalledWith({ keepalive: true });
    });

    it("replaces the pagehide listener on reconnect and aborts it on disconnect", () => {
      const addEventListener = vi.spyOn(window, "addEventListener");
      const element = renderButtons();
      const firstOptions = addEventListener.mock.calls.find(
        ([type]) => type === "pagehide",
      )?.[2] as AddEventListenerOptions;

      element.connectedCallback();
      const pageHideListenerOptions = addEventListener.mock.calls.filter(
        ([type]) => type === "pagehide",
      );
      const secondOptions = pageHideListenerOptions[1]?.[2] as AddEventListenerOptions;

      expect(firstOptions.signal?.aborted).toBe(true);
      expect(secondOptions.signal?.aborted).toBe(false);

      element.disconnectedCallback();

      expect(secondOptions.signal?.aborted).toBe(true);
    });
  });

  describe("reports", () => {
    it.each(["ready", "setup_error", "invalid configuration"] as const)(
      "records on the shutdown client when a merchant listener removes the element for %s",
      async (outcome) => {
        const client = createTestTelemetry();
        const recorder = createWalletsTelemetry(client);
        vi.spyOn(walletsTelemetry, "createWalletsTelemetry").mockReturnValue(recorder);
        const recorded: string[] = [];
        vi.spyOn(recorder, "recordWalletsAvailability").mockImplementation(() => {
          recorded.push("checkout_kit_wallets_availability");
        });
        vi.spyOn(recorder, "recordWalletsSetupDuration").mockImplementation(() => {
          recorded.push("checkout_kit_wallets_setup_duration_ms");
        });
        vi.spyOn(recorder, "recordWalletsError").mockImplementation(() => {
          recorded.push("checkout_kit_wallets_error");
        });
        let recordedAtShutdown: string[] = [];
        const shutdown = vi.spyOn(client, "shutdown").mockImplementation(async () => {
          recordedAtShutdown = [...recorded];
          return true;
        });
        const createTelemetry = vi.fn(() => client);
        overrideTelemetryFactoryForTesting(createTelemetry);
        setWalletAdapterFactoryForTesting(() =>
          createAdapter(
            outcome === "setup_error"
              ? {
                  status: "unavailable",
                  reason: "setup_error",
                  error: { code: "sdk_error" },
                }
              : ready,
          ),
        );
        const element = document.createElement(tagName);
        configureProduct(element);
        if (outcome === "invalid configuration") element.setAttribute("layout", "diagonal");
        const remove = vi.fn(() => element.remove());
        listenToWallets(element, outcome === "ready" ? { render: remove } : { error: remove });
        document.body.append(element);

        await vi.waitFor(() => expect(shutdown).toHaveBeenCalledOnce());

        expect(remove).toHaveBeenCalledOnce();
        expect(element.isConnected).toBe(false);
        expect(shutdown).toHaveBeenCalledWith({ keepalive: true });
        const expected = ["checkout_kit_wallets_availability"];
        if (outcome !== "invalid configuration")
          expected.push("checkout_kit_wallets_setup_duration_ms");
        if (outcome !== "ready") expected.push("checkout_kit_wallets_error");
        expect(recordedAtShutdown).toEqual(expected);
        expect(recorded).toEqual(expected);
        expect(createTelemetry).toHaveBeenCalledOnce();
      },
    );

    it("records nothing when wallet-count asks for no wallets", async () => {
      const reports = spyOnReports();
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const adapter = createAdapter(ready);
      const element = mountButtons(adapter, (buttons) => {
        configureProduct(buttons);
        buttons.walletCount = 0;
      });
      await settled(element);
      hidePage();

      expect(element.availability).toEqual({ state: "unavailable", reason: "no_wallet" });
      expect(adapter.start).not.toHaveBeenCalled();
      for (const report of Object.values(reports)) expect(report).not.toHaveBeenCalled();
    });

    it("records availability and setup duration once when the buttons are ready", async () => {
      const reports = spyOnReports();
      const element = mountButtons(createAdapter(ready));

      await settled(element);

      expect(reports.availability).toHaveBeenCalledOnce();
      expect(reports.availability).toHaveBeenCalledWith({
        ...buyNow,
        state: "ready",
        reason: "none",
      });
      expect(reports.setupDuration).toHaveBeenCalledOnce();
      expect(reports.setupDuration).toHaveBeenCalledWith({
        ...buyNow,
        state: "ready",
        reason: "none",
        milliseconds: expect.any(Number),
      });
      expect(reports.error).not.toHaveBeenCalled();
    });

    it("times setup from start until the buttons settle", async () => {
      const now = vi.spyOn(performance, "now").mockReturnValue(1000);
      const reports = spyOnReports();
      const outcome = deferred<WalletAdapterOutcome>();
      const adapter = createDeferredAdapter(outcome);
      const element = mountButtons(adapter);
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

      now.mockReturnValue(1250);
      outcome.resolve(ready);
      await settled(element);

      const [{ milliseconds }] = reports.setupDuration.mock.calls[0]!;
      expect(milliseconds).toBe(250);
    });

    it("labels cart mode and partial availability", async () => {
      const reports = spyOnReports();
      const element = mountButtons(
        createAdapter({ status: "ready", wallets: ["apple_pay"], failed: ["paypal"] }),
        configureCart,
      );

      await settled(element);

      expect(reports.availability).toHaveBeenCalledWith({
        surface: "headless",
        mode: "cart",
        state: "partial",
        reason: "none",
      });
    });

    it("records no eligible wallet as an outcome, not an error", async () => {
      const reports = spyOnReports();
      const element = mountButtons(createAdapter({ status: "unavailable", reason: "no_wallet" }));

      await settled(element);

      expect(reports.availability).toHaveBeenCalledWith({
        ...buyNow,
        state: "unavailable",
        reason: "no_wallet",
      });
      expect(reports.setupDuration).toHaveBeenCalledOnce();
      expect(reports.error).not.toHaveBeenCalled();
    });

    it("records a setup error once, without its message or a wallet", async () => {
      const reports = spyOnReports();
      const element = mountButtons(
        createAdapter({
          status: "unavailable",
          reason: "setup_error",
          error: {
            code: "wallet_provider_unavailable",
            message: "Buyer-facing text",
            wallet: "paypal",
          },
        }),
      );

      await settled(element);

      expect(reports.error).toHaveBeenCalledOnce();
      expect(reports.error).toHaveBeenCalledWith({
        ...buyNow,
        code: "wallet_provider_unavailable",
        phase: "initialization",
        wallet: "paypal",
      });
      expect(reports.availability).toHaveBeenCalledWith({
        ...buyNow,
        state: "unavailable",
        reason: "setup_error",
      });
      expect(reports.setupDuration).toHaveBeenCalledOnce();
    });

    it("records a setup that throws as sdk_error", async () => {
      const reports = spyOnReports();
      const adapter = createAdapter(ready);
      adapter.start.mockRejectedValueOnce(new Error("setup failed"));
      const element = mountButtons(adapter);

      await settled(element);

      expect(reports.error).toHaveBeenCalledWith({
        ...buyNow,
        code: "sdk_error",
        phase: "initialization",
      });
      expect(reports.availability).toHaveBeenCalledWith({
        ...buyNow,
        state: "unavailable",
        reason: "setup_error",
      });
      expect(reports.setupDuration).toHaveBeenCalledOnce();
    });

    it("records an invalid configuration once when the page hides, with an unknown mode and no setup duration", async () => {
      const reports = spyOnReports();
      const adapter = createAdapter(ready);
      const element = mountButtons(adapter, (buttons) => {
        configureProduct(buttons);
        buttons.setAttribute("layout", "diagonal");
      });
      await settled(element);

      element.setAttribute("country", "US");
      await nextTask();
      expect(reports.availability).not.toHaveBeenCalled();
      expect(reports.error).not.toHaveBeenCalled();
      hidePage();

      const unknown = { surface: "headless", mode: "unknown" } as const;
      expect(reports.availability).toHaveBeenCalledOnce();
      expect(reports.availability).toHaveBeenCalledWith({
        ...unknown,
        state: "unavailable",
        reason: "setup_error",
      });
      expect(reports.error).toHaveBeenCalledOnce();
      expect(reports.error).toHaveBeenCalledWith({
        ...unknown,
        code: "configuration_invalid",
        phase: "initialization",
        input: "presentation",
      });
      expect(reports.setupDuration).not.toHaveBeenCalled();
      expect(adapter.start).not.toHaveBeenCalled();
    });

    it.each([
      [
        "cart",
        "configuration_invalid",
        (buttons: ShopifyAcceleratedCheckoutButtons) => {
          buttons.cartId = "existing-cart-reference";
        },
      ],
      [
        "context",
        "configuration_invalid",
        (buttons: ShopifyAcceleratedCheckoutButtons) => {
          buttons.country = null;
        },
      ],
      [
        "credentials",
        "configuration_invalid",
        (buttons: ShopifyAcceleratedCheckoutButtons) => {
          buttons.storefrontAccessToken = null;
        },
      ],
      [
        "presentation",
        "configuration_invalid",
        (buttons: ShopifyAcceleratedCheckoutButtons) => buttons.setAttribute("layout", "diagonal"),
      ],
    ] as const)(
      "exports the %s input group with its configuration error",
      async (input, code, invalidate) => {
        const exports = captureTelemetryExports();
        const adapter = createAdapter(ready);
        const element = mountButtons(adapter, (buttons) => {
          configureProduct(buttons);
          invalidate(buttons);
        });

        await vi.waitFor(() => expect(element.error?.code).toBe(code));
        hidePage();

        expect(await exports.counter("checkout_kit_wallets_error")).toStrictEqual([
          {
            attributes: {
              surface: "headless",
              mode: "unknown",
              product: "accelerated_checkouts",
              platform: "web",
              code,
              phase: "initialization",
              wallet: "none",
              input,
            },
            count: "1",
          },
        ]);
        expect(element.error).toEqual({ code });
        expect(adapter.start).not.toHaveBeenCalled();
      },
    );

    it("labels a spent bootstrap's republished setup error with its mode, without a duration", async () => {
      const reports = spyOnReports();
      const adapter = createAdapter({
        status: "unavailable",
        reason: "setup_error",
        error: { code: "wallet_provider_unavailable" },
      });
      const element = mountButtons(adapter);
      for (const attempt of [1, 2, 3]) {
        await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(attempt));
        await settled(element);
        element.configure({ layout: element.layout === "horizontal" ? "vertical" : "horizontal" });
      }
      await nextTask();
      for (const report of Object.values(reports)) report.mockClear();

      // Reconnecting resets the element to `loading`; the spent setup error is published
      // again without another bootstrap.
      element.remove();
      document.body.append(element);
      await settled(element);

      expect(adapter.start).toHaveBeenCalledTimes(3);
      expect(reports.availability).toHaveBeenCalledOnce();
      expect(reports.availability).toHaveBeenCalledWith({
        ...buyNow,
        state: "unavailable",
        reason: "setup_error",
      });
      expect(reports.error).toHaveBeenCalledWith({
        ...buyNow,
        code: "wallet_provider_unavailable",
        phase: "initialization",
      });
      expect(reports.setupDuration).not.toHaveBeenCalled();
    });

    it("labels an invalid reconfiguration with an unknown mode", async () => {
      const reports = spyOnReports();
      const element = mountButtons(createAdapter(ready), configureCart);
      await settled(element);

      element.setAttribute("layout", "diagonal");
      await vi.waitFor(() => expect(element.availability.state).toBe("unavailable"));
      hidePage();

      expect(reports.availability).toHaveBeenLastCalledWith({
        surface: "headless",
        mode: "unknown",
        state: "unavailable",
        reason: "setup_error",
      });
      expect(reports.setupDuration).toHaveBeenCalledOnce();
    });

    describe("an invalid configuration after a setup error", () => {
      const unknown = { surface: "headless", mode: "unknown" } as const;
      const setupError = { state: "unavailable", reason: "setup_error" } as const;

      it("records only the new error after every wallet fails to render", async () => {
        const reports = spyOnReports();
        const element = mountButtons(
          createAdapter({
            status: "unavailable",
            reason: "setup_error",
            error: { code: "wallet_provider_unavailable" },
          }),
        );
        const renders = watchRenders(element);
        await settled(element);

        element.setAttribute("layout", "diagonal");
        await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
        hidePage();

        expect(reports.availability).toHaveBeenCalledOnce();
        expect(reports.availability).toHaveBeenCalledWith({ ...buyNow, ...setupError });
        expect(reports.error.mock.calls).toEqual([
          [{ ...buyNow, code: "wallet_provider_unavailable", phase: "initialization" }],
          [
            {
              ...unknown,
              code: "configuration_invalid",
              phase: "initialization",
              input: "presentation",
            },
          ],
        ]);
        expect(renders).toEqual([setupError]);
      });

      it("records only the new error after the adapter reports a setup error", async () => {
        const reports = spyOnReports();
        const element = mountButtons({
          start: vi.fn(async (request: WalletAdapterRequest) => {
            request.reportSetupError?.({ code: "runtime_import_failed" });
            return {
              status: "unavailable",
              reason: "setup_error",
              error: { code: "sdk_error" },
            } satisfies WalletAdapterOutcome;
          }),
          stop: vi.fn(),
        });
        const renders = watchRenders(element);
        await settled(element);

        element.setAttribute("layout", "diagonal");
        await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
        hidePage();

        expect(reports.setupError).toHaveBeenCalledOnce();
        expect(reports.setupError).toHaveBeenCalledWith({
          ...buyNow,
          code: "runtime_import_failed",
        });
        expect(reports.availability).toHaveBeenCalledOnce();
        expect(reports.error.mock.calls).toEqual([
          [{ ...buyNow, code: "sdk_error", phase: "initialization" }],
          [
            {
              ...unknown,
              code: "configuration_invalid",
              phase: "initialization",
              input: "presentation",
            },
          ],
        ]);
        expect(renders).toEqual([setupError]);
      });

      it("records only the error that lasts when one invalid code replaces another", async () => {
        const reports = spyOnReports();
        const adapter = createAdapter(ready);
        const element = mountButtons(adapter, (buttons) => {
          configureProduct(buttons);
          buttons.setAttribute("layout", "diagonal");
        });
        const renders = watchRenders(element);
        await settled(element);

        element.cartId = "existing-cart-reference";
        await vi.waitFor(() => expect(element.error?.code).toBe("configuration_invalid"));
        hidePage();

        expect(reports.availability).toHaveBeenCalledOnce();
        expect(reports.error.mock.calls).toEqual([
          [
            {
              ...unknown,
              code: "configuration_invalid",
              phase: "initialization",
              input: "cart",
            },
          ],
        ]);
        expect(renders).toEqual([setupError]);
        expect(adapter.start).not.toHaveBeenCalled();
      });
    });

    it("records nothing for a setup replaced before it settles", async () => {
      const reports = spyOnReports();
      const first = deferred<WalletAdapterOutcome>();
      const second = deferred<WalletAdapterOutcome>();
      const adapter = createDeferredAdapter(first, second);
      const element = mountButtons(adapter);
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

      configureProduct(element, "gid://shopify/ProductVariant/2");
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(2));
      first.resolve(ready);
      await nextTask();

      expect(reports.availability).not.toHaveBeenCalled();
      expect(reports.setupDuration).not.toHaveBeenCalled();

      second.resolve(ready);
      await settled(element);

      expect(reports.availability).toHaveBeenCalledOnce();
      expect(reports.setupDuration).toHaveBeenCalledOnce();
    });

    it("records nothing when the element disconnects before setup settles", async () => {
      const client = createTestTelemetry();
      const reports = spyOnReports(client);
      const createTelemetry = vi.fn(() => client);
      overrideTelemetryFactoryForTesting(createTelemetry);
      const outcome = deferred<WalletAdapterOutcome>();
      const adapter = createDeferredAdapter(outcome);
      const element = mountButtons(adapter);
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

      element.remove();
      const [stale] = adapter.start.mock.calls[0]!;
      stale.reportBootstrap!({ result: "success", milliseconds: 5 });
      stale.reportSetupError!({ code: "runtime_import_failed" });
      outcome.resolve(ready);
      await nextTask();

      expect(reports.availability).not.toHaveBeenCalled();
      expect(reports.setupDuration).not.toHaveBeenCalled();
      expect(reports.bootstrapDuration).not.toHaveBeenCalled();
      expect(reports.setupError).not.toHaveBeenCalled();
      expect(createTelemetry).toHaveBeenCalledOnce();
    });

    it("counts every interaction error with its wallet only in telemetry", async () => {
      const reports = spyOnReports();
      const adapter = createAdapter(ready);
      const element = mountButtons(adapter);
      const publicErrors: unknown[] = [];
      listenToWallets(element, { error: (error) => publicErrors.push(error) });
      const publicEventErrors: unknown[] = [];
      element.addEventListener("error", (event) => {
        publicEventErrors.push(event.detail.error);
      });
      await settled(element);
      const reportError = adapter.start.mock.calls[0]![0].onError!;

      const error = {
        code: "cart_validation_rejected",
        message: "Try again",
        wallet: "apple_pay",
      } as const;
      reportError(error);
      reportError(error);

      expect(reports.error).toHaveBeenCalledTimes(2);
      expect(reports.error).toHaveBeenCalledWith({
        ...buyNow,
        code: "cart_validation_rejected",
        phase: "interaction",
        wallet: "apple_pay",
      });
      // Each failed wallet attempt publishes, even when it repeats the current error.
      expect(publicErrors).toEqual([
        { code: "cart_validation_rejected", message: "Try again" },
        { code: "cart_validation_rejected", message: "Try again" },
      ]);
      expect(publicEventErrors).toEqual(publicErrors);
      expect(element.error).not.toHaveProperty("wallet");
    });

    it("passes public error codes to the typed telemetry client", async () => {
      const reports = spyOnReports();
      const adapter = createAdapter(ready);
      const element = mountButtons(adapter);
      await settled(element);
      const reportError = adapter.start.mock.calls[0]![0].onError!;

      reportError({
        code: "not_a_public_code" as unknown as WalletAdapterError["code"],
      });
      reportError({ code: "sdk_error" });

      expect(reports.error).toHaveBeenNthCalledWith(1, {
        ...buyNow,
        code: "not_a_public_code",
        phase: "interaction",
      });
      expect(reports.error).toHaveBeenNthCalledWith(2, {
        ...buyNow,
        code: "sdk_error",
        phase: "interaction",
      });
    });

    it("records Kit's own cart refresh failure without wallet attribution", async () => {
      const reports = spyOnReports();
      const adapter = {
        ...createAdapter(readyWithConsent),
        cartUpdated: vi.fn(async () => {
          throw new Error("refresh failed");
        }),
      } satisfies WalletAdapter;
      const element = mountButtons(adapter, configureCart);
      await settled(element);

      element.cartUpdated();
      await vi.waitFor(() => expect(reports.error).toHaveBeenCalledOnce());

      expect(reports.error).toHaveBeenCalledWith({
        surface: "headless",
        mode: "cart",
        code: "sdk_error",
        phase: "interaction",
      });
    });

    it("records availability and setup duration before render listeners run", async () => {
      const reports = spyOnReports();
      let metricsRecordedBeforeListener = false;
      const element = mountButtons(createAdapter(ready));
      listenToWallets(element, {
        render: () => {
          // Metrics must be recorded before this listener
          metricsRecordedBeforeListener =
            reports.availability.mock.calls.length === 1 &&
            reports.setupDuration.mock.calls.length === 1;
        },
      });

      await settled(element);
      element.remove();

      expect(metricsRecordedBeforeListener).toBe(true);
      expect(reports.availability).toHaveBeenCalledOnce();
      expect(reports.setupDuration).toHaveBeenCalledOnce();
    });

    it("records availability and setup duration before error listeners run", async () => {
      const reports = spyOnReports();
      let metricsRecordedBeforeListener = false;
      const element = mountButtons(
        createAdapter({
          status: "unavailable",
          reason: "setup_error",
          error: { code: "sdk_error" },
        }),
      );
      listenToWallets(element, {
        error: () => {
          // Metrics must be recorded before this listener
          metricsRecordedBeforeListener =
            reports.availability.mock.calls.length === 1 &&
            reports.setupDuration.mock.calls.length === 1 &&
            reports.error.mock.calls.length === 1;
        },
      });

      await settled(element);
      element.remove();

      expect(metricsRecordedBeforeListener).toBe(true);
      expect(reports.availability).toHaveBeenCalledOnce();
      expect(reports.setupDuration).toHaveBeenCalledOnce();
      expect(reports.error).toHaveBeenCalledOnce();
    });

    it("records the bootstrap and setup error the adapter reports", async () => {
      const reports = spyOnReports();
      const adapter = {
        start: vi.fn(async (request: WalletAdapterRequest): Promise<WalletAdapterOutcome> => {
          request.reportBootstrap?.({ result: "failure", milliseconds: 12 });
          request.reportSetupError?.({ code: "bootstrap_transport_failed" });
          throw new Error("setup failed");
        }),
        stop: vi.fn(),
      } satisfies WalletAdapter;
      const element = mountButtons(adapter);

      await settled(element);

      expect(reports.bootstrapDuration).toHaveBeenCalledExactlyOnceWith({
        ...buyNow,
        result: "failure",
        milliseconds: 12,
      });
      expect(reports.setupError).toHaveBeenCalledExactlyOnceWith({
        ...buyNow,
        code: "bootstrap_transport_failed",
      });
    });

    it("labels adapter reports with the cart mode and forwards codes to the client", async () => {
      const reports = spyOnReports();
      const adapter = {
        start: vi.fn(async (request: WalletAdapterRequest): Promise<WalletAdapterOutcome> => {
          request.reportBootstrap?.({ result: "success", milliseconds: 7 });
          request.reportSetupError?.({ code: "new_private_code" });
          return {
            status: "unavailable",
            reason: "setup_error",
            error: { code: "sdk_error" },
          };
        }),
        stop: vi.fn(),
      } satisfies WalletAdapter;
      const element = mountButtons(adapter, configureCart);

      await settled(element);

      expect(reports.bootstrapDuration).toHaveBeenCalledExactlyOnceWith({
        surface: "headless",
        mode: "cart",
        result: "success",
        milliseconds: 7,
      });
      expect(reports.setupError).toHaveBeenCalledExactlyOnceWith({
        surface: "headless",
        mode: "cart",
        code: "new_private_code",
      });
    });

    it("forwards settled onCartRequest outcomes and wallet names to the client", async () => {
      const reports = spyOnReports();
      const adapter = createAdapter(ready);
      const element = mountButtons(adapter);
      await settled(element);
      const [request] = adapter.start.mock.calls[0]!;

      request.reportGetCart!({ outcome: "invalid_cart_id", wallet: "google_pay" });
      request.reportGetCart!({ outcome: "threw", wallet: "none" });

      expect(reports.getCart.mock.calls).toStrictEqual([
        [{ ...buyNow, outcome: "invalid_cart_id", wallet: "google_pay" }],
        [{ ...buyNow, outcome: "threw", wallet: "none" }],
      ]);
    });

    it("ignores adapter reports from a replaced setup", async () => {
      const reports = spyOnReports();
      const first = deferred<WalletAdapterOutcome>();
      const second = deferred<WalletAdapterOutcome>();
      const adapter = createDeferredAdapter(first, second);
      const element = mountButtons(adapter);
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

      configureProduct(element, "gid://shopify/ProductVariant/2");
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(2));
      const [stale] = adapter.start.mock.calls[0]!;
      stale.reportBootstrap!({ result: "success", milliseconds: 5 });
      stale.reportSetupError!({ code: "runtime_import_failed" });
      stale.reportGetCart!({ outcome: "cart", wallet: "apple_pay" });

      expect(reports.bootstrapDuration).not.toHaveBeenCalled();
      expect(reports.setupError).not.toHaveBeenCalled();
      expect(reports.getCart).not.toHaveBeenCalled();

      const [current] = adapter.start.mock.calls[1]!;
      current.reportBootstrap!({ result: "success", milliseconds: 6 });
      current.reportSetupError!({ code: "runtime_import_failed" });

      expect(reports.bootstrapDuration).toHaveBeenCalledExactlyOnceWith({
        ...buyNow,
        result: "success",
        milliseconds: 6,
      });
      expect(reports.setupError).toHaveBeenCalledExactlyOnceWith({
        ...buyNow,
        code: "runtime_import_failed",
      });
      const setupErrorCode = String(reports.setupError.mock.calls[0]![0].code);
      expect(
        walletsTelemetry.setupErrorStage(walletsTelemetry.toWalletsSetupErrorCode(setupErrorCode)),
      ).toBe("runtime");
      second.resolve(ready);
      await settled(element);
    });

    it("ignores late bootstrap and setup error reports after ready", async () => {
      const reports = spyOnReports();
      let lateRequest: WalletAdapterRequest | undefined;
      const adapter = {
        start: vi.fn(async (request: WalletAdapterRequest): Promise<WalletAdapterOutcome> => {
          lateRequest = request;
          request.reportBootstrap?.({ result: "success", milliseconds: 10 });
          return ready;
        }),
        stop: vi.fn(),
      } satisfies WalletAdapter;
      const element = mountButtons(adapter);

      await settled(element);
      // Late calls after setup has settled
      lateRequest!.reportBootstrap!({ result: "success", milliseconds: 999 });
      lateRequest!.reportSetupError!({
        code: "runtime_initialization_failed",
      });

      expect(reports.bootstrapDuration).toHaveBeenCalledExactlyOnceWith({
        ...buyNow,
        result: "success",
        milliseconds: 10,
      });
      expect(reports.setupError).not.toHaveBeenCalled();
    });

    it("ignores late bootstrap and setup error reports after no_wallet", async () => {
      const reports = spyOnReports();
      let lateRequest: WalletAdapterRequest | undefined;
      const adapter = {
        start: vi.fn(async (request: WalletAdapterRequest): Promise<WalletAdapterOutcome> => {
          lateRequest = request;
          return { status: "ready" as const, wallets: [] };
        }),
        stop: vi.fn(),
      } satisfies WalletAdapter;
      const element = mountButtons(adapter);

      await settled(element);
      // Late calls after setup has settled with no_wallet
      lateRequest!.reportBootstrap!({ result: "failure", milliseconds: 888 });
      lateRequest!.reportSetupError!({ code: "bootstrap_transport_failed" });

      expect(reports.bootstrapDuration).not.toHaveBeenCalled();
      expect(reports.setupError).not.toHaveBeenCalled();
    });
  });

  describe("cart update results", () => {
    const cartUpdateResult = "checkout_kit_wallets_cart_update_result";
    const identity = {
      surface: "headless",
      mode: "cart",
      product: "accelerated_checkouts",
      platform: "web",
    } as const;

    // With the bootstrap's consent copy, as the real bootstrap always sends, so a failed update
    // shows the notice rather than tripping the consent fail-safe.
    function createCartAdapter(cartUpdated: () => Promise<void>) {
      return {
        ...createAdapter(readyWithConsent),
        cartUpdated: vi.fn(cartUpdated),
      } satisfies WalletAdapter;
    }

    it("records one success for a cart update that settles", async () => {
      const exports = captureTelemetryExports();
      const adapter = createCartAdapter(async () => undefined);
      const element = mountButtons(adapter, configureCart);
      await settled(element);

      element.cartUpdated();
      await vi.waitFor(() => expect(exports.recordedNames()).toContain(cartUpdateResult));

      expect(await exports.counter(cartUpdateResult)).toStrictEqual([
        { attributes: { ...identity, result: "success", reason: "none" }, count: "1" },
      ]);
      expect(element.error).toBeUndefined();
    });

    it("records one failure before the unchanged public error reaches the page", async () => {
      const exports = captureTelemetryExports();
      const adapter = createCartAdapter(async () => {
        throw new Error("private refresh details");
      });
      const element = mountButtons(adapter, configureCart);
      await settled(element);
      const recordedAtListener: string[][] = [];
      listenToWallets(element, {
        error: () => recordedAtListener.push(exports.recordedNames()),
      });

      element.cartUpdated();
      await vi.waitFor(() => expect(element.error).toEqual({ code: "sdk_error" }));

      expect(recordedAtListener).toHaveLength(1);
      expect(recordedAtListener[0]!.slice(-2)).toEqual([
        cartUpdateResult,
        "checkout_kit_wallets_error",
      ]);
      expect(await exports.counter(cartUpdateResult)).toStrictEqual([
        { attributes: { ...identity, result: "failure", reason: "error" }, count: "1" },
      ]);
      expect(await exports.counter("checkout_kit_wallets_error")).toStrictEqual([
        {
          attributes: {
            ...identity,
            code: "sdk_error",
            phase: "interaction",
            wallet: "none",
            input: "none",
          },
          count: "1",
        },
      ]);
    });

    it.each([
      ["a TimeoutError DOMException", new DOMException("Too long.", "TimeoutError"), "timeout"],
      ["an AbortError DOMException", new DOMException("Aborted.", "AbortError"), "error"],
      ["an Error", new Error("private refresh details"), "error"],
      ["a value that is not an error", undefined, "error"],
    ] as const)(
      "records a failure with the reason that %s gives",
      async (_kind, rejection, reason) => {
        const exports = captureTelemetryExports();
        const adapter = createCartAdapter(() => Promise.reject(rejection));
        const element = mountButtons(adapter, configureCart);
        await settled(element);

        element.cartUpdated();
        await vi.waitFor(() => expect(element.error).toEqual({ code: "sdk_error" }));

        expect(await exports.counter(cartUpdateResult)).toStrictEqual([
          { attributes: { ...identity, result: "failure", reason }, count: "1" },
        ]);
      },
    );

    it("counts each update it runs, not each call to cartUpdated()", async () => {
      const exports = captureTelemetryExports();
      const first = deferred<void>();
      const cartUpdated = vi
        .fn<() => Promise<void>>()
        .mockImplementationOnce(() => first.promise)
        .mockResolvedValue(undefined);
      const element = mountButtons({ ...createAdapter(ready), cartUpdated }, configureCart);
      await settled(element);

      element.cartUpdated();
      element.cartUpdated();
      await vi.waitFor(() => expect(cartUpdated).toHaveBeenCalledOnce());
      element.cartUpdated();
      element.cartUpdated();
      first.resolve();
      await vi.waitFor(() =>
        expect(exports.recordedNames().filter((name) => name === cartUpdateResult)).toHaveLength(2),
      );

      expect(cartUpdated).toHaveBeenCalledTimes(2);
      expect(await exports.counter(cartUpdateResult)).toStrictEqual([
        { attributes: { ...identity, result: "success", reason: "none" }, count: "2" },
      ]);
    });

    const interruptions = {
      "a new cart replaces the buttons": (element: ShopifyAcceleratedCheckoutButtons) => {
        element.cartId = "replacement-cart-reference";
      },
      "the element is removed": (element: ShopifyAcceleratedCheckoutButtons) => element.remove(),
    };
    const settlements = {
      succeeds: (update: Deferred<void>) => update.resolve(),
      fails: (update: Deferred<void>) => update.reject(new Error("private refresh details")),
    };

    it.each([
      ["a new cart replaces the buttons", "succeeds"],
      ["a new cart replaces the buttons", "fails"],
      ["the element is removed", "succeeds"],
      ["the element is removed", "fails"],
    ] as const)(
      "records nothing when %s before the update %s",
      async (interruption, settlement) => {
        const exports = captureTelemetryExports();
        const update = deferred<void>();
        const adapter = createCartAdapter(() => update.promise);
        const element = mountButtons(adapter, configureCart);
        await settled(element);
        element.cartUpdated();
        await vi.waitFor(() => expect(adapter.cartUpdated).toHaveBeenCalledOnce());

        interruptions[interruption](element);
        settlements[settlement](update);
        await nextTask();

        expect(exports.recordedNames()).not.toContain(cartUpdateResult);
        expect(await exports.counter(cartUpdateResult)).toStrictEqual([]);
        expect(element.error).toBeUndefined();
      },
    );
  });

  describe("exceptions in Checkout Kit's own code", () => {
    const exportedLabels = {
      product: "accelerated_checkouts",
      platform: "web",
      surface: "headless",
    };

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("counts an exception from its own report callback that the adapter drops", async () => {
      const { telemetry, exportedExceptions } = exportTelemetry();
      vi.spyOn(telemetry, "recordWalletsBootstrapDuration").mockImplementation(
        failWith(new Error("recorder failure")),
      );
      const adapter = {
        start: vi.fn(async (request: WalletAdapterRequest) => {
          try {
            request.reportBootstrap?.({ result: "success", milliseconds: 1 });
          } catch {
            // Like the production adapter, drop what an observer throws.
          }
          return ready;
        }),
        stop: vi.fn(),
      } satisfies WalletAdapter;

      const element = mountButtons(adapter);
      await settled(element);

      expect(element.availability).toMatchObject({ state: "ready" });
      await expect(exportedExceptions()).resolves.toStrictEqual([
        { ...exportedLabels, mode: "buy_now", boundary: "observer", count: "1" },
      ]);
    });

    it("counts an exception that escapes its setup task and passes it to the page", async () => {
      const reportError = vi.fn();
      vi.stubGlobal("reportError", reportError);
      const failure = new Error("availability recorder failure");
      const { telemetry, exportedExceptions } = exportTelemetry();
      vi.spyOn(telemetry, "recordWalletsAvailability").mockImplementation(failWith(failure));
      const adapter = {
        start: vi.fn().mockRejectedValue(new Error("private adapter details")),
        stop: vi.fn(),
      } satisfies WalletAdapter;

      mountButtons(adapter);

      await vi.waitFor(() => expect(reportError).toHaveBeenCalledExactlyOnceWith(failure));
      await expect(exportedExceptions()).resolves.toStrictEqual([
        { ...exportedLabels, mode: "buy_now", boundary: "task", count: "1" },
      ]);
    });

    it("counts an exception that escapes its configuration task and passes it to the page", async () => {
      const reportError = vi.fn();
      vi.stubGlobal("reportError", reportError);
      const failure = new Error("configuration resolver failure");
      const { exportedExceptions } = exportTelemetry();
      const adapter = createAdapter(ready);
      setWalletAdapterFactoryForTesting(() => adapter);
      const element = document.createElement(tagName);
      configureProduct(element);
      // After the inputs are set: a variant change resolves the configuration synchronously.
      vi.spyOn(walletsConfiguration, "resolveWalletConfiguration").mockImplementation(
        failWith(failure),
      );

      document.body.append(element);

      await vi.waitFor(() => expect(reportError).toHaveBeenCalledExactlyOnceWith(failure));
      expect(adapter.start).not.toHaveBeenCalled();
      await expect(exportedExceptions()).resolves.toStrictEqual([
        { ...exportedLabels, mode: "unknown", boundary: "task", count: "1" },
      ]);
    });

    it("counts an exception that escapes a cart refresh and passes it to the page", async () => {
      const reportError = vi.fn();
      vi.stubGlobal("reportError", reportError);
      const failure = new Error("error recorder failure");
      const { telemetry, exportedExceptions } = exportTelemetry();
      vi.spyOn(telemetry, "recordWalletsError").mockImplementation(failWith(failure));
      const adapter = {
        ...createAdapter(ready),
        cartUpdated: vi.fn(async () => {
          throw new Error("refresh failed");
        }),
      } satisfies WalletAdapter;
      const element = mountButtons(adapter, configureCart);
      await settled(element);

      element.cartUpdated();

      await vi.waitFor(() => expect(reportError).toHaveBeenCalledExactlyOnceWith(failure));
      await expect(exportedExceptions()).resolves.toStrictEqual([
        { ...exportedLabels, mode: "cart", boundary: "task", count: "1" },
      ]);
    });

    it("passes the original exception to the page when counting it fails", async () => {
      const reportError = vi.fn();
      vi.stubGlobal("reportError", reportError);
      const failure = new Error("availability recorder failure");
      const { telemetry, exportedExceptions } = exportTelemetry();
      vi.spyOn(telemetry, "recordWalletsAvailability").mockImplementation(failWith(failure));
      vi.spyOn(telemetry, "recordException").mockImplementation(
        failWith(new Error("exception recorder failure")),
      );
      const adapter = {
        start: vi.fn().mockRejectedValue(new Error("private adapter details")),
        stop: vi.fn(),
      } satisfies WalletAdapter;

      mountButtons(adapter);

      await vi.waitFor(() => expect(reportError).toHaveBeenCalledExactlyOnceWith(failure));
      await expect(exportedExceptions()).resolves.toStrictEqual([]);
    });

    it.each([
      { event: "render", start: async () => ready },
      { event: "error", start: async () => Promise.reject(new Error("setup failed")) },
    ] as const)(
      "passes an exception from the merchant's $event listener to the page without counting it",
      async ({ event, start }) => {
        const reportError = vi.fn();
        vi.stubGlobal("reportError", reportError);
        const failure = new Error("merchant listener failure");
        const { exportedExceptions } = exportTelemetry();
        const adapter = { start: vi.fn(start), stop: vi.fn() } satisfies WalletAdapter;

        const element = mountButtons(adapter, (buttons) => {
          configureProduct(buttons);
          listenToWallets(buttons, { [event]: failWith(failure) });
        });
        await settled(element);

        expect(reportError).toHaveBeenCalledExactlyOnceWith(failure);
        await expect(exportedExceptions()).resolves.toStrictEqual([]);
      },
    );

    it("passes an exception that escapes a task after removal to the page without counting it", async () => {
      const reportError = vi.fn();
      vi.stubGlobal("reportError", reportError);
      const failure = new Error("availability recorder failure");
      const { telemetry, exportedExceptions, createClient } = exportTelemetry();
      const adapter = {
        start: vi.fn().mockRejectedValue(new Error("private adapter details")),
        stop: vi.fn(),
      } satisfies WalletAdapter;
      let element: ShopifyAcceleratedCheckoutButtons | undefined;
      // The element's own step removes it, which shuts the client down, then throws.
      vi.spyOn(telemetry, "recordWalletsAvailability").mockImplementation(() => {
        element!.remove();
        throw failure;
      });

      element = mountButtons(adapter);

      await vi.waitFor(() => expect(reportError).toHaveBeenCalledExactlyOnceWith(failure));
      await expect(exportedExceptions()).resolves.toStrictEqual([]);
      expect(createClient).toHaveBeenCalledOnce();
    });
  });
});
