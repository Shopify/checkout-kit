import type {
  WalletAdapter,
  WalletAdapterBootstrapReport,
  WalletAdapterBuyerConsentReport,
  WalletAdapterCartContext,
  WalletAdapterError,
  WalletAdapterGetCartReport,
  WalletAdapterRequest,
  WalletAdapterSetupErrorReport,
} from "./wallets-adapter";
import {
  onlyBuyNowVariantOrPlanChanged,
  sameWalletConfiguration,
  type ResolvedWalletConfiguration,
} from "./wallets-configuration";
import type { TelemetryWalletsCartUpdateReason } from "./wallets-metrics.types";
import { abortError } from "./wallets-abort";
import type { TelemetryExceptionBoundary } from "./wallets-metrics";
import { addLightDomStyles } from "./wallets-light-dom-styles";
import { createWalletsSkeleton, type WalletsSkeleton } from "./wallets-skeleton";
import {
  renderConsentNotice,
  type WalletBuyerConsent,
  type WalletConsentLink,
  type WalletConsentNotice,
} from "./wallets-buyer-consent";
import {
  DEFAULT_CLOSE_LABEL,
  fetchSubscriptionPolicy,
  openPolicyDialog,
  type PolicyDialog,
} from "./wallets-consent-dialog";

interface ActiveWalletSession {
  // Replaced when a new variant or selling plan is applied in place.
  configuration: ResolvedWalletConfiguration;
  readonly controller: AbortController;
  readonly mount: HTMLDivElement;
  readonly skeleton: WalletsSkeleton;
  readonly observer: WalletSessionObserver;
  readonly cartUpdate: {
    pending: boolean;
    scheduled: boolean;
    running: boolean;
  };
  ready: boolean;
  settled: boolean;
  // The latest `disabled`. It can change before the adapter's session exists (for example from
  // an error listener during `loading()`), so the start request reads it rather than the
  // configuration's snapshot.
  disabled: boolean;
  /** The bootstrap's consent notices, from the ready outcome. */
  buyerConsent: WalletBuyerConsent;
  /** Cart mode: whether the cart has a selling plan, from setup and each cart update. */
  cartHasSellingPlan: boolean;
  /**
   * Cart mode: the cart may have gained a selling plan that couldn't be read yet (an update was
   * queued while loading, or one failed). Cleared when an update succeeds.
   */
  cartSellingPlanUnknown: boolean;
  /** True while a selling plan applies without its notice, which keeps the wallets disabled. */
  consentBlocked: boolean;
  /** True while that block is the fail-safe's (counted once), not a wait for an update in flight. */
  consentFailSafeCounted: boolean;
  /** Set by the adapter's early report, the one source of consent from then on. */
  consentReported: boolean;
  notice?: HTMLElement;
  /** The copy `notice` shows, so it's rebuilt only when that changes (and keeps keyboard focus). */
  renderedNotice?: WalletConsentNotice;
}

export interface WalletSessionObserver {
  readonly loading: () => void;
  readonly ready: (wallets: ReadonlyArray<string>, failed: ReadonlyArray<string>) => void;
  readonly unavailable: (reason: "no_wallet" | "setup_error", error?: WalletAdapterError) => void;
  readonly startRejected: () => void;
  readonly interactionError: (error: WalletAdapterError) => void;
  readonly bootstrapFinished: (report: WalletAdapterBootstrapReport) => void;
  readonly setupFailed: (report: WalletAdapterSetupErrorReport) => void;
  readonly getCartSettled: (report: WalletAdapterGetCartReport) => void;
  readonly clearInteractionError: () => void;
  readonly cartUpdateStarting: () => void;
  /** Once for each update that settles while its session is still ready. */
  readonly cartUpdateSettled: (reason: TelemetryWalletsCartUpdateReason) => void;
  /** Counts an exception the controller caught. Never throws. */
  readonly exception: (boundary: TelemetryExceptionBoundary) => void;
  /**
   * A selling plan applied without its consent notice, so the fail-safe kept the wallets from
   * the buyer: at setup (`initialization`), or by disabling them later (`interaction`).
   */
  readonly consentUnavailable: (phase: "initialization" | "interaction") => void;
  /**
   * Logs a warning for the merchant through the element's logger. Returns whether it logged, so
   * a page-wide "warn once" only counts warnings that someone could see.
   */
  readonly warn: (message: string) => boolean;
}

