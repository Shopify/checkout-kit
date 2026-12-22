import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmbeddedCheckoutProtocol } from "@shopify/embedded-checkout-protocol";
import { createCheckoutKitTelemetryForTesting } from "@shopify/checkout-kit-telemetry";

import "./register";
import { DEFAULT_POPUP_WIDTH, DEFAULT_POPUP_HEIGHT } from "./shopify-checkout";
import type { ShopifyCheckout } from "./shopify-checkout";
import { overrideTelemetryFactoryForTesting } from "@shopify/checkout-kit-core/checkout/telemetry";
import {
  installTestTelemetryFactory,
  mockTelemetry,
} from "@shopify/checkout-kit-core/checkout/testing";

const EMBED_PROTOCOL_VERSION = EmbeddedCheckoutProtocol.specVersion;

const POPUP_TARGETS = ["popup"] as const;
const NEW_TAB_TARGETS = ["_blank", "auto", "", undefined] as const;

function expectWindowOpenArgs(spy: {
  mock: { calls: ReadonlyArray<ReadonlyArray<unknown>> };
}): ReadonlyArray<unknown> {
  expect(spy).toHaveBeenCalled();
  const args = spy.mock.calls[0];
  if (args === undefined) {
    throw new Error("expected window.open to have been called");
  }
  return args;
}

