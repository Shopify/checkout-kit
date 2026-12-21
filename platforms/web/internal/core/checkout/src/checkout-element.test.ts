import { afterEach, describe, expect, it, onTestFinished, vi, type Mock } from "vitest";

import {
  attachCheckoutShadow,
  changeCheckout,
  openCheckoutPresentation,
  OVERLAY_UNSETTLED_WARNING,
  presentCheckoutWindow,
  type CheckoutPresentation,
} from "./checkout-element";
import { coerceLogLevel, Logger } from "./logger";

type FakeWindow = WindowProxy & { close: Mock; focus: Mock; closed: boolean };

function fakeWindow(): FakeWindow {
  const fake = {
    closed: false,
    close: vi.fn(() => {
      fake.closed = true;
    }),
    focus: vi.fn(),
  };
  return fake as unknown as FakeWindow;
}

/** An element whose logs keep its own prefix, as one registered under another name does. */
function checkoutElement(): HTMLElement {
  const element = document.createElement("div");
  attachCheckoutShadow(
    element,
    new Logger("<shopify-checkout>", () => coerceLogLevel(element.getAttribute("log-level"))),
  );
  document.body.append(element);
  return element;
}

// Closed after each test, so no presentation's window watch outlives it.
const presentations: CheckoutPresentation[] = [];

/** Keeps a checkout, then shows it, as the elements do. */
function present(options: Parameters<typeof presentCheckoutWindow>[0]): CheckoutPresentation {
  const presentation = presentCheckoutWindow(options);
  presentations.push(presentation);
  presentation.show();
  return presentation;
}

const overlayOf = (element: HTMLElement) =>
  element.shadowRoot!.querySelector<HTMLDialogElement>("#overlay")!;

/** The `overlay` part, the scrim. */
const scrimOf = (element: HTMLElement) =>
  element.shadowRoot!.querySelector<HTMLElement>("#overlay-background")!;

const overlayButton = (element: HTMLElement, slot: string, name: "focus" | "close") =>
  overlayOf(element).querySelector<HTMLButtonElement>(
    `slot[name="${slot}"] .overlay-${name}-button`,
  )!;

/** Older browsers that Kit supports throw when a dialog that's already open is shown again. */
function showModalAsOlderBrowsers() {
  return vi
    .spyOn(HTMLDialogElement.prototype, "showModal")
    .mockImplementation(function (this: HTMLDialogElement) {
      if (this.open) throw new DOMException("The dialog is already open.", "InvalidStateError");
      this.setAttribute("open", "");
    });
}

/**
 * Opening the modal runs the page's focus listener synchronously. The listener sets
 * `src` and opens a second checkout on the same overlay before the first call returns.
 */
function replacedAsItOpens(replacementWindow: FakeWindow | null) {
  const element = checkoutElement();
  const replaced = { window: fakeWindow(), onClose: vi.fn() };
  const current = { onClose: vi.fn(), onRetry: vi.fn() };
  let presentation: CheckoutPresentation | undefined;
  showModalAsOlderBrowsers().mockImplementationOnce(function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
    presentation = present({
      element,
      checkoutWindow: replacementWindow,
      onClose: current.onClose,
      onRetry: current.onRetry,
    });
  });
  const replacedPresentation = present({
    element,
    checkoutWindow: replaced.window,
    onClose: replaced.onClose,
  });
  return {
    element,
    replaced: { ...replaced, presentation: replacedPresentation },
    current: { ...current, presentation: presentation! },
  };
}

// Hidden with an element it's in: a container, one that skips its content, as a closed `<details>`
// does, or one around the slot that shows it, which a closed shadow root keeps from the page.
function hiddenWith(
  element: HTMLElement,
  around: "container" | "skipping container" | "slot" | "closed slot",
): () => void {
  const container = document.createElement("div");
  if (around === "container" || around === "skipping container") {
    document.body.append(container);
    container.append(element);
  } else {
    const host = document.createElement("div");
    const slot = document.createElement("slot");
    host.attachShadow({ mode: around === "slot" ? "open" : "closed" }).append(container);
    container.append(slot);
    document.body.append(host);
    host.append(element);
    // As a browser assigns it; happy-dom doesn't. A closed shadow root's slot isn't the page's.
    if (around === "slot") {
      Object.defineProperty(element, "assignedSlot", { configurable: true, value: slot });
    }
  }
  return () => {
    if (around === "skipping container") {
      container.style.setProperty("content-visibility", "hidden");
      // As a browser reads it, which happy-dom doesn't: what's in it keeps its box, but isn't shown.
      const visible = Element.prototype.checkVisibility;
      vi.spyOn(Element.prototype, "checkVisibility").mockImplementation(
        function (this: Element, options) {
          const inside = element.contains(this) || element.shadowRoot!.contains(this);
          return inside ? false : visible.call(this, options);
        },
      );
      return;
    }
    container.style.display = "none";
    if (around !== "closed slot") return;
    // As a browser lays it out, which happy-dom doesn't: the element and what's in it have no box.
    const rects = Element.prototype.getClientRects;
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
      const inside = element.contains(this) || element.shadowRoot!.contains(this);
      return inside ? ([] as unknown as DOMRectList) : rects.call(this);
    });
  };
}

/**
 * Boxes that the overlay watches, which happy-dom never reports: the test reports that one box, or
 * any, starts or stops showing.
 */
