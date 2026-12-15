import { afterEach, describe, expect, it, vi } from "vitest";

import { createWalletsSkeleton, type WalletsSkeleton } from "./wallets-skeleton";

const SLOT_HEIGHT = 50;

function connectedHost(): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  return host;
}

/**
 * happy-dom has no layout. Like a browser, report the inline height while one is set;
 * otherwise a height that follows the slot count.
 */
function measureBySlots(grid: HTMLElement): void {
  vi.spyOn(grid, "getBoundingClientRect").mockImplementation(
    () =>
      ({
        height: grid.style.height
          ? Number.parseFloat(grid.style.height)
          : grid.childElementCount * SLOT_HEIGHT,
      }) as DOMRect,
  );
}

/** happy-dom's TransitionEvent ignores `propertyName`, so set it directly. */
function transitionEnd(target: Element, propertyName: string): void {
  const event = new Event("transitionend", { bubbles: true });
  Object.defineProperty(event, "propertyName", { value: propertyName });
  target.dispatchEvent(event);
}

function isResizing(grid: HTMLElement): boolean {
  return grid.classList.contains("skeleton-grid--resizing");
}

function gridIn(host: HTMLElement): HTMLElement {
  return host.querySelector<HTMLElement>(".skeleton-grid")!;
}

/** Shows the one-row block on a connected host, measured by its slot count. */
function showMeasured(): { skeleton: WalletsSkeleton; grid: HTMLElement } {
  const host = connectedHost();
  const skeleton = createWalletsSkeleton(host);
  skeleton.show(undefined, "horizontal");
  const grid = gridIn(host);
  measureBySlots(grid);
  return { skeleton, grid };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("createWalletsSkeleton", () => {
  it("keeps one decorative block and adds or removes its slots", () => {
    const host = connectedHost();
    const skeleton = createWalletsSkeleton(host);

    skeleton.show(undefined, "horizontal");
    const grid = gridIn(host);
    expect(grid.getAttribute("aria-hidden")).toBe("true");
    expect(grid.childElementCount).toBe(1);

    skeleton.resize(5);
    skeleton.resize(2);
    expect(host.querySelectorAll(".skeleton-grid")).toHaveLength(1);
    expect(gridIn(host)).toBe(grid);
    expect(grid.querySelectorAll(":scope > .skeleton-slot")).toHaveLength(2);
  });

  it("caps the slots at the wallet count", () => {
    const host = connectedHost();
    const skeleton = createWalletsSkeleton(host);

    skeleton.show(2, "horizontal");
    skeleton.resize(5);

    expect(gridIn(host).childElementCount).toBe(2);
  });

  it("ignores counts that aren't whole, non-negative numbers", () => {
    const host = connectedHost();
    const skeleton = createWalletsSkeleton(host);
    skeleton.show(undefined, "horizontal");
    skeleton.resize(3);

    for (const count of [2.7, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      skeleton.resize(count);
      expect(gridIn(host).childElementCount).toBe(3);
      expect(gridIn(host).getAttribute("data-slot-count")).toBe("3");
    }

    // Zero is a count: no wallets.
    skeleton.resize(0);
    expect(gridIn(host).childElementCount).toBe(0);
  });

  it("wraps only horizontal layouts of up to six wallets", () => {
    const host = connectedHost();
    const skeleton = createWalletsSkeleton(host);
    const classes = () => gridIn(host).classList;

    skeleton.show(undefined, "horizontal");
    skeleton.resize(6);
    expect(classes().contains("skeleton-grid--wrap")).toBe(true);

    // Seven or more stack one per row.
    skeleton.resize(7);
    expect(classes().contains("skeleton-grid--wrap")).toBe(false);

    skeleton.show(undefined, "vertical");
    skeleton.resize(3);
    expect(classes().contains("skeleton-grid--wrap")).toBe(false);
    expect(classes().contains("skeleton-grid--vertical")).toBe(true);

    // One wallet wraps like any other horizontal count: Portable Wallets sizes it to its grid.
    skeleton.show(1, "horizontal");
    expect(classes().contains("skeleton-grid--wrap")).toBe(true);
  });

  it("animates a height change, then drops the inline height when the transition ends", () => {
    const { skeleton, grid } = showMeasured();

    skeleton.resize(3);
    expect(isResizing(grid)).toBe(true);
    expect(grid.style.height).toBe(`${3 * SLOT_HEIGHT}px`);

    // Other properties, and transitions bubbling up from slots, don't end the resize.
    transitionEnd(grid, "opacity");
    transitionEnd(grid.firstElementChild!, "height");
    expect(isResizing(grid)).toBe(true);

    transitionEnd(grid, "height");
    expect(isResizing(grid)).toBe(false);
    expect(grid.style.height).toBe("");
  });

  it("cleans up after 400 ms if transitionend never fires", () => {
    vi.useFakeTimers();
    const { skeleton, grid } = showMeasured();

    skeleton.resize(3);
    vi.advanceTimersByTime(399);
    expect(isResizing(grid)).toBe(true);

    vi.advanceTimersByTime(1);
    expect(isResizing(grid)).toBe(false);
    expect(grid.style.height).toBe("");
  });

  it("finishes an in-flight resize before starting the next one", () => {
    vi.useFakeTimers();
    const { skeleton, grid } = showMeasured();

    skeleton.resize(3);
    vi.advanceTimersByTime(200);
    skeleton.resize(5);
    expect(grid.style.height).toBe(`${5 * SLOT_HEIGHT}px`);

    // The first resize's fallback would have fired at 400 ms; only the second one's remains.
    vi.advanceTimersByTime(300);
    expect(isResizing(grid)).toBe(true);
    vi.advanceTimersByTime(100);
    expect(isResizing(grid)).toBe(false);
    expect(grid.style.height).toBe("");
  });

  it("skips the animation when the user prefers reduced motion", () => {
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
    const { skeleton, grid } = showMeasured();

    skeleton.resize(3);

    expect(grid.childElementCount).toBe(3);
    expect(isResizing(grid)).toBe(false);
    expect(grid.style.height).toBe("");
  });

  it("skips the animation when the height doesn't change", () => {
    const host = connectedHost();
    const skeleton = createWalletsSkeleton(host);
    skeleton.show(undefined, "horizontal");
    const grid = gridIn(host);
    vi.spyOn(grid, "getBoundingClientRect").mockReturnValue({ height: 42 } as DOMRect);

    skeleton.resize(2);

    expect(isResizing(grid)).toBe(false);
    expect(grid.style.height).toBe("");
  });

  it("ignores resizes while the host is detached or once cleared", () => {
    const host = document.createElement("div");
    const skeleton = createWalletsSkeleton(host);
    skeleton.show(undefined, "horizontal");

    skeleton.resize(3);
    expect(gridIn(host).childElementCount).toBe(1);
    expect(isResizing(gridIn(host))).toBe(false);

    document.body.append(host);
    skeleton.clear();
    skeleton.resize(3);
    expect(host.querySelector(".skeleton-grid")).toBeNull();
  });

  it("cancels a resize in progress when cleared", () => {
    vi.useFakeTimers();
    const { skeleton, grid } = showMeasured();
    skeleton.resize(3);

    skeleton.clear();

    expect(isResizing(grid)).toBe(false);
    expect(grid.style.height).toBe("");
    expect(vi.getTimerCount()).toBe(0);
  });
});
