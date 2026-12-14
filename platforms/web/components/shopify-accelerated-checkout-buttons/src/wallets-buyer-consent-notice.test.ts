import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "./register";

import type {
  WalletAdapter,
  WalletAdapterCartContext,
  WalletAdapterOutcome,
  WalletAdapterRequest,
} from "./wallets-adapter";
import { setWalletAdapterFactoryForTesting } from "./wallets-adapter.test-helpers";
import type { ShopifyAcceleratedCheckoutButtons } from "./shopify-accelerated-checkout-buttons";
import type { AcceleratedCheckoutCartRequestHandler } from "./shopify-accelerated-checkout-buttons.types";
import { TEST_BUYER_CONSENT, TEST_MANAGED_MARKETS_CONSENT } from "../test/fixtures/buyer-consent";
import { captureTelemetryExports } from "../test/telemetry.test-helpers";

const onCartRequest: AcceleratedCheckoutCartRequestHandler = vi
  .fn()
  .mockResolvedValue({ cartId: "created-cart-reference" });
const store = {
  storeDomain: "example.myshopify.com",
  storefrontAccessToken: "test-storefront-token",
  country: "CA",
  language: "EN",
};

function createAdapter(
  outcome: Partial<Extract<WalletAdapterOutcome, { status: "ready" }>> = {},
  cartUpdated?: () => Promise<void | WalletAdapterCartContext>,
) {
  const adapter = {
    start: vi.fn(
      async (_request: WalletAdapterRequest): Promise<WalletAdapterOutcome> => ({
        status: "ready",
        wallets: ["apple_pay"],
        buyerConsent: TEST_BUYER_CONSENT,
        ...outcome,
      }),
    ),
    stop: vi.fn(),
    setDisabled: vi.fn(),
    // Takes any variant or selling plan in place, as for a variant of the same product.
    updateBuyNow: vi.fn(() => true),
    ...(cartUpdated ? { cartUpdated: vi.fn(cartUpdated) } : {}),
  } satisfies WalletAdapter;
  setWalletAdapterFactoryForTesting(() => adapter);
  return adapter;
}

