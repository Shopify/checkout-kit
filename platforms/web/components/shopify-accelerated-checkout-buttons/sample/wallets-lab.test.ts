import { afterEach, expect, it, vi } from "vitest";
import ts from "typescript";

import * as telemetry from "../src/telemetry";
import { createTestTelemetry, installTestTelemetryFactory } from "../test/telemetry.test-helpers";
import * as version from "./version";
import * as adapter from "../src/wallets-adapter";
import type { ShopifyAcceleratedCheckoutButtons } from "../src/shopify-accelerated-checkout-buttons";
import * as labAdapter from "./wallets-lab-adapter";
import * as availability from "./wallets-lab-availability";
import * as labTelemetry from "./wallets-lab-telemetry";
import labSource from "./wallets-lab.ts?raw";
import html from "./index.html?raw";

// Run the actual lab handlers without requiring a built package for the sample's
// self-import. Only the telemetry transport is substituted.
async function loadLab() {
  let onExport!: (reports: labTelemetry.WalletLabTelemetryReport[]) => void;
  const compiled = ts.transpileModule(labSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const dependencies: Record<string, unknown> = {
    "../src/register": await import("../src/register"),
    "../src/telemetry": telemetry,
    "./version": version,
    "../src/wallets-adapter": adapter,
    "./wallets-lab-adapter": labAdapter,
    "./wallets-lab-availability": availability,
    "./wallets-lab-telemetry": {
      ...labTelemetry,
      createWalletLabTelemetryFactory: (
        _version: string,
        deliver: (reports: labTelemetry.WalletLabTelemetryReport[]) => void,
      ) => {
        onExport = deliver;
        return createTestTelemetry;
      },
    },
  };
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction("require", "exports", compiled)((name: string) => {
    if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
    return dependencies[name];
  }, {});
  return onExport;
}

afterEach(async () => {
  document.body.replaceChildren();
  await Promise.resolve();
  adapter.overrideWalletAdapterFactoryForTesting(undefined);
  installTestTelemetryFactory();
  vi.restoreAllMocks();
});

async function mountLab() {
  document.body.innerHTML = html
    .replace(/<!doctype[^>]*>/i, "")
    .replace(/<link\b[^>]*>/gi, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  (document.getElementById("adapter-delay") as HTMLSelectElement).value = "0";
  const deliver = await loadLab();
  const element = document.querySelector<ShopifyAcceleratedCheckoutButtons>(
    "shopify-accelerated-checkout-buttons",
  )!;
  await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
  return { deliver, element };
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function rows(source?: string): HTMLLIElement[] {
  const selector = source ? `#event-log li[data-source="${source}"]` : "#event-log li";
  return Array.from(document.querySelectorAll<HTMLLIElement>(selector));
}

function chip(filter: string): HTMLButtonElement {
  return document.querySelector<HTMLButtonElement>(`#timeline-filters [data-filter="${filter}"]`)!;
}

const availabilityReport: labTelemetry.WalletLabTelemetryReport = {
  name: "checkout_kit_wallets_availability",
  value: "1",
  recordedAtMs: 1000,
  firstRecordedAtMs: 1000,
  attributes: { state: "ready" },
};

it("ignores pre-Reset telemetry delivered late and keeps new-instance reports", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1000);
  const { deliver, element: oldElement } = await mountLab();
  deliver([availabilityReport]);
  expect(rows("telemetry")).toHaveLength(1);

  now.mockReturnValue(2000);
  document.getElementById("reset-lab")!.click();
  expect(document.querySelector("shopify-accelerated-checkout-buttons")).not.toBe(oldElement);
  expect(rows("telemetry")).toHaveLength(0);

  // A successful export from the removed element may finish after Reset.
  deliver([availabilityReport]);
  expect(rows("telemetry")).toHaveLength(0);
  deliver([{ ...availabilityReport, recordedAtMs: 2000, firstRecordedAtMs: 2000 }]);
  expect(rows("telemetry")).toHaveLength(1);
});

it("renders telemetry reports with shared labels shown only once", async () => {
  const { deliver } = await mountLab();
  const shared = document.getElementById("telemetry-shared")!;
  expect(rows("telemetry")).toHaveLength(0);
  expect(shared.hidden).toBe(true);
  expect(chip("telemetry").querySelector("span")!.textContent).toBe("0");

  const sharedLabels = { product: "accelerated_checkouts", platform: "web", surface: "headless" };
  deliver([
    {
      name: "checkout_kit_wallets_availability",
      value: "1",
      recordedAtMs: 1000,
      firstRecordedAtMs: 1000,
      attributes: { ...sharedLabels, mode: "buy_now", state: "ready" },
    },
    {
      name: "checkout_kit_wallets_setup_duration_ms",
      value: "12 ms",
      recordedAtMs: 1000,
      firstRecordedAtMs: 1000,
      attributes: { ...sharedLabels, mode: "buy_now", state: "ready" },
    },
  ]);

  const entries = rows("telemetry");
  expect(entries).toHaveLength(2);
  expect(shared.hidden).toBe(false);
  for (const [key, value] of Object.entries(sharedLabels)) {
    const label = `${key}=${value}`;
    expect(shared.textContent).toContain(label);
    for (const entry of entries) expect(entry.textContent).not.toContain(label);
  }
  const detail = (name: string) =>
    entries
      .find((entry) => entry.querySelector("code")!.textContent === name)!
      .querySelector(".event-meta")!.textContent;
  expect(detail("checkout_kit_wallets_availability")).toBe("1 · mode=buy_now · state=ready");
  expect(detail("checkout_kit_wallets_setup_duration_ms")).toBe(
    "12 ms · mode=buy_now · state=ready",
  );
  for (const entry of entries) {
    expect(entry.querySelector(".event-tag")!.textContent).toBe("telemetry");
  }
  expect(chip("telemetry").querySelector("span")!.textContent).toBe("2");
});

it("ignores pre-Clear telemetry delivered late and keeps reports recorded after Clear", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1000);
  const { deliver, element } = await mountLab();
  deliver([availabilityReport]);
  expect(rows("telemetry")).toHaveLength(1);

  now.mockReturnValue(2000);
  document.getElementById("clear-events")!.click();
  expect(document.querySelector("shopify-accelerated-checkout-buttons")).toBe(element);
  expect(rows()).toHaveLength(0);

  // A successful export from before Clear may finish after the click.
  deliver([availabilityReport]);
  expect(rows("telemetry")).toHaveLength(0);
  deliver([{ ...availabilityReport, recordedAtMs: 2000, firstRecordedAtMs: 2000 }]);
  expect(rows("telemetry")).toHaveLength(1);
  expect(chip("telemetry").querySelector("span")!.textContent).toBe("1");
});