describe("<shopify-checkout>", () => {
  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
  });

  afterEach(() => {
    // Disconnect elements so their global message listeners do not leak
    // into tests in this file or another concurrently running suite.
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    installTestTelemetryFactory();
  });

  describe("target", () => {
    it("changing the target attribute reflects to the target property", () => {
      const checkout = renderCheckout();
      const newTarget = "_blank";
      checkout.setAttribute("target", newTarget);

      expect(checkout.target).toBe(newTarget);
    });

    it("handles HTML metacharacters in the target attribute value", () => {
      const target = '"><script>window.__xssed=true</script>';
      const checkout = renderCheckout({ target });

      expect(checkout.shadowRoot!.querySelector("script")).toBeNull();
      expect((window as unknown as { __xssed?: boolean }).__xssed).toBeUndefined();
    });

    it("closes an open session when the target attribute changes mid-flight", () => {
      const checkout = renderCheckout({ target: "popup" });
      const mockWindow = createMockWindow();
      vi.spyOn(window, "open").mockReturnValue(mockWindow);
      vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
      vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});

      const closeEventSpy = vi.fn();
      checkout.addEventListener("close", closeEventSpy);

      checkout.open();
      expect(closeEventSpy).not.toHaveBeenCalled();

      checkout.setAttribute("target", "auto");

      expect(closeEventSpy).toHaveBeenCalledTimes(1);
    });

    it("closes the blocked overlay when the target attribute changes", () => {
      const checkout = renderCheckout({ target: "popup" });
      vi.spyOn(window, "open").mockReturnValue(null);

      const closeEventSpy = vi.fn();
      checkout.addEventListener("close", closeEventSpy);

      checkout.open();
      expect(closeEventSpy).not.toHaveBeenCalled();

      checkout.setAttribute("target", "auto");

      expect(closeEventSpy).toHaveBeenCalledTimes(1);
    });

    it("is a no-op when the target attribute is set to the same value", () => {
      const checkout = renderCheckout({ target: "popup" });
      const wrapper = checkout.shadowRoot!.querySelector(".Shopify-target")!;
      const classBefore = wrapper.className;

      checkout.setAttribute("target", checkout.getAttribute("target")!);

      expect(wrapper.className).toBe(classBefore);
    });
  });

  describe("src", () => {
    it.each([
      ["replace", (checkout: ShopifyCheckout) => (checkout.src = "https://new.example/checkout")],
      ["empty string", (checkout: ShopifyCheckout) => (checkout.src = "")],
      ["undefined", (checkout: ShopifyCheckout) => (checkout.src = undefined)],
    ])(
      "closes the active presentation and clears the snapshot when src changes via %s",
      async (_label, updateSrc) => {
        const checkout = renderCheckout({ target: "popup" });
        const firstWindow = createMockWindow();
        vi.spyOn(window, "open").mockReturnValueOnce(firstWindow);
        vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
        vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});
        const observedInClose: Array<{ checkout: unknown; error: unknown }> = [];
        const onClose = vi.fn(() =>
          observedInClose.push({ checkout: checkout.checkout, error: checkout.error }),
        );
        checkout.addEventListener("close", onClose);

        checkout.open();
        sendProtocolMessage(firstWindow, checkout.src, "ec.start", {
          checkout: makeCheckoutPayload({
            id: "checkout-a",
            buyer: { email: "buyer-a@example.test" },
          }),
        });
        await vi.waitFor(() => expect(checkout.checkout?.id).toBe("checkout-a"));
        expect(checkout.checkout?.buyer?.email).toBe("buyer-a@example.test");

        updateSrc(checkout);

        expect(firstWindow.close).toHaveBeenCalledOnce();
        expect(onClose).toHaveBeenCalledOnce();
        expect(observedInClose).toEqual([{ checkout: undefined, error: undefined }]);
        expect(checkout.checkout).toBeUndefined();
        expect(checkout.error).toBeUndefined();
      },
    );

    it.each([
      ["replace", (checkout: ShopifyCheckout) => (checkout.src = "https://new.example/checkout")],
      ["removeAttribute", (checkout: ShopifyCheckout) => checkout.removeAttribute("src")],
    ])(
      "retains the last snapshot on explicit close with unchanged src, then clears it on %s",
      async (_label, updateSrc) => {
        const checkout = renderCheckout({ target: "popup" });
        const firstWindow = createMockWindow();
        vi.spyOn(window, "open").mockReturnValue(firstWindow);
        vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
        vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});
        const onClose = vi.fn();
        checkout.addEventListener("close", onClose);

        checkout.open();
        sendProtocolMessage(firstWindow, checkout.src, "ec.start", {
          checkout: makeCheckoutPayload({
            id: "checkout-a",
            buyer: { email: "buyer-a@example.test" },
          }),
        });
        await vi.waitFor(() => expect(checkout.checkout?.id).toBe("checkout-a"));

        checkout.close();
        expect(onClose).toHaveBeenCalledOnce();
        expect(checkout.checkout?.id).toBe("checkout-a");
        expect(checkout.checkout?.buyer?.email).toBe("buyer-a@example.test");

        updateSrc(checkout);
        expect(checkout.checkout).toBeUndefined();
        expect(onClose).toHaveBeenCalledOnce();
      },
    );

    it("clears source-specific errors on src change while preserving unsupported_browser", async () => {
      const checkout = renderCheckout({ target: "popup" });
      const windows = [createMockWindow(), createMockWindow(), createMockWindow()] as const;
      const openSpy = vi.spyOn(window, "open");
      for (const win of windows) openSpy.mockReturnValueOnce(win);
      vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
      vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});
      const onClose = vi.fn();
      checkout.addEventListener("close", onClose);
      const invalidCartError = {
        error: {
          ucp: { version: EMBED_PROTOCOL_VERSION, status: "error" },
          messages: [
            {
              type: "error",
              code: "invalid_cart",
              content: "Cart unavailable",
              severity: "unrecoverable",
            },
          ],
        },
      };

      // Terminal protocol error after open, then src change after close.
      checkout.open();
      sendProtocolMessage(windows[0], checkout.src, "ec.error", invalidCartError);
      await vi.waitFor(() => expect(checkout.error?.code).toBe("invalid_cart"));
      expect(onClose).toHaveBeenCalledOnce();

      checkout.src = "https://shop.example.test/checkouts/B";
      expect(checkout.error).toBeUndefined();
      expect(onClose).toHaveBeenCalledOnce();

      // Mutating the exposed error object cannot spoof a browser-level error.
      checkout.open();
      sendProtocolMessage(windows[1], checkout.src, "ec.error", invalidCartError);
      await vi.waitFor(() => expect(checkout.error?.code).toBe("invalid_cart"));
      checkout.error!.code = "unsupported_browser";
      checkout.src = "https://shop.example.test/checkouts/B-mutated";
      expect(checkout.error).toBeUndefined();
      expect(onClose).toHaveBeenCalledTimes(2);

      // Terminal protocol error where the error listener replaces src while still active.
      checkout.open();
      sendProtocolMessage(windows[2], checkout.src, "ec.start", {
        checkout: makeCheckoutPayload({ id: "checkout-b" }),
      });
      await vi.waitFor(() => expect(checkout.checkout?.id).toBe("checkout-b"));
      const observedInClose: Array<{ checkout: unknown; error: unknown }> = [];
      checkout.addEventListener(
        "close",
        () => observedInClose.push({ checkout: checkout.checkout, error: checkout.error }),
        { once: true },
      );
      checkout.addEventListener(
        "error",
        () => {
          checkout.src = "https://shop.example.test/checkouts/B2";
        },
        { once: true },
      );
      sendProtocolMessage(windows[2], checkout.src, "ec.error", invalidCartError);
      await vi.waitFor(() => expect(observedInClose).toHaveLength(1));
      expect(observedInClose).toEqual([{ checkout: undefined, error: undefined }]);
      expect(checkout.checkout).toBeUndefined();
      expect(checkout.error).toBeUndefined();
      expect(onClose).toHaveBeenCalledTimes(3);

      // Invalid URL local sdk_error clears when src changes.
      checkout.src = "http://insecure.example.test/checkout";
      checkout.open();
      expect(checkout.error?.code).toBe("sdk_error");

      checkout.src = "https://shop.example.test/checkouts/C";
      expect(checkout.error).toBeUndefined();

      // Browser-level unsupported_browser is not source-specific.
      vi.stubGlobal("HTMLDialogElement", undefined);
      checkout.open();
      expect(checkout.error?.code).toBe("unsupported_browser");

      checkout.src = "https://shop.example.test/checkouts/D";
      expect(checkout.error?.code).toBe("unsupported_browser");
    });

    it("preserves close/open cardinality on source replacement, reopen, and unchanged src", async () => {
      const checkout = renderCheckout({
        target: "popup",
        src: "https://shop.example.test/checkouts/A",
      });
      const windows = [createMockWindow(), createMockWindow(), createMockWindow()] as const;
      const openSpy = vi.spyOn(window, "open");
      for (const win of windows) openSpy.mockReturnValueOnce(win);
      vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
      vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});
      const events: string[] = [];
      checkout.addEventListener("start", () => events.push("start"));
      checkout.addEventListener("update", () => events.push("update"));
      checkout.addEventListener("close", () => events.push("close"));

      const sharedPayload = makeCheckoutPayload({ id: "checkout-a" });
      checkout.open();
      sendProtocolMessage(windows[0], checkout.src, "ec.start", { checkout: sharedPayload });
      await vi.waitFor(() => expect(events).toEqual(["start"]));

      // Same-value src assignment is a no-op and keeps the presentation and snapshot.
      const currentSrc = checkout.src;
      checkout.src = currentSrc;
      expect(windows[0].close).not.toHaveBeenCalled();
      expect(checkout.checkout?.id).toBe("checkout-a");
      expect(events).toEqual(["start"]);

      // Replacing src closes once without opening; a subsequent open() emits no extra close.
      checkout.src = "https://new.example/checkouts/B";
      expect(windows[0].close).toHaveBeenCalledOnce();
      expect(events).toEqual(["start", "close"]);
      expect(openSpy).toHaveBeenCalledOnce();

      checkout.open();
      expect(new URL(openSpy.mock.calls[1]![0] as string).origin).toBe("https://new.example");
      expect(events).toEqual(["start", "close"]);
      // The replacement emits an update even if its first snapshot matches the prior checkout.
      sendProtocolMessage(windows[1], checkout.src, "ec.totals.change", {
        checkout: sharedPayload,
      });
      await vi.waitFor(() => expect(events).toEqual(["start", "close", "update"]));
      expect(checkout.checkout?.id).toBe("checkout-a");

      // Reopening from inside the close callback after src replacement emits a single close.
      checkout.addEventListener(
        "close",
        () => {
          expect(checkout.checkout).toBeUndefined();
          checkout.open();
        },
        { once: true },
      );
      checkout.src = "https://shop.example.test/checkouts/C";
      expect(events).toEqual(["start", "close", "update", "close"]);
      expect(openSpy).toHaveBeenCalledTimes(3);
      expect(new URL(openSpy.mock.calls[2]![0] as string).pathname).toBe("/checkouts/C");
      expect(windows[2].close).not.toHaveBeenCalled();
    });

    it("distinguishes source replacement and reopen from failures in telemetry without sensitive labels", async () => {
      const exported: unknown[] = [];
      const telemetry = createCheckoutKitTelemetryForTesting({
        sdkVersion: "test",
        fetch: (_url, init) => {
          exported.push(JSON.parse(String(init.body)));
          return Promise.resolve({ ok: true });
        },
      });
      const recordError = vi.spyOn(telemetry, "recordError");
      const recordNavigationDuration = vi.spyOn(telemetry, "recordNavigationDuration");
      const recordReadyDuration = vi.spyOn(telemetry, "recordReadyDuration");
      overrideTelemetryFactoryForTesting(() => telemetry);

      const checkout = renderCheckout({
        target: "popup",
        src: "https://shop.example.test/checkouts/secret-a",
      });
      const windows = [
        createMockWindow(),
        createMockWindow(),
        createMockWindow(),
        createMockWindow(),
      ] as const;
      const openSpy = vi.spyOn(window, "open");
      for (const win of windows) openSpy.mockReturnValueOnce(win);
      vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
      vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});

      // Replace src after ec.ready + ec.start -> no error or failure duration.
      checkout.open();
      sendProtocolMessage(windows[0], checkout.src, "ec.ready", { delegate: [] }, "ready-a");
      sendProtocolMessage(windows[0], checkout.src, "ec.start", {
        checkout: makeCheckoutPayload({
          id: "checkout-secret-a",
          buyer: { email: "buyer-a@example.test" },
        }),
      });
      await vi.waitFor(() => expect(checkout.checkout?.id).toBe("checkout-secret-a"));

      checkout.src = "https://shop.example.test/checkouts/secret-b";

      // Replace src before ec.ready -> not_ready duration only, no error or navigation failure.
      checkout.open();
      checkout.src = "https://shop.example.test/checkouts/secret-c";

      // Reopen while active before ec.ready, then complete handshake + start on C.
      checkout.open();
      checkout.open();
      sendProtocolMessage(windows[3], checkout.src, "ec.ready", { delegate: [] }, "ready-c");
      sendProtocolMessage(windows[3], checkout.src, "ec.start", {
        checkout: makeCheckoutPayload({
          id: "checkout-secret-c",
          buyer: { email: "buyer-c@example.test" },
        }),
      });
      await vi.waitFor(() => expect(checkout.checkout?.id).toBe("checkout-secret-c"));

      expect(recordError).not.toHaveBeenCalled();
      expect(recordNavigationDuration.mock.calls.map(([metric]) => metric.result)).toEqual([
        "success",
        "success",
      ]);
      expect(recordReadyDuration.mock.calls.map(([metric]) => metric.result)).toEqual([
        "ready",
        "not_ready",
        "not_ready",
        "ready",
      ]);

      await expect(telemetry.flush()).resolves.toBe(true);
      expect(exported).toHaveLength(1);
      const serialized = JSON.stringify(exported);
      expect(serialized).not.toContain("checkout_kit_error");
      expect(serialized).not.toContain("buyer-a@example.test");
      expect(serialized).not.toContain("buyer-c@example.test");
      expect(serialized).not.toContain("checkout-secret-a");
      expect(serialized).not.toContain("checkout-secret-c");
      expect(serialized).not.toContain("secret-a");
      expect(serialized).not.toContain("secret-b");
      expect(serialized).not.toContain("secret-c");
      expect(serialized).not.toContain("shop.example.test");
    });
  });

  describe("methods", () => {
    describe("open", () => {
      describe("when target is not specified", () => {
        it("defaults to auto target (new tab)", () => {
          [undefined, ""].forEach((target) => {
            const checkout = renderCheckout({ target });
            const windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(createMockWindow());

            checkout.open();

            expect(windowOpenSpy).toHaveBeenCalledWith(
              expect.stringContaining(checkout.src),
              target ?? "auto",
            );
          });
        });
      });

      describe('when target="popup"', () => {
        it("shows the checkout in a popup window", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            const windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(createMockWindow());

            checkout.open();

            const call = expectWindowOpenArgs(windowOpenSpy);
            const calledUrl = new URL(call[0] as string);
            expect(calledUrl.searchParams.get("ec_version")).toBe(EMBED_PROTOCOL_VERSION);

            const features = call[2] as string;
            expect(features).toContain("scrollbars=yes");
            expect(features).toContain("status=no");
            expect(features).toContain("toolbar=no");
            expect(features).toContain("resizable=yes");
          });
        });

        it("does not open the overlay backdrop when a developer uses css to set `::part(overlay)` to `display: none`", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            const windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(createMockWindow());
            const dialogShowModalSpy = vi
              .spyOn(HTMLDialogElement.prototype, "showModal")
              .mockImplementation(() => {});

            vi.spyOn(window, "getComputedStyle").mockReturnValue({
              display: "none",
              getPropertyValue: (prop: string) => {
                if (prop === "display") return "none";
                return "";
              },
            } as CSSStyleDeclaration);

            checkout.open();

            expect(windowOpenSpy).toHaveBeenCalled();
            expect(dialogShowModalSpy).not.toHaveBeenCalled();
          });
        });

        it("does not open the overlay backdrop when `<shopify-checkout>` is set to `display: none`", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            const windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(createMockWindow());
            const dialogShowModalSpy = vi
              .spyOn(HTMLDialogElement.prototype, "showModal")
              .mockImplementation(() => {});

            vi.spyOn(window, "getComputedStyle").mockImplementation((el) => {
              return {
                display: el === checkout ? "none" : "",
                getPropertyValue: (prop: string) => {
                  if (el === checkout && prop === "display") return "none";
                  return "";
                },
              } as CSSStyleDeclaration;
            });

            checkout.open();

            expect(windowOpenSpy).toHaveBeenCalled();
            expect(dialogShowModalSpy).not.toHaveBeenCalled();
          });
        });

        it("returns early when src is empty and shows a console warning for the developer", () => {
          POPUP_TARGETS.forEach((target) => {
            const telemetrySpy = vi.spyOn(mockTelemetry(), "recordError");
            const checkout = renderCheckout({ target, "log-level": "warn" });
            checkout.src = "";
            const windowOpenSpy = vi.spyOn(window, "open");
            const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

            checkout.open();

            expect(consoleWarnSpy).toHaveBeenCalledWith(
              "<shopify-checkout>: src property is empty or invalid, cannot open checkout",
            );
            expect(windowOpenSpy).not.toHaveBeenCalled();
            expect(telemetrySpy).toHaveBeenCalledWith({
              category: "navigation",
              stage: "initialization",
              code: "invalid_url",
              retryable: false,
              isRetry: false,
              presentation: "window",
            });
          });
        });

        it("calculates popup window size correctly", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            const windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(createMockWindow());
            mockWindowSize(1200, 800);

            checkout.open();

            const call = expectWindowOpenArgs(windowOpenSpy);
            const features = call[2] as string;
            expect(features).toContain(`width=${DEFAULT_POPUP_WIDTH}`);
            expect(features).toContain(`height=${DEFAULT_POPUP_HEIGHT}`);
          });
        });

        it("calculates popup window position correctly", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            const windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(createMockWindow());
            mockWindowSize(1200, 800);

            checkout.open();

            const call = expectWindowOpenArgs(windowOpenSpy);
            const features = call[2] as string;
            expect(features).toContain(`left=${(1200 - DEFAULT_POPUP_WIDTH) / 2}`);
            expect(features).toContain(`top=${(800 - DEFAULT_POPUP_HEIGHT) / 2}`);
          });
        });

        it("respects custom width and height CSS properties", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            const windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(createMockWindow());
            mockWindowSize(1200, 800);

            vi.spyOn(window, "getComputedStyle").mockReturnValue({
              getPropertyValue: (prop: string) => {
                if (prop === "--shopify-checkout-dialog-width") return "800";
                if (prop === "--shopify-checkout-dialog-height") return "700";
                return "";
              },
            } as CSSStyleDeclaration);

            checkout.open();

            const call = expectWindowOpenArgs(windowOpenSpy);
            const features = call[2] as string;
            expect(features).toContain("width=800");
            expect(features).toContain("height=700");
          });
        });

        it("handles popup blocked scenario gracefully", () => {
          POPUP_TARGETS.forEach((target) => {
            const telemetrySpy = vi.spyOn(mockTelemetry(), "recordError");
            const checkout = renderCheckout({ target });
            const windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(null);

            checkout.open();

            expect(windowOpenSpy).toHaveBeenCalled();
            expect(telemetrySpy).toHaveBeenCalledWith({
              category: "navigation",
              stage: "presentation",
              code: "blocked",
              retryable: true,
              isRetry: false,
              presentation: "window",
            });
            // Should not throw error when popup is blocked
          });
        });

        it("shows the blocked overlay when the popup is blocked", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target, "log-level": "warn" });
            vi.spyOn(window, "open").mockReturnValue(null);
            const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
            const dialogShowModalSpy = vi
              .spyOn(HTMLDialogElement.prototype, "showModal")
              .mockImplementation(() => {});

            checkout.open();

            const dialog = checkout.shadowRoot!.querySelector<HTMLDialogElement>("#overlay")!;
            expect(dialogShowModalSpy).toHaveBeenCalledTimes(1);
            expect(dialog.dataset.state).toBe("blocked");
            expect(consoleWarnSpy).toHaveBeenCalledWith(
              "<shopify-checkout>: checkout window could not be opened; the browser may have blocked it",
            );
          });
        });

        it("opens checkout when the blocked overlay's retry button is clicked", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            const windowOpenSpy = vi
              .spyOn(window, "open")
              .mockReturnValueOnce(null)
              .mockReturnValueOnce(createMockWindow());
            vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
            const closeEventSpy = vi.fn();
            checkout.addEventListener("close", closeEventSpy);
            const errorEventSpy = vi.fn();
            checkout.addEventListener("error", errorEventSpy);

            checkout.open();
            checkout.shadowRoot!.querySelector<HTMLButtonElement>("#overlay-retry-button")!.click();

            const dialog = checkout.shadowRoot!.querySelector<HTMLDialogElement>("#overlay")!;
            expect(windowOpenSpy).toHaveBeenCalledTimes(2);
            expect(dialog.dataset.state).not.toBe("blocked");
            expect(closeEventSpy).not.toHaveBeenCalled();
            expect(errorEventSpy).not.toHaveBeenCalled();
          });
        });

        it("records a retry when the popup is blocked again from the blocked overlay", () => {
          POPUP_TARGETS.forEach((target) => {
            const telemetrySpy = vi.spyOn(mockTelemetry(), "recordError");
            const checkout = renderCheckout({ target });
            vi.spyOn(window, "open").mockReturnValue(null);

            checkout.open();
            checkout.open();

            expect(telemetrySpy).toHaveBeenLastCalledWith({
              category: "navigation",
              stage: "presentation",
              code: "blocked",
              retryable: true,
              isRetry: true,
              presentation: "window",
            });
          });
        });

        it("ignores the previous dialog's late close event after a retry opens checkout", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            const mockWindow = createMockWindow();
            vi.spyOn(window, "open").mockReturnValueOnce(null).mockReturnValueOnce(mockWindow);
            const closeEventSpy = vi.fn();
            checkout.addEventListener("close", closeEventSpy);

            checkout.open();
            checkout.shadowRoot!.querySelector<HTMLButtonElement>("#overlay-retry-button")!.click();

            // Browsers queue the dialog's `close` event, so it lands after the dialog is re-shown
            const dialog = checkout.shadowRoot!.querySelector<HTMLDialogElement>("#overlay")!;
            expect(dialog.open).toBe(true);
            dialog.dispatchEvent(new Event("close"));

            expect(mockWindow.close).not.toHaveBeenCalled();
            expect(closeEventSpy).not.toHaveBeenCalled();
          });
        });

        it("ignores the previous dialog's late close event when a retry is blocked again", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            vi.spyOn(window, "open").mockReturnValue(null);
            const closeEventSpy = vi.fn();
            checkout.addEventListener("close", closeEventSpy);

            checkout.open();
            checkout.shadowRoot!.querySelector<HTMLButtonElement>("#overlay-retry-button")!.click();

            // Browsers queue the dialog's `close` event, so it lands after the dialog is re-shown
            const dialog = checkout.shadowRoot!.querySelector<HTMLDialogElement>("#overlay")!;
            expect(dialog.open).toBe(true);
            dialog.dispatchEvent(new Event("close"));

            expect(dialog.dataset.state).toBe("blocked");
            expect(closeEventSpy).not.toHaveBeenCalled();
          });
        });

        it("does not dispatch close when open() is called while the blocked overlay is showing", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            vi.spyOn(window, "open").mockReturnValue(null);
            vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
            const closeEventSpy = vi.fn();
            checkout.addEventListener("close", closeEventSpy);

            checkout.open();
            checkout.open();

            expect(closeEventSpy).not.toHaveBeenCalled();
          });
        });

        it("dispatches blocked when the popup is blocked", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            vi.spyOn(window, "open").mockReturnValue(null);
            vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
            const blockedEventSpy = vi.fn();
            checkout.addEventListener("blocked", blockedEventSpy);

            checkout.open();

            expect(blockedEventSpy).toHaveBeenCalledTimes(1);
            expect(blockedEventSpy.mock.calls[0]![0].detail).toStrictEqual({
              code: "popup_blocked",
            });
          });
        });

        it("dispatches blocked to the checkout without bubbling to document listeners", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            vi.spyOn(window, "open").mockReturnValue(null);
            vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
            const blockedEventSpy = vi.fn();
            checkout.addEventListener("blocked", blockedEventSpy);
            const documentBlockedSpy = vi.fn();
            document.addEventListener("blocked", documentBlockedSpy);

            try {
              checkout.open();

              expect(blockedEventSpy).toHaveBeenCalledTimes(1);
              expect(documentBlockedSpy).not.toHaveBeenCalled();
            } finally {
              document.removeEventListener("blocked", documentBlockedSpy);
            }
          });
        });

        it("dispatches blocked when the popup is blocked and the overlay is hidden", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            vi.spyOn(window, "open").mockReturnValue(null);
            const dialogShowModalSpy = vi
              .spyOn(HTMLDialogElement.prototype, "showModal")
              .mockImplementation(() => {});
            vi.spyOn(window, "getComputedStyle").mockReturnValue({
              display: "none",
              getPropertyValue: (prop: string) => {
                if (prop === "display") return "none";
                return "";
              },
            } as CSSStyleDeclaration);
            const blockedEventSpy = vi.fn();
            checkout.addEventListener("blocked", blockedEventSpy);

            checkout.open();

            expect(dialogShowModalSpy).not.toHaveBeenCalled();
            expect(blockedEventSpy).toHaveBeenCalledTimes(1);
          });
        });

        it("ignores open() called from a blocked listener", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target, "log-level": "warn" });
            const windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(null);
            vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
            const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
            const blockedEventSpy = vi.fn(() => checkout.open());
            checkout.addEventListener("blocked", blockedEventSpy);

            checkout.open();

            expect(windowOpenSpy).toHaveBeenCalledTimes(1);
            expect(blockedEventSpy).toHaveBeenCalledTimes(1);
            expect(consoleWarnSpy).toHaveBeenCalledWith(
              "<shopify-checkout>: open() is ignored in a blocked listener; use a user action",
            );
          });
        });

        it("dispatches close when the blocked overlay is dismissed", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            vi.spyOn(window, "open").mockReturnValue(null);
            const closeEventSpy = vi.fn();
            checkout.addEventListener("close", closeEventSpy);

            checkout.open();
            checkout
              .shadowRoot!.querySelector<HTMLButtonElement>("#overlay-blocked-close-button")!
              .click();

            expect(closeEventSpy).toHaveBeenCalledTimes(1);
          });
        });

        it("enforces maximum window size constraints", () => {
          POPUP_TARGETS.forEach((target) => {
            const windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(createMockWindow());
            mockWindowSize(200, 100);

            const checkout = renderCheckout({ target });
            checkout.open();

            const call = expectWindowOpenArgs(windowOpenSpy);
            const features = call[2] as string;
            // Should be constrained to 90% of screen size
            expect(features).toContain("width=180");
            expect(features).toContain("height=90");
          });
        });

        it("closes the checkout when the dialog is closed", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            const mockPopup = createMockWindow();
            vi.spyOn(window, "open").mockReturnValue(mockPopup);
            vi.spyOn(window, "getComputedStyle").mockReturnValue({
              display: "block",
              getPropertyValue: (prop: string) => {
                if (prop === "display") return "block";
                return "";
              },
            } as CSSStyleDeclaration);

            const closeEventSpy = vi.fn();
            const durationSpy = vi.spyOn(mockTelemetry(), "recordNavigationDuration");
            checkout.addEventListener("close", closeEventSpy);

            checkout.open();

            const dialog = checkout.shadowRoot!.querySelector("dialog") as HTMLDialogElement;
            dialog.close();

            expect(mockPopup.close).toHaveBeenCalled();
            expect(closeEventSpy).toHaveBeenCalled();
            expect(durationSpy).not.toHaveBeenCalled();
          });
        });
      });

      describe('when target="_blank", "auto", or undefined', () => {
        NEW_TAB_TARGETS.forEach((target) => {
          it("opens in a new window", () => {
            const checkout = renderCheckout({ target });
            const windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(createMockWindow());

            checkout.open();

            const firstCall = expectWindowOpenArgs(windowOpenSpy);
            const calledUrl = new URL(firstCall[0] as string);
            expect(calledUrl.searchParams.get("ec_version")).toBe(EMBED_PROTOCOL_VERSION);
            expect(firstCall[1]).toBe(target ?? "auto");
          });
        });
      });

      describe("when target is a non keyword string", () => {
        it("opens in a named window", () => {
          const checkout = renderCheckout({ target: "my-named-window" });
          const windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(createMockWindow());

          checkout.open();

          const firstCall = expectWindowOpenArgs(windowOpenSpy);
          const calledUrl = new URL(firstCall[0] as string);
          expect(calledUrl.searchParams.get("ec_version")).toBe(EMBED_PROTOCOL_VERSION);
          expect(firstCall[1]).toBe("my-named-window");
        });
      });

      describe('when target is "_self", "_parent", or "_top"', () => {
        it.each(["_self", "_parent", "_top"] as const)(
          "falls back to 'auto' when target=%s and warns when log-level is warn",
          (target) => {
            const checkout = renderCheckout({ target, "log-level": "warn" });
            const mockWindow = createMockWindow();
            const openSpy = vi.spyOn(window, "open").mockReturnValue(mockWindow);
            const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
            vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
            vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});

            checkout.open();

            expect(openSpy).toHaveBeenCalledWith(expect.any(String), "auto");
            expect(consoleWarnSpy).toHaveBeenCalledWith(
              expect.stringContaining(`target="${target}" would navigate the current page`),
            );
          },
        );

        it("does not warn when log-level is error", () => {
          const checkout = renderCheckout({ target: "_self", "log-level": "error" });
          vi.spyOn(window, "open").mockReturnValue(createMockWindow());
          const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
          vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
          vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});

          checkout.open();

          expect(consoleWarnSpy).not.toHaveBeenCalled();
        });
      });

      describe("when called twice", () => {
        it("closes the existing session before opening a new one", () => {
          const checkout = renderCheckout({ target: "popup" });
          const firstWindow = createMockWindow();
          const secondWindow = createMockWindow();
          const openSpy = vi
            .spyOn(window, "open")
            .mockReturnValueOnce(firstWindow)
            .mockReturnValueOnce(secondWindow);
          vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
          vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});

          const closeEventSpy = vi.fn();
          checkout.addEventListener("close", closeEventSpy);

          checkout.open();
          checkout.open();

          expect(closeEventSpy).toHaveBeenCalledTimes(1);
          expect(openSpy).toHaveBeenCalledTimes(2);
        });

        it("ignores a queued dialog close event after opening the next session", () => {
          vi.useFakeTimers();
          try {
            const checkout = renderCheckout({ target: "popup" });
            const firstWindow = createMockWindow();
            const secondWindow = createMockWindow();
            vi.spyOn(window, "open")
              .mockReturnValueOnce(firstWindow)
              .mockReturnValueOnce(secondWindow);
            vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(
              function (this: HTMLDialogElement) {
                this.setAttribute("open", "");
              },
            );
            vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(
              function (this: HTMLDialogElement) {
                if (!this.open) return;
                this.removeAttribute("open");
                setTimeout(() => this.dispatchEvent(new Event("close")), 0);
              },
            );

            const closeEventSpy = vi.fn();
            checkout.addEventListener("close", closeEventSpy);
            const dialog = checkout.shadowRoot!.querySelector<HTMLDialogElement>("#overlay")!;

            checkout.open();
            checkout.open();

            expect(dialog.open).toBe(true);
            expect(firstWindow.close).toHaveBeenCalledOnce();
            expect(secondWindow.close).not.toHaveBeenCalled();

            // Native dialog.close() queues the event after a new showModal() can run.
            vi.advanceTimersByTime(0);
            expect(dialog.open).toBe(true);
            expect(secondWindow.close).not.toHaveBeenCalled();
            expect(closeEventSpy).toHaveBeenCalledOnce();

            dialog.close();
            vi.advanceTimersByTime(0);
            expect(secondWindow.close).toHaveBeenCalledOnce();
            expect(closeEventSpy).toHaveBeenCalledTimes(2);
          } finally {
            vi.useRealTimers();
          }
        });
      });

      describe("overlay scrim", () => {
        function openWithRealOverlay(): {
          checkout: ShopifyCheckout;
          mockWindow: Window;
        } {
          const checkout = renderCheckout({ target: "popup" });
          const mockWindow = createMockWindow();
          vi.spyOn(window, "open").mockReturnValue(mockWindow);
          vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
          checkout.open();
          return { checkout, mockWindow };
        }

        it("closes the dialog when the overlay close button is clicked", () => {
          const { checkout } = openWithRealOverlay();
          const dialog = checkout.shadowRoot!.querySelector<HTMLDialogElement>("#overlay")!;
          const dialogCloseSpy = vi
            .spyOn(HTMLDialogElement.prototype, "close")
            .mockImplementation(() => {});

          const closeButton =
            checkout.shadowRoot!.querySelector<HTMLButtonElement>("#overlay-close-button")!;
          closeButton.click();

          expect(dialogCloseSpy).toHaveBeenCalled();
          expect(dialog).toBeTruthy();
        });

        it("keeps the overlay slot usable for custom focus and close controls", () => {
          const checkout = renderCheckout({ target: "popup" });
          const customOverlay = document.createElement("div");
          customOverlay.slot = "overlay";
          const focusButton = document.createElement("button");
          const closeButton = document.createElement("button");
          focusButton.addEventListener("click", () => checkout.focus());
          closeButton.addEventListener("click", () => checkout.close());
          customOverlay.append(focusButton, closeButton);
          checkout.append(customOverlay);

          const mockWindow = createMockWindow();
          vi.spyOn(window, "open").mockReturnValue(mockWindow);
          vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
          vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});
          checkout.open();

          expect(checkout.shadowRoot!.querySelector('slot[name="overlay"]')).not.toBeNull();
          focusButton.click();
          closeButton.click();
          expect(mockWindow.focus).toHaveBeenCalledOnce();
          expect(mockWindow.close).toHaveBeenCalledOnce();
        });

        it("focuses the popup when the overlay button is clicked", () => {
          const { checkout, mockWindow } = openWithRealOverlay();
          const button = checkout.shadowRoot!.querySelector<HTMLButtonElement>("#overlay-link")!;

          const event = new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
          });
          button.dispatchEvent(event);

          expect(event.defaultPrevented).toBe(true);
          expect(mockWindow.focus).toHaveBeenCalled();
        });

        describe("when the buyer clicks the overlay behind the popup", () => {
          it("brings the popup to the front from the scrim, its backdrop, and its text", () => {
            const { checkout, mockWindow } = openWithRealOverlay();
            const root = checkout.shadowRoot!;

            click(root.querySelector("#overlay-background")!);
            click(root.querySelector("#overlay")!);
            click(root.querySelector('slot[name="overlay"] .overlay-content')!);

            expect(mockWindow.focus).toHaveBeenCalledTimes(3);
          });

          it("leaves the overlay's own controls to act for themselves", () => {
            const { checkout, mockWindow } = openWithRealOverlay();
            const dialogCloseSpy = vi
              .spyOn(HTMLDialogElement.prototype, "close")
              .mockImplementation(() => {});
            const root = checkout.shadowRoot!;

            click(root.querySelector("#overlay-link")!);
            expect(mockWindow.focus).toHaveBeenCalledOnce();

            click(root.querySelector("#overlay-close-button svg")!);
            expect(dialogCloseSpy).toHaveBeenCalled();
            expect(mockWindow.focus).toHaveBeenCalledOnce();
          });

          it("leaves what a page slots into the overlay to the page, while the scrim around it refocuses", () => {
            const customOverlay = document.createElement("div");
            const message = document.createElement("p");
            const editor = document.createElement("div");
            editor.contentEditable = "true";
            const link = document.createElement("a");
            link.href = "#help";
            customOverlay.append(message, editor, link);
            const { checkout, mockWindow, dispatchSlotted } = openWithSlottedOverlay(customOverlay);

            dispatchSlotted(message);
            dispatchSlotted(editor);
            dispatchSlotted(link);
            expect(mockWindow.focus).not.toHaveBeenCalled();

            click(checkout.shadowRoot!.querySelector("#overlay-background")!);
            expect(mockWindow.focus).toHaveBeenCalledOnce();
          });

          it("leaves a drag from slotted content onto the scrim to the content, as when selecting its text", () => {
            const message = document.createElement("p");
            const { checkout, mockWindow, dispatchSlotted } = openWithSlottedOverlay(message);
            const scrim = checkout.shadowRoot!.querySelector("#overlay-background")!;

            // The browser sends the drag's click to the scrim, where it started and ended in common.
            dispatchSlotted(message, "pointerdown");
            click(scrim);
            expect(mockWindow.focus).not.toHaveBeenCalled();

            press(scrim);
            click(scrim);
            expect(mockWindow.focus).toHaveBeenCalledOnce();
          });

          it("leaves a drag from slotted content that stops its press to the content", () => {
            const message = document.createElement("p");
            const { checkout, mockWindow, dispatchSlotted } = openWithSlottedOverlay(message);
            const root = checkout.shadowRoot!;
            // The slot sits between the content and the dialog, so stopping the press here stands
            // in for the content's own handler, which happy-dom doesn't run for slotted events.
            root
              .querySelector('slot[name="overlay"]')!
              .addEventListener("pointerdown", (event) => event.stopPropagation());

            dispatchSlotted(message, "pointerdown");
            click(root.querySelector("#overlay-background")!);
            expect(mockWindow.focus).not.toHaveBeenCalled();
          });

          it("neither refocuses nor closes when the buyer presses a button and slides off it", () => {
            const { checkout, mockWindow } = openWithRealOverlay();
            const dialogCloseSpy = vi
              .spyOn(HTMLDialogElement.prototype, "close")
              .mockImplementation(() => {});
            const root = checkout.shadowRoot!;

            press(root.querySelector("#overlay-close-button svg")!);
            click(root.querySelector("#overlay-background")!);

            expect(mockWindow.focus).not.toHaveBeenCalled();
            expect(dialogCloseSpy).not.toHaveBeenCalled();
          });

          it("does nothing once the popup or the overlay has closed", () => {
            const popupClosed = openWithRealOverlay();
            (popupClosed.mockWindow as { closed: boolean }).closed = true;
            click(popupClosed.checkout.shadowRoot!.querySelector("#overlay-background")!);
            expect(popupClosed.mockWindow.focus).not.toHaveBeenCalled();

            const overlayClosed = openWithRealOverlay();
            overlayClosed.checkout.close();
            click(overlayClosed.checkout.shadowRoot!.querySelector("#overlay-background")!);
            expect(overlayClosed.mockWindow.focus).not.toHaveBeenCalled();
          });

          it("neither retries nor refocuses from a blocked overlay's scrim", () => {
            const checkout = renderCheckout({ target: "popup" });
            const windowOpenSpy = vi.spyOn(window, "open").mockReturnValue(null);
            vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
            checkout.open();
            const dialog = checkout.shadowRoot!.querySelector<HTMLDialogElement>("#overlay")!;

            click(checkout.shadowRoot!.querySelector("#overlay-background")!);
            click(dialog);

            expect(windowOpenSpy).toHaveBeenCalledOnce();
            expect(dialog.dataset.state).toBe("blocked");
          });
        });
      });

      describe("when the popup is dismissed externally", () => {
        it("aborts the open session if the popup was closed before refocus", () => {
          vi.useFakeTimers();
          try {
            const checkout = renderCheckout({ target: "popup" });
            const mockWindow = createMockWindow();
            (mockWindow as { closed: boolean }).closed = false;
            vi.spyOn(window, "open").mockReturnValue(mockWindow);
            vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
            vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});

            const closeEventSpy = vi.fn();
            checkout.addEventListener("close", closeEventSpy);

            checkout.open();

            (mockWindow as { closed: boolean }).closed = true;
            window.dispatchEvent(new FocusEvent("focus"));
            vi.advanceTimersByTime(50);

            expect(closeEventSpy).toHaveBeenCalledTimes(1);
          } finally {
            vi.useRealTimers();
          }
        });

        it("does not abort if the popup is still open after refocus", () => {
          vi.useFakeTimers();
          try {
            const checkout = renderCheckout({ target: "popup" });
            const mockWindow = createMockWindow();
            (mockWindow as { closed: boolean }).closed = false;
            vi.spyOn(window, "open").mockReturnValue(mockWindow);
            vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
            vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});

            const closeEventSpy = vi.fn();
            checkout.addEventListener("close", closeEventSpy);

            checkout.open();
            window.dispatchEvent(new FocusEvent("focus"));
            vi.advanceTimersByTime(50);

            expect(closeEventSpy).not.toHaveBeenCalled();
          } finally {
            vi.useRealTimers();
          }
        });

        it("does not abort a reopened session when a stale focus timer from the previous session fires", () => {
          vi.useFakeTimers();
          try {
            const checkout = renderCheckout({ target: "popup" });
            const firstWindow = createMockWindow();
            const secondWindow = createMockWindow();
            (firstWindow as { closed: boolean }).closed = false;
            (secondWindow as { closed: boolean }).closed = false;
            vi.spyOn(window, "open")
              .mockReturnValueOnce(firstWindow)
              .mockReturnValueOnce(secondWindow);
            vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
            vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});

            const closeEventSpy = vi.fn();
            checkout.addEventListener("close", closeEventSpy);

            // Session A opens.
            checkout.open();

            // The user closes window A; the page regains focus and schedules the
            // 50ms timer that captures window A.
            (firstWindow as { closed: boolean }).closed = true;
            window.dispatchEvent(new FocusEvent("focus"));

            // Within the 50ms window, checkout reopens as session B.
            checkout.open();

            // The stale timer from session A now fires.
            vi.advanceTimersByTime(50);

            // Only session A's close should have fired; session B must stay alive.
            expect(closeEventSpy).toHaveBeenCalledTimes(1);
            expect(secondWindow.close).not.toHaveBeenCalled();
          } finally {
            vi.useRealTimers();
          }
        });
      });
    });

    describe("focus", () => {
      it("focuses the checkout window", () => {
        [...POPUP_TARGETS, "_blank"].forEach((target) => {
          const checkout = renderCheckout({ target });
          const mockPopup = {
            ...createMockWindow(),
            focus: vi.fn(),
          };
          vi.spyOn(window, "open").mockReturnValue(mockPopup);

          checkout.open();
          checkout.focus();

          expect(mockPopup.focus).toHaveBeenCalled();
        });
      });
    });

    describe("close", () => {
      it("dispatches once per presentation across repeated close and disconnect", () => {
        const checkout = renderCheckout({ target: "popup" });
        const firstWindow = createMockWindow();
        const secondWindow = createMockWindow();
        vi.spyOn(window, "open").mockReturnValueOnce(firstWindow).mockReturnValueOnce(secondWindow);
        vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
        vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});
        const onClose = vi.fn();
        checkout.addEventListener("close", onClose);

        checkout.open();
        checkout.close();
        checkout.close();
        checkout.remove();
        expect(onClose).toHaveBeenCalledOnce();
        expect(firstWindow.close).toHaveBeenCalledOnce();

        document.body.append(checkout);
        checkout.open();
        checkout.remove();
        expect(onClose).toHaveBeenCalledTimes(2);
        expect(secondWindow.close).toHaveBeenCalledOnce();
      });

      it("opens once for a page that opens checkout whenever the overlay takes focus", () => {
        const checkout = renderCheckout({ target: "popup" });
        const open = vi.spyOn(window, "open").mockImplementation(() => createMockWindow());
        // Showing a modal focuses it, which runs the page's focus listeners before it returns.
        vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(
          function (this: HTMLDialogElement) {
            this.setAttribute("open", "");
            checkout.open();
          },
        );
        const closed = vi.fn();
        checkout.addEventListener("close", closed);

        checkout.open();

        expect(open).toHaveBeenCalledTimes(2);
        expect(closed).toHaveBeenCalledOnce();
        expect(overlayOf(checkout).open).toBe(true);
      });

      it("reports a checkout the overlay can't show, and lets go of it", () => {
        const checkout = renderCheckout({ target: "popup" });
        const popup = createMockWindow();
        vi.spyOn(window, "open").mockReturnValue(popup);
        vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementationOnce(() => {
          throw new DOMException("The element is not connected.", "InvalidStateError");
        });
        const events: string[] = [];
        for (const type of ["error", "blocked", "close"]) {
          checkout.addEventListener(type, () => events.push(type));
        }

        checkout.open();
        checkout.focus();

        expect(events).toEqual(["error"]);
        expect(popup.close).toHaveBeenCalledOnce();
        expect(popup.focus).not.toHaveBeenCalled();
      });

      it("keeps its named window for the checkout a focus listener opens at a new src", () => {
        const checkout = renderCheckout();
        // A named window, as `target="auto"` opens, is reused until it closes.
        const named = createMockWindow();
        const fresh = createMockWindow();
        const open = vi
          .spyOn(window, "open")
          .mockImplementation(() => (vi.mocked(named.close).mock.calls.length > 0 ? fresh : named));
        // Showing a modal focuses it, which runs the page's focus listeners before it returns.
        vi.spyOn(HTMLDialogElement.prototype, "showModal")
          .mockImplementation(function (this: HTMLDialogElement) {
            this.setAttribute("open", "");
          })
          .mockImplementationOnce(function (this: HTMLDialogElement) {
            this.setAttribute("open", "");
            checkout.src = "https://demostore.mock.shop/cart/43696905224214:2";
            checkout.open();
          });
        const closed = vi.fn();
        checkout.addEventListener("close", closed);

        checkout.open();

        expect(open).toHaveBeenCalledTimes(2);
        expect(open.mock.calls[1]![0]).toContain("43696905224214:2");
        expect(named.close).not.toHaveBeenCalled();
        expect(closed).toHaveBeenCalledOnce();
        expect(overlayOf(checkout).open).toBe(true);
        checkout.close();
        expect(named.close).toHaveBeenCalledOnce();
        expect(fresh.close).not.toHaveBeenCalled();
      });

      it("dispatches close for a checkout the page reopens as the overlay gives focus back", () => {
        const checkout = renderCheckout({ target: "popup" });
        const windows = [createMockWindow(), createMockWindow()] as const;
        const open = vi.spyOn(window, "open");
        for (const each of windows) open.mockReturnValueOnce(each);
        vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(
          function (this: HTMLDialogElement) {
            this.setAttribute("open", "");
          },
        );
        checkout.open();
        const overlay = overlayOf(checkout);
        // Closing a modal gives focus back, which runs the page's focus listeners first.
        overlay.addEventListener("close", () => checkout.open(), { once: true });
        const closed = vi.fn();
        checkout.addEventListener("close", closed);

        checkout.close();

        expect(windows[0].close).toHaveBeenCalledOnce();
        expect(closed).toHaveBeenCalledOnce();
        expect(open).toHaveBeenCalledTimes(2);
        expect(overlay.open).toBe(true);
      });

      it("keeps the overlay up, and a window both use, as open() replaces a checkout", () => {
        const checkout = renderCheckout();
        // A named window, as `target="auto"` opens, is reused until it closes.
        const named = createMockWindow();
        vi.spyOn(window, "open").mockReturnValue(named);
        const showModal = vi
          .spyOn(HTMLDialogElement.prototype, "showModal")
          .mockImplementation(function (this: HTMLDialogElement) {
            this.setAttribute("open", "");
          });
        const close = vi.spyOn(HTMLDialogElement.prototype, "close");
        checkout.open();

        checkout.open();

        expect(window.open).toHaveBeenCalledTimes(2);
        expect(named.close).not.toHaveBeenCalled();
        expect(showModal).toHaveBeenCalledOnce();
        expect(close).not.toHaveBeenCalled();
      });

      it("reports an error for a page that removes the element as open() replaces checkout", () => {
        const checkout = renderCheckout({ target: "popup" });
        const first = createMockWindow();
        const open = vi.spyOn(window, "open").mockReturnValue(first);
        checkout.open();
        checkout.addEventListener("close", () => checkout.remove(), { once: true });
        const events: string[] = [];
        for (const type of ["error", "blocked", "close"]) {
          checkout.addEventListener(type, () => events.push(type));
        }

        checkout.open();

        expect(open).toHaveBeenCalledOnce();
        expect(first.close).toHaveBeenCalledOnce();
        expect(events).toEqual(["close", "error"]);
      });

      it("reports an error, and opens nothing, for open() on an element off the page", () => {
        const checkout = renderCheckout({ target: "popup" });
        checkout.remove();
        const open = vi.spyOn(window, "open");
        const error = vi.fn();
        checkout.addEventListener("error", error);

        checkout.open();

        expect(open).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledOnce();
      });

      it("opens the src that a close listener sets as open() replaces checkout", () => {
        const checkout = renderCheckout({ target: "popup" });
        const first = createMockWindow();
        const open = vi
          .spyOn(window, "open")
          .mockReturnValueOnce(first)
          .mockReturnValueOnce(createMockWindow());
        checkout.open();
        const next = new URL(checkout.getAttribute("src")!);
        next.searchParams.set("cart", "next");
        checkout.addEventListener("close", () => checkout.setAttribute("src", next.href), {
          once: true,
        });

        checkout.open();

        expect(open).toHaveBeenCalledTimes(2);
        expect(String(open.mock.calls[1]![0])).toContain("cart=next");
        expect(first.close).toHaveBeenCalledOnce();
      });

      it("reports once for a close listener whose own open() can't open checkout", () => {
        const checkout = renderCheckout({ target: "popup" });
        const open = vi.spyOn(window, "open").mockReturnValue(createMockWindow());
        checkout.open();
        checkout.addEventListener(
          "close",
          () => {
            checkout.remove();
            checkout.open();
          },
          { once: true },
        );
        const error = vi.fn();
        checkout.addEventListener("error", error);

        checkout.open();

        expect(open).toHaveBeenCalledOnce();
        expect(error).toHaveBeenCalledOnce();
      });

      it("opens in the target that a close listener sets as open() replaces checkout", () => {
        const checkout = renderCheckout({ target: "popup" });
        const first = createMockWindow();
        const open = vi.spyOn(window, "open").mockReturnValue(first);
        checkout.open();
        checkout.addEventListener("close", () => checkout.setAttribute("target", "auto"), {
          once: true,
        });

        checkout.open();

        expect(open).toHaveBeenCalledTimes(2);
        expect(open.mock.calls[1]![1]).toBe("auto");
      });

      it("keeps the checkout that a page focus listener opens as the overlay opens", () => {
        vi.useFakeTimers();
        const checkout = renderCheckout({ target: "popup" });
        const first = createMockWindow();
        const second = createMockWindow();
        vi.spyOn(window, "open").mockReturnValueOnce(first).mockReturnValueOnce(second);
        openAgainAsTheOverlayOpens(checkout);
        const closed = vi.fn();
        checkout.addEventListener("close", closed);

        checkout.open();

        // The first closes, as it would for any other open(), and leaves the second up.
        expect(first.close).toHaveBeenCalledOnce();
        expect(closed).toHaveBeenCalledOnce();
        Object.assign(first, { closed: true });
        window.dispatchEvent(new Event("focus"));
        vi.advanceTimersByTime(50);
        vi.useRealTimers();
        expect(overlayOf(checkout).open).toBe(true);
        expect(closed).toHaveBeenCalledOnce();

        checkout.close();

        expect(second.close).toHaveBeenCalledOnce();
        expect(overlayOf(checkout).open).toBe(false);
        expect(closed).toHaveBeenCalledTimes(2);
      });

      it("keeps its named window for the checkout a focus listener reopens", () => {
        const checkout = renderCheckout();
        // A named window, as `target="auto"` opens, is reused until it closes.
        const named = createMockWindow();
        const fresh = createMockWindow();
        vi.spyOn(window, "open").mockImplementation(() =>
          vi.mocked(named.close).mock.calls.length > 0 ? fresh : named,
        );
        openAgainAsTheOverlayOpens(checkout);
        const closed = vi.fn();
        checkout.addEventListener("close", closed);

        checkout.open();

        expect(window.open).toHaveBeenCalledTimes(2);
        expect(named.close).not.toHaveBeenCalled();
        expect(closed).toHaveBeenCalledOnce();
        expect(overlayOf(checkout).open).toBe(true);

        checkout.close();

        expect(named.close).toHaveBeenCalledOnce();
        expect(fresh.close).not.toHaveBeenCalled();
        expect(overlayOf(checkout).open).toBe(false);
        expect(closed).toHaveBeenCalledTimes(2);
      });

      it("closes its first checkout when the page closes a blocked one it opens as the overlay opens", () => {
        const checkout = renderCheckout({ target: "popup" });
        const first = createMockWindow();
        vi.spyOn(window, "open").mockReturnValueOnce(first).mockReturnValueOnce(null);
        openAgainAsTheOverlayOpens(checkout);
        checkout.addEventListener("blocked", () => checkout.close());
        const closed = vi.fn();
        checkout.addEventListener("close", closed);

        checkout.open();

        expect(first.close).toHaveBeenCalledOnce();
        // Each closes once: the first as the page opens the second, and the second as it's closed.
        expect(closed).toHaveBeenCalledTimes(2);
        expect(overlayOf(checkout).open).toBe(false);
        checkout.focus();
        expect(first.focus).not.toHaveBeenCalled();
      });

      it("doesn't report blocked once a focus listener closes it as the overlay opens", () => {
        const checkout = renderCheckout({ target: "popup" });
        vi.spyOn(window, "open").mockReturnValue(null);
        // Showing a modal focuses it, which runs the page's focus listeners before it returns.
        vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementationOnce(
          function (this: HTMLDialogElement) {
            this.setAttribute("open", "");
            checkout.close();
          },
        );
        const blocked = vi.fn();
        checkout.addEventListener("blocked", blocked);
        const closed = vi.fn();
        checkout.addEventListener("close", closed);

        checkout.open();

        expect(closed).toHaveBeenCalledOnce();
        expect(blocked).not.toHaveBeenCalled();
      });

      it("keeps the checkout that a close listener opens as open() replaces a checkout", () => {
        const checkout = renderCheckout({ target: "popup" });
        const windows = [createMockWindow(), createMockWindow(), createMockWindow()] as const;
        const open = vi.spyOn(window, "open");
        for (const each of windows) open.mockReturnValueOnce(each);
        vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(
          function (this: HTMLDialogElement) {
            this.setAttribute("open", "");
          },
        );
        checkout.open();
        checkout.addEventListener("close", () => checkout.open(), { once: true });
        const closed = vi.fn();
        checkout.addEventListener("close", closed);

        checkout.open();

        expect(windows[0].close).toHaveBeenCalledOnce();
        // The page's open() came last, so open() leaves its checkout be.
        expect(open).toHaveBeenCalledTimes(2);
        expect(windows[1].close).not.toHaveBeenCalled();
        expect(closed).toHaveBeenCalledOnce();
        expect(overlayOf(checkout).open).toBe(true);

        checkout.close();

        expect(windows[1].close).toHaveBeenCalledOnce();
        expect(windows[2].close).not.toHaveBeenCalled();
        expect(overlayOf(checkout).open).toBe(false);
        expect(closed).toHaveBeenCalledTimes(2);
      });

      describe('when target="popup", "auto", or undefined', () => {
        it("dispatches close event when popup is closed", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });

            const closeEventSpy = vi.fn();
            const mockWindow = createMockWindow();
            mockWindow.close = closeEventSpy;

            vi.spyOn(window, "open").mockReturnValue(mockWindow);

            checkout.addEventListener("close", closeEventSpy);
            checkout.open();
            checkout.close();

            expect(closeEventSpy).toHaveBeenCalled();
          });
        });

        it("dispatches close event when the blocked overlay is showing", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            vi.spyOn(window, "open").mockReturnValue(null);

            const closeEventSpy = vi.fn();
            checkout.addEventListener("close", closeEventSpy);
            checkout.open();
            checkout.close();

            expect(closeEventSpy).toHaveBeenCalledTimes(1);
          });
        });

        it("dispatches close event when the popup was blocked and the overlay is hidden", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            vi.spyOn(window, "open").mockReturnValue(null);
            vi.spyOn(window, "getComputedStyle").mockReturnValue({
              display: "none",
              getPropertyValue: (prop: string) => {
                if (prop === "display") return "none";
                return "";
              },
            } as CSSStyleDeclaration);

            const closeEventSpy = vi.fn();
            checkout.addEventListener("close", closeEventSpy);
            checkout.open();
            checkout.close();

            expect(closeEventSpy).toHaveBeenCalledTimes(1);
          });
        });

        it("closes the checkout scrim dialog", async () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            const mockPopup = createMockWindow();
            vi.spyOn(window, "open").mockReturnValue(mockPopup);
            vi.spyOn(window, "getComputedStyle").mockReturnValue({
              display: "block",
              getPropertyValue: (prop: string) => {
                if (prop === "display") return "block";
                return "";
              },
            } as CSSStyleDeclaration);

            const dialogCloseSpy = vi
              .spyOn(HTMLDialogElement.prototype, "close")
              .mockImplementation(() => {});

            checkout.open();

            checkout.close();

            // Should also close the dialog scrim
            expect(dialogCloseSpy).toHaveBeenCalled();
          });
        });

        it("does not close a session opened from a close listener", () => {
          POPUP_TARGETS.forEach((target) => {
            const checkout = renderCheckout({ target });
            const mockWindow = createMockWindow();
            vi.spyOn(window, "open").mockReturnValueOnce(null).mockReturnValue(mockWindow);

            checkout.addEventListener("close", () => checkout.open(), { once: true });
            checkout.open();
            checkout.close();

            expect(mockWindow.close).not.toHaveBeenCalled();
          });
        });
      });
    });
  });
});

