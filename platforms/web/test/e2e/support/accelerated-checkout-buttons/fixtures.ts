import { test as base, expect } from "@playwright/test";

import {
  catalogViolations,
  exportedPoints,
  TELEMETRY_EXPORT_EVENT,
  type ExportedPoint,
  type TelemetryExport,
} from "./wallet-telemetry";
import { walletsLabURL } from "./wallets-lab";
import { WalletsLabPage } from "./wallets-lab-page";

/** The telemetry exports the lab made during a test. */
export interface LabTelemetry {
  readonly exports: ReadonlyArray<TelemetryExport>;
  points(): ExportedPoint[];
  /** Waits for an exported point of `metric` with exactly these labels. */
  expectPoint(metric: string, attributes: Readonly<Record<string, string>>): Promise<void>;
  /**
   * Makes the element export what it has buffered, as a page hide does, and waits until the
   * exports are recorded here.
   */
  flush(): Promise<void>;
}

interface TelemetryHookWindow {
  recordWalletLabTelemetryExport(exported: unknown): Promise<void>;
  flushWalletLabTelemetry(): Promise<void>;
}

export const test = base.extend<{
  walletsLab: WalletsLabPage;
  networkGuard: void;
  telemetry: LabTelemetry;
}>({
  // The wallets lab page: it fakes the merchant page around the element and the wallet runtime
  // behind it, so specs exercise only Checkout Kit's own code.
  walletsLab: async ({ page }, use) => {
    await use(new WalletsLabPage(page));
  },

  networkGuard: [
    async ({ context }, use) => {
      const unexpectedRequests: string[] = [];
      await context.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin === walletsLabURL) return route.continue();
        unexpectedRequests.push(url.origin);
        await route.abort();
      });

      await use();
      expect(unexpectedRequests, "All requests should stay within the wallet lab").toEqual([]);
    },
    { auto: true },
  ],

  // Collects each export from the lab's test hook. When the test ends, the element exports what
  // it has buffered, and every exported point must have only the catalog's metrics and
  // closed-list labels.
  telemetry: async ({ page }, use) => {
    const exports: TelemetryExport[] = [];
    await page.exposeFunction("recordWalletLabTelemetryExport", (exported: TelemetryExport) => {
      exports.push(exported);
    });
    await page.addInitScript((eventName) => {
      const hook = window as unknown as TelemetryHookWindow;
      const recording = new Set<Promise<void>>();
      window.addEventListener(eventName, (event) => {
        const recorded = hook.recordWalletLabTelemetryExport(
          (event as CustomEvent<unknown>).detail,
        );
        recording.add(recorded);
        void recorded.finally(() => recording.delete(recorded));
      });
      hook.flushWalletLabTelemetry = async () => {
        window.dispatchEvent(new PageTransitionEvent("pagehide"));
        await new Promise((resolve) => setTimeout(resolve, 0));
        await Promise.all(recording);
      };
    }, TELEMETRY_EXPORT_EVENT);
    const flush = () =>
      page.evaluate(() => (window as unknown as TelemetryHookWindow).flushWalletLabTelemetry());

    await use({
      exports,
      points: () => exportedPoints(exports),
      async expectPoint(metric, attributes) {
        await expect
          .poll(
            () =>
              exportedPoints(exports)
                .filter((point) => point.metric === metric)
                .map((point) => point.attributes),
            { message: `An export should have a ${metric} point`, timeout: 10_000 },
          )
          .toContainEqual(attributes);
      },
      flush,
    });

    await flush();
    expect(
      catalogViolations(exports),
      "Every exported point should have only the catalog's metrics and closed-list labels",
    ).toEqual([]);
  },
});

export { expect };