it("places telemetry by when it was recorded and highlights only new entries", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1000);
  const { deliver } = await mountLab();
  document.getElementById("clear-events")!.click();

  now.mockReturnValue(3000);
  document.getElementById("invalid-config")!.click();
  await vi.waitFor(() => expect(rows("event").length).toBeGreaterThan(0));
  const actionsAndEvents = rows().length;
  // Both arrive after the invalid configure() call; one was recorded before it, one after.
  // The newest entry lands last, so highlighting can't key off the first row.
  deliver([
    { ...availabilityReport, name: "recorded_after", recordedAtMs: 4000, firstRecordedAtMs: 4000 },
    { ...availabilityReport, name: "recorded_before", recordedAtMs: 2000, firstRecordedAtMs: 2000 },
  ]);

  const names = rows().map((row) => row.querySelector("code")!.textContent);
  expect(names).toHaveLength(actionsAndEvents + 2);
  expect(names[0]).toBe("recorded_after");
  expect(names.at(-1)).toBe("recorded_before");
  expect(names.indexOf("configuration:invalid")).toBe(names.length - 2);
  expect(
    rows()
      .filter((row) => row.classList.contains("is-new"))
      .map((row) => row.querySelector("code")!.textContent),
  ).toEqual(["recorded_after", "recorded_before"]);

  // Rendering again before the browser paints keeps the highlight; after a frame it's gone.
  chip("all").click();
  expect(rows().filter((row) => row.classList.contains("is-new"))).toHaveLength(2);
  await nextFrame();
  chip("all").click();
  expect(rows().filter((row) => row.classList.contains("is-new"))).toHaveLength(0);
});

