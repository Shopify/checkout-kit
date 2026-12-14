import {
  expect,
  type ElementHandle,
  type FrameLocator,
  type Locator,
  type Page,
} from "@playwright/test";

/** The element's public `availability`, as the lab's tests read it. */
export interface LabAvailability {
  readonly state: "loading" | "ready" | "unavailable";
  readonly wallets?: ReadonlyArray<string>;
  readonly failed?: ReadonlyArray<string>;
  readonly reason?: string;
}

/** The element's public `error`. */
export type LabError = { readonly code: string; readonly message?: string } | undefined;

interface LabElement extends HTMLElement {
  availability: LabAvailability;
  error: LabError;
  walletCount: number | undefined;
  layout: string;
  variantId?: string;
  sellingPlanId?: string;
}

/** A lab timeline entry, as data: what the lab, its fake adapter and the element did. */
export interface LabEvent {
  readonly source: "action" | "adapter" | "event" | "wallet";
  readonly name: string;
  readonly detail: Readonly<Record<string, boolean | number | string>>;
}

interface LabEventsWindow {
  walletsLabEvents: LabEvent[];
}

/** The element's box and its parts' heights, for checks that the page doesn't shift. */
export interface LabLayout {
  /** The element's own height. */
  readonly element: number;
  /** The wallets' slot, which shows the adapter's mount: the wallets that painted. */
  readonly wallets: number;
  /** The loading skeleton's height, or 0 once it's gone. */
  readonly skeleton: number;
}

/** What `watchWallets` saw since it started. */
export interface WalletWatch {
  /** Whether a loading skeleton was added. */
  readonly skeleton: boolean;
  /** Every availability state seen. */
  readonly states: ReadonlyArray<string>;
}

type WatchedElement = LabElement & { readWalletWatch?: () => WalletWatch };

/**
 * The wallets lab: its controls (the merchant's inputs and the fake adapter's scenario), the
 * `<shopify-accelerated-checkout-buttons>` element it mounts, and the parts of that element the
 * tests read. The lab fakes the two things the element sits between: the merchant's page around
 * it, and the wallet runtime and Shopify APIs behind it, so specs exercise only Checkout Kit's
 * own code. Specs reach the page only through this class.
 *
 * @example
 * ```ts
 * test("shows the notice", async ({ walletsLab }) => {
 *   await walletsLab.goto();
 *   await walletsLab.sellingPlan.check();
 *   await expect(walletsLab.notice).toBeVisible();
 * });
 * ```
 */
export class WalletsLabPage {
  // The merchant's inputs.
  readonly buyNowFlow: Locator;
  readonly cartFlow: Locator;
  readonly variant: Locator;
  readonly sellingPlan: Locator;
  readonly layout: Locator;
  readonly walletCount: Locator;

  // The fake adapter's scenario.
  readonly scenario: Locator;
  readonly adapterDelay: Locator;
  readonly activation: Locator;

  // The lab's actions.
  readonly releaseLoading: Locator;
  readonly notifyCart: Locator;
  readonly remountElement: Locator;
  readonly sendInvalidConfiguration: Locator;
  readonly setInvalidAttributes: Locator;
  readonly toggleSecondElement: Locator;

  // What the lab shows about the element.
  readonly configurationPreview: Locator;
  readonly availabilityBadge: Locator;
  /** The inspector's last error event: `none`, or its code. */
  readonly inspectorError: Locator;

  // The merchant's container and the element in it.
  readonly merchantContainer: Locator;
  readonly element: Locator;
  readonly wallets: Locator;
  readonly skeleton: Locator;
  readonly skeletonSlots: Locator;
  readonly notice: Locator;
  readonly noticeLinks: Locator;
  readonly dialog: Locator;
  readonly dialogHeading: Locator;
  readonly dialogFrame: Locator;
  readonly morePaymentOptions: Locator;

  // A second element, in cart mode, that the lab can mount below the first.
  readonly secondElement: Locator;
  readonly secondWallets: Locator;

