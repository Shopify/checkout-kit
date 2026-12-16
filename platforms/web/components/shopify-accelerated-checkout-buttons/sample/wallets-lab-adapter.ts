import type { BuyNowInputsSnapshot } from "../src/shopify-accelerated-checkout-buttons.types";
import type {
  WalletAdapter,
  WalletAdapterCartContext,
  WalletAdapterError,
  WalletAdapterOutcome,
  WalletAdapterRequest,
} from "../src/wallets-adapter";
import type { WalletBuyerConsent } from "../src/wallets-buyer-consent";

import fixtureStyles from "./wallets-lab-adapter.css?inline";

export type WalletLabScenario =
  | "ready"
  | "all-ready"
  | "partial"
  | "slow-ready"
  | "slow-after-bootstrap"
  | "device-ineligible"
  | "no-wallet"
  | "setup-error"
  | "render-failed"
  | "cart-refresh-error"
  | "cart-refresh-hold"
  | "consent-missing"
  | "managed-markets"
  | "managed-markets-unreadable";

/** What happens when a fixture wallet is activated. */
export type WalletLabActivation =
  | "complete"
  | "out-of-stock"
  | "merchant-validation"
  | "gift-card-recipient"
  | "generic-error"
  | "wallet-ineligible"
  | "no-message";

export interface WalletLabSettings {
  scenario: WalletLabScenario;
  delayMs: number;
  activation?: WalletLabActivation;
  /** Cart mode: whether the fixture cart has a selling plan. Buy now uses `sellingPlanId`. */
  cartHasSellingPlan?: boolean;
}

/** The bootstrap's English subscription notice, with a synthetic policy URL. */
const LAB_BUYER_CONSENT: WalletBuyerConsent = {
  subscription: {
    text: "This item is a deferred, subscription, or recurring purchase. By continuing, I agree to the {cancellationPolicyLink} and authorize you to charge my payment method at the prices, frequency and dates listed on this page until my order is fulfilled or I cancel, if permitted.",
    links: {
      cancellationPolicyLink: {
        label: "cancellation policy",
        url: "https://checkout.example.com/1/policies/subscription-policy.html?locale=en",
      },
    },
  },
};

/** A Managed Markets buyer's notice, with synthetic merchant-of-record pages. */
const LAB_MANAGED_MARKETS_CONSENT: WalletBuyerConsent = {
  ...LAB_BUYER_CONSENT,
  managedMarkets: {
    text: "By placing your order, you agree to purchase from the merchant of record, subject to its {termsAndConditionsLink} and {privacyPolicyLink}, and to share your information with Wallets Lab.",
    links: {
      termsAndConditionsLink: {
        label: "Terms and Conditions",
        url: "https://merchant-of-record.example.com/terms",
      },
      privacyPolicyLink: {
        label: "Privacy Policy",
        url: "https://merchant-of-record.example.com/privacy",
      },
    },
  },
};

const LAB_CONSENT_BY_SCENARIO: Partial<Record<WalletLabScenario, WalletBuyerConsent>> = {
  "consent-missing": {},
  "managed-markets": LAB_MANAGED_MARKETS_CONSENT,
  "managed-markets-unreadable": { ...LAB_BUYER_CONSENT, managedMarkets: null },
};

export interface WalletLabEvent {
  source: "adapter" | "wallet";
  name: string;
  detail?: Record<string, boolean | number | string>;
}

type EventRecorder = (event: WalletLabEvent) => void;

const WALLET_LABELS: Record<string, string> = {
  amazon_pay: "Amazon Pay",
  apple_pay: "Apple Pay",
  buy_with_prime: "Buy with Prime",
  google_pay: "Google Pay",
  paypal: "PayPal",
  shop_pay: "Shop Pay",
};

const MOCK_WALLETS = [
  "shop_pay",
  "apple_pay",
  "paypal",
  "google_pay",
  "amazon_pay",
  "buy_with_prime",
] as const;

/**
 * The fixture product each lab variant belongs to. Like Portable Wallets' Buy now bootstrap,
 * the fixture's setup covers every variant of the started variant's product.
 */
const FIXTURE_VARIANT_PRODUCTS: Readonly<Record<string, string>> = {
  "gid://shopify/ProductVariant/1": "travel-wallet",
  "gid://shopify/ProductVariant/2": "travel-wallet",
  "gid://shopify/ProductVariant/3": "travel-wallet",
  "gid://shopify/ProductVariant/99": "passport-cover",
};

