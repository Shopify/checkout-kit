import { describe, expect, it, vi } from "vitest";

import {
  listenForWalletsRendered,
  supportsWalletsRenderedEvent,
  WALLETS_RENDERED_EVENT,
} from "./wallets-rendered-event";

// Like PW's container: it dispatches `wallets-rendered` on itself, bubbling.
function container() {
  const element = Object.assign(document.createElement("div"), {
    dispatchWalletsRenderedEvent(detail: unknown) {
      element.dispatchEvent(new CustomEvent(WALLETS_RENDERED_EVENT, { bubbles: true, detail }));
    },
  });
  return element;
}

describe("supportsWalletsRenderedEvent", () => {
  it("detects a container that dispatches the event, and a PW release that does not", () => {
    expect(supportsWalletsRenderedEvent(container())).toBe(true);
    expect(supportsWalletsRenderedEvent(document.createElement("div"))).toBe(false);
  });
});

describe("listenForWalletsRendered", () => {
  it("reports the rendered and failed wallets by name", () => {
    const element = container();
    document.body.append(element);
    const report = vi.fn();
    listenForWalletsRendered(element, report);

    element.dispatchWalletsRenderedEvent({
      loaded: ["shop_pay", "buy_it_now"],
      failed: [{ name: "apple_pay", reason: "sdk_load_timeout" }],
    });

    expect(report).toHaveBeenCalledExactlyOnceWith({
      rendered: ["shop_pay", "buy_it_now"],
      failed: ["apple_pay"],
    });
    element.remove();
  });

  it("reports from a container in a mount the page has not attached", () => {
    const mount = document.createElement("div");
    const element = container();
    mount.append(element);
    const report = vi.fn();
    listenForWalletsRendered(element, report);

    element.dispatchWalletsRenderedEvent({ loaded: ["shop_pay"], failed: [] });

    expect(report).toHaveBeenCalledWith({ rendered: ["shop_pay"], failed: [] });
  });

  it("counts every wallet as failed when the container removed itself", () => {
    const element = container();
    const report = vi.fn();
    listenForWalletsRendered(element, report);

    element.dispatchWalletsRenderedEvent({
      loaded: ["shop_pay"],
      failed: [{ name: "paypal", reason: "render_failed" }],
    });

    expect(report).toHaveBeenCalledWith({ rendered: [], failed: ["shop_pay", "paypal"] });
  });

  it("reports only the first event", () => {
    const element = container();
    document.body.append(element);
    const report = vi.fn();
    listenForWalletsRendered(element, report);

    element.dispatchWalletsRenderedEvent({ loaded: ["shop_pay"], failed: [] });
    element.dispatchWalletsRenderedEvent({ loaded: [], failed: [] });

    expect(report).toHaveBeenCalledOnce();
    element.remove();
  });

  it("ignores an event that bubbled from a descendant", () => {
    const element = container();
    const child = container();
    element.append(child);
    const report = vi.fn();
    listenForWalletsRendered(element, report);

    child.dispatchWalletsRenderedEvent({ loaded: ["shop_pay"], failed: [] });

    expect(report).not.toHaveBeenCalled();
  });

  it("stops listening when cleaned up", () => {
    const element = container();
    const report = vi.fn();
    const stop = listenForWalletsRendered(element, report);

    stop();
    element.dispatchWalletsRenderedEvent({ loaded: ["shop_pay"], failed: [] });

    expect(report).not.toHaveBeenCalled();
  });

  it("passes malformed lists through for the adapter to reject", () => {
    const element = container();
    document.body.append(element);
    const report = vi.fn();
    listenForWalletsRendered(element, report);

    element.dispatchWalletsRenderedEvent(null);

    expect(report).toHaveBeenCalledWith({ rendered: undefined, failed: undefined });
    element.remove();
  });
});