  constructor(readonly page: Page) {
    this.buyNowFlow = page.getByRole("radio", { name: /Buy now/ });
    this.cartFlow = page.getByRole("radio", { name: /Existing cart/ });
    // A label that wraps a select also names it with its current value, so names are patterns.
    this.variant = page.getByRole("combobox", { name: /Variant/ });
    this.sellingPlan = page.getByRole("checkbox", { name: /Selling plan/ });
    this.layout = page.getByRole("combobox", { name: /Layout/ });
    this.walletCount = page.getByRole("spinbutton", { name: /Wallet count/ });

    this.scenario = page.getByRole("combobox", { name: /Adapter behavior/ });
    this.adapterDelay = page.getByRole("combobox", { name: /Adapter delay/ });
    this.activation = page.getByRole("combobox", { name: /Activation result/ });

    this.releaseLoading = page.getByRole("button", { name: "Release held loading" });
    this.notifyCart = page.getByRole("button", { name: "Send cartUpdated()" });
    this.remountElement = page.getByRole("button", { name: "Disconnect / remount" });
    this.sendInvalidConfiguration = page.getByRole("button", { name: "Send invalid configure()" });
    this.setInvalidAttributes = page.getByRole("button", { name: "Set invalid attributes ×3" });
    this.toggleSecondElement = page.getByRole("button", { name: /second element/ });

    this.configurationPreview = page.locator("#configuration-preview");
    this.availabilityBadge = page.locator("#availability-badge");
    this.inspectorError = page.locator("#state-error");

    this.merchantContainer = page.locator("#wallet-element-mount");
    this.element = this.merchantContainer.locator("shopify-accelerated-checkout-buttons");
    // The fake adapter's wallets have no role of their own beyond button, shared with the
    // dialog's close button, so their class tells them apart.
    this.wallets = this.element.locator(".fixture-wallet");
    this.skeleton = this.element.locator(".skeleton-grid");
    this.skeletonSlots = this.skeleton.locator(".skeleton-slot");
    this.notice = this.element.locator('[part="buyer-consent"]');
    this.noticeLinks = this.notice.locator('[part="buyer-consent-link"]');
    this.dialog = this.element.locator("dialog");
    this.dialogHeading = this.dialog.getByRole("heading");
    this.dialogFrame = this.dialog.locator("iframe");
    this.morePaymentOptions = this.element.getByRole("link", { name: "More payment options" });

    this.secondElement = page.locator("#second-element-mount shopify-accelerated-checkout-buttons");
    this.secondWallets = this.secondElement.locator(".fixture-wallet");
  }

  /** A fake wallet by its label, such as `Shop Pay`. */
  wallet(name: string): Locator {
    return this.wallets.filter({ hasText: name });
  }

  /**
   * The lab's entries from `source` named `name` since the page loaded, oldest first, as data.
   * The lab records each one as its inspector's timeline does, without the timeline's limit.
   */
  events(source: LabEvent["source"], name: string): Promise<LabEvent[]> {
    return this.page.evaluate(
      (wanted) =>
        (window as unknown as LabEventsWindow).walletsLabEvents.filter(
          (event) => event.source === wanted.source && event.name === wanted.name,
        ),
      { source, name },
    );
  }

  /**
   * The names of the lab's entries from `source` that are among `names`, in the order they were
   * recorded, so a spec can assert what happened in what order.
   */
  eventSequence(source: LabEvent["source"], names: readonly string[]): Promise<string[]> {
    return this.page.evaluate(
      (wanted) =>
        (window as unknown as LabEventsWindow).walletsLabEvents
          .filter((event) => event.source === wanted.source && wanted.names.includes(event.name))
          .map((event) => event.name),
      { source, names: [...names] },
    );
  }

  /** How many entries from `source` named `name` the lab has recorded. */
  async eventCount(source: LabEvent["source"], name: string): Promise<number> {
    return (await this.events(source, name)).length;
  }