function escapedTask(observer: WalletSessionObserver): (error: unknown) => void {
  return (error) => {
    observer.exception("task");
    // Then hand it to the page, as an uncaught exception would reach it.
    globalThis.reportError?.(error);
  };
}

/**
 * Runs one adapter session at a time. Each session gets a fresh mount, which lives in the host
 * element's light DOM and shows in the shadow root through a slot. The slot is assigned manually,
 * so it shows only the mount and never the page's own children, whatever their `slot` attribute.
 *
 * The mount stays in the page's document, like wallet buttons on the Online Store, because some
 * wallet providers find their container with `document.querySelector` and can't see into a shadow
 * root. Portable Wallets won't load such a wallet (Amazon Pay) inside one at all.
 */
export class WalletSessionController {
  readonly #adapter: WalletAdapter;
  readonly #root: HTMLElement;
  readonly #host: HTMLElement;
  readonly #slot: HTMLSlotElement;
  #active: ActiveWalletSession | undefined;
  /** The open policy dialog, which every teardown disposes. */
  #policyDialog: PolicyDialog | undefined;

  /**
   * @param root - The shadow root's container for the skeleton and the wallets' slot. Its shadow
   *   root must use `slotAssignment: "manual"`.
   * @param host - The element whose light DOM holds the mount.
   */
  constructor(adapter: WalletAdapter, root: HTMLElement, host: HTMLElement) {
    this.#adapter = adapter;
    this.#root = root;
    this.#host = host;
    this.#slot = document.createElement("slot");
  }