// The lab events' Buy now detail, shared by updateBuyNow and getCart:resolved.
function buyNowDetail(inputs: BuyNowInputsSnapshot): Record<string, string> {
  return {
    variantId: inputs.variantId,
    ...(inputs.sellingPlanId ? { sellingPlanId: inputs.sellingPlanId } : {}),
  };
}

/** Local lab only: simulates the private adapter contract. */
export class WalletLabAdapter implements WalletAdapter {
  #request: WalletAdapterRequest | undefined;
  // Buy now only: the inputs the next activation's getCart receives.
  #inputs: BuyNowInputsSnapshot | undefined;
  /** The latest `disabled` from the element, which an activation restores when it ends. */
  #disabled = false;
  #releasePending: (() => void) | undefined;

  constructor(
    private readonly settings: () => WalletLabSettings,
    private readonly record: EventRecorder,
  ) {}

  async start(request: WalletAdapterRequest): Promise<WalletAdapterOutcome> {
    this.#request = request;
    this.#disabled = request.disabled === true;
    this.#inputs = request.mode === "buy_now" ? request.inputs : undefined;
    const { scenario, delayMs } = this.settings();
    this.record({
      source: "adapter",
      name: "start",
      detail: {
        flow: request.inputs.cartId ? "cart" : "product",
        ...(request.mode === "buy_now" ? { variantId: request.inputs.variantId } : {}),
        ...(request.mode === "buy_now" && request.inputs.sellingPlanId
          ? { sellingPlanId: request.inputs.sellingPlanId }
          : {}),
        layout: request.layout,
        scenario,
        walletCount: request.walletCount ?? "all",
      },
    });

    // Simulated bootstrap (first half of the delay); "slow-ready" holds here.
    const bootstrapStartedAt = performance.now();
    const bootstrapMs = Math.round(delayMs / 2);
    await this.#wait(request.signal, scenario === "slow-ready" ? undefined : bootstrapMs);
    if (request.signal.aborted)
      return { status: "unavailable", reason: "setup_error", error: { code: "sdk_error" } };

    // The real adapter isolates throwing observers; the lab needn't because the element's observer never throws.
    request.reportBootstrap?.({
      result: "success",
      milliseconds: performance.now() - bootstrapStartedAt,
    });
    if (scenario === "setup-error") {
      request.reportSetupError?.({ code: "runtime_initialization_failed" });
      throw new Error("Fixture setup failure");
    }
    if (scenario === "no-wallet") return { status: "unavailable", reason: "no_wallet" };
    if (scenario === "device-ineligible") return this.#paintThenHold(request);

    const eligible = scenario === "all-ready" ? MOCK_WALLETS : MOCK_WALLETS.slice(0, 3);
    // walletCount caps both flows; unset means all.
    const expectedWallets =
      request.walletCount === undefined ? eligible : eligible.slice(0, request.walletCount);
    // "partial": PayPal fails after bootstrap when it is expected, so expected = rendered + failed.
    const failed =
      scenario === "partial" ? expectedWallets.filter((wallet) => wallet === "paypal") : [];

    const expected = expectedWallets.length;
    request.reportExpectedWalletCount?.(expected);
    request.reportBuyerConsent?.(this.#consentDetails(request));
    this.record({ source: "adapter", name: "bootstrap", detail: { expected } });

    // Simulated SDK loading (rest of the delay); "slow-after-bootstrap" holds here.
    if (scenario !== "slow-ready") {
      await this.#wait(
        request.signal,
        scenario === "slow-after-bootstrap" ? undefined : delayMs - bootstrapMs,
      );
      if (request.signal.aborted)
        return {
          status: "unavailable",
          reason: "setup_error",
          error: { code: "sdk_error" },
        };
    }

    if (scenario === "render-failed") {
      this.record({ source: "adapter", name: "render:failed" });
      return {
        status: "unavailable",
        reason: "setup_error",
        error: { code: "wallet_provider_unavailable" },
      };
    }

    const wallets = expectedWallets.filter((wallet) => !failed.includes(wallet));

    this.#renderWallets(request, wallets);
    return { status: "ready", wallets, failed, ...this.#consentDetails(request) };
  }

  /** What the real adapter adds from the bootstrap: the consent copy and the cart's selling plan. */
  #consentDetails(request: WalletAdapterRequest): {
    buyerConsent: WalletBuyerConsent;
    hasSellingPlan?: boolean;
  } {
    const { scenario, cartHasSellingPlan } = this.settings();
    return {
      buyerConsent: LAB_CONSENT_BY_SCENARIO[scenario] ?? LAB_BUYER_CONSENT,
      ...(request.mode === "cart" ? { hasSellingPlan: cartHasSellingPlan === true } : {}),
    };
  }

