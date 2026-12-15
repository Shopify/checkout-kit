/**
 * Loading skeleton: one decorative block sized by invisible slots, so it matches
 * the footprint of the wallet buttons that render later.
 */

import type { AcceleratedCheckoutLayout } from "./shopify-accelerated-checkout-buttons.types";

/** The wallet count is unknown before bootstrap, so the loading block starts at one row. */
const PRE_BOOTSTRAP_SLOT_COUNT = 1;

/**
 * The controller shows the block while loading, resizes it at bootstrap, and clears it when
 * wallets first paint, or at ready.
 */
export interface WalletsSkeleton {
  /** Shows one row until bootstrap reports a count. */
  show(walletCount: number | undefined, layout: AcceleratedCheckoutLayout): void;
  /**
   * Resizes to the reported count, capped by `walletCount`, and animates the height change.
   * Does nothing for counts that aren't whole, non-negative numbers, or once cleared or detached.
   */
  resize(expectedWalletCount: number): void;
  clear(): void;
}

const ROOT_CLASS = "skeleton-grid";
const SLOT_CLASS = "skeleton-slot";
/** Read by the stylesheet's per-count wrapping rules. */
const SLOT_COUNT_ATTRIBUTE = "data-slot-count";
const VERTICAL_CLASS = `${ROOT_CLASS}--vertical`;
/** Wraps like the wallet buttons' grid; set for horizontal layouts of up to six wallets. */
const WRAP_CLASS = `${ROOT_CLASS}--wrap`;
/** Seven or more wallets stack one per row. */
const MAX_WRAPPING_COUNT = 6;
const RESIZING_CLASS = `${ROOT_CLASS}--resizing`;
/** Cleans up if `transitionend` never fires. */
const RESIZE_CLEANUP_FALLBACK_MS = 400;

export function createWalletsSkeleton(host: HTMLElement): WalletsSkeleton {
  let root: HTMLElement | null = null;
  let finishResize: (() => void) | null = null;
  // `undefined` for every wallet.
  let walletCount: number | undefined;
  let vertical = false;

  const prefersReducedMotion = (): boolean =>
    host.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
    false;

  /** Transitions from `from` to `to`, then drops the inline height so width changes still apply. */
  const animateHeight = (grid: HTMLElement, from: number, to: number): void => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onEnd = (event: TransitionEvent): void => {
      if (event.target === grid && event.propertyName === "height") done();
    };
    const done = (): void => {
      if (finishResize !== done) return;
      finishResize = null;
      clearTimeout(timer);
      grid.removeEventListener("transitionend", onEnd);
      grid.classList.remove(RESIZING_CLASS);
      grid.style.removeProperty("height");
    };

    grid.style.height = `${from}px`;
    grid.classList.add(RESIZING_CLASS);
    void grid.offsetHeight; // commit the start height before transitioning
    grid.style.height = `${to}px`;

    finishResize = done;
    grid.addEventListener("transitionend", onEnd);
    timer = setTimeout(done, RESIZE_CLEANUP_FALLBACK_MS);
  };

  const syncSlotCount = (grid: HTMLElement, count: number): void => {
    while (grid.childElementCount > count) {
      grid.lastElementChild?.remove();
    }
    while (grid.childElementCount < count) {
      const slot = host.ownerDocument.createElement("div");
      slot.className = SLOT_CLASS;
      grid.appendChild(slot);
    }
  };

  const render = (grid: HTMLElement, count: number): void => {
    // Portable Wallets' cart container sizes every button to its grid, one wallet included, so
    // the skeleton uses the grid's geometry whatever the count.
    grid.classList.toggle(VERTICAL_CLASS, vertical);
    grid.classList.toggle(WRAP_CLASS, !vertical && count <= MAX_WRAPPING_COUNT);

    syncSlotCount(grid, count);
    if (grid.getAttribute(SLOT_COUNT_ATTRIBUTE) !== String(count)) {
      grid.setAttribute(SLOT_COUNT_ATTRIBUTE, String(count));
    }
  };

  return {
    show(count, layout) {
      walletCount = count;
      vertical = layout === "vertical";
      if (root === null) {
        root = host.ownerDocument.createElement("div");
        root.className = ROOT_CLASS;
        root.setAttribute("aria-hidden", "true");
        // Before the wallets' slot; the stylesheet stacks the slot above it.
        host.prepend(root);
      }
      render(root, PRE_BOOTSTRAP_SLOT_COUNT);
    },

    resize(expectedWalletCount) {
      if (!root?.isConnected || !Number.isInteger(expectedWalletCount) || expectedWalletCount < 0) {
        return;
      }
      // Measure before changing anything (the block may be mid-transition).
      const from = root.getBoundingClientRect().height;
      finishResize?.();

      render(
        root,
        walletCount === undefined
          ? expectedWalletCount
          : Math.min(expectedWalletCount, walletCount),
      );

      if (prefersReducedMotion()) return;
      const to = root.getBoundingClientRect().height;
      if (Math.abs(to - from) >= 1) animateHeight(root, from, to);
    },

    clear() {
      finishResize?.();
      root?.remove();
      root = null;
    },
  };
}
