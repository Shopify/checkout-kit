import "./register";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockTelemetry } from "@shopify/checkout-kit-core/checkout/testing";
import { embeddedProtocol, type EmbeddedProtocolModule } from "@shopify/checkout-kit-embedded-host";
import batches from "../test/fixtures/shop-pay-batches.json";
import type { ShopPay } from "./shop-pay";

const SRC = "https://shop.example.com/checkouts/uc/abc123?key=k";
const ORIGIN = "https://shop.example.com";
const base = (batches.start[0] as { params: { checkout: object } }).params.checkout;
const checkout = (id: string) => ({ ...base, id });
const call = (id: string, method: string, params: object = {}) => ({
  jsonrpc: "2.0",
  id,
  method,
  params,
});
const note = (method: string, params: object) => ({ jsonrpc: "2.0", method, params });
const refusal = (severity: string) => ({
  ucp: { version: "2026-08-25", status: "error" },
  messages: [{ type: "error", code: "broken", content: "Broken.", severity }],
});

function open(attributes: Record<string, string> = {}) {
  const element = document.createElement("shop-pay") as ShopPay;
  element.setAttribute("src", attributes.src ?? SRC);
  element.setAttribute("target", attributes.target ?? "popup");
  element.setAttribute("telemetry", attributes.telemetry ?? "false");
  document.body.appendChild(element);
  const popup = {
    addEventListener: vi.fn(),
    close: vi.fn(),
    closed: false,
    focus: vi.fn(),
    postMessage: vi.fn(),
  } as unknown as Window;
  const windowOpen = vi.spyOn(window, "open").mockReturnValue(popup);
  vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(() => {});
  vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(() => {});
  element.open();
  const events: { type: string; detail: unknown }[] = [];
  for (const type of ["start", "update", "complete", "error", "close"] as const) {
    element.addEventListener(type, (event) =>
      events.push({ type, detail: (event as CustomEvent).detail }),
    );
  }
  const sent = vi.mocked(popup.postMessage);
  const send = (data: unknown) =>
    window.dispatchEvent(new MessageEvent("message", { data, origin: ORIGIN, source: popup }));
  return { element, popup, windowOpen, events, sent, send };
}