function watchedBoxes() {
  const observers = new Set<{ callback: IntersectionObserverCallback; targets: Element[] }>();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      readonly #observer;
      constructor(callback: IntersectionObserverCallback) {
        this.#observer = { callback, targets: [] as Element[] };
        observers.add(this.#observer);
      }
      observe(target: Element) {
        this.#observer.targets.push(target);
      }
      disconnect() {
        observers.delete(this.#observer);
      }
    },
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return {
    watched: () => [...observers].flatMap(({ targets }) => targets),
    change: (box?: Element) => {
      for (const { callback, targets } of observers) {
        if (!box || targets.includes(box)) callback([], {} as IntersectionObserver);
      }
    },
  };
}

afterEach(() => {
  for (const presentation of presentations.splice(0)) presentation.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("the element's overlay", () => {
  it("closes the checkout it covers when it covers another, and acts for that one", () => {
    const element = checkoutElement();
    const first = fakeWindow();
    const second = fakeWindow();
    const replacedOnClose = vi.fn();
    const replaced = present({ element, checkoutWindow: first, onClose: replacedOnClose });
    const onClose = vi.fn();
    const current = present({ element, checkoutWindow: second, onClose });

    expect(first.close).toHaveBeenCalledOnce();
    expect(replacedOnClose).toHaveBeenCalledOnce();
    expect(replaced.isActive()).toBe(false);
    expect(overlayOf(element).open).toBe(true);

    overlayButton(element, "overlay", "focus").click();
    overlayOf(element).click();
    expect(second.focus).toHaveBeenCalledTimes(2);
    expect(first.focus).not.toHaveBeenCalled();

    overlayButton(element, "overlay", "close").click();
    expect(second.close).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(current.isActive()).toBe(false);
    expect(overlayOf(element).open).toBe(false);
  });

  it("leaves open a window that the checkout it covered shares with the next", () => {
    const element = checkoutElement();
    // A named window, as `target="auto"` opens, is reused by the next checkout while it's open.
    const named = fakeWindow();
    const replacedOnClose = vi.fn();
    const replaced = present({ element, checkoutWindow: named, onClose: replacedOnClose });

    const current = present({ element, checkoutWindow: named, onClose: vi.fn() });

    expect(replaced.isActive()).toBe(false);
    expect(replacedOnClose).toHaveBeenCalledOnce();
    expect(named.close).not.toHaveBeenCalled();
    expect(overlayOf(element).open).toBe(true);
    current.close();
    expect(named.close).toHaveBeenCalledOnce();
    expect(overlayOf(element).open).toBe(false);
  });

  it("stays up as a step closes its checkout and shows the next", () => {
    const element = checkoutElement();
    const showModal = showModalAsOlderBrowsers();
    const close = vi.spyOn(HTMLDialogElement.prototype, "close");
    const firstWindow = fakeWindow();
    const first = present({ element, checkoutWindow: firstWindow, onClose: vi.fn() });
    const named = fakeWindow();
    let next: CheckoutPresentation | undefined;

    changeCheckout(element, () => {
      first.close();
      // A window closes as the step ends, so the next checkout can reuse it.
      expect(firstWindow.close).not.toHaveBeenCalled();
      next = present({ element, checkoutWindow: named, onClose: vi.fn() });
    });

    expect(firstWindow.close).toHaveBeenCalledOnce();
    expect(overlayOf(element).open).toBe(true);
    expect(showModal).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    changeCheckout(element, () => {
      next!.close();
      present({ element, checkoutWindow: named, onClose: vi.fn() });
    });
    expect(named.close).not.toHaveBeenCalled();
  });

  it("opens once for a page that opens checkout whenever focus moves", () => {
    const element = checkoutElement();
    let opened = 0;
    let current: CheckoutPresentation | undefined;
    const open = () => {
      opened++;
      changeCheckout(element, () => {
        current?.close();
        current = present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });
      });
    };
    // Opening a modal focuses it, and closing it gives focus back, as the page's listeners hear.
    const showModal = showModalAsOlderBrowsers().mockImplementation(
      function (this: HTMLDialogElement) {
        this.setAttribute("open", "");
        open();
      },
    );
    const close = vi
      .spyOn(HTMLDialogElement.prototype, "close")
      .mockImplementation(function (this: HTMLDialogElement) {
        if (!this.open) return;
        this.removeAttribute("open");
        open();
      });

    open();

    expect(opened).toBe(2);
    expect(showModal).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    expect(current!.isActive()).toBe(true);
  });

  it("covers a checkout that a page opens as it starts to come down", () => {
    const element = checkoutElement();
    const showModal = showModalAsOlderBrowsers();
    const first = present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });
    const next = fakeWindow();
    let reopened: CheckoutPresentation | undefined;
    // A `beforetoggle` listener runs as the modal starts to close, while it's still open.
    vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementationOnce(
      function (this: HTMLDialogElement) {
        reopened = present({ element, checkoutWindow: next, onClose: vi.fn() });
        this.removeAttribute("open");
      },
    );

    first.close();

    expect(reopened!.isActive()).toBe(true);
    expect(overlayOf(element).open).toBe(true);
    expect(showModal).toHaveBeenCalledTimes(2);
    overlayButton(element, "overlay", "focus").click();
    expect(next.focus).toHaveBeenCalledOnce();
  });

  it("comes down, and leaves its controls be, for a checkout the page hides as it opens", () => {
    const element = checkoutElement();
    showModalAsOlderBrowsers().mockImplementationOnce(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
      element.style.display = "none";
    });
    const checkoutWindow = fakeWindow();
    const onClose = vi.fn();

    const presentation = present({ element, checkoutWindow, onClose });

    expect(overlayOf(element).open).toBe(false);
    expect(presentation.isActive()).toBe(true);
    overlayButton(element, "overlay", "focus").click();
    overlayOf(element).click();
    overlayButton(element, "overlay", "close").click();
    expect(checkoutWindow.focus).not.toHaveBeenCalled();
    expect(presentation.isActive()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(["container", "skipping container", "slot", "closed slot"] as const)(
    "doesn't cover a checkout the page hides with a %s that the element is in, which stays open",
    (around) => {
      const element = checkoutElement();
      hiddenWith(element, around)();
      const showModal = showModalAsOlderBrowsers();
      const checkoutWindow = fakeWindow();
      const onClose = vi.fn();

      const presentation = present({ element, checkoutWindow, onClose });

      // A modal in a hidden element can't be seen, yet it leaves the page inert.
      expect(showModal).not.toHaveBeenCalled();
      expect(overlayOf(element).open).toBe(false);
      expect(presentation.isActive()).toBe(true);
      expect(checkoutWindow.close).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    },
  );

  it("comes down, and leaves its checkout open, when it settles after the page hides an element that the element is in", () => {
    const element = checkoutElement();
    const hide = hiddenWith(element, "container");
    const checkoutWindow = fakeWindow();
    const onClose = vi.fn();
    const presentation = present({ element, checkoutWindow, onClose });
    expect(overlayOf(element).open).toBe(true);
    hide();

    changeCheckout(element, () => {});

    expect(overlayOf(element).open).toBe(false);
    // The overlay's close event comes later, and mustn't end the checkout the page hid.
    overlayOf(element).dispatchEvent(new Event("close"));
    overlayButton(element, "overlay", "close").click();
    expect(presentation.isActive()).toBe(true);
    expect(checkoutWindow.close).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(["container", "skipping container", "closed slot"] as const)(
    "comes down, and leaves its checkout open, when the page hides a %s that the element is in later, while it's up",
    (around) => {
      const boxes = watchedBoxes();
      const element = checkoutElement();
      const hide = hiddenWith(element, around);
      const checkoutWindow = fakeWindow();
      const onClose = vi.fn();
      const presentation = present({ element, checkoutWindow, onClose });
      boxes.change();
      expect(overlayOf(element).open).toBe(true);
      expect(boxes.watched()).toEqual([overlayOf(element), scrimOf(element)]);
      hide();

      // The overlay stops showing, as a browser reports it once the page hides the container.
      boxes.change();

      expect(overlayOf(element).open).toBe(false);
      expect(boxes.watched()).toEqual([]);
      overlayOf(element).dispatchEvent(new Event("close"));
      expect(presentation.isActive()).toBe(true);
      expect(checkoutWindow.close).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    },
  );

  it("comes down, and leaves its checkout open, when the page hides its scrim while it's up", () => {
    const boxes = watchedBoxes();
    const element = checkoutElement();
    const checkoutWindow = fakeWindow();
    const onClose = vi.fn();
    const presentation = present({ element, checkoutWindow, onClose });
    expect(overlayOf(element).open).toBe(true);

    // As `::part(overlay) { display: none }` does once its `display` transition ends: the scrim
    // loses its box, and the dialog keeps its own.
    scrimOf(element).style.display = "none";
    boxes.change(scrimOf(element));

    expect(overlayOf(element).open).toBe(false);
    expect(boxes.watched()).toEqual([]);
    overlayOf(element).dispatchEvent(new Event("close"));
    expect(presentation.isActive()).toBe(true);
    expect(checkoutWindow.close).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("covers a checkout that the one before opens as it gives way", () => {
    const element = checkoutElement();
    const showModal = showModalAsOlderBrowsers();
    const reopenedWindow = fakeWindow();
    let reopened: CheckoutPresentation | undefined;
    element.style.display = "none";
    present({
      element,
      checkoutWindow: fakeWindow(),
      onClose: () => {
        reopened = present({ element, checkoutWindow: reopenedWindow, onClose: vi.fn() });
      },
    });
    element.style.display = "";
    const next = fakeWindow();

    const current = present({ element, checkoutWindow: next, onClose: vi.fn() });

    expect(current.isActive()).toBe(false);
    expect(next.close).toHaveBeenCalledOnce();
    expect(reopened!.isActive()).toBe(true);
    expect(overlayOf(element).open).toBe(true);
    expect(showModal).toHaveBeenCalledOnce();
    overlayButton(element, "overlay", "focus").click();
    expect(reopenedWindow.focus).toHaveBeenCalledOnce();
  });

  it("keeps the checkout that a page listener shows on it as it opens", () => {
    const next = fakeWindow();
    const { element, replaced, current } = replacedAsItOpens(next);

    expect(replaced.window.close).toHaveBeenCalledOnce();
    expect(replaced.onClose).toHaveBeenCalledOnce();
    expect(current.presentation.isActive()).toBe(true);
    expect(overlayOf(element).open).toBe(true);
    overlayButton(element, "overlay", "focus").click();
    expect(next.focus).toHaveBeenCalledOnce();
    expect(replaced.window.focus).not.toHaveBeenCalled();

    overlayButton(element, "overlay", "close").click();
    expect(next.close).toHaveBeenCalledOnce();
    expect(current.onClose).toHaveBeenCalledOnce();
    expect(overlayOf(element).open).toBe(false);
  });

  it("keeps the retry of a blocked checkout that a page listener shows on it as it opens", () => {
    const { element, replaced, current } = replacedAsItOpens(null);

    expect(replaced.presentation.isActive()).toBe(false);
    expect(overlayOf(element).open).toBe(true);
    expect(overlayOf(element).dataset.state).toBe("blocked");
    overlayButton(element, "overlay-blocked", "focus").click();
    expect(current.onRetry).toHaveBeenCalledOnce();
    expect(current.onClose).not.toHaveBeenCalled();
  });

  it("comes down when a page listener closes the checkout it shows as it opens", () => {
    const element = checkoutElement();
    const first = fakeWindow();
    const onClose = vi.fn();
    showModalAsOlderBrowsers().mockImplementationOnce(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
      present({ element, checkoutWindow: null, onClose: vi.fn(), onRetry: vi.fn() }).close();
    });

    const presentation = present({ element, checkoutWindow: first, onClose });

    expect(first.close).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(presentation.isActive()).toBe(false);
    expect(overlayOf(element).open).toBe(false);
  });

  it("comes down when its checkouts close before it finishes opening", () => {
    const element = checkoutElement();
    const first = fakeWindow();
    const onClose = vi.fn();
    // A `beforetoggle` listener runs as the modal starts to open, before the dialog is open.
    showModalAsOlderBrowsers().mockImplementationOnce(function (this: HTMLDialogElement) {
      present({ element, checkoutWindow: null, onClose: vi.fn(), onRetry: vi.fn() }).close();
      this.setAttribute("open", "");
    });

    const presentation = present({ element, checkoutWindow: first, onClose });

    expect(first.close).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(presentation.isActive()).toBe(false);
    expect(overlayOf(element).open).toBe(false);
  });

  it("closes the checkout it covers when the page hides it and shows another", () => {
    const element = checkoutElement();
    const first = fakeWindow();
    const onClose = vi.fn();
    present({ element, checkoutWindow: first, onClose });
    element.style.display = "none";
    const next = fakeWindow();

    const current = present({ element, checkoutWindow: next, onClose: vi.fn() });

    expect(first.close).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(overlayOf(element).open).toBe(false);
    // The overlay's close event comes later, and mustn't end a checkout it never covered.
    overlayOf(element).dispatchEvent(new Event("close"));
    expect(current.isActive()).toBe(true);
    current.close();
    expect(next.close).toHaveBeenCalledOnce();
  });

  it("closes a replacement from the overlay that a page hid while opening it", () => {
    const element = checkoutElement();
    const replacementWindow = fakeWindow();
    const onClose = vi.fn();
    let replacement: CheckoutPresentation | undefined;
    // An opening beforetoggle listener runs before the overlay is open.
    showModalAsOlderBrowsers().mockImplementationOnce(function (this: HTMLDialogElement) {
      element.style.display = "none";
      replacement = present({ element, checkoutWindow: replacementWindow, onClose });
      element.style.display = "";
      this.setAttribute("open", "");
    });
    present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    overlayButton(element, "overlay", "close").click();

    expect(replacement!.isActive()).toBe(false);
    expect(replacementWindow.close).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(overlayOf(element).open).toBe(false);
  });

  it("covers a checkout that a page listener opens as it comes down for a hidden one", () => {
    const element = checkoutElement();
    const first = fakeWindow();
    present({ element, checkoutWindow: first, onClose: vi.fn() });
    const hidden = fakeWindow();
    const visible = fakeWindow();
    let reopened: CheckoutPresentation | undefined;
    // Closing a modal restores focus, which runs the page's focus listeners before it returns.
    overlayOf(element).addEventListener(
      "close",
      () => {
        element.style.display = "";
        reopened = present({ element, checkoutWindow: visible, onClose: vi.fn() });
      },
      { once: true },
    );
    element.style.display = "none";

    present({ element, checkoutWindow: hidden, onClose: vi.fn() });

    expect(overlayOf(element).open).toBe(true);
    expect(first.close).toHaveBeenCalledOnce();
    expect(hidden.close).toHaveBeenCalledOnce();
    reopened!.close();
    expect(visible.close).toHaveBeenCalledOnce();
    expect(overlayOf(element).open).toBe(false);
  });

  it.each(["close()", "its Close button"])(
    "leaves a checkout's window to the one the page reopens in it as %s closes it",
    (closedBy) => {
      const element = checkoutElement();
      // A named window, as `target="auto"` opens, is reused by the next checkout while it's open.
      const named = fakeWindow();
      const onClose = vi.fn();
      const presentation = present({ element, checkoutWindow: named, onClose });
      let reopened: CheckoutPresentation | undefined;
      // Closing a modal restores focus, which runs the page's focus listeners before it returns.
      overlayOf(element).addEventListener(
        "close",
        () => {
          const checkoutWindow = named.closed ? fakeWindow() : named;
          reopened = present({ element, checkoutWindow, onClose: vi.fn() });
        },
        { once: true },
      );

      if (closedBy === "close()") presentation.close();
      else overlayButton(element, "overlay", "close").click();

      expect(onClose).toHaveBeenCalledOnce();
      expect(reopened!.isActive()).toBe(true);
      expect(reopened!.checkoutWindow).toBe(named);
      expect(named.close).not.toHaveBeenCalled();
      expect(overlayOf(element).open).toBe(true);
      reopened!.close();
      expect(named.close).toHaveBeenCalledOnce();
    },
  );

  it("closes a named window as the checkout that last opened in it closes", () => {
    const element = checkoutElement();
    const other = checkoutElement();
    const named = fakeWindow();
    // The other element's checkout opened in the window first, so it's no longer showing there.
    const earlier = present({ element: other, checkoutWindow: named, onClose: vi.fn() });
    const presentation = present({ element, checkoutWindow: named, onClose: vi.fn() });

    presentation.close();

    expect(named.close).toHaveBeenCalledOnce();
    expect(earlier.isActive()).toBe(true);
  });

  /** A page that hides the overlay as it shows, and shows it again as it comes down. */
  function hidesAsItShows(element: HTMLElement) {
    const background = element.shadowRoot!.querySelector<HTMLElement>("#overlay-background")!;
    const close = vi
      .spyOn(HTMLDialogElement.prototype, "close")
      .mockImplementation(function (this: HTMLDialogElement) {
        this.removeAttribute("open");
        background.style.display = "";
      });
    const showModal = vi
      .spyOn(HTMLDialogElement.prototype, "showModal")
      .mockImplementation(function (this: HTMLDialogElement) {
        this.setAttribute("open", "");
        background.style.display = "none";
      });
    return { close, showModal };
  }

  /**
   * A page that closes checkout as the overlay shows, `closes` times, and opens another with
   * `open` as the overlay comes down, `reopens` times.
   */
  function reopensAsItCloses(open: () => CheckoutPresentation, closes: number, reopens: number) {
    const page: { current?: CheckoutPresentation } = {};
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(
      function (this: HTMLDialogElement) {
        this.setAttribute("open", "");
        if (closes-- > 0) page.current?.close();
      },
    );
    vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(
      function (this: HTMLDialogElement) {
        this.removeAttribute("open");
        if (reopens-- > 0) page.current = open();
      },
    );
    return page;
  }

  /** A page that answers each time the overlay shows or comes down with the next of `reactions`. */
  function answersInTurn(reactions: Array<() => void>) {
    for (const method of ["showModal", "close"] as const) {
      vi.spyOn(HTMLDialogElement.prototype, method).mockImplementation(
        function (this: HTMLDialogElement) {
          this.toggleAttribute("open", method === "showModal");
          reactions.shift()?.();
        },
      );
    }
  }

  it("stops settling after five rounds for a page that hides and shows it as it changes", () => {
    const element = checkoutElement();
    element.setAttribute("log-level", "warn");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { close, showModal } = hidesAsItShows(element);

    const presentation = present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    expect(showModal).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(3);
    expect(presentation.isActive()).toBe(true);
    expect(overlayOf(element).open).toBe(false);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      `<shopify-checkout>: ${OVERLAY_UNSETTLED_WARNING}`,
    );
  });

  it("keeps the warning to pages that ask for warnings", () => {
    const element = checkoutElement();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    hidesAsItShows(element);

    present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    expect(overlayOf(element).open).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it("comes down on the fifth round for a page that reopens checkout as it closes", () => {
    const element = checkoutElement();
    element.setAttribute("log-level", "debug");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // Each checkout opens in the same named window, so only the one left open keeps it.
    const named = fakeWindow();
    const first = present({ element, checkoutWindow: named, onClose: vi.fn() });
    const page = reopensAsItCloses(
      () => present({ element, checkoutWindow: named, onClose: vi.fn() }),
      Infinity,
      Infinity,
    );

    first.close();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      `<shopify-checkout>: ${OVERLAY_UNSETTLED_WARNING}`,
    );
    vi.restoreAllMocks();

    expect(overlayOf(element).open).toBe(false);
    expect(page.current!.isActive()).toBe(true);
    expect(named.close).not.toHaveBeenCalled();
  });

  it("comes down with its Retry on the fifth round for a page that reopens a blocked popup as it closes", () => {
    const element = checkoutElement();
    element.setAttribute("log-level", "warn");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(window, "open").mockReturnValue(null);
    const onRetry = vi.fn();
    const open = () => {
      const presentation = openCheckoutPresentation({
        element,
        src: "https://shop.example/checkouts/1",
        target: "popup",
        onUnsafeTarget: vi.fn(),
        onClose: vi.fn(),
        onRetry,
      });
      presentations.push(presentation);
      presentation.show();
      return presentation;
    };
    const first = open();
    const page = reopensAsItCloses(open, Infinity, Infinity);

    first.close();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      `<shopify-checkout>: ${OVERLAY_UNSETTLED_WARNING}`,
    );
    vi.restoreAllMocks();

    expect(overlayOf(element).open).toBe(false);
    expect(page.current!.isActive()).toBe(true);
    overlayButton(element, "overlay-blocked", "focus").click();
    expect(onRetry).not.toHaveBeenCalled();
  });

  /** A page that starts with a checkout in `named` and answers the overlay with `reactions`. */
  function settlesInTurn(element: HTMLElement, reactions: (page: Page) => Array<() => void>) {
    const named = fakeWindow();
    const first = present({ element, checkoutWindow: named, onClose: vi.fn() });
    const page: Page = {
      named,
      reopen: () => (page.current = present({ element, checkoutWindow: named, onClose: vi.fn() })),
      close: () => page.current!.close(),
      hide: () => (element.style.display = "none"),
    };
    const queue = reactions(page);
    answersInTurn(queue);
    first.close();
    expect(queue).toEqual([]);
    return page;
  }

  interface Page {
    named: Window;
    current?: CheckoutPresentation;
    reopen: () => void;
    close: () => void;
    hide: () => void;
  }

  it("warns of nothing for a page that closes its checkout as the overlay comes down on the fifth round", () => {
    const element = checkoutElement();
    element.setAttribute("log-level", "debug");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const page = settlesInTurn(element, ({ reopen, close }) => [
      reopen,
      close,
      reopen,
      () => (close(), reopen()),
      close,
    ]);

    expect(page.current!.isActive()).toBe(false);
    expect(overlayOf(element).open).toBe(false);
    expect(page.named.close).toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns of nothing for a page that hides the element and opens another checkout on the fifth round", () => {
    const element = checkoutElement();
    element.setAttribute("log-level", "debug");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const page = settlesInTurn(element, ({ reopen, close, hide }) => [
      reopen,
      close,
      reopen,
      hide,
      () => (close(), reopen()),
    ]);

    expect(page.current!.isActive()).toBe(true);
    expect(overlayOf(element).open).toBe(false);
    expect(page.named.close).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("stays up and warns of nothing for a page that settles on the fourth round", () => {
    const element = checkoutElement();
    element.setAttribute("log-level", "debug");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const named = fakeWindow();
    const first = present({ element, checkoutWindow: named, onClose: vi.fn() });
    const page = reopensAsItCloses(
      () => present({ element, checkoutWindow: named, onClose: vi.fn() }),
      1,
      2,
    );

    first.close();

    expect(overlayOf(element).open).toBe(true);
    expect(page.current!.isActive()).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it("covers a checkout without showing again an overlay that's already open", () => {
    const element = checkoutElement();
    const showModal = showModalAsOlderBrowsers();
    // Something other than a checkout has the overlay open.
    overlayOf(element).show();
    const checkoutWindow = fakeWindow();

    const presentation = present({ element, checkoutWindow, onClose: vi.fn() });

    expect(showModal).not.toHaveBeenCalled();
    overlayButton(element, "overlay", "focus").click();
    expect(checkoutWindow.focus).toHaveBeenCalledOnce();
    presentation.close();
    expect(overlayOf(element).open).toBe(false);
  });

  it("stays down for a checkout whose page hides the overlay itself", () => {
    const element = checkoutElement();
    // As `::part(overlay) { display: none }` does.
    scrimOf(element).style.display = "none";
    const showModal = showModalAsOlderBrowsers();

    const presentation = present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    expect(showModal).not.toHaveBeenCalled();
    expect(presentation.isActive()).toBe(true);
  });

  it("closes a checkout for a retry without telling its element", () => {
    const element = checkoutElement();
    const onClose = vi.fn();
    const presentation = present({ element, checkoutWindow: null, onClose, onRetry: vi.fn() });

    presentation.close("retry");

    expect(presentation.isActive()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("is down by the time a checkout's close reaches the page", () => {
    const element = checkoutElement();
    let openAtClose: boolean | undefined;
    const presentation = present({
      element,
      checkoutWindow: fakeWindow(),
      onClose: () => {
        openAtClose = overlayOf(element).open;
      },
    });

    presentation.close();

    // So focus is back on the page before the page's own listeners move it.
    expect(openAtClose).toBe(false);
  });

  it("doesn't cover a checkout that closed before it was shown", () => {
    const element = checkoutElement();
    const presentation = presentCheckoutWindow({
      element,
      checkoutWindow: fakeWindow(),
      onClose: vi.fn(),
    });
    presentation.close();

    presentation.show();

    expect(overlayOf(element).open).toBe(false);
  });

  it("closes a checkout it can't show with the error, without ending the next", () => {
    const element = checkoutElement();
    const error = new DOMException("The element is not connected.", "InvalidStateError");
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementationOnce(() => {
      throw error;
    });
    const first = fakeWindow();
    const onClose = vi.fn();
    const failed = present({ element, checkoutWindow: first, onClose });
    expect(failed.isActive()).toBe(false);
    expect(first.close).toHaveBeenCalledOnce();
    // The element reports the failure.
    expect(onClose).toHaveBeenCalledExactlyOnceWith(error);

    const next = fakeWindow();
    const current = present({ element, checkoutWindow: next, onClose: vi.fn() });
    expect(overlayOf(element).open).toBe(true);
    current.close();
    expect(next.close).toHaveBeenCalledOnce();
    expect(first.close).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(overlayOf(element).open).toBe(false);
  });

  it("gives the overlay dialog an accessible name and marks close button icons decorative", () => {
    const element = checkoutElement();
    const dialog = overlayOf(element);

    expect(dialog.getAttribute("aria-label")).toBe("Checkout");
    for (const slot of ["overlay", "overlay-blocked"] as const) {
      const closeButton = overlayButton(element, slot, "close");
      expect(closeButton.getAttribute("type")).toBe("button");
      expect(closeButton.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    }

    const blocked = present({ element, checkoutWindow: null, onClose: vi.fn(), onRetry: vi.fn() });
    expect(dialog.dataset.state).toBe("blocked");
    expect(dialog.getAttribute("aria-label")).toBe("Checkout");
    blocked.close();
  });

  it("restores focus to the triggering control when checkout closes, including after a blocked retry", () => {
    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    const focusSpy = vi.spyOn(trigger, "focus");
    const element = checkoutElement();

    const blocked = present({ element, checkoutWindow: null, onClose: vi.fn(), onRetry: vi.fn() });
    // Simulate modal dialog taking focus from the trigger (happy-dom's showModal doesn't move focus).
    trigger.blur();
    focusSpy.mockClear();
    let retried: CheckoutPresentation | undefined;
    changeCheckout(element, () => {
      blocked.close("retry");
      retried = present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });
    });
    expect(focusSpy).not.toHaveBeenCalled();

    overlayButton(element, "overlay", "close").click();

    expect(retried!.isActive()).toBe(false);
    expect(focusSpy).toHaveBeenCalledOnce();
  });

  it("preserves focus inside a merchant's focusable shadow host and restores to the deep Buy button when focus is lost", () => {
    const host = document.createElement("div");
    host.tabIndex = 0;
    const shadow = host.attachShadow({ mode: "open" });
    const buy = document.createElement("button");
    shadow.append(buy);
    document.body.append(host);
    buy.focus();
    const hostFocus = vi.spyOn(host, "focus");
    const buyFocus = vi.spyOn(buy, "focus");
    const element = checkoutElement();

    // When native dialog.close() already restored focus to Buy inside the shadow host, leave it there.
    const first = present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });
    hostFocus.mockClear();
    buyFocus.mockClear();
    first.close();
    expect(hostFocus).not.toHaveBeenCalled();
    expect(buyFocus).not.toHaveBeenCalled();

    // When focus was dropped to body on close, restore directly to Buy instead of the host.
    buy.focus();
    const second = present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });
    buy.blur();
    hostFocus.mockClear();
    buyFocus.mockClear();
    second.close();
    expect(hostFocus).not.toHaveBeenCalled();
    expect(buyFocus).toHaveBeenCalledOnce();
  });

  it("preserves native dialog focus inside a closed focusable shadow host on close", () => {
    const host = document.createElement("div");
    host.tabIndex = 0;
    const shadow = host.attachShadow({ mode: "closed" });
    const buy = document.createElement("button");
    shadow.append(buy);
    document.body.append(host);
    host.focus();
    const hostFocus = vi.spyOn(host, "focus");
    const element = checkoutElement();

    const active = present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });
    hostFocus.mockClear();
    active.close();

    expect(hostFocus).not.toHaveBeenCalled();
  });

  it("does not steal focus from a merchant control when a hidden-overlay checkout closes", () => {
    const trigger = document.createElement("button");
    const input = document.createElement("input");
    document.body.append(trigger, input);
    trigger.focus();
    const triggerFocus = vi.spyOn(trigger, "focus");
    const element = checkoutElement();
    element.style.display = "none";

    const active = present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });
    input.focus();
    triggerFocus.mockClear();
    active.close();

    expect(triggerFocus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
  });

  it("falls back to the checkout element when the trigger disconnects, and skips disconnected elements", () => {
    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    const triggerFocus = vi.spyOn(trigger, "focus");
    const element = checkoutElement();
    const elementFocus = vi.spyOn(element, "focus");

    const first = present({
      element,
      checkoutWindow: fakeWindow(),
      onClose: vi.fn(),
    });
    triggerFocus.mockClear();
    trigger.remove();
    first.close();
    expect(triggerFocus).not.toHaveBeenCalled();
    expect(elementFocus).toHaveBeenCalledOnce();

    elementFocus.mockClear();
    const second = present({
      element,
      checkoutWindow: fakeWindow(),
      onClose: vi.fn(),
    });
    element.remove();
    second.close();
    expect(elementFocus).not.toHaveBeenCalled();
  });

  it("does not restore focus to a connected external trigger when the checkout element is disconnected", () => {
    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    const triggerFocus = vi.spyOn(trigger, "focus");
    const element = checkoutElement();

    const active = present({
      element,
      checkoutWindow: fakeWindow(),
      onClose: vi.fn(),
    });
    triggerFocus.mockClear();

    element.remove();
    active.close();

    expect(trigger.isConnected).toBe(true);
    expect(triggerFocus).not.toHaveBeenCalled();
  });
});

/** A phone's screen, as `visualViewport` reports it over a page wider than the screen. */
class PhoneScreen extends EventTarget {
  offsetLeft = 0;
  offsetTop = 2096;
  width = 432;
  height = 794;

  change(type: "scroll" | "resize", values: Partial<Omit<PhoneScreen, "change">>) {
    Object.assign(this, values);
    this.dispatchEvent(new Event(type));
  }
}

/** Gives the browser popovers, which happy-dom doesn't have, for the test. */
function withPopovers(showPopover: (this: HTMLElement) => void) {
  Object.defineProperty(HTMLElement.prototype, "showPopover", {
    configurable: true,
    value: showPopover,
  });
  onTestFinished(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  });
}

const box = (dialog: HTMLDialogElement) => {
  const { inset, width, height } = dialog.style;
  return { inset, width, height };
};

describe("the element's overlay on a phone page wider than the screen", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("takes the screen's box before it opens, and follows the screen as it moves and zooms", () => {
    const screen = new PhoneScreen();
    vi.stubGlobal("visualViewport", screen);
    const element = checkoutElement();
    let boxAtOpen;
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementationOnce(
      function (this: HTMLDialogElement) {
        boxAtOpen = box(this);
        this.setAttribute("open", "");
      },
    );

    present({ element, checkoutWindow: null, onClose: vi.fn(), onRetry: vi.fn() });

    expect(boxAtOpen).toEqual({ inset: "2096px auto auto 0px", width: "432px", height: "794px" });
    screen.change("scroll", { offsetLeft: 571, offsetTop: 786 });
    expect(box(overlayOf(element))).toEqual({
      inset: "786px auto auto 571px",
      width: "432px",
      height: "794px",
    });
    screen.change("resize", { width: 216, height: 397 });
    expect(box(overlayOf(element))).toEqual({
      inset: "786px auto auto 571px",
      width: "216px",
      height: "397px",
    });
  });

  it("stops following the screen once it comes down, and follows it again when it's back up", () => {
    const screen = new PhoneScreen();
    vi.stubGlobal("visualViewport", screen);
    const element = checkoutElement();
    const first = present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    first.close();
    screen.change("scroll", { offsetTop: 0 });

    expect(overlayOf(element).open).toBe(false);
    expect(box(overlayOf(element)).inset).toBe("2096px auto auto 0px");

    present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });
    expect(box(overlayOf(element)).inset).toBe("0px auto auto 0px");
    screen.change("scroll", { offsetTop: 300 });
    expect(box(overlayOf(element)).inset).toBe("300px auto auto 0px");
  });

  it("follows the screen for a page that closes its checkout and opens the next as it opens", () => {
    const screen = new PhoneScreen();
    vi.stubGlobal("visualViewport", screen);
    const addEventListener = vi.spyOn(screen, "addEventListener");
    const { element, current } = replacedAsItOpens(fakeWindow());

    expect(current.presentation.isActive()).toBe(true);
    expect(overlayOf(element).open).toBe(true);
    expect(addEventListener.mock.calls.map(([type]) => type)).toEqual(["resize", "scroll"]);
    screen.change("resize", { width: 390 });
    expect(box(overlayOf(element)).width).toBe("390px");
  });

  it("takes the screen's box in its own lengths on a page that CSS zoom scales", () => {
    const screen = new PhoneScreen();
    vi.stubGlobal("visualViewport", screen);
    const element = checkoutElement();
    const page = document.createElement("main");
    page.style.zoom = "2";
    page.append(element);
    document.body.append(page);
    element.shadowRoot?.append(
      Object.assign(document.createElement("style"), { textContent: "#overlay { zoom: 0.8 }" }),
    );

    present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    expect(box(overlayOf(element))).toEqual({
      inset: "1310px auto auto 0px",
      width: "270px",
      height: "496.25px",
    });
    screen.change("scroll", { offsetLeft: 571 });
    expect(box(overlayOf(element)).inset).toBe("1310px auto auto 356.875px");
  });

  it("takes the zoom that the browser gives an element with a box, which a closed shadow root can hide", () => {
    const screen = new PhoneScreen();
    vi.stubGlobal("visualViewport", screen);
    const element = checkoutElement();
    const dialog = overlayOf(element);
    // A closed shadow root slots the element into a box that CSS zoom scales to 200%, which only
    // the browser's currentCSSZoom shows. The browser gives 1 for the overlay until it has a box.
    Object.defineProperty(dialog, "currentCSSZoom", { get: () => (dialog.open ? 2 : 1) });
    Object.defineProperty(dialog.parentElement, "currentCSSZoom", { value: 2 });
    vi.spyOn(dialog, "getClientRects").mockImplementation(
      () => ({ length: dialog.open ? 1 : 0 }) as DOMRectList,
    );
    let boxAtOpen;
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementationOnce(
      function (this: HTMLDialogElement) {
        boxAtOpen = box(this);
        this.setAttribute("open", "");
      },
    );

    present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    expect(boxAtOpen).toEqual({ inset: "1048px auto auto 0px", width: "216px", height: "397px" });
    screen.change("scroll", { offsetLeft: 571 });
    expect(box(dialog).inset).toBe("1048px auto auto 285.5px");
  });

  it("takes the zoom that the box of the open overlay shows, in a browser without currentCSSZoom", () => {
    const screen = new PhoneScreen();
    vi.stubGlobal("visualViewport", screen);
    const element = checkoutElement();
    const dialog = overlayOf(element);
    // A closed shadow root slots the element into a box that CSS zoom scales to 200%, which the walk
    // can't see. The open overlay's box is twice the lengths it has, as Safari gives it.
    vi.spyOn(dialog, "getBoundingClientRect").mockImplementation(() => {
      const zoom = dialog.open ? 2 : 0;
      const { width, height } = dialog.style;
      return new DOMRect(0, 0, parseFloat(width) * zoom, parseFloat(height) * zoom);
    });
    let boxAtOpen;
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementationOnce(
      function (this: HTMLDialogElement) {
        boxAtOpen = box(this);
        this.setAttribute("open", "");
      },
    );

    present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    expect("currentCSSZoom" in dialog).toBe(false);
    expect(boxAtOpen).toEqual({ inset: "2096px auto auto 0px", width: "432px", height: "794px" });
    expect(box(dialog)).toEqual({ inset: "1048px auto auto 0px", width: "216px", height: "397px" });
    screen.change("scroll", { offsetLeft: 571 });
    expect(box(dialog).inset).toBe("1048px auto auto 285.5px");
  });

  it("takes the zoom that a popover beside it shows before it opens, in a browser without currentCSSZoom", () => {
    const screen = new PhoneScreen();
    vi.stubGlobal("visualViewport", screen);
    const element = checkoutElement();
    const dialog = overlayOf(element);
    // A closed shadow root slots the element into a box that CSS zoom scales to 200%, which the walk
    // can't see. A box in the top layer is twice the lengths it has, as Safari gives it.
    const popovers: HTMLElement[] = [];
    const siblings: (Element | null)[] = [];
    withPopovers(function () {
      popovers.push(this);
      siblings.push(this.previousElementSibling);
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const inTopLayer =
          this === dialog ? dialog.open : popovers.includes(this) && this.isConnected;
        const zoom = inTopLayer ? 2 : 0;
        const { width, height } = this.style;
        return new DOMRect(0, 0, parseFloat(width) * zoom, parseFloat(height) * zoom);
      },
    );
    let boxAtOpen;
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementationOnce(
      function (this: HTMLDialogElement) {
        boxAtOpen = box(this);
        this.setAttribute("open", "");
      },
    );

    present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    expect(boxAtOpen).toEqual({ inset: "1048px auto auto 0px", width: "216px", height: "397px" });
    expect(box(dialog)).toEqual({ inset: "1048px auto auto 0px", width: "216px", height: "397px" });
    // One popover, the overlay's sibling, which shows nothing and is gone once the overlay is up.
    expect(popovers).toHaveLength(1);
    expect(siblings).toEqual([dialog]);
    expect(popovers[0]?.popover).toBe("manual");
    expect(popovers[0]?.style.visibility).toBe("hidden");
    expect(popovers[0]?.isConnected).toBe(false);
    expect(dialog.parentElement?.children).toHaveLength(1);
  });

  it("takes the zoom of a popover beside it with the zoom the overlay has of its own", () => {
    const screen = new PhoneScreen();
    vi.stubGlobal("visualViewport", screen);
    const element = checkoutElement();
    const dialog = overlayOf(element);
    element.shadowRoot?.append(
      Object.assign(document.createElement("style"), { textContent: "#overlay { zoom: 0.8 }" }),
    );
    // A closed shadow root slots the element into a box that CSS zoom scales to 200%, which the walk
    // can't see. A box in the top layer is its lengths times its zoom, as Safari gives it.
    const popovers: HTMLElement[] = [];
    withPopovers(function () {
      popovers.push(this);
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const inTopLayer =
          this === dialog ? dialog.open : popovers.includes(this) && this.isConnected;
        const zoom = inTopLayer ? 2 * (Number(window.getComputedStyle(this).zoom) || 1) : 0;
        const { width, height } = this.style;
        return new DOMRect(0, 0, parseFloat(width) * zoom, parseFloat(height) * zoom);
      },
    );
    let boxAtOpen;
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementationOnce(
      function (this: HTMLDialogElement) {
        boxAtOpen = box(this);
        this.setAttribute("open", "");
      },
    );

    present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    expect(boxAtOpen).toEqual({
      inset: "1310px auto auto 0px",
      width: "270px",
      height: "496.25px",
    });
    expect(box(dialog)).toEqual({
      inset: "1310px auto auto 0px",
      width: "270px",
      height: "496.25px",
    });
  });

  it("takes the zoom of the walk before it opens when the browser refuses the popover", () => {
    vi.stubGlobal("visualViewport", new PhoneScreen());
    const element = checkoutElement();
    const dialog = overlayOf(element);
    const showPopover = vi.fn(() => {
      throw new DOMException("Not supported.", "NotSupportedError");
    });
    withPopovers(showPopover);
    let boxAtOpen;
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementationOnce(
      function (this: HTMLDialogElement) {
        boxAtOpen = box(this);
        this.setAttribute("open", "");
      },
    );

    present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    expect(showPopover).toHaveBeenCalledOnce();
    expect(boxAtOpen).toEqual({ inset: "2096px auto auto 0px", width: "432px", height: "794px" });
    expect(dialog.open).toBe(true);
    expect(dialog.parentElement?.children).toHaveLength(1);
  });

  it("takes the zoom of the walk in a browser that gives the overlay's box in its own lengths", () => {
    const screen = new PhoneScreen();
    vi.stubGlobal("visualViewport", screen);
    const element = checkoutElement();
    const page = document.createElement("main");
    page.style.zoom = "2";
    page.append(element);
    document.body.append(page);
    const dialog = overlayOf(element);
    vi.spyOn(dialog, "getBoundingClientRect").mockImplementation(() => {
      const { width, height } = dialog.style;
      return new DOMRect(0, 0, parseFloat(width), parseFloat(height));
    });

    present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    expect(box(dialog)).toEqual({ inset: "1048px auto auto 0px", width: "216px", height: "397px" });
  });

  it("takes the screen's box for an overlay that's already open", () => {
    vi.stubGlobal("visualViewport", new PhoneScreen());
    const element = checkoutElement();
    // Something other than a checkout has the overlay open.
    overlayOf(element).show();

    present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    expect(box(overlayOf(element))).toEqual({
      inset: "2096px auto auto 0px",
      width: "432px",
      height: "794px",
    });
  });

  it("fills the area of fixed boxes in a browser without a visual viewport", () => {
    vi.stubGlobal("visualViewport", undefined);
    const element = checkoutElement();

    present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    expect(overlayOf(element).open).toBe(true);
    expect(overlayOf(element).style.cssText).toBe("");
  });
});