  /** The detail of the latest entry from `source` named `name`. */
  async latestEvent(
    source: LabEvent["source"],
    name: string,
  ): Promise<LabEvent["detail"] | undefined> {
    return (await this.events(source, name)).at(-1)?.detail;
  }

  /** The page a framed dialog shows. */
  get dialogPage(): FrameLocator {
    return this.page.frameLocator("shopify-accelerated-checkout-buttons dialog iframe");
  }

  async goto(): Promise<void> {
    await this.page.goto("/");
  }

  /** Opens the lab and waits for the default scenario's wallets. */
  async gotoReady(): Promise<void> {
    await this.goto();
    await expect(this.wallets.first()).toBeVisible();
  }

  /** Opens the lab and waits until its first setup has settled: one adapter start, ready. */
  async gotoSettled(): Promise<void> {
    await this.gotoReady();
    await expect(this.availabilityBadge).toHaveText("ready");
    await expect.poll(() => this.eventCount("adapter", "start")).toBe(1);
  }

  /**
   * Paints two of four expected wallets and holds the outcome, as Portable Wallets does on a
   * device that can't show every configured wallet (the lab's "device-ineligible" scenario), in a
   * product page's column narrow enough that four skeleton slots wrap to two rows.
   */
  async holdPaintedBeforeReady(): Promise<void> {
    await this.goto();
    await this.setColumnWidth(360);
    await this.adapterDelay.selectOption("0");
    // Above Buy Now's default of one, so the scenario's four expected wallets aren't capped.
    await this.setWalletCount(4);
    await this.scenario.selectOption("device-ineligible");
    await expect(this.wallets).toHaveCount(2);
    // The lab enables its release control only while the adapter holds the outcome.
    await expect(this.releaseLoading).toBeEnabled();
    await expect.poll(async () => (await this.availability()).state).toBe("loading");
  }

  /**
   * Holds loading before the bootstrap, so the skeleton stays on screen, for `walletCount` (or
   * the default when `undefined`) and `layout`.
   */
  async holdSkeleton(
    walletCount: number | undefined,
    layout: "horizontal" | "vertical",
  ): Promise<void> {
    await this.goto();
    await this.scenario.selectOption("slow-ready");
    await this.layout.selectOption(layout);
    await this.setWalletCount(walletCount);
    await expect.poll(() => this.presentation()).toEqual({ walletCount, layout });
    await expect(this.skeletonSlots).toHaveCount(1);
    await expect(this.releaseLoading).toBeEnabled();
  }

  /**
   * Holds loading after the bootstrap, so the expanded skeleton stays on screen, for `walletCount`
   * and `layout`.
   */
  async holdExpandedSkeleton(
    walletCount: number,
    layout: "horizontal" | "vertical",
  ): Promise<void> {
    await this.goto();
    await this.adapterDelay.selectOption("0");
    await this.scenario.selectOption("slow-after-bootstrap");
    await this.layout.selectOption(layout);
    await this.setWalletCount(walletCount);
    await expect.poll(() => this.presentation()).toEqual({ walletCount, layout });
    await expect(this.skeletonSlots).toHaveCount(walletCount);
    await expect(this.releaseLoading).toBeEnabled();
  }

  /** The element's `availability`, or another element's, such as `secondElement`. */
  availability(element: Locator = this.element): Promise<LabAvailability> {
    return element.evaluate((node: LabElement) => node.availability);
  }

  /** The element's `error`, or another element's. */
  error(element: Locator = this.element): Promise<LabError> {
    return element.evaluate((node: LabElement) => node.error);
  }

  /**
   * Sets `variantId` and then `sellingPlanId` in one task, as a merchant's code does when a buyer
   * picks a variant with a plan: the element should take both in one update.
   */
  async setVariantAndSellingPlan(variantId: string, sellingPlanId: string): Promise<void> {
    await this.element.evaluate(
      (element: LabElement, buyNow) => {
        element.variantId = buyNow.variantId;
        element.sellingPlanId = buyNow.sellingPlanId;
      },
      { variantId, sellingPlanId },
    );
  }

