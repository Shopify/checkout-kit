// Registers the element. A static import, so this script runs to the end before the page loads.
import "../src/register";
import { overrideTelemetryFactoryForTesting } from "../src/telemetry";
import { CK_VERSION } from "./version";
import { overrideWalletAdapterFactoryForTesting, type WalletAdapter } from "../src/wallets-adapter";
import type { ShopifyAcceleratedCheckoutButtons } from "../src/shopify-accelerated-checkout-buttons";
import type { AcceleratedCheckoutError } from "../src/shopify-accelerated-checkout-buttons.types";
import {
  WalletLabAdapter,
  type WalletLabActivation,
  type WalletLabEvent,
  type WalletLabScenario,
  type WalletLabSettings,
} from "./wallets-lab-adapter";
import {
  formatWalletAvailability,
  walletAvailabilityEventDetail,
} from "./wallets-lab-availability";
import {
  createWalletLabTelemetryFactory,
  sharedTelemetryLabels,
  type WalletLabTelemetryReport,
} from "./wallets-lab-telemetry";

const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing wallet lab element: ${id}`);
  return element as T;
};

const form = byId<HTMLFormElement>("wallet-lab-form");
const elementMount = byId<HTMLDivElement>("wallet-element-mount");
const scenario = byId<HTMLSelectElement>("scenario");
// Cart refresh scenarios need a cart, so the lab offers them only in cart mode.
const cartOnlyScenarios = [
  ...scenario.querySelectorAll<HTMLOptionElement>("option[data-cart-only]"),
];
const delay = byId<HTMLSelectElement>("adapter-delay");
const activation = byId<HTMLSelectElement>("activation");
const storeDomain = byId<HTMLInputElement>("store-domain");
const country = byId<HTMLSelectElement>("country");
const language = byId<HTMLSelectElement>("language");
const layout = byId<HTMLSelectElement>("layout");
const walletCount = byId<HTMLInputElement>("wallet-count");
const variant = byId<HTMLSelectElement>("variant");
const sellingPlan = byId<HTMLInputElement>("selling-plan");
const hideMorePaymentOptions = byId<HTMLInputElement>("hide-more-payment-options");
const theme = byId<HTMLSelectElement>("theme");
const borderRadius = byId<HTMLInputElement>("border-radius");
const availabilityBadge = byId<HTMLSpanElement>("availability-badge");
const surfaceHelp = byId<HTMLParagraphElement>("surface-help");
const flowDescription = byId<HTMLParagraphElement>("flow-description");
const stateAvailability = byId<HTMLElement>("state-availability");
const stateError = byId<HTMLElement>("state-error");
const stateFlow = byId<HTMLElement>("state-flow");
const stateScenario = byId<HTMLElement>("state-scenario");
const configurationPreview = byId<HTMLElement>("configuration-preview");
const eventLog = byId<HTMLOListElement>("event-log");
const eventEmpty = byId<HTMLElement>("event-empty");
const eventFilterEmpty = byId<HTMLElement>("event-filter-empty");
const eventCount = byId<HTMLElement>("event-count");
const telemetryShared = byId<HTMLElement>("telemetry-shared");
const timelineFilters = byId<HTMLDivElement>("timeline-filters");
const releaseLoading = byId<HTMLButtonElement>("release-loading");
const notifyCart = byId<HTMLButtonElement>("notify-cart");
const burstCart = byId<HTMLButtonElement>("burst-cart");

type TimelineSource = "action" | "adapter" | "event" | "wallet" | "telemetry";
type TimelineFilter = TimelineSource | "all";

interface TimelineEntry {
  id: number;
  at: Date;
  source: TimelineSource;
  name: string;
  detail?: Record<string, boolean | number | string>;
  report?: WalletLabTelemetryReport;
}

const TIMELINE_LIMIT = 80;

/** One timeline entry as data, for browser tests: the timeline shows only its latest entries. */
export interface WalletLabEventRecord {
  readonly source: Exclude<TimelineSource, "telemetry">;
  readonly name: string;
  readonly detail: Readonly<Record<string, boolean | number | string>>;
}

declare global {
  interface Window {
    /** Every non-telemetry timeline entry since the page loaded, oldest first. Never cleared. */
    walletsLabEvents: WalletLabEventRecord[];
  }
}
window.walletsLabEvents = [];
const events: TimelineEntry[] = [];
let nextEntryId = 1;
let lastRenderedEntryId = 0;
let highlightFrame: number | undefined;
let timelineClearedAtMs = 0;
let timelineFilter: TimelineFilter = "all";
let walletElement: ShopifyAcceleratedCheckoutButtons | undefined;
// The last `error` event's error, as a merchant's banner would keep it. The element resets its own
// `error` without an event, so the inspector shows this rather than the property.
let lastError: ShopifyAcceleratedCheckoutButtons["error"];
let activeAdapter: WalletLabAdapter | undefined;
// A second element, in cart mode, to show that elements on one page stay independent.
let secondElement: ShopifyAcceleratedCheckoutButtons | undefined;
let secondAdapter: WalletLabAdapter | undefined;
// Elements construct their adapter, so this tells the second element's apart from the first's.
// The release control releases whichever is holding.
let constructingSecondElement = false;
let lastConfigurationSnippet = "";

function selectedFlow(): "cart" | "product" {
  const selected = form.querySelector<HTMLInputElement>('input[name="flow"]:checked');
  return selected?.value === "cart" ? "cart" : "product";
}

function settings(): WalletLabSettings {
  return {
    scenario: scenario.value as WalletLabScenario,
    delayMs: Number(delay.value),
    activation: activation.value as WalletLabActivation,
    cartHasSellingPlan: sellingPlan.checked,
  };
}

function errorDetail(error: AcceleratedCheckoutError): Record<string, boolean | string> {
  return {
    code: error.code,
    ...(error.message ? { message: error.message } : {}),
  };
}

// Telemetry arrives when it is exported, after later entries, so keep the timeline sorted by
// when each entry happened, newest first.
function addEntries(entries: ReadonlyArray<Omit<TimelineEntry, "id">>): void {
  for (const entry of entries) events.push({ id: nextEntryId++, ...entry });
  events.sort((left, right) => right.at.getTime() - left.at.getTime() || right.id - left.id);
  events.splice(TIMELINE_LIMIT);
  renderInspector();
}

function record(
  source: Exclude<TimelineSource, "telemetry">,
  name: string,
  detail?: Record<string, boolean | number | string>,
): void {
  addEntries([{ at: new Date(Date.now()), source, name, detail }]);
  window.walletsLabEvents.push({ source, name, detail: { ...detail } });
}

function recordAdapter(event: WalletLabEvent): void {
  record(event.source, event.name, event.detail);
}

overrideTelemetryFactoryForTesting(
  createWalletLabTelemetryFactory(CK_VERSION, (reports) => {
    // An export may finish after Clear or Reset; drop reports recorded before it.
    addEntries(
      reports
        .filter((report) => report.firstRecordedAtMs >= timelineClearedAtMs)
        .map((report) => ({
          at: new Date(report.recordedAtMs),
          source: "telemetry",
          name: report.name,
          report,
        })),
    );
  }),
);

function clearTimeline(): void {
  timelineClearedAtMs = Date.now();
  events.length = 0;
}

// Swap in the deterministic lab adapter before the lab creates an element. Registering doesn't
// create one: an element asks for its adapter, and its telemetry, only once it's created.
overrideWalletAdapterFactoryForTesting((): WalletAdapter => {
  const adapter = new WalletLabAdapter(settings, recordAdapter);
  if (constructingSecondElement) secondAdapter = adapter;
  else activeAdapter = adapter;
  return adapter;
});

// Always succeeds. The real adapter classifies onCartRequest results (an invalid cart ID, a
// rejection) and its unit tests cover them; the lab's fake adapter stands in for it, so lab
// options for them would only test the fake.
function onCartRequest() {
  return Promise.resolve({ cartId: "fixture-created-cart-reference" });
}

function configureElement(element: ShopifyAcceleratedCheckoutButtons): void {
  const flow = selectedFlow();
  const common = {
    storeDomain: storeDomain.value,
    // Synthetic: the sample's fake adapter never sends it anywhere.
    storefrontAccessToken: "fixture-storefront-token",
    country: country.value,
    language: language.value,
    // Empty shows every wallet; 0 shows none.
    walletCount: walletCount.value === "" ? undefined : Number(walletCount.value),
    layout: layout.value as "horizontal" | "vertical",
  };
  const product = {
    variantId: variant.value,
    sellingPlanId: sellingPlan.checked ? "gid://shopify/SellingPlan/1" : undefined,
    onCartRequest,
    hideMorePaymentOptions: hideMorePaymentOptions.checked,
  };

  lastConfigurationSnippet = publicConfigurationSnippet();
  element.configure({
    ...common,
    ...(flow === "cart" ? { cartId: "fixture-cart-reference" } : product),
  });
}

// Hard-coded presets for the public `--shopify-accelerated-checkout-*` properties.
// They restyle the element in place, without reconfiguring the wallet session.
const THEMES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  default: {},
  neon: {
    "button-block-size": "55px",
    "button-border-radius": "28px",
    "button-box-shadow": "0 0 0 3px #ff2fd1, 0 6px 20px rgb(255 47 209 / 0.45)",
    "row-gap": "14px",
    "skeleton-background-color": "#ff2fd1",
    "skeleton-animation-duration": "0.6s",
    "skeleton-animation-timing-function": "steps(2, jump-none)",
    "skeleton-animation-opacity-start": "1",
    "skeleton-animation-opacity-end": "0.15",
  },
  brutalist: {
    "button-block-size": "55px",
    "button-border-radius": "0px",
    "button-box-shadow": "6px 6px 0 #000",
    "row-gap": "2px",
    "inline-alignment": "start",
    "skeleton-background-color": "#111111",
    "skeleton-animation-duration": "1s",
    "skeleton-animation-timing-function": "steps(1, end)",
    "skeleton-animation-opacity-start": "1",
    "skeleton-animation-opacity-end": "0.2",
  },
  pastel: {
    "button-block-size": "32px",
    "button-inline-size": "36px",
    "inline-alignment": "end",
    "button-border-radius": "16px",
    "button-box-shadow": "0 2px 6px rgb(0 0 0 / 0.08)",
    "row-gap": "10px",
    "skeleton-background-color": "#a7f3d0",
    "skeleton-animation-duration": "6s",
    "skeleton-animation-timing-function": "ease-in-out",
    "skeleton-animation-opacity-start": "1",
    "skeleton-animation-opacity-end": "0.35",
  },
};
const THEME_PROPERTIES = [...new Set(Object.values(THEMES).flatMap(Object.keys))];

function applyTheme(element: HTMLElement): void {
  const values = THEMES[theme.value] ?? {};
  const radiusOverride = borderRadius.value.trim();
  for (const name of THEME_PROPERTIES) {
    const property = `--shopify-accelerated-checkout-${name}`;
    const value = name === "button-border-radius" && radiusOverride ? radiusOverride : values[name];
    if (value === undefined) element.style.removeProperty(property);
    else element.style.setProperty(property, value);
  }
}

function mountElement(): void {
  walletElement?.remove();
  activeAdapter = undefined;
  lastError = undefined;

  const element = document.createElement(
    "shopify-accelerated-checkout-buttons",
  ) as ShopifyAcceleratedCheckoutButtons;
  element.addEventListener("render", (event) => {
    record("event", "render", walletAvailabilityEventDetail(event.detail.availability));
  });
  element.addEventListener("error", (event) => {
    const error = event.detail.error;
    lastError = error;
    record("event", "error", errorDetail(error));
  });

  configureElement(element);
  applyTheme(element);
  walletElement = element;
  elementMount.replaceChildren(element);
  record("action", "element:mount", {
    flow: selectedFlow(),
    configuration: "configure()",
  });
}

function publicConfigurationSnippet(): string {
  const flow = selectedFlow();
  const commonProperties = [
    `  storeDomain: ${JSON.stringify(storeDomain.value)},`,
    '  storefrontAccessToken: "[redacted]",',
    "  customerAccessToken: null,",
    `  country: ${JSON.stringify(country.value)},`,
    `  language: ${JSON.stringify(language.value)},`,
  ];
  const modeProperties =
    flow === "cart"
      ? ["  cartId: currentCartId,"]
      : [
          `  variantId: ${JSON.stringify(variant.value)},`,
          `  sellingPlanId: ${sellingPlan.checked ? JSON.stringify("gid://shopify/SellingPlan/1") : "undefined"},`,
          "  onCartRequest,",
          // Shown only when set: the link shows by default.
          ...(hideMorePaymentOptions.checked ? ["  hideMorePaymentOptions: true,"] : []),
        ];
  const properties = [
    ...commonProperties,
    ...modeProperties,
    // Shown only when set: unset shows every wallet.
    ...(walletCount.value === "" ? [] : [`  walletCount: ${Number(walletCount.value)},`]),
    `  layout: ${JSON.stringify(layout.value)},`,
  ];

  return `wallets.configure({\n${properties.join("\n")}\n});`;
}

function formatTime(at: Date): string {
  const time = at.toLocaleTimeString("en-GB", { hour12: false });
  return `${time}.${String(at.getMilliseconds()).padStart(3, "0")}`;
}

function timelineDetail(entry: TimelineEntry, shared: Record<string, string>): string {
  if (entry.report) {
    return [
      entry.report.value,
      ...Object.entries(entry.report.attributes)
        .filter(([key]) => !(key in shared))
        .map(([key, value]) => `${key}=${value}`),
    ].join(" · ");
  }
  return Object.entries(entry.detail ?? {})
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(" · ");
}

function timelineItem(entry: TimelineEntry, shared: Record<string, string>): HTMLLIElement {
  const item = document.createElement("li");
  item.dataset.source = entry.source;
  if (entry.id > lastRenderedEntryId) item.classList.add("is-new");

  const header = document.createElement("div");
  header.className = "event-header";
  const time = document.createElement("time");
  time.textContent = formatTime(entry.at);
  const tag = document.createElement("span");
  tag.className = "event-tag";
  tag.textContent = entry.source;
  const name = document.createElement("code");
  name.textContent = entry.name;
  header.append(time, tag, name);
  item.append(header);

  const detail = timelineDetail(entry, shared);
  if (detail) {
    const meta = document.createElement("span");
    meta.className = "event-meta";
    meta.textContent = detail;
    item.append(meta);
  }
  return item;
}

function renderInspector(): void {
  const availability = walletElement?.availability ?? { state: "loading" as const };
  const flow = selectedFlow();
  const error = lastError;

  availabilityBadge.dataset.state = availability.state;
  availabilityBadge.textContent = availability.state;
  stateAvailability.textContent = formatWalletAvailability(availability);
  stateError.textContent = error
    ? `${error.code}${error.message ? ` — “${error.message}”` : ""}`
    : "none";
  stateFlow.textContent = flow;
  stateScenario.textContent = scenario.selectedOptions[0]?.textContent?.trim() ?? scenario.value;
  configurationPreview.textContent = lastConfigurationSnippet;

  flowDescription.textContent =
    flow === "cart"
      ? "The cart reference is passed to configure(), which reflects it to the cart-id attribute."
      : "Buy now creates a fixture cart only after wallet activation.";
  variant.disabled = flow === "cart";
  hideMorePaymentOptions.disabled = flow === "cart";
  for (const option of cartOnlyScenarios) option.disabled = flow !== "cart";
  releaseLoading.disabled = !activeAdapter?.holding && !secondAdapter?.holding;
  notifyCart.disabled = flow !== "cart" || availability.state !== "ready";
  burstCart.disabled = flow !== "cart" || availability.state !== "ready";

  surfaceHelp.textContent = surfaceMessage(availability.state, error);
  const visible = events.filter(
    (entry) => timelineFilter === "all" || entry.source === timelineFilter,
  );
  // Shared labels are shown once, above the log, while telemetry rows are visible.
  const shared = sharedTelemetryLabels(
    visible.flatMap((entry) => (entry.report ? [entry.report] : [])),
  );
  telemetryShared.textContent = Object.entries(shared)
    .map(([key, value]) => `${key}=${value}`)
    .join(" · ");
  telemetryShared.hidden = telemetryShared.textContent === "";
  eventLog.replaceChildren(...visible.map((entry) => timelineItem(entry, shared)));
  // Sorting can place an older entry first, so highlight by id rather than position. A task
  // can render several times; keep highlighting until the browser paints.
  highlightFrame ??= requestAnimationFrame(() => {
    highlightFrame = undefined;
    lastRenderedEntryId = nextEntryId - 1;
  });
  eventEmpty.hidden = visible.length > 0 || timelineFilter !== "all";
  eventFilterEmpty.hidden = visible.length > 0 || timelineFilter === "all";
  eventFilterEmpty.textContent = `No ${timelineFilter} entries yet.`;
  eventCount.textContent = `${visible.length} ${visible.length === 1 ? "entry" : "entries"}`;

  for (const button of timelineFilters.querySelectorAll<HTMLButtonElement>("button")) {
    const filter = button.dataset.filter as TimelineFilter;
    button.setAttribute("aria-pressed", String(filter === timelineFilter));
    const count = button.querySelector("span");
    if (count) {
      count.textContent = String(
        filter === "all" ? events.length : events.filter((entry) => entry.source === filter).length,
      );
    }
  }
}

function surfaceMessage(
  state: "loading" | "ready" | "unavailable",
  error: AcceleratedCheckoutError | undefined,
): string {
  if (state === "loading") return "The adapter is resolving wallet availability.";
  if (error?.message) return `Suggested message: ${error.message}`;
  if (error) {
    const outcome = state === "ready" ? "Ready with an error" : "Unavailable";
    return `${outcome}: ${error.code}.`;
  }
  if (state === "ready") return "Fixture wallet buttons are ready for interaction.";
  return "No fixture wallet is available for this scenario.";
}

form.addEventListener("change", (event) => {
  if (event.target === activation) return;
  // In cart mode the checkbox stands for the cart changing, which a merchant reports with
  // cartUpdated(), so it doesn't set the buttons up again.
  if (event.target === sellingPlan && selectedFlow() === "cart") {
    record("action", "cart:sellingPlan", { hasSellingPlan: sellingPlan.checked });
    return;
  }
  if (event.target === theme || event.target === borderRadius) {
    if (walletElement) applyTheme(walletElement);
    const radiusOverride = borderRadius.value.trim();
    record("action", "theme:apply", {
      theme: theme.value,
      ...(radiusOverride ? { borderRadius: radiusOverride } : {}),
    });
    return;
  }
  // The element takes a new variant or selling plan itself: in place for the same product, and
  // with new buttons for another product's variant.
  if ((event.target === variant || event.target === sellingPlan) && walletElement) {
    record("action", "element:configure", {
      variantId: variant.value,
      sellingPlan: sellingPlan.checked,
    });
    configureElement(walletElement);
    renderInspector();
    return;
  }
  if (
    selectedFlow() === "product" &&
    cartOnlyScenarios.some((option) => option.value === scenario.value)
  ) {
    scenario.value = "ready";
  }
  mountElement();
});
byId<HTMLButtonElement>("reset-lab").addEventListener("click", () => {
  removeSecondElement();
  form.reset();
  clearTimeline();
  timelineFilter = "all";
  mountElement();
});
timelineFilters.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>("button[data-filter]");
  if (!button) return;
  timelineFilter = button.dataset.filter as TimelineFilter;
  renderInspector();
});
byId<HTMLButtonElement>("clear-events").addEventListener("click", () => {
  clearTimeline();
  renderInspector();
});
releaseLoading.addEventListener("click", () => {
  record("action", "loading:release");
  activeAdapter?.release();
  secondAdapter?.release();
});
notifyCart.addEventListener("click", () => {
  record("action", "cartUpdated");
  walletElement?.cartUpdated();
});
burstCart.addEventListener("click", () => {
  record("action", "cartUpdated:burst", { count: 5 });
  for (let index = 0; index < 5; index += 1) walletElement?.cartUpdated();
});
byId<HTMLButtonElement>("remount-element").addEventListener("click", () => {
  if (!walletElement) return;
  record("action", "element:disconnect");
  walletElement.remove();
  queueMicrotask(() => {
    if (!walletElement) return;
    elementMount.append(walletElement);
    record("action", "element:remount");
  });
});
byId<HTMLButtonElement>("invalid-config").addEventListener("click", () => {
  lastConfigurationSnippet = `wallets.configure({
  cartId: undefined,
  variantId: "gid://shopify/ProductVariant/1",
  onCartRequest: undefined,
});`;
  record("action", "configuration:invalid");
  walletElement?.configure({
    cartId: undefined,
    variantId: "gid://shopify/ProductVariant/1",
    onCartRequest: undefined,
  });
});

// Attribute values the parsers reject. Changing a form control other than the theme or
// activation configures valid ones again: the variant and selling plan on the same element, and
// the others by remounting.
const INVALID_ATTRIBUTES = {
  layout: "diagonal",
  "wallet-count": "abc",
  language: " EN",
} as const;

byId<HTMLButtonElement>("invalid-attributes").addEventListener("click", () => {
  if (!walletElement) return;
  lastConfigurationSnippet = Object.entries(INVALID_ATTRIBUTES)
    .map(
      ([name, value]) => `wallets.setAttribute(${JSON.stringify(name)}, ${JSON.stringify(value)});`,
    )
    .join("\n");
  record("action", "attributes:invalid", { ...INVALID_ATTRIBUTES });
  for (const [name, value] of Object.entries(INVALID_ATTRIBUTES)) {
    walletElement.setAttribute(name, value);
  }
});

const secondElementButton = byId<HTMLButtonElement>("second-element");
const secondElementMount = byId<HTMLDivElement>("second-element-mount");

function removeSecondElement(): void {
  if (!secondElement) return;
  secondElement.remove();
  secondElement = undefined;
  secondAdapter = undefined;
  secondElementButton.textContent = "Mount a second element (cart)";
  record("action", "element:second:remove");
}

// The second element shows the same store's existing cart, with the lab's adapter scenario. Its
// timeline entries say element=second.
secondElementButton.addEventListener("click", () => {
  if (secondElement) {
    removeSecondElement();
    return;
  }
  constructingSecondElement = true;
  let element: ShopifyAcceleratedCheckoutButtons;
  try {
    element = document.createElement(
      "shopify-accelerated-checkout-buttons",
    ) as ShopifyAcceleratedCheckoutButtons;
  } finally {
    constructingSecondElement = false;
  }
  element.addEventListener("render", (event) => {
    record("event", "render", {
      element: "second",
      ...walletAvailabilityEventDetail(event.detail.availability),
    });
  });
  element.addEventListener("error", (event) => {
    record("event", "error", { element: "second", ...errorDetail(event.detail.error) });
  });
  element.configure({
    storeDomain: storeDomain.value,
    storefrontAccessToken: "fixture-storefront-token",
    country: country.value,
    language: language.value,
    cartId: "fixture-second-cart-reference",
  });
  secondElementMount.replaceChildren(element);
  secondElement = element;
  secondElementButton.textContent = "Remove the second element";
  record("action", "element:second:mount");
});

mountElement();