  /**
   * Like Portable Wallets on a device that can't show every configured wallet: bootstrap expects
   * four, two are ineligible here (not failed), and the other two paint before the outcome. The
   * outcome then waits for `release()`, so the state between painting and settling can be seen.
   */
  async #paintThenHold(request: WalletAdapterRequest): Promise<WalletAdapterOutcome> {
    const configured = MOCK_WALLETS.slice(0, 4);
    const expected =
      request.walletCount === undefined ? configured : configured.slice(0, request.walletCount);
    request.reportExpectedWalletCount?.(expected.length);
    request.reportBuyerConsent?.(this.#consentDetails(request));
    this.record({ source: "adapter", name: "bootstrap", detail: { expected: expected.length } });

    const wallets = expected.filter((wallet) => wallet !== "apple_pay" && wallet !== "google_pay");
    this.#renderWallets(request, wallets);
    await this.#wait(request.signal, undefined);
    if (request.signal.aborted) {
      return { status: "unavailable", reason: "setup_error", error: { code: "sdk_error" } };
    }
    return { status: "ready", wallets, failed: [], ...this.#consentDetails(request) };
  }

  stop(): void {
    this.release();
    this.#request = undefined;
    this.#inputs = undefined;
    this.record({ source: "adapter", name: "stop" });
  }

  /**
   * Applies another variant or selling plan of the started product in place, so the next
   * activation's getCart receives it. Another product's variant isn't covered by the fixture's
   * setup, so it returns `false` and the element sets the buttons up again.
   */
  updateBuyNow(inputs: BuyNowInputsSnapshot): boolean {
    const request = this.#request;
    const current = this.#inputs;
    // A variant the fixture doesn't list is a product of its own.
    const applied =
      request !== undefined &&
      !request.signal.aborted &&
      current !== undefined &&
      (FIXTURE_VARIANT_PRODUCTS[current.variantId] ?? current.variantId) ===
        (FIXTURE_VARIANT_PRODUCTS[inputs.variantId] ?? inputs.variantId);
    if (applied) this.#inputs = inputs;
    this.record({
      source: "adapter",
      name: "updateBuyNow",
      detail: { ...buyNowDetail(inputs), applied },
    });
    return applied;
  }

  async cartUpdated(): Promise<WalletAdapterCartContext | undefined> {
    const request = this.#request;
    if (!request || request.signal.aborted) return undefined;

    const { scenario, delayMs } = this.settings();
    this.record({ source: "adapter", name: "cartUpdated:start" });
    // "cart-refresh-hold" holds each refresh until release(), so a test can act while one runs.
    await this.#wait(
      request.signal,
      scenario === "cart-refresh-hold" ? undefined : Math.min(delayMs, 800),
    );
    if (request.signal.aborted) return undefined;

    if (scenario === "cart-refresh-error") {
      this.record({ source: "adapter", name: "cartUpdated:failed" });
      throw new Error("Fixture cart refresh failure");
    }

    this.record({ source: "adapter", name: "cartUpdated:complete" });
    return { hasSellingPlan: this.settings().cartHasSellingPlan === true };
  }

  /** True while a scenario holds loading until `release()`. */
  get holding(): boolean {
    return this.#releasePending !== undefined;
  }

  release(): void {
    this.#releasePending?.();
    this.#releasePending = undefined;
  }