  /** Waits for the page's next task, after the work an action queued has run. */
  async nextTask(): Promise<void> {
    await this.page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }

  /** The element's `walletCount` and `layout`, as it reads them. */
  presentation(): Promise<{ walletCount: number | undefined; layout: string }> {
    return this.element.evaluate((element: LabElement) => ({
      walletCount: element.walletCount,
      layout: element.layout,
    }));
  }

  /**
   * Types a wallet count, or clears the field for every wallet, and leaves it, as a person would,
   * so the lab applies it.
   */
  async setWalletCount(count: number | undefined): Promise<void> {
    await this.walletCount.fill(count === undefined ? "" : String(count));
    await this.walletCount.blur();
  }

  /** Narrows the merchant's container, as a product page's column does. */
  async setColumnWidth(pixels: number): Promise<void> {
    await this.merchantContainer.evaluate((element: HTMLElement, width) => {
      element.style.width = `${width}px`;
    }, pixels);
  }

  /** Sets CSS custom properties on the merchant's container; an absent value removes one. */
  async setMerchantProperties(
    names: ReadonlyArray<string>,
    values: Readonly<Record<string, string>>,
  ): Promise<void> {
    await this.merchantContainer.evaluate(
      (element: HTMLElement, properties) => {
        for (const name of properties.names) {
          const value = properties.values[name];
          if (value === undefined) element.style.removeProperty(name);
          else element.style.setProperty(name, value);
        }
      },
      { names: [...names], values },
    );
  }

  /** Adds a style sheet to the page, as a merchant's CSS would. */
  async addPageStyle(css: string): Promise<void> {
    await this.page.addStyleTag({ content: css });
  }

  /**
   * Answers the Storefront API's subscription policy query with `body`, or never answers when
   * `body` is null.
   */
  async stubSubscriptionPolicy(body: string | null): Promise<void> {
    await this.page.route("**/api/*/graphql.json", (route) =>
      body === null
        ? undefined
        : route.fulfill({ json: { data: { shop: { subscriptionPolicy: { body } } } } }),
    );
  }

  /** Answers the lab's synthetic merchant-of-record pages with `html`. */
  async stubMerchantOfRecordPages(html: string): Promise<void> {
    await this.page.route("https://merchant-of-record.example.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: html }),
    );
  }

  /** Whether the dialog is modal: the page behind it is inert. */
  isDialogModal(): Promise<boolean> {
    return this.dialog.evaluate((element) => element.matches(":modal"));
  }