// Test utilities

function renderCheckout(attributes: Record<string, string | undefined> = {}) {
  const defaultSrc = "https://demostore.mock.shop/cart/43696905224214:1";
  const checkout = document.createElement("shopify-checkout");

  if (!attributes.src) {
    checkout.setAttribute("src", defaultSrc);
  }

  for (const [key, value] of Object.entries(attributes)) {
    if (value != null) {
      checkout.setAttribute(key, value);
    }
  }
  document.body.appendChild(checkout);
  return checkout;
}

function mockWindowSize(width = 1200, height = 800) {
  Object.defineProperty(window, "outerWidth", { value: width, writable: true });
  Object.defineProperty(window, "outerHeight", {
    value: height,
    writable: true,
  });
  Object.defineProperty(window, "screenLeft", { value: 0, writable: true });
  Object.defineProperty(window, "screenTop", { value: 0, writable: true });
  Object.defineProperty(document.documentElement, "clientWidth", {
    value: width,
    writable: true,
  });
  Object.defineProperty(document.documentElement, "clientHeight", {
    value: height,
    writable: true,
  });
  Object.defineProperty(screen, "width", { value: width, writable: true });
  Object.defineProperty(screen, "height", { value: height, writable: true });
}

function click(target: Element) {
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
}

function press(target: Element) {
  target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
}