  matches(configuration: ResolvedWalletConfiguration): boolean {
    return (
      this.#active !== undefined &&
      this.#isCurrent(this.#active) &&
      sameWalletConfiguration(this.#active.configuration, configuration)
    );
  }

  invalidate(): void {
    this.#active?.controller.abort();
  }

  start(configuration: ResolvedWalletConfiguration, observer: WalletSessionObserver): void {
    void this.#start(configuration, observer).catch(escapedTask(observer));
  }

  cartUpdated(cartId: string | undefined): void {
    const session = this.#active;
    const sessionCartId = session?.configuration.inputs.cartId;
    if (!session || !cartId || cartId !== sessionCartId) return;
    if (!this.#adapter.cartUpdated) {
      if (this.#isReady(session)) session.observer.cartUpdateStarting();
      return;
    }

    session.cartUpdate.pending = true;
    // During loading, after the early consent report, wallets may already be painted and usable,
    // and the update only runs once setup settles. The cart may have gained a selling plan, so
    // show the notice now, or keep the wallets disabled without it.
    if (!session.settled && session.consentReported) {
      session.cartSellingPlanUnknown = true;
      this.#applyConsent(session);
    }
    this.#scheduleCartUpdate(session);
  }

  /** Applies the element's `disabled` to the running buttons in place, without a new session. */
  setDisabled(disabled: boolean): void {
    const session = this.#active;
    if (!session || !this.#isCurrent(session)) return;
    session.disabled = disabled;
    try {
      this.#adapter.setDisabled?.(disabled || session.consentBlocked);
    } catch {
      // Private adapter updates must not interrupt the element.
    }
  }

  /**
   * Applies a new Buy now variant or selling plan to the ready buttons in place, when nothing
   * else in the configuration changed and the adapter takes it (a variant of the same product).
   * Returns `false` otherwise, and the caller sets the buttons up again.
   */
  updateBuyNow(configuration: ResolvedWalletConfiguration): boolean {
    const session = this.#active;
    if (
      !session ||
      !this.#isReady(session) ||
      configuration.mode !== "buy_now" ||
      !onlyBuyNowVariantOrPlanChanged(session.configuration, configuration)
    ) {
      return false;
    }
    let applied: boolean;
    try {
      applied = this.#adapter.updateBuyNow?.(configuration.inputs) === true;
    } catch {
      // Private adapter updates must not interrupt the element; new buttons take the new inputs.
      applied = false;
    }
    if (applied) {
      session.configuration = configuration;
      // A selling plan selected or cleared in place shows or removes the consent notice.
      this.#applyConsent(session);
    }
    return applied;
  }

  stop(): void {
    const session = this.#active;
    this.#active = undefined;

    if (session) session.cartUpdate.pending = false;

    try {
      if (session) {
        try {
          session.controller.abort();
        } finally {
          this.#adapter.stop();
        }
      }
    } catch {
      // Private adapter teardown must not interrupt element cleanup.
    } finally {
      this.#clearWallets(session?.mount);
    }
  }

  async #start(
    configuration: ResolvedWalletConfiguration,
    observer: WalletSessionObserver,
  ): Promise<void> {
    this.stop();

    const mount = document.createElement("div");
    const session: ActiveWalletSession = {
      configuration,
      controller: new AbortController(),
      mount,
      skeleton: createWalletsSkeleton(this.#root),
      observer,
      cartUpdate: {
        pending: false,
        scheduled: false,
        running: false,
      },
      ready: false,
      settled: false,
      disabled: configuration.disabled,
      buyerConsent: {},
      cartHasSellingPlan: false,
      cartSellingPlanUnknown: false,
      consentBlocked: false,
      consentFailSafeCounted: false,
      consentReported: false,
    };
    this.#active = session;
    this.#root.replaceChildren(this.#slot);
    addLightDomStyles(this.#host.ownerDocument);
    this.#host.append(session.mount);
    this.#slot.assign(session.mount);
    session.skeleton.show(configuration.walletCount, configuration.layout);
    const stopWatchingPaint = clearSkeletonWhenWalletsPaint(
      session.mount,
      session.skeleton,
      session.controller.signal,
    );

    observer.loading();
    if (!this.#isCurrent(session)) return;

    // The adapter drops what these callbacks throw, so count it first.
    const counted =
      <T, R = void>(callback: (value: T) => R) =>
      (value: T): R => {
        try {
          return callback(value);
        } catch (error) {
          observer.exception("observer");
          throw error;
        }
      };

    try {
      const setupReporting = {
        reportBootstrap: counted((report: WalletAdapterBootstrapReport) => {
          if (this.#isCurrent(session) && !session.settled) observer.bootstrapFinished(report);
        }),
        reportSetupError: counted((report: WalletAdapterSetupErrorReport) => {
          if (this.#isCurrent(session) && !session.settled) observer.setupFailed(report);
        }),
        reportGetCart: counted((report: WalletAdapterGetCartReport) => {
          if (this.#isCurrent(session)) observer.getCartSettled(report);
        }),
        // Before the wallets can render: show the notice, or keep them disabled without it.
        reportBuyerConsent: counted((report: WalletAdapterBuyerConsentReport) => {
          if (!this.#isCurrent(session) || session.settled) return;
          session.consentReported = true;
          session.buyerConsent = report.buyerConsent;
          session.cartHasSellingPlan = report.hasSellingPlan === true;
          // A cart update queued while loading may have added a selling plan the bootstrap's cart
          // doesn't show yet.
          if (session.cartUpdate.pending) session.cartSellingPlanUnknown = true;
          this.#applyConsent(session);
        }),
      };
      const commonRequest = {
        credentials: configuration.credentials,
        walletCount: configuration.walletCount,
        layout: configuration.layout,
        disabled: session.disabled,
        mount: session.mount,
        signal: session.controller.signal,
        warn: counted((message: string) => observer.warn(message)),
        reportExpectedWalletCount: counted((count: number) => {
          if (this.#isCurrent(session)) session.skeleton.resize(count);
        }),
        onError: counted((error: WalletAdapterError) => {
          if (this.#isReady(session)) observer.interactionError(error);
        }),
        ...setupReporting,
      };
      // TODO: Clear cart-mode interaction errors when Portable Wallets reports a new attempt; cart
      // mode has no getCart start hook.
      const request: WalletAdapterRequest =
        configuration.mode === "cart"
          ? {
              ...commonRequest,
              mode: "cart",
              inputs: configuration.inputs,
            }
          : {
              ...commonRequest,
              mode: "buy_now",
              inputs: configuration.inputs,
              hideMorePaymentOptions: configuration.hideMorePaymentOptions,
              getCart: async (...args) => {
                if (this.#isReady(session)) observer.clearInteractionError();
                if (!this.#isCurrent(session)) throw abortError();
                return configuration.getCart(...args);
              },
            };
      const outcome = await this.#adapter.start(request);
      if (!this.#isCurrent(session)) return;
      session.settled = true;
      stopWatchingPaint();

      // The early report, when the adapter made one, stays the source: the outcome may omit it.
      if (outcome.status === "ready" && !session.consentReported) {
        session.buyerConsent = outcome.buyerConsent ?? {};
        session.cartHasSellingPlan = outcome.hasSellingPlan === true;
      }
      // A cart update queued while loading may have added a selling plan; it runs after ready.
      if (session.cartUpdate.pending) session.cartSellingPlanUnknown = true;
      // A cart or Buy now variant known to need a consent notice never shows wallets without it:
      // always for a Managed Markets buyer, and when it's known to have a selling plan. One that may have a
      // selling plan (an update pending) starts disabled instead; see `#applyConsent`.
      const { managedMarkets } = session.buyerConsent;
      const missingConsent =
        managedMarkets === null ||
        (managedMarkets === undefined &&
          this.#sellingPlanState(session) === "yes" &&
          !session.buyerConsent.subscription);
      if (outcome.status === "ready" && outcome.wallets.length > 0 && missingConsent) {
        observer.consentUnavailable("initialization");
      }
      if (outcome.status === "ready" && outcome.wallets.length > 0 && !missingConsent) {
        session.ready = true;
        session.skeleton.clear();
        this.#applyConsent(session);
        observer.ready(outcome.wallets, outcome.failed ?? []);
        if (session.cartUpdate.pending) this.#scheduleCartUpdate(session);
        return;
      }

      const reason = outcome.status === "ready" ? "no_wallet" : outcome.reason;
      if (reason === "setup_error") {
        this.stop();
      } else {
        // Preserve the terminal configuration marker while releasing adapter
        // resources so equivalent no-wallet input remains deterministic.
        session.cartUpdate.pending = false;
        this.#releaseAdapter();
        this.#clearWallets(session.mount);
      }
      observer.unavailable(reason, outcome.status === "unavailable" ? outcome.error : undefined);
    } catch {
      if (!this.#isCurrent(session)) return;
      session.settled = true;
      this.stop();
      observer.startRejected();
    }
  }

  /** Empties the shadow root's container and removes the mount from the host's light DOM. */
  #clearWallets(mount: HTMLElement | undefined): void {
    // Removing an open dialog fires no `close`, so release its hold on the page first.
    this.#policyDialog?.dispose();
    this.#policyDialog = undefined;
    this.#root.replaceChildren();
    mount?.remove();
  }

  #releaseAdapter(): void {
    try {
      this.#adapter.stop();
    } catch {
      // Private adapter teardown must not interrupt element cleanup.
    }
  }

  #scheduleCartUpdate(session: ActiveWalletSession): void {
    if (!this.#isReady(session) || session.cartUpdate.scheduled || session.cartUpdate.running) {
      return;
    }

    session.cartUpdate.scheduled = true;
    queueMicrotask(() => {
      session.cartUpdate.scheduled = false;
      void this.#runCartUpdate(session).catch(escapedTask(session.observer));
    });
  }

  async #runCartUpdate(session: ActiveWalletSession): Promise<void> {
    if (session.cartUpdate.running || !this.#isReady(session)) return;

    session.cartUpdate.pending = false;
    session.cartUpdate.running = true;
    session.observer.cartUpdateStarting();
    // Without consent copy, the wallets stay disabled until the update settles.
    this.#applyConsent(session);

    try {
      if (!this.#isReady(session)) return;
      const { reason, context } = await this.#cartUpdate();
      if (!this.#isReady(session)) return;
      if (reason === "none") {
        // An update may settle without a context: then the cart's selling plan is no better known.
        if (context) {
          session.cartSellingPlanUnknown = false;
          session.cartHasSellingPlan = context.hasSellingPlan;
        }
      } else {
        // The cart may have gained a selling plan that couldn't be read. Until an update succeeds,
        // assume it may have one: show the notice, or keep the wallets disabled without it.
        session.cartSellingPlanUnknown = true;
      }
      this.#applyConsent(session);
      session.observer.cartUpdateSettled(reason);
    } finally {
      session.cartUpdate.running = false;
      if (this.#isReady(session)) this.#applyConsent(session);
      if (session.cartUpdate.pending && this.#isReady(session)) {
        this.#scheduleCartUpdate(session);
      }
    }
  }

  async #cartUpdate(): Promise<{
    reason: TelemetryWalletsCartUpdateReason;
    context?: WalletAdapterCartContext;
  }> {
    try {
      const context = await this.#adapter.cartUpdated?.();
      return { reason: "none", context: isCartContext(context) ? context : undefined };
    } catch (error) {
      return { reason: (error as Error | null)?.name === "TimeoutError" ? "timeout" : "error" };
    }
  }

  /**
   * The notice that applies: a Managed Markets buyer's in every case, as on Online Store, or
   * else the subscription notice while a selling plan applies (Buy now with a `sellingPlanId`, or a
   * cart with a selling plan). `undefined` when no notice applies; `null` when one applies but the
   * bootstrap's copy is missing or couldn't be read.
   */
  #requiredNotice(session: ActiveWalletSession): HTMLElement | null | undefined {
    const { managedMarkets, subscription } = session.buyerConsent;
    let notice: WalletConsentNotice | null | undefined = managedMarkets;
    if (notice === undefined) {
      if (this.#sellingPlanState(session) === "no") return undefined;
      notice = subscription;
    }
    if (!notice) return null;
    session.notice ??= createNoticeElement();
    if (session.renderedNotice !== notice) {
      const framed = notice === managedMarkets;
      renderConsentNotice(notice, session.notice, (link, anchor) =>
        this.#openPolicy(session, link, anchor, framed),
      );
      session.renderedNotice = notice;
    }
    return session.notice;
  }

  /**
   * Shows a policy in a dialog over the page, so the buyer keeps their place. The subscription
   * policy comes from the Storefront API with the element's own store domain and token; Managed
   * Markets' pages are `framed` from their own site, as on Online Store.
   */
  #openPolicy(
    session: ActiveWalletSession,
    link: WalletConsentLink,
    anchor: HTMLElement,
    framed: boolean,
  ): void {
    if (!this.#isCurrent(session) || this.#policyDialog?.element.open) return;
    if (framed) {
      this.#policyDialog = openPolicyDialog(this.#root, {
        link,
        closeLabel: session.buyerConsent.closeLabel ?? DEFAULT_CLOSE_LABEL,
        trigger: anchor,
        framed: true,
      });
      return;
    }
    const { storeDomain, country, language } = session.configuration.inputs;
    const storefrontAccessToken = session.configuration.credentials.storefrontAccessToken;
    this.#policyDialog = openPolicyDialog(this.#root, {
      link,
      closeLabel: session.buyerConsent.closeLabel ?? DEFAULT_CLOSE_LABEL,
      trigger: anchor,
      load: (signal) =>
        storefrontAccessToken
          ? fetchSubscriptionPolicy({
              storeDomain,
              storefrontAccessToken,
              country,
              language,
              signal,
            })
          : Promise.resolve(undefined),
    });
  }

  /**
   * Whether a selling plan applies: `yes` (Buy now with a `sellingPlanId`, or a cart known to
   * have one), `maybe` (a cart whose plan couldn't be read yet), `in_flight` (a cart update is
   * running and there's no copy, so the wallets wait for it), or `no`.
   */
  #sellingPlanState(session: ActiveWalletSession): "yes" | "maybe" | "in_flight" | "no" {
    if (session.configuration.mode === "buy_now") {
      return session.configuration.inputs.sellingPlanId === undefined ? "no" : "yes";
    }
    // Unknown first: an update queued during loading may have removed the plan the bootstrap saw,
    // so setup keeps the wallets disabled until it runs, rather than showing no wallets.
    if (session.cartSellingPlanUnknown) return "maybe";
    if (session.cartHasSellingPlan) return "yes";
    // With copy, the notice keeps its state until the update settles (the window the docs
    // describe); without it, the wallets wait.
    const updating = session.cartUpdate.running || session.cartUpdate.pending;
    if (updating && !session.buyerConsent.subscription) return "in_flight";
    return "no";
  }

  /**
   * Shows the notice that applies under the wallets, or removes it. If a selling plan applies but
   * its notice is missing (a cart that gained a subscription after setup), the wallets stay
   * disabled until it no longer applies.
   */
  #applyConsent(session: ActiveWalletSession): void {
    const notice = this.#requiredNotice(session);
    if (notice) {
      if (notice.parentNode !== this.#root) this.#root.append(notice);
    } else {
      session.notice?.remove();
    }

    const blocked = notice === null;
    // The fail-safe kept wallets from a Managed Markets buyer, or from a cart or Buy now variant
    // that has, or may have, a selling plan: counted once each time it starts, also when a wait for an update in
    // flight turns into it. It counts only once the buttons are ready, so one that starts during
    // setup counts at ready.
    const failSafe =
      blocked &&
      (session.buyerConsent.managedMarkets === null ||
        this.#sellingPlanState(session) !== "in_flight");
    if (!failSafe) {
      session.consentFailSafeCounted = false;
    } else if (session.ready && !session.consentFailSafeCounted) {
      session.observer.consentUnavailable("interaction");
      session.consentFailSafeCounted = true;
    }
    if (blocked === session.consentBlocked) return;
    session.consentBlocked = blocked;
    try {
      this.#adapter.setDisabled?.(session.disabled || blocked);
    } catch {
      // Private adapter updates must not interrupt the element.
    }
  }

  #isReady(session: ActiveWalletSession): boolean {
    return this.#isCurrent(session) && session.ready;
  }

  #isCurrent(session: ActiveWalletSession): boolean {
    return this.#active === session && !session.controller.signal.aborted;
  }
}

function createNoticeElement(): HTMLElement {
  const notice = document.createElement("small");
  notice.className = "buyer-consent";
  notice.setAttribute("part", "buyer-consent");
  return notice;
}

function isCartContext(value: unknown): value is WalletAdapterCartContext {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { hasSellingPlan?: unknown }).hasSellingPlan === "boolean"
  );
}

/**
 * The skeleton holds the wallets' space only until they show. An adapter can paint wallets before
 * it reports its outcome, and bootstrap's expected count can include wallets the device can't show,
 * so waiting for the outcome would leave the skeleton around and below painted wallets, then shift
 * the page when it goes. The first time the mount takes up space, the skeleton is cleared.
 * Returns a function that stops watching; aborting `signal` stops it too.
 */
function clearSkeletonWhenWalletsPaint(
  mount: HTMLElement,
  skeleton: WalletsSkeleton,
  signal: AbortSignal,
): () => void {
  if (typeof ResizeObserver === "undefined") return () => {};
  const stopWatching = (): void => {
    observer.disconnect();
    signal.removeEventListener("abort", stopWatching);
  };
  const observer = new ResizeObserver(([entry]) => {
    // The entry's border box ignores transforms on ancestors and needs no extra layout read.
    // Browsers without borderBoxSize (Safari before 15.4) skip this and clear at ready.
    if ((entry?.borderBoxSize?.[0]?.blockSize ?? 0) <= 0) return;
    stopWatching();
    skeleton.clear();
  });
  observer.observe(mount);
  signal.addEventListener("abort", stopWatching, { once: true });
  return stopWatching;
}