  #renderWallets(
    request: WalletAdapterRequest,
    wallets: ReadonlyArray<(typeof MOCK_WALLETS)[number]>,
  ): void {
    const style = document.createElement("style");
    style.textContent = fixtureStyles;

    const grid = document.createElement("div");
    // Like Portable Wallets' cart container, which sizes every button to its grid, one included.
    grid.className = `fixture-wallet-grid fixture-wallet-grid--${request.layout} fixture-wallet-grid--multiple`;
    grid.dataset.slotCount = String(wallets.length);

    const status = document.createElement("p");
    status.className = "fixture-wallet-status";
    status.setAttribute("role", "status");
    status.textContent = "Select a fixture wallet to exercise activation.";

    for (const wallet of wallets) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "fixture-wallet";
      button.disabled = this.#disabled;
      button.textContent = WALLET_LABELS[wallet] ?? wallet;
      button.addEventListener("click", () => void this.#activate(request, wallet, grid, status));
      grid.append(button);
    }

    const container = document.createElement("div");
    container.className = "fixture-wallets";
    container.append(grid);

    // As PW's product page does, Buy now offers the link unless the merchant hid it.
    const morePaymentOptions =
      request.mode === "buy_now" && request.hideMorePaymentOptions !== true
        ? [this.#morePaymentOptionsLink(status)]
        : [];

    request.mount.replaceChildren(style, container, ...morePaymentOptions, status);
  }

  /** Portable Wallets' link, in its markup, so the element's styles for it apply. */
  #morePaymentOptionsLink(status: HTMLElement): HTMLElement {
    const wrapper = document.createElement("more-payment-options-link");
    const link = document.createElement("a");
    link.className = "shopify-payment-button__more-options";
    link.id = "more-payment-options-link";
    link.href = "#";
    wrapper.append(link);
    link.textContent = "More payment options";
    link.addEventListener("click", (event) => {
      event.preventDefault();
      this.record({ source: "wallet", name: "more-payment-options" });
      status.textContent = "More payment options fixture: checkout would open here.";
    });
    return wrapper;
  }

  async #activate(
    request: WalletAdapterRequest,
    wallet: (typeof MOCK_WALLETS)[number],
    grid: HTMLElement,
    status: HTMLElement,
  ): Promise<void> {
    const label = WALLET_LABELS[wallet] ?? wallet;
    // Read when the activation starts, so a later updateBuyNow doesn't change its inputs.
    const inputs = request.mode === "buy_now" ? (this.#inputs ?? request.inputs) : undefined;
    status.textContent = `Activating ${label} fixture...`;
    this.record({ source: "wallet", name: "activate", detail: { wallet } });
    const buttons = Array.from(grid.querySelectorAll("button"));
    for (const button of buttons) button.disabled = true;

    try {
      if (request.getCart && inputs) {
        await request.getCart({ inputs, wallet, signal: request.signal });
        this.record({
          source: "wallet",
          name: "getCart:resolved",
          detail: { wallet, ...buyNowDetail(inputs) },
        });
      }
      const error = activationError(this.settings().activation ?? "complete", label);
      if (error) {
        this.record({
          source: "adapter",
          name: "error",
          detail: {
            wallet,
            code: error.code,
            ...(error.message ? { message: error.message } : {}),
          },
        });
        request.onError?.({ ...error, wallet });
        status.textContent = `${label} fixture failed with ${error.code}.`;
        return;
      }
      status.textContent = `${label} fixture completed. No payment was attempted.`;
      this.record({ source: "wallet", name: "fixture:complete", detail: { wallet } });
    } catch {
      status.textContent = `${label} fixture activation failed.`;
      this.record({ source: "wallet", name: "fixture:failed", detail: { wallet } });
    } finally {
      for (const button of buttons) button.disabled = this.#disabled;
    }
  }

  /** Disables or re-enables the fixture wallets in place, as PW's cart container does. */
  setDisabled(disabled: boolean): void {
    this.#disabled = disabled;
    for (const button of this.#request?.mount.querySelectorAll<HTMLButtonElement>(
      "button.fixture-wallet",
    ) ?? []) {
      button.disabled = disabled;
    }
    this.record({ source: "adapter", name: "setDisabled", detail: { disabled } });
  }

  #wait(signal: AbortSignal, delayMs: number | undefined): Promise<void> {
    if (signal.aborted) return Promise.resolve();

    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<void>((resolve) => {
      onAbort = () => resolve();
      signal.addEventListener("abort", onAbort, { once: true });
    });
    const elapsed = new Promise<void>((resolve) => {
      if (delayMs === undefined) {
        this.#releasePending = resolve;
        this.record({ source: "adapter", name: "hold" });
      } else {
        timer = setTimeout(resolve, Math.max(0, delayMs));
      }
    });

    return Promise.race([aborted, elapsed]).finally(() => {
      if (timer) clearTimeout(timer);
      if (onAbort) signal.removeEventListener("abort", onAbort);
      this.#releasePending = undefined;
    });
  }
}

function activationError(
  activation: WalletLabActivation,
  label: string,
): WalletAdapterError | undefined {
  switch (activation) {
    case "complete":
      return undefined;
    case "out-of-stock":
      return { code: "merchandise_unavailable", message: "This item is no longer available." };
    case "merchant-validation":
      return { code: "cart_validation_rejected", message: "Limit of 2 per customer." };
    case "gift-card-recipient":
      return { code: "cart_validation_rejected", message: "The gift card recipient is invalid." };
    case "generic-error":
      return {
        code: "unknown",
        message: `There was an issue with ${label}. Try another payment method.`,
      };
    case "wallet-ineligible":
      return {
        code: "unknown",
        message: `${label} can't be used for the items in your cart.`,
      };
    case "no-message":
      return { code: "unknown" };
  }
}
