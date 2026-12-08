import { afterEach, describe, expect, it, vi, type Mock } from "vitest";

import {
  attachCheckoutShadow,
  changeCheckout,
  presentCheckoutWindow,
  type CheckoutPresentation,
} from "./checkout-element";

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

function checkoutElement(): HTMLElement {
  const element = document.createElement("div");
  attachCheckoutShadow(element);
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

  it("stops settling after ten rounds for a page that hides and shows it as it changes", () => {
    const element = checkoutElement();
    const background = element.shadowRoot!.querySelector<HTMLElement>("#overlay-background")!;
    const showModal = vi
      .spyOn(HTMLDialogElement.prototype, "showModal")
      .mockImplementation(function (this: HTMLDialogElement) {
        this.setAttribute("open", "");
        background.style.display = "none";
      });
    vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(
      function (this: HTMLDialogElement) {
        this.removeAttribute("open");
        background.style.display = "";
      },
    );

    const presentation = present({ element, checkoutWindow: fakeWindow(), onClose: vi.fn() });

    expect(showModal).toHaveBeenCalledTimes(5);
    expect(presentation.isActive()).toBe(true);
  });

  it("comes down on the tenth round for a page that reopens checkout as it closes", () => {
    const element = checkoutElement();
    // Each checkout opens in the same named window, so only the one left open keeps it.
    const named = fakeWindow();
    const first = present({ element, checkoutWindow: named, onClose: vi.fn() });
    let current: CheckoutPresentation | undefined;
    // Each time it shows, the page closes checkout, and each time it closes, the page reopens it.
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(
      function (this: HTMLDialogElement) {
        this.setAttribute("open", "");
        current?.close();
      },
    );
    vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(
      function (this: HTMLDialogElement) {
        this.removeAttribute("open");
        current = present({ element, checkoutWindow: named, onClose: vi.fn() });
      },
    );

    first.close();
    vi.restoreAllMocks();

    expect(overlayOf(element).open).toBe(false);
    expect(current!.isActive()).toBe(true);
    expect(named.close).not.toHaveBeenCalled();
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
    element.shadowRoot!.querySelector<HTMLElement>("#overlay-background")!.style.display = "none";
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
});