/** Waits until the adapter's `count`th cart update has settled and the element has applied it. */
async function cartUpdatesSettled(
  adapter: { cartUpdated?: ReturnType<typeof vi.fn> },
  count: number,
): Promise<void> {
  const cartUpdated = adapter.cartUpdated;
  if (!cartUpdated) throw new Error("The adapter has no cartUpdated.");
  await vi.waitFor(() => expect(cartUpdated).toHaveBeenCalledTimes(count));
  await cartUpdated.mock.results[count - 1]?.value;
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function notice(element: ShopifyAcceleratedCheckoutButtons): HTMLElement | null {
  return element.shadowRoot!.querySelector('[part="buyer-consent"]');
}

async function mount(
  configuration: Parameters<ShopifyAcceleratedCheckoutButtons["configure"]>[0],
  state: "ready" | "unavailable" = "ready",
): Promise<ShopifyAcceleratedCheckoutButtons> {
  const element = document.createElement("shopify-accelerated-checkout-buttons");
  element.configure({ ...store, ...configuration });
  document.body.append(element);
  await vi.waitFor(() => expect(element.availability.state).toBe(state));
  return element;
}

describe("buyer consent notice", () => {
  beforeEach(() => document.body.replaceChildren());
  afterEach(() => {
    setWalletAdapterFactoryForTesting();
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  describe("Buy Now", () => {
    it("shows the notice under the wallets when a selling plan is selected", async () => {
      createAdapter();
      const element = await mount({
        variantId: "gid://shopify/ProductVariant/1",
        sellingPlanId: "gid://shopify/SellingPlan/1",
        onCartRequest,
      });

      const shown = notice(element)!;
      expect(shown.tagName).toBe("SMALL");
      expect(shown.textContent).toContain("I agree to the cancellation policy and authorize");
      const link = shown.querySelector<HTMLAnchorElement>('[part="buyer-consent-link"]')!;
      expect(link.href).toBe(TEST_BUYER_CONSENT.subscription!.links.cancellationPolicyLink!.url);
      expect(link.target).toBe("_blank");
      // After the wallets' slot, so it reads below them.
      expect(shown.previousElementSibling?.tagName).toBe("SLOT");
    });

    it("shows no notice without a selling plan", async () => {
      createAdapter();
      const element = await mount({ variantId: "gid://shopify/ProductVariant/1", onCartRequest });

      expect(notice(element)).toBeNull();
    });

    it("shows the notice during setup, as soon as the bootstrap reports it", async () => {
      const adapter = createAdapter();
      adapter.start.mockImplementation((request: WalletAdapterRequest) => {
        request.reportBuyerConsent?.({ buyerConsent: TEST_BUYER_CONSENT });
        return new Promise(() => {});
      });
      const element = document.createElement("shopify-accelerated-checkout-buttons");
      element.configure({
        ...store,
        variantId: "gid://shopify/ProductVariant/1",
        sellingPlanId: "gid://shopify/SellingPlan/1",
        onCartRequest,
      });
      document.body.append(element);

      // Wallets an adapter paints before it settles are already covered by the notice.
      await vi.waitFor(() => expect(notice(element)).not.toBeNull());
      expect(element.availability.state).toBe("loading");
      expect(adapter.setDisabled).not.toHaveBeenCalled();
    });

    it("disables the wallets during setup when a selling plan has no notice", async () => {
      const adapter = createAdapter();
      adapter.start.mockImplementation((request: WalletAdapterRequest) => {
        request.reportBuyerConsent?.({ buyerConsent: {} });
        return new Promise(() => {});
      });
      const element = document.createElement("shopify-accelerated-checkout-buttons");
      element.configure({
        ...store,
        variantId: "gid://shopify/ProductVariant/1",
        sellingPlanId: "gid://shopify/SellingPlan/1",
        onCartRequest,
      });
      document.body.append(element);

      await vi.waitFor(() => expect(adapter.setDisabled).toHaveBeenCalledWith(true));
      expect(notice(element)).toBeNull();
    });

    it("isn't shown while the wallets load when the adapter doesn't report it early", async () => {
      let finish!: (outcome: WalletAdapterOutcome) => void;
      const adapter = createAdapter();
      adapter.start.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
      const element = document.createElement("shopify-accelerated-checkout-buttons");
      element.configure({
        ...store,
        variantId: "gid://shopify/ProductVariant/1",
        sellingPlanId: "gid://shopify/SellingPlan/1",
        onCartRequest,
      });
      document.body.append(element);
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

      expect(notice(element)).toBeNull();
      finish({ status: "ready", wallets: ["apple_pay"], buyerConsent: TEST_BUYER_CONSENT });
      await vi.waitFor(() => expect(notice(element)).not.toBeNull());
    });

    it("shows no wallets when a selling plan is selected but the notice is missing", async () => {
      const adapter = createAdapter({ buyerConsent: {} });
      const element = await mount(
        {
          variantId: "gid://shopify/ProductVariant/1",
          sellingPlanId: "gid://shopify/SellingPlan/1",
          onCartRequest,
        },
        "unavailable",
      );

      expect(element.availability).toEqual({ state: "unavailable", reason: "no_wallet" });
      expect(notice(element)).toBeNull();
      expect(adapter.stop).toHaveBeenCalled();
    });

    it("still shows wallets without a selling plan when the notice is missing", async () => {
      createAdapter({ buyerConsent: undefined });
      const element = await mount({ variantId: "gid://shopify/ProductVariant/1", onCartRequest });

      expect(element.availability.state).toBe("ready");
    });

    it("follows a selling plan selected or cleared in place, without new buttons", async () => {
      const adapter = createAdapter();
      const element = await mount({ variantId: "gid://shopify/ProductVariant/1", onCartRequest });
      expect(notice(element)).toBeNull();

      element.sellingPlanId = "gid://shopify/SellingPlan/1";
      expect(adapter.updateBuyNow).toHaveBeenCalledOnce();
      expect(notice(element)).not.toBeNull();

      element.sellingPlanId = undefined;
      expect(notice(element)).toBeNull();
      expect(adapter.start).toHaveBeenCalledOnce();
    });

    it("disables the wallets while a plan selected in place has no notice", async () => {
      const adapter = createAdapter({ buyerConsent: {} });
      const element = await mount({ variantId: "gid://shopify/ProductVariant/1", onCartRequest });

      element.sellingPlanId = "gid://shopify/SellingPlan/1";
      expect(adapter.setDisabled).toHaveBeenLastCalledWith(true);
      expect(element.availability.state).toBe("ready");

      element.sellingPlanId = undefined;
      expect(adapter.setDisabled).toHaveBeenLastCalledWith(false);
      expect(adapter.start).toHaveBeenCalledOnce();
    });

    it("keeps the early report's copy when the ready result leaves it out", async () => {
      const adapter = createAdapter({ buyerConsent: {} });
      adapter.start.mockImplementation(async (request: WalletAdapterRequest) => {
        request.reportBuyerConsent?.({ buyerConsent: TEST_BUYER_CONSENT });
        return { status: "ready", wallets: ["apple_pay"], buyerConsent: {} };
      });
      const element = await mount({
        variantId: "gid://shopify/ProductVariant/1",
        sellingPlanId: "gid://shopify/SellingPlan/1",
        onCartRequest,
      });

      expect(notice(element)).not.toBeNull();
      expect(adapter.setDisabled).not.toHaveBeenCalled();
    });

    it("opens the policy in a dialog over the page, from the store's Storefront API", async () => {
      const fetch = vi.fn(async () => ({
        ok: true,
        json: async () => ({
          data: {
            shop: { subscriptionPolicy: { body: "<p>Cancel any time.</p>" } },
          },
        }),
      }));
      vi.stubGlobal("fetch", fetch);
      createAdapter({ buyerConsent: { ...TEST_BUYER_CONSENT, closeLabel: "Fermer" } });
      const element = await mount({
        variantId: "gid://shopify/ProductVariant/1",
        sellingPlanId: "gid://shopify/SellingPlan/1",
        onCartRequest,
      });

      notice(element)!.querySelector<HTMLAnchorElement>("a")!.click();

      const dialog = element.shadowRoot!.querySelector("dialog")!;
      expect(dialog.open).toBe(true);
      expect(dialog.querySelector("button")?.getAttribute("aria-label")).toBe("Fermer");
      expect(dialog.querySelector("h2")?.textContent).toBe("cancellation policy");
      await vi.waitFor(() =>
        expect(dialog.querySelector("p")?.textContent).toBe("Cancel any time."),
      );
      const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toMatch(/^https:\/\/example\.myshopify\.com\/api\/unstable\/graphql\.json$/);
      expect(init.headers).toMatchObject({
        "X-Shopify-Storefront-Access-Token": "test-storefront-token",
      });
      vi.unstubAllGlobals();
    });

    it("releases the page when the element disconnects with the policy dialog open", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(() => new Promise(() => {})),
      );
      createAdapter();
      const element = await mount({
        variantId: "gid://shopify/ProductVariant/1",
        sellingPlanId: "gid://shopify/SellingPlan/1",
        onCartRequest,
      });
      notice(element)!.querySelector<HTMLAnchorElement>("a")!.click();
      const style = document.documentElement.style;
      expect(element.shadowRoot!.querySelector("dialog")?.open).toBe(true);
      expect(style.overflowY).toBe("hidden");

      element.remove();

      expect(element.shadowRoot!.querySelector("dialog")).toBeNull();
      expect([style.overflowX, style.overflowY]).toEqual(["", ""]);
      vi.unstubAllGlobals();
    });

    it("removes the notice when the element disconnects", async () => {
      createAdapter();
      const element = await mount({
        variantId: "gid://shopify/ProductVariant/1",
        sellingPlanId: "gid://shopify/SellingPlan/1",
        onCartRequest,
      });
      expect(notice(element)).not.toBeNull();

      element.remove();
      expect(notice(element)).toBeNull();
    });

    it("goes with the session that showed it", async () => {
      createAdapter();
      const element = await mount({
        variantId: "gid://shopify/ProductVariant/1",
        sellingPlanId: "gid://shopify/SellingPlan/1",
        onCartRequest,
      });
      expect(notice(element)).not.toBeNull();

      element.configure({ sellingPlanId: undefined });
      await vi.waitFor(() => expect(notice(element)).toBeNull());
      element.remove();
      expect(element.shadowRoot!.querySelector(".wallets")!.childElementCount).toBe(0);
    });
  });

  describe("cart", () => {
    it("follows the cart's selling plan through cart updates", async () => {
      let hasSellingPlan = false;
      createAdapter({ hasSellingPlan: false }, async () => ({ hasSellingPlan }));
      const element = await mount({ cartId: "existing-cart-reference" });
      expect(notice(element)).toBeNull();

      hasSellingPlan = true;
      element.cartUpdated();
      await vi.waitFor(() => expect(notice(element)).not.toBeNull());

      hasSellingPlan = false;
      element.cartUpdated();
      await vi.waitFor(() => expect(notice(element)).toBeNull());
      expect(element.availability.state).toBe("ready");
    });

    it("shows the notice at setup for a cart that already has a selling plan", async () => {
      createAdapter({ hasSellingPlan: true });
      const element = await mount({ cartId: "existing-cart-reference" });

      expect(notice(element)).not.toBeNull();
    });

    it("assumes a selling plan when a cart update fails, until one succeeds", async () => {
      let fails = true;
      createAdapter({ hasSellingPlan: false }, async () => {
        if (fails) throw new Error("The cart update could not be applied.");
        return { hasSellingPlan: false };
      });
      const element = await mount({ cartId: "existing-cart-reference" });
      expect(notice(element)).toBeNull();

      element.cartUpdated();
      await vi.waitFor(() => expect(notice(element)).not.toBeNull());

      fails = false;
      element.cartUpdated();
      await vi.waitFor(() => expect(notice(element)).toBeNull());
    });

    it("disables the wallets when a cart update fails and there's no notice", async () => {
      const adapter = createAdapter({ hasSellingPlan: false, buyerConsent: {} }, async () => {
        throw new DOMException("The cart update took too long.", "TimeoutError");
      });
      const element = await mount({ cartId: "existing-cart-reference" });

      element.cartUpdated();
      await vi.waitFor(() => expect(adapter.setDisabled).toHaveBeenLastCalledWith(true));
    });

    it("keeps the notice when a cart update has no context", async () => {
      const adapter = createAdapter({ hasSellingPlan: true }, async () => undefined);
      const element = await mount({ cartId: "existing-cart-reference" });

      element.cartUpdated();
      // Wait for the update itself to settle, not just for a state that was already true.
      await cartUpdatesSettled(adapter, 1);
      expect(notice(element)).not.toBeNull();
    });

    it("restores the merchant's disabled when the fail-safe lifts", async () => {
      let hasSellingPlan = false;
      const adapter = createAdapter({ hasSellingPlan: false, buyerConsent: {} }, async () => ({
        hasSellingPlan,
      }));
      const element = await mount({ cartId: "existing-cart-reference" });
      element.disabled = true;

      hasSellingPlan = true;
      element.cartUpdated();
      await vi.waitFor(() => expect(adapter.setDisabled).toHaveBeenLastCalledWith(true));

      hasSellingPlan = false;
      element.cartUpdated();
      await cartUpdatesSettled(adapter, 2);
      // The block lifted, but the merchant still has the buttons disabled.
      expect(adapter.setDisabled).toHaveBeenLastCalledWith(true);
    });

    it("treats a cart update queued while loading as a possible selling plan until it runs", async () => {
      let finish!: (outcome: WalletAdapterOutcome) => void;
      let settle!: (context: WalletAdapterCartContext) => void;
      const adapter = createAdapter({}, () => new Promise((resolve) => (settle = resolve)));
      adapter.start.mockImplementation((request: WalletAdapterRequest) => {
        request.reportBuyerConsent?.({ buyerConsent: TEST_BUYER_CONSENT, hasSellingPlan: false });
        return new Promise((resolve) => (finish = resolve));
      });
      const element = document.createElement("shopify-accelerated-checkout-buttons");
      element.configure({ ...store, cartId: "existing-cart-reference" });
      document.body.append(element);
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
      expect(notice(element)).toBeNull();

      // The merchant's cart changes while the buttons load; the bootstrap's cart may be stale.
      element.cartUpdated();
      finish({ status: "ready", wallets: ["apple_pay"], buyerConsent: TEST_BUYER_CONSENT });
      await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
      // Until the queued update has read the cart, the notice shows.
      expect(notice(element)).not.toBeNull();

      settle({ hasSellingPlan: false });
      await vi.waitFor(() => expect(notice(element)).toBeNull());
    });

    it("shows the notice during loading when an update was queued before the bootstrap arrived", async () => {
      let report!: WalletAdapterRequest["reportBuyerConsent"];
      const adapter = createAdapter({}, async () => ({ hasSellingPlan: false }));
      adapter.start.mockImplementation((request: WalletAdapterRequest) => {
        report = request.reportBuyerConsent;
        return new Promise(() => {});
      });
      const element = document.createElement("shopify-accelerated-checkout-buttons");
      element.configure({ ...store, cartId: "existing-cart-reference" });
      document.body.append(element);
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

      element.cartUpdated();
      report?.({ buyerConsent: TEST_BUYER_CONSENT, hasSellingPlan: false });

      expect(notice(element)).not.toBeNull();
      expect(element.availability.state).toBe("loading");
    });

    it("shows the notice at once when the cart updates during loading, after the early report", async () => {
      const adapter = createAdapter({}, async () => ({ hasSellingPlan: false }));
      adapter.start.mockImplementation((request: WalletAdapterRequest) => {
        request.reportBuyerConsent?.({ buyerConsent: TEST_BUYER_CONSENT, hasSellingPlan: false });
        return new Promise(() => {});
      });
      const element = document.createElement("shopify-accelerated-checkout-buttons");
      element.configure({ ...store, cartId: "existing-cart-reference" });
      document.body.append(element);
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
      expect(notice(element)).toBeNull();

      element.cartUpdated();

      // The wallets may already be painted, so the cart that may have gained a plan shows the
      // notice now, not when setup settles.
      expect(notice(element)).not.toBeNull();
      expect(element.availability.state).toBe("loading");
    });

    it("disables the wallets at once when the cart updates during loading and there's no copy", async () => {
      const adapter = createAdapter({}, async () => ({ hasSellingPlan: false }));
      adapter.start.mockImplementation((request: WalletAdapterRequest) => {
        request.reportBuyerConsent?.({ buyerConsent: {}, hasSellingPlan: false });
        return new Promise(() => {});
      });
      const element = document.createElement("shopify-accelerated-checkout-buttons");
      element.configure({ ...store, cartId: "existing-cart-reference" });
      document.body.append(element);
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());
      expect(adapter.setDisabled).not.toHaveBeenCalled();

      element.cartUpdated();

      expect(adapter.setDisabled).toHaveBeenLastCalledWith(true);
      expect(element.availability.state).toBe("loading");
    });

    it("keeps the wallets disabled when an update after a failed one gives no context, and there's no copy", async () => {
      let updates = 0;
      const adapter = createAdapter({ hasSellingPlan: false, buyerConsent: {} }, async () => {
        updates += 1;
        // The first update fails; the second resolves without a context, as the contract allows.
        if (updates === 1) throw new Error("Cart couldn't be read.");
        return undefined;
      });
      const element = await mount({ cartId: "existing-cart-reference" });

      element.cartUpdated();
      await vi.waitFor(() => expect(adapter.setDisabled).toHaveBeenLastCalledWith(true));

      element.cartUpdated();
      await cartUpdatesSettled(adapter, 2);
      // The cart's selling plan is still unknown, so the wallets stay disabled.
      expect(adapter.setDisabled).toHaveBeenLastCalledWith(true);
    });

    it("lets an update queued during loading override the bootstrap's plan, instead of no wallets", async () => {
      let finish!: (outcome: WalletAdapterOutcome) => void;
      const adapter = createAdapter({}, async () => ({ hasSellingPlan: false }));
      adapter.start.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
      const element = document.createElement("shopify-accelerated-checkout-buttons");
      element.configure({ ...store, cartId: "existing-cart-reference" });
      document.body.append(element);
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

      // The merchant removes the plan the bootstrap saw, while the buttons load.
      element.cartUpdated();
      finish({ status: "ready", wallets: ["apple_pay"], buyerConsent: {}, hasSellingPlan: true });

      await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
      expect(adapter.setDisabled).toHaveBeenCalledWith(true);
      // The queued update runs, finds no plan, and the wallets come back.
      await cartUpdatesSettled(adapter, 1);
      expect(adapter.setDisabled).toHaveBeenLastCalledWith(false);
    });

    it("starts disabled, not unavailable, when a queued update may add a plan and there's no copy", async () => {
      let finish!: (outcome: WalletAdapterOutcome) => void;
      const adapter = createAdapter({}, async () => ({ hasSellingPlan: false }));
      adapter.start.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
      const element = document.createElement("shopify-accelerated-checkout-buttons");
      element.configure({ ...store, cartId: "existing-cart-reference" });
      document.body.append(element);
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

      element.cartUpdated();
      finish({ status: "ready", wallets: ["apple_pay"], buyerConsent: {}, hasSellingPlan: false });
      await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
      expect(adapter.setDisabled).toHaveBeenCalledWith(true);
      // The update runs and finds no plan, so the wallets come back.
      await vi.waitFor(() => expect(adapter.setDisabled).toHaveBeenLastCalledWith(false));
    });

    it("keeps the wallets disabled while an update runs, when there's no copy", async () => {
      let settle!: (context: WalletAdapterCartContext) => void;
      const adapter = createAdapter(
        { hasSellingPlan: false, buyerConsent: {} },
        () => new Promise((resolve) => (settle = resolve)),
      );
      const element = await mount({ cartId: "existing-cart-reference" });

      element.cartUpdated();
      await vi.waitFor(() => expect(adapter.setDisabled).toHaveBeenLastCalledWith(true));
      settle({ hasSellingPlan: false });
      await vi.waitFor(() => expect(adapter.setDisabled).toHaveBeenLastCalledWith(false));
    });

    it("keeps the same notice (and a focused link) through cart updates", async () => {
      createAdapter({ hasSellingPlan: true }, async () => ({ hasSellingPlan: true }));
      const element = await mount({ cartId: "existing-cart-reference" });
      const link = notice(element)!.querySelector("a")!;

      element.cartUpdated();
      element.cartUpdated();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await vi.waitFor(() => expect(notice(element)!.querySelector("a")).toBe(link));
    });

    it("disables the wallets while a selling plan applies without its notice", async () => {
      let hasSellingPlan = false;
      const adapter = createAdapter({ hasSellingPlan: false, buyerConsent: {} }, async () => ({
        hasSellingPlan,
      }));
      const element = await mount({ cartId: "existing-cart-reference" });
      expect(adapter.setDisabled).not.toHaveBeenCalled();

      hasSellingPlan = true;
      element.cartUpdated();
      await vi.waitFor(() => expect(adapter.setDisabled).toHaveBeenLastCalledWith(true));
      expect(notice(element)).toBeNull();

      // The merchant's own `disabled` can't re-enable them meanwhile.
      element.disabled = true;
      element.disabled = false;
      expect(adapter.setDisabled).toHaveBeenLastCalledWith(true);

      hasSellingPlan = false;
      element.cartUpdated();
      await vi.waitFor(() => expect(adapter.setDisabled).toHaveBeenLastCalledWith(false));
    });
  });

  describe("Managed Markets", () => {
    const managedMarketsText = (element: ShopifyAcceleratedCheckoutButtons) =>
      notice(element)?.textContent ?? "";

    it("shows the Managed Markets notice for a cart or variant without a selling plan", async () => {
      createAdapter({ buyerConsent: TEST_MANAGED_MARKETS_CONSENT });
      const element = await mount({ variantId: "gid://shopify/ProductVariant/1", onCartRequest });

      expect(managedMarketsText(element)).toContain("purchase from the merchant of record");
      expect(
        [
          ...notice(element)!.querySelectorAll<HTMLAnchorElement>('[part="buyer-consent-link"]'),
        ].map((link) => [link.textContent, link.href]),
      ).toEqual([
        ["Terms and Conditions", "https://merchant-of-record.example.com/terms"],
        ["Privacy Policy", "https://merchant-of-record.example.com/privacy"],
      ]);
    });

    it("shows it in place of the subscription notice when a selling plan applies", async () => {
      createAdapter({ buyerConsent: TEST_MANAGED_MARKETS_CONSENT });
      const element = await mount({
        variantId: "gid://shopify/ProductVariant/1",
        sellingPlanId: "gid://shopify/SellingPlan/1",
        onCartRequest,
      });

      expect(managedMarketsText(element)).toContain("merchant of record");
      expect(managedMarketsText(element)).not.toContain("cancellation policy");
      expect(element.shadowRoot!.querySelectorAll('[part="buyer-consent"]')).toHaveLength(1);
    });

    it("keeps it through cart updates, whether or not the cart has a selling plan", async () => {
      let hasSellingPlan = false;
      const adapter = createAdapter(
        { buyerConsent: TEST_MANAGED_MARKETS_CONSENT, hasSellingPlan },
        async () => ({ hasSellingPlan }),
      );
      const element = await mount({ cartId: "existing-cart-reference" });
      expect(managedMarketsText(element)).toContain("merchant of record");

      hasSellingPlan = true;
      element.cartUpdated();
      await cartUpdatesSettled(adapter, 1);
      hasSellingPlan = false;
      element.cartUpdated();
      await cartUpdatesSettled(adapter, 2);

      expect(managedMarketsText(element)).toContain("merchant of record");
      expect(adapter.setDisabled).not.toHaveBeenCalledWith(true);
    });

    it("shows no wallets when the Managed Markets notice can't be read", async () => {
      const adapter = createAdapter({
        buyerConsent: { ...TEST_BUYER_CONSENT, managedMarkets: null },
      });
      const element = await mount(
        { variantId: "gid://shopify/ProductVariant/1", onCartRequest },
        "unavailable",
      );

      expect(element.availability).toEqual({ state: "unavailable", reason: "no_wallet" });
      expect(notice(element)).toBeNull();
      expect(adapter.stop).toHaveBeenCalled();
    });

    it("disables the wallets during setup when the Managed Markets notice can't be read", async () => {
      const adapter = createAdapter();
      adapter.start.mockImplementation((request: WalletAdapterRequest) => {
        request.reportBuyerConsent?.({ buyerConsent: { managedMarkets: null } });
        return new Promise(() => {});
      });
      const element = document.createElement("shopify-accelerated-checkout-buttons");
      element.configure({ ...store, cartId: "existing-cart-reference" });
      document.body.append(element);

      await vi.waitFor(() => expect(adapter.setDisabled).toHaveBeenCalledWith(true));
      expect(notice(element)).toBeNull();
    });

    it("opens a link's page in a framed dialog, without the Storefront API", async () => {
      const fetch = vi.fn();
      vi.stubGlobal("fetch", fetch);
      createAdapter({ buyerConsent: { ...TEST_MANAGED_MARKETS_CONSENT, closeLabel: "Fermer" } });
      const element = await mount({ variantId: "gid://shopify/ProductVariant/1", onCartRequest });

      notice(element)!.querySelectorAll<HTMLAnchorElement>("a")[1]!.click();

      const dialog = element.shadowRoot!.querySelector("dialog")!;
      expect(dialog.open).toBe(true);
      expect(dialog.querySelector("h2")?.textContent).toBe("Privacy Policy");
      expect(dialog.querySelector("button")?.getAttribute("aria-label")).toBe("Fermer");
      const frame = dialog.querySelector("iframe")!;
      expect(frame.src).toBe("https://merchant-of-record.example.com/privacy");
      expect(frame.title).toBe("Privacy Policy");
      expect(fetch).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    });
  });

  describe("fail-safe telemetry", () => {
    const identity = { surface: "headless", product: "accelerated_checkouts", platform: "web" };

    it("counts a Managed Markets notice that can't be read, at setup", async () => {
      const exports = captureTelemetryExports();
      createAdapter({ buyerConsent: { managedMarkets: null } });
      await mount({ cartId: "existing-cart-reference" }, "unavailable");

      expect(await exports.counter("checkout_kit_wallets_error")).toStrictEqual([
        {
          attributes: {
            ...identity,
            mode: "cart",
            code: "consent_unavailable",
            input: "none",
            phase: "initialization",
            wallet: "none",
          },
          count: "1",
        },
      ]);
    });

    it("counts a selling plan at setup without copy", async () => {
      const exports = captureTelemetryExports();
      createAdapter({ buyerConsent: {} });
      await mount(
        {
          variantId: "gid://shopify/ProductVariant/1",
          sellingPlanId: "gid://shopify/SellingPlan/1",
          onCartRequest,
        },
        "unavailable",
      );

      expect(await exports.counter("checkout_kit_wallets_error")).toStrictEqual([
        {
          attributes: {
            ...identity,
            mode: "buy_now",
            code: "consent_unavailable",
            input: "none",
            phase: "initialization",
            wallet: "none",
          },
          count: "1",
        },
      ]);
    });

    it("counts the fail-safe once when an update queued before the early report confirms a plan", async () => {
      const exports = captureTelemetryExports();
      let finish!: (outcome: WalletAdapterOutcome) => void;
      const adapter = createAdapter({}, async () => ({ hasSellingPlan: true }));
      adapter.start.mockImplementation((request: WalletAdapterRequest) => {
        element.cartUpdated();
        request.reportBuyerConsent?.({ buyerConsent: {}, hasSellingPlan: false });
        return new Promise((resolve) => (finish = resolve));
      });
      const element = document.createElement("shopify-accelerated-checkout-buttons");
      element.configure({ ...store, cartId: "existing-cart-reference" });
      document.body.append(element);
      await vi.waitFor(() => expect(adapter.start).toHaveBeenCalledOnce());

      finish({ status: "ready", wallets: ["apple_pay"], buyerConsent: {}, hasSellingPlan: false });
      await vi.waitFor(() => expect(element.availability.state).toBe("ready"));
      await cartUpdatesSettled(adapter, 1);

      expect(adapter.setDisabled).toHaveBeenLastCalledWith(true);
      expect(await exports.counter("checkout_kit_wallets_error")).toStrictEqual([
        {
          attributes: {
            ...identity,
            mode: "cart",
            code: "consent_unavailable",
            input: "none",
            phase: "interaction",
            wallet: "none",
          },
          count: "1",
        },
      ]);
    });

    it("counts a cart that gains a plan without copy, but not a wait for an update", async () => {
      const exports = captureTelemetryExports();
      let hasSellingPlan = false;
      const adapter = createAdapter({ hasSellingPlan: false, buyerConsent: {} }, async () => ({
        hasSellingPlan,
      }));
      const element = await mount({ cartId: "existing-cart-reference" });

      element.cartUpdated();
      await cartUpdatesSettled(adapter, 1);
      expect(await exports.counter("checkout_kit_wallets_error")).toStrictEqual([]);

      hasSellingPlan = true;
      element.cartUpdated();
      await cartUpdatesSettled(adapter, 2);
      expect(await exports.counter("checkout_kit_wallets_error")).toStrictEqual([
        {
          attributes: {
            ...identity,
            mode: "cart",
            code: "consent_unavailable",
            input: "none",
            phase: "interaction",
            wallet: "none",
          },
          count: "1",
        },
      ]);
    });
  });

  it("exposes no undocumented parts", async () => {
    createAdapter();
    const element = await mount({
      variantId: "gid://shopify/ProductVariant/1",
      sellingPlanId: "gid://shopify/SellingPlan/1",
      onCartRequest,
    });

    const parts = [...element.shadowRoot!.querySelectorAll("[part]")].map((node) =>
      node.getAttribute("part"),
    );
    expect(new Set(parts)).toEqual(new Set(["buyer-consent", "buyer-consent-link"]));
  });
});