it("keeps a row highlighted when its action renders the timeline again", async () => {
  await mountLab();
  await nextFrame();
  const theme = document.getElementById("theme") as HTMLSelectElement;
  theme.value = "neon";
  theme.dispatchEvent(new Event("change", { bubbles: true }));

  expect(
    rows()
      .filter((row) => row.classList.contains("is-new"))
      .map((row) => row.querySelector("code")!.textContent),
  ).toEqual(["theme:apply"]);
});

it("drops a grouped telemetry report that started before Clear", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1000);
  const { deliver } = await mountLab();
  now.mockReturnValue(2000);
  document.getElementById("clear-events")!.click();

  deliver([
    { ...availabilityReport, name: "straddles_clear", recordedAtMs: 3000, firstRecordedAtMs: 1500 },
    { ...availabilityReport, name: "after_clear", recordedAtMs: 3000, firstRecordedAtMs: 2500 },
  ]);

  expect(rows("telemetry").map((row) => row.querySelector("code")!.textContent)).toEqual([
    "after_clear",
  ]);
});

it("says when the selected filter has no entries", async () => {
  await mountLab();
  const empty = document.getElementById("event-empty")!;
  const filterEmpty = document.getElementById("event-filter-empty")!;
  expect(empty.hidden).toBe(true);
  expect(filterEmpty.hidden).toBe(true);

  chip("wallet").click();
  expect(rows()).toHaveLength(0);
  expect(empty.hidden).toBe(true);
  expect(filterEmpty.hidden).toBe(false);
  expect(filterEmpty.textContent).toBe("No wallet entries yet.");

  document.getElementById("clear-events")!.click();
  chip("all").click();
  expect(empty.hidden).toBe(false);
  expect(filterEmpty.hidden).toBe(true);
});

it("passes the store domain to configure() and shows it in the snippet", async () => {
  await mountLab();
  const storeDomain = document.getElementById("store-domain") as HTMLInputElement;
  const preview = document.getElementById("configuration-preview")!;
  expect(storeDomain.value).toBe("fixture.myshopify.com");

  storeDomain.value = "other.myshopify.com";
  storeDomain.dispatchEvent(new Event("change", { bubbles: true }));

  const element = document.querySelector<ShopifyAcceleratedCheckoutButtons>(
    "shopify-accelerated-checkout-buttons",
  )!;
  expect(element.storeDomain).toBe("other.myshopify.com");
  expect(preview.textContent).toContain('storeDomain: "other.myshopify.com",');
  // Planned inputs, shown for the target contract.
  expect(preview.textContent).toContain('storefrontAccessToken: "[redacted]",');
  expect(preview.textContent).toContain("customerAccessToken: null,");

  document.getElementById("reset-lab")!.click();
  expect(storeDomain.value).toBe("fixture.myshopify.com");
  expect(preview.textContent).toContain('storeDomain: "fixture.myshopify.com",');
});

it("hides More payment options in Buy now from its checkbox", async () => {
  await mountLab();
  const checkbox = document.getElementById("hide-more-payment-options") as HTMLInputElement;
  const preview = document.getElementById("configuration-preview")!;
  const current = () =>
    document.querySelector<ShopifyAcceleratedCheckoutButtons>(
      "shopify-accelerated-checkout-buttons",
    )!;
  expect(current().hideMorePaymentOptions).toBe(false);
  expect(preview.textContent).not.toContain("hideMorePaymentOptions");

  checkbox.checked = true;
  checkbox.dispatchEvent(new Event("change", { bubbles: true }));

  expect(current().hideMorePaymentOptions).toBe(true);
  expect(preview.textContent).toContain("hideMorePaymentOptions: true,");
});