describe("<shop-pay> over the Embedded Protocol", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("launches with ep_version beside the batched ECP parameters, replacing stale ep_* ones", () => {
    const { windowOpen } = open({ src: `${SRC}&ep_version=old&ep_auth=x&ep_finalizer=true` });

    const url = new URL(windowOpen.mock.calls[0]![0] as string);
    expect(url.searchParams.getAll("ep_version")).toEqual(["2026-08-25"]);
    expect(url.searchParams.has("ep_auth")).toBe(false);
    expect(url.searchParams.has("ep_finalizer")).toBe(false);
    expect(url.searchParams.get("ec_version")).toBe("2026-08-25");
  });

  it("answers a handshake that arrives before the code has loaded, then starts the page", async () => {
    vi.spyOn(embeddedProtocol, "loaded", "get").mockReturnValueOnce(undefined);
    const { sent, send } = open();

    send(call("r1", "ep.ready_request"));

    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
    expect(sent.mock.calls[0]![0]).toMatchObject({
      id: "r1",
      result: { ucp: { version: "2026-08-25", status: "success" } },
    });
    expect(sent.mock.calls[1]![0]).toMatchObject({ method: "ep.start_request", params: {} });
    expect(sent.mock.calls[1]![1]).toBe(ORIGIN);
  });

  it("times the navigation from the first checkout the page reports, which comes before its start answer", async () => {
    await embeddedProtocol.load();
    const durationSpy = vi.spyOn(mockTelemetry(), "recordNavigationDuration");
    const { send, events } = open({ telemetry: "true" });
    send(call("r1", "ep.ready_request"));

    send(note("ep.update", { checkout: checkout("a") }));
    expect(events.map(({ type }) => type)).toEqual(["start"]);
    expect(durationSpy).toHaveBeenCalledExactlyOnceWith({
      milliseconds: expect.any(Number),
      result: "success",
      preloaded: false,
    });

    send({
      jsonrpc: "2.0",
      id: "kit-ep-1",
      result: { ucp: { version: "2026-08-25", status: "success" } },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(durationSpy).toHaveBeenCalledOnce();
  });

  it("doesn't time the navigation at a start answer that comes before any checkout, as it does when the buyer signs in first", async () => {
    await embeddedProtocol.load();
    const durationSpy = vi.spyOn(mockTelemetry(), "recordNavigationDuration");
    const { send } = open({ telemetry: "true" });
    send(call("r1", "ep.ready_request"));

    send({
      jsonrpc: "2.0",
      id: "kit-ep-1",
      result: { ucp: { version: "2026-08-25", status: "success" } },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(durationSpy).not.toHaveBeenCalled();

    send(note("ep.update", { checkout: checkout("a") }));
    expect(durationSpy).toHaveBeenCalledExactlyOnceWith({
      milliseconds: expect.any(Number),
      result: "success",
      preloaded: false,
    });
  });

  it("names each shop in the public events by its Shop Pay handler's shop id", async () => {
    await embeddedProtocol.load();
    const { send, events } = open();
    const naming = (id: string, shopId: string) => ({
      ...checkout(id),
      ucp: {
        version: "2026-08-25",
        payment_handlers: {
          "dev.shopify.shop_pay": [{ id: "shop_pay", config: { shop_id: shopId } }],
        },
      },
    });
    send(call("r1", "ep.ready_request"));
    send({
      jsonrpc: "2.0",
      id: "kit-ep-1",
      result: { ucp: { version: "2026-08-25", status: "success" } },
    });

    send([
      note("ep.update", { checkout: naming("a", "7") }),
      note("ep.update", { checkout: naming("b", "8") }),
    ]);
    send(note("ep.complete", { checkout: naming("a", "7") }));

    const shops = (type: string) =>
      events
        .filter((event) => event.type === type)
        .flatMap(({ detail }) =>
          (detail as { context: { shopId: string } }[]).map(({ context }) => context.shopId),
        );
    expect(shops("start")).toEqual(["gid://shopify/Shop/7", "gid://shopify/Shop/8"]);
    expect(shops("complete")).toEqual(["gid://shopify/Shop/7"]);
  });

  it("reports the page's checkouts as the events batched ECP does", async () => {
    await embeddedProtocol.load();
    const { sent, send, events } = open();
    send(call("r1", "ep.ready_request"));
    send({
      jsonrpc: "2.0",
      id: "kit-ep-1",
      result: { ucp: { version: "2026-08-25", status: "success" } },
    });

    send([
      call("c1", "ep.commit_request", { checkout: checkout("a") }),
      call("c2", "ep.commit_request", { checkout: checkout("b") }),
    ]);
    expect(sent.mock.calls.at(-1)![0]).toMatchObject([{ id: "c1" }, { id: "c2" }]);
    send([
      note("ep.update", { checkout: { ...checkout("a"), status: "ready_for_complete" } }),
      note("ep.complete", { checkout: checkout("b") }),
    ]);
    send(note("ep.complete", { checkout: checkout("a") }));

    expect(events.map(({ type }) => type)).toEqual(["start", "update", "complete", "complete"]);
    const [start] = events[0]!.detail as { context: unknown; checkout: Record<string, unknown> }[];
    expect(start).toMatchObject({
      context: { sessionId: "abc123", revision: 3, shopId: "a" },
      checkout: { id: "a", lineItems: expect.any(Array) },
    });
    expect(start!.checkout).not.toHaveProperty("ucp");
    expect(Object.isFrozen(start!.checkout)).toBe(true);
  });

  it("fires start when the sheet pushes its checkouts after the handshake, update on a change, and complete at the end", async () => {
    await embeddedProtocol.load();
    const { sent, send, events } = open();
    const types = () => events.map(({ type }) => type);
    send(call("r1", "ep.ready_request"));
    send({
      jsonrpc: "2.0",
      id: "kit-ep-1",
      result: { ucp: { version: "2026-08-25", status: "success" } },
    });

    send([
      note("ep.update", { checkout: checkout("a") }),
      note("ep.update", { checkout: checkout("b") }),
    ]);
    expect(types()).toEqual(["start"]);
    const started = events[0]!.detail as { context: { shopId: string } }[];
    expect(started.map(({ context }) => context.shopId)).toEqual(["a", "b"]);

    send(note("ep.update", { checkout: { ...checkout("a"), status: "ready_for_complete" } }));
    expect(types()).toEqual(["start", "update"]);

    send([
      call("c1", "ep.commit_request", {
        checkout: { ...checkout("a"), status: "ready_for_complete" },
      }),
      call("c2", "ep.commit_request", { checkout: checkout("b") }),
    ]);
    expect(sent.mock.calls.at(-1)![0]).toMatchObject([{ id: "c1" }, { id: "c2" }]);
    expect(types()).toEqual(["start", "update"]);

    send([
      note("ep.update", { checkout: { ...checkout("b"), status: "ready_for_complete" } }),
      note("ep.complete", { checkout: { ...checkout("a"), status: "completed" } }),
    ]);
    send(note("ep.complete", { checkout: { ...checkout("b"), status: "completed" } }));
    expect(types()).toEqual(["start", "update", "update", "complete", "complete"]);
  });

  it("keeps reporting a checkout that arrives after another has completed, since the page announces no count of checkouts", async () => {
    await embeddedProtocol.load();
    const { send, events } = open();
    send(call("r1", "ep.ready_request"));
    send(note("ep.update", { checkout: checkout("a") }));
    send({
      jsonrpc: "2.0",
      id: "kit-ep-1",
      result: { ucp: { version: "2026-08-25", status: "success" } },
    });

    send(note("ep.complete", { checkout: checkout("a") }));
    send(note("ep.update", { checkout: checkout("b") }));
    send(note("ep.complete", { checkout: checkout("b") }));

    expect(events.map(({ type }) => type)).toEqual(["start", "complete", "start", "complete"]);
  });

  it("doesn't let a snapshot it drops start or complete a checkout", async () => {
    await embeddedProtocol.load();
    const { sent, send, events } = open();
    const broken = (id: string) => ({ ...checkout(id), line_items: null });
    send(call("r1", "ep.ready_request"));

    send(note("ep.update", { checkout: broken("a") }));
    send(note("ep.update", { checkout: checkout("a") }));
    send(note("ep.complete", { checkout: broken("a") }));
    send(call("c1", "ep.commit_request", { checkout: checkout("a") }));

    expect(events.map(({ type }) => type)).toEqual(["start"]);
    expect(sent.mock.calls.at(-1)![0]).toMatchObject({
      id: "c1",
      result: { checkout: { id: "a" } },
    });
  });

  it("ends the session and closes the window on an unrecoverable ep.error", async () => {
    await embeddedProtocol.load();
    const { send, events } = open();
    send(call("r1", "ep.ready_request"));

    send(note("ep.error", { error: refusal("unrecoverable") }));

    expect(events.map(({ type }) => type)).toEqual(["error", "close"]);
    expect(events[0]!.detail).toMatchObject([
      { context: { sessionId: "abc123" }, error: { code: "unknown" } },
    ]);
    send(note("ep.update", { checkout: checkout("a") }));
    expect(events).toHaveLength(2);
  });

  it("closes the session's host when the checkout closes, so it stops waiting on the page", () => {
    const host = { receive: vi.fn(), close: vi.fn() };
    vi.spyOn(embeddedProtocol, "loaded", "get").mockReturnValue({
      createHost: () => host,
    } as unknown as EmbeddedProtocolModule);
    const { element, send } = open();
    send(call("r1", "ep.ready_request"));

    element.close();

    expect(host.close).toHaveBeenCalledOnce();
  });

  it("leaves the checkout an error listener opened in place of the failed one open", async () => {
    await embeddedProtocol.load();
    const { element, sent, send, events } = open();
    element.addEventListener("error", () => element.open());
    send(call("r1", "ep.ready_request"));

    send(note("ep.error", { error: refusal("unrecoverable") }));

    expect(events.map(({ type }) => type)).toEqual(["error", "close"]);
    const answered = sent.mock.calls.length;
    send(call("r2", "ep.ready_request"));
    expect(sent.mock.calls.length).toBeGreaterThan(answered);
  });

  it("drops queued messages when a new checkout reuses the named window before the protocol loads", async () => {
    const { element, popup, sent, send, events } = open({ target: "auto" });
    const loaded = vi.spyOn(embeddedProtocol, "loaded", "get").mockReturnValue(undefined);
    send(call("old", "ep.ready_request"));
    send(note("ep.update", { checkout: checkout("old-cart") }));

    element.open();
    expect(popup.close).not.toHaveBeenCalled();
    loaded.mockRestore();
    await embeddedProtocol.load();

    expect(sent).not.toHaveBeenCalled();
    expect(events.map(({ type }) => type)).toEqual(["close"]);

    send(call("new", "ep.ready_request"));
    send(note("ep.update", { checkout: checkout("new-cart") }));
    expect(events.map(({ type }) => type)).toEqual(["close", "start"]);
  });

  it("ignores a failed load of the Embedded Protocol code for a checkout replaced meanwhile", async () => {
    vi.spyOn(embeddedProtocol, "loaded", "get").mockReturnValue(undefined);
    let fail!: (error: Error) => void;
    vi.spyOn(embeddedProtocol, "load").mockReturnValue(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    const { element, sent, send, events } = open();
    send(call("r1", "ep.ready_request"));
    element.open();

    fail(new Error("offline"));
    await new Promise((resolve) => setTimeout(resolve));

    expect(events.map(({ type }) => type)).toEqual(["close"]);
    const answered = sent.mock.calls.length;
    send(batches.ready.request);
    expect(sent.mock.calls.length).toBeGreaterThan(answered);
  });

  it.each([
    ["closed", (element: ShopPay) => element.close()],
    ["removed", (element: ShopPay) => element.remove()],
  ])(
    "ignores a failed load of the Embedded Protocol code for a checkout %s meanwhile",
    async (_name, end) => {
      vi.spyOn(embeddedProtocol, "loaded", "get").mockReturnValue(undefined);
      let fail!: (error: Error) => void;
      vi.spyOn(embeddedProtocol, "load").mockReturnValue(
        new Promise((_, reject) => {
          fail = reject;
        }),
      );
      const { element, send, events } = open();
      send(call("r1", "ep.ready_request"));
      end(element);

      fail(new Error("offline"));
      await new Promise((resolve) => setTimeout(resolve));

      expect(events.map(({ type }) => type)).toEqual(["close"]);
    },
  );

  it("keeps batched ECP once the page speaks it, and drops Embedded Protocol frames after", async () => {
    await embeddedProtocol.load();
    const { sent, send, events } = open();

    send(batches.ready.request);
    const answered = sent.mock.calls.length;
    send(batches.start);
    send(call("r1", "ep.ready_request"));

    expect(answered).toBeGreaterThan(0);
    expect(sent).toHaveBeenCalledTimes(answered);
    expect(events.map(({ type }) => type)).toEqual(["start"]);
  });

  it("reports an error when the Embedded Protocol code cannot load", async () => {
    vi.spyOn(embeddedProtocol, "loaded", "get").mockReturnValue(undefined);
    vi.spyOn(embeddedProtocol, "load").mockRejectedValue(new Error("offline"));
    const { send, events } = open();

    send(call("r1", "ep.ready_request"));

    await vi.waitFor(() => expect(events.map(({ type }) => type)).toContain("error"));
    expect(events.find(({ type }) => type === "error")!.detail).toMatchObject([
      { error: { code: "sdk_error" } },
    ]);
  });
});