  /** The page's computed overflow, on the inline and block axes. */
  pageOverflow(): Promise<[string, string]> {
    return this.page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return [style.overflowX, style.overflowY] as [string, string];
    });
  }

  /** The overflow the page's own scripts set inline, on each axis. */
  pageInlineOverflow(): Promise<[string, string]> {
    return this.page.evaluate(() => {
      const { style } = document.documentElement;
      return [style.overflowX, style.overflowY] as [string, string];
    });
  }

  /** Locks the page's vertical scroll, as a cart drawer does. */
  async lockPageScrollY(): Promise<void> {
    await this.page.evaluate(() => (document.documentElement.style.overflowY = "hidden"));
  }

  /** Removes the element from the page, as a framework does when its component unmounts. */
  async removeElement(): Promise<void> {
    await this.element.evaluate((element) => element.remove());
  }

  /** Sets the element's `telemetry` attribute. */
  async setTelemetry(value: "true" | "false"): Promise<void> {
    await this.element.evaluate(
      (element, telemetry) => element.setAttribute("telemetry", telemetry),
      value,
    );
  }

  /** Reports the page hidden or visible, as a tab switch does: headless Chromium never hides it. */
  async setVisibility(state: "hidden" | "visible"): Promise<void> {
    await this.page.evaluate((visibility) => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => visibility,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
  }

  /**
   * Whether `document.querySelector` finds a wallet, as a wallet provider's SDK looks for its
   * button. It doesn't look inside shadow roots.
   */
  documentFindsWallet(): Promise<boolean> {
    return this.page.evaluate(
      () => document.querySelector("shopify-accelerated-checkout-buttons .fixture-wallet") !== null,
    );
  }

  /** The heights of the element, its painted wallets and its skeleton. */
  layoutHeights(): Promise<LabLayout> {
    return this.element.evaluate((element: HTMLElement) => {
      const container = (element.shadowRoot ?? element).querySelector(".wallets");
      const children = Array.from(container?.children ?? []) as HTMLElement[];
      const wallets = children.find((child) => !child.classList.contains("skeleton-grid"));
      const skeleton = children.find((child) => child.classList.contains("skeleton-grid"));
      return {
        element: element.getBoundingClientRect().height,
        wallets: wallets?.getBoundingClientRect().height ?? 0,
        skeleton: skeleton?.getBoundingClientRect().height ?? 0,
      };
    });
  }

  /**
   * Starts watching the element for a loading skeleton and for any availability other than the
   * current one. Returns the first rendered wallet, to check later that it's the same node.
   */
  async watchWallets(): Promise<{
    wallet: ElementHandle<HTMLElement | SVGElement>;
    read: () => Promise<WalletWatch>;
  }> {
    const wallet = await this.wallets.first().elementHandle();
    if (!wallet) throw new Error("No rendered fixture wallet");
    await this.element.evaluate((element: WatchedElement) => {
      const watch = { skeleton: false, states: [element.availability.state] as string[] };
      const sample = () => {
        if (!watch.states.includes(element.availability.state)) {
          watch.states.push(element.availability.state);
        }
      };
      const observer = new MutationObserver((records) => {
        sample();
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (
              node instanceof Element &&
              (node.matches(".skeleton-grid") || node.querySelector(".skeleton-grid"))
            ) {
              watch.skeleton = true;
            }
          }
        }
      });
      const options = { childList: true, subtree: true };
      observer.observe(element, options);
      if (element.shadowRoot) observer.observe(element.shadowRoot, options);
      const frame = () => {
        sample();
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      element.readWalletWatch = () => ({ ...watch, states: [...watch.states] });
    });
    return {
      wallet,
      read: () =>
        this.element.evaluate((element: WatchedElement) => {
          if (!element.readWalletWatch) throw new Error("The element is not watched");
          return element.readWalletWatch();
        }),
    };
  }

  /** Activates a wallet and returns what its getCart received: the wallet and the inputs. */
  async activateWallet(name: string): Promise<LabEvent["detail"] | undefined> {
    const before = await this.eventCount("wallet", "getCart:resolved");
    await this.wallet(name).click();
    await expect.poll(() => this.eventCount("wallet", "getCart:resolved")).toBe(before + 1);
    return this.latestEvent("wallet", "getCart:resolved");
  }

  /** The More payment options link's computed look, and its gap below the lowest wallet. */
  morePaymentOptionsStyle(): Promise<{
    fontSize: number;
    pageFontSize: number;
    marginTop: number;
    textDecoration: string;
    textAlign: string;
    gap: number;
  }> {
    return this.morePaymentOptions.evaluate((anchor) => {
      const style = getComputedStyle(anchor);
      const element = anchor.closest("shopify-accelerated-checkout-buttons");
      if (!element) throw new Error("The link isn't inside the buttons.");
      const wallets = [...element.querySelectorAll(".fixture-wallet")];
      const lowestWallet = Math.max(
        ...wallets.map((wallet) => wallet.getBoundingClientRect().bottom),
      );
      return {
        fontSize: parseFloat(style.fontSize),
        pageFontSize: parseFloat(getComputedStyle(element).fontSize),
        marginTop: parseFloat(style.marginTop),
        textDecoration: style.textDecorationLine,
        textAlign: style.textAlign,
        gap: anchor.getBoundingClientRect().top - lowestWallet,
      };
    });
  }
}