it("configures a new variant or selling plan on the running element", async () => {
  const { element } = await mountLab();
  const variant = document.getElementById("variant") as HTMLSelectElement;
  const sellingPlan = document.getElementById("selling-plan") as HTMLInputElement;
  const preview = document.getElementById("configuration-preview")!;
  const adapterNames = () => rows("adapter").map((row) => row.querySelector("code")!.textContent);

  variant.value = "gid://shopify/ProductVariant/2";
  variant.dispatchEvent(new Event("change", { bubbles: true }));
  sellingPlan.checked = true;
  sellingPlan.dispatchEvent(new Event("change", { bubbles: true }));
  // A rebuild would start in the element's scheduled reconcile.
  await nextFrame();

  expect(document.querySelector("shopify-accelerated-checkout-buttons")).toBe(element);
  expect(element.variantId).toBe("gid://shopify/ProductVariant/2");
  expect(element.sellingPlanId).toBe("gid://shopify/SellingPlan/1");
  expect(element.availability.state).toBe("ready");
  expect(preview.textContent).toContain('variantId: "gid://shopify/ProductVariant/2",');
  expect(preview.textContent).toContain('sellingPlanId: "gid://shopify/SellingPlan/1",');
  expect(adapterNames().filter((name) => name === "updateBuyNow")).toHaveLength(2);
  expect(adapterNames().filter((name) => name === "start")).toHaveLength(1);
});

it("filters the timeline by source, with a count on each chip", async () => {
  const { deliver } = await mountLab();
  deliver([
    { ...availabilityReport, attributes: { product: "accelerated_checkouts", state: "ready" } },
  ]);
  const shared = document.getElementById("telemetry-shared")!;
  const total = rows().length;
  const actions = rows("action").length;
  expect(actions).toBeGreaterThan(0);
  expect(chip("all").querySelector("span")!.textContent).toBe(String(total));
  expect(chip("action").querySelector("span")!.textContent).toBe(String(actions));
  expect(chip("telemetry").querySelector("span")!.textContent).toBe("1");
  expect(shared.hidden).toBe(false);

  chip("action").click();
  expect(rows()).toHaveLength(actions);
  expect(rows("telemetry")).toHaveLength(0);
  expect(chip("action").getAttribute("aria-pressed")).toBe("true");
  expect(chip("all").getAttribute("aria-pressed")).toBe("false");
  expect(document.getElementById("event-count")!.textContent).toBe(
    `${actions} ${actions === 1 ? "entry" : "entries"}`,
  );
  expect(shared.hidden).toBe(true);

  chip("telemetry").click();
  expect(rows().map((row) => row.dataset.source)).toEqual(["telemetry"]);
  expect(shared.hidden).toBe(false);

  document.getElementById("reset-lab")!.click();
  expect(chip("all").getAttribute("aria-pressed")).toBe("true");
  expect(rows("action").length).toBeGreaterThan(0);
});

it("shows each entry's time, source, name and detail", async () => {
  vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 0, 1, 12, 34, 56, 7));
  await mountLab();
  document.getElementById("clear-events")!.click();

  document.getElementById("invalid-config")!.click();

  const entry = rows("action").find(
    (row) => row.querySelector("code")!.textContent === "configuration:invalid",
  );
  expect(entry!.querySelector("time")!.textContent).toMatch(/^\d{2}:\d{2}:\d{2}\.007$/);
  expect(entry!.querySelector(".event-tag")!.textContent).toBe("action");
  expect(entry!.querySelector(".event-meta")).toBeNull();
  const errorEvent = () =>
    rows("event").find((row) => row.querySelector("code")!.textContent === "error");
  await vi.waitFor(() => expect(errorEvent()).toBeDefined());
  const event = errorEvent();
  expect(event!.querySelector(".event-meta")!.textContent).toBe("code=configuration_invalid");
});

it("applies a border-radius override over the active theme in place", async () => {
  const { element } = await mountLab();
  const theme = document.getElementById("theme") as HTMLSelectElement;
  const borderRadius = document.getElementById("border-radius") as HTMLInputElement;
  const property = "--shopify-accelerated-checkout-button-border-radius";

  theme.value = "neon";
  theme.dispatchEvent(new Event("change", { bubbles: true }));
  expect(element.style.getPropertyValue(property)).toBe("28px");

  borderRadius.value = "9999px";
  borderRadius.dispatchEvent(new Event("change", { bubbles: true }));
  expect(element.style.getPropertyValue(property)).toBe("9999px");

  theme.value = "brutalist";
  theme.dispatchEvent(new Event("change", { bubbles: true }));
  expect(element.style.getPropertyValue(property)).toBe("9999px");

  borderRadius.value = "";
  borderRadius.dispatchEvent(new Event("change", { bubbles: true }));
  expect(element.style.getPropertyValue(property)).toBe("0px");
  expect(document.querySelector("shopify-accelerated-checkout-buttons")).toBe(element);
});