/**
 * Opens checkout in a popup with `content` slotted into its overlay. happy-dom doesn't route a
 * slotted node's events through its slot, as browsers do, so `dispatchSlotted` dispatches at the
 * slot with the path a browser reports for an event on the slotted node.
 */
function openWithSlottedOverlay(content: Element) {
  const checkout = renderCheckout({ target: "popup" });
  content.slot = "overlay";
  checkout.append(content);
  const mockWindow = createMockWindow();
  vi.spyOn(window, "open").mockReturnValue(mockWindow);
  vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
  checkout.open();
  const slot = checkout.shadowRoot!.querySelector('slot[name="overlay"]')!;
  const dispatchSlotted = (node: Node, type = "click") => {
    const event = new MouseEvent(type, { bubbles: true, composed: true });
    const path = event.composedPath.bind(event);
    const slotted: EventTarget[] = [];
    for (let at: Node | null = node; at && at !== checkout; at = at.parentNode) slotted.push(at);
    Object.defineProperty(event, "composedPath", { value: () => [...slotted, ...path()] });
    slot.dispatchEvent(event);
  };
  return { checkout, mockWindow, dispatchSlotted };
}

const overlayOf = (checkout: HTMLElement) =>
  checkout.shadowRoot!.querySelector<HTMLDialogElement>("#overlay")!;

/** Showing a modal focuses it, which runs the page's focus listeners before it returns. */
function openAgainAsTheOverlayOpens(checkout: ShopifyCheckout) {
  vi.spyOn(HTMLDialogElement.prototype, "showModal")
    .mockImplementation(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    })
    .mockImplementationOnce(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
      checkout.open();
    });
}

function sendProtocolMessage(
  source: Window,
  src: string,
  method: string,
  params: Record<string, unknown>,
  id?: string,
) {
  window.dispatchEvent(
    new MessageEvent("message", {
      source,
      origin: new URL(src).origin,
      data: {
        jsonrpc: "2.0",
        ...(id === undefined ? {} : { id }),
        method,
        params,
      },
    }),
  );
}

function makeCheckoutPayload(overrides: Record<string, unknown> = {}) {
  return {
    ucp: { version: EMBED_PROTOCOL_VERSION, payment_handlers: {} },
    id: "checkout-a",
    currency: "USD",
    line_items: [],
    totals: [],
    status: "incomplete",
    links: [],
    ...overrides,
  };
}

function createMockWindow() {
  return {
    addEventListener: vi.fn(),
    close: vi.fn(),
    closed: false,
    focus: vi.fn(),
    postMessage: vi.fn(),
  } as unknown as Window;
}
