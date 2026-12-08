import { runInNewContext } from "node:vm";
import { describe, expect, test, vi } from "vitest";

import {
  InvalidParams,
  Peer,
  PeerError,
  ok,
  refuse,
  type ElementContract,
  type HostContract,
  type HostPeer,
} from "../src";

const call = (id: number | string | null, method: string, params: object = {}) => ({
  jsonrpc: "2.0",
  id,
  method,
  params,
});

function setup() {
  const sent: { frame: unknown; transfer: Transferable[] }[] = [];
  const errors: unknown[] = [];
  const peer = new Peer({
    send: (frame, transfer) => sent.push({ frame, transfer }),
    onError: (error) => errors.push(error),
  });
  return { peer, frames: () => sent.map(({ frame }) => frame), sent, errors };
}

describe("Peer", () => {
  test("answers a request alone and an array of requests with an array, in order", async () => {
    const { peer, frames } = setup();
    peer.handle("ep.a", (params) => ok({ echo: params }));
    peer.handle("ep.slow", async () => {
      await Promise.resolve();
      return ok({ slow: true });
    });

    peer.receive(call("1", "ep.a", { n: 1 }));
    peer.receive([call("2", "ep.slow"), call("3", "ep.a", { n: 3 })]);
    await new Promise((resolve) => setTimeout(resolve));

    expect(frames()).toEqual([
      { jsonrpc: "2.0", id: "1", result: ok({ echo: { n: 1 } }) },
      [
        { jsonrpc: "2.0", id: "2", result: ok({ slow: true }) },
        { jsonrpc: "2.0", id: "3", result: ok({ echo: { n: 3 } }) },
      ],
    ]);
  });

  test("keeps the id of a request, whatever its type", () => {
    const { peer, frames } = setup();
    peer.handle("ep.a", () => ok());

    peer.receive([call(7, "ep.a"), call("seven", "ep.a")]);

    expect(frames()).toEqual([
      [
        { jsonrpc: "2.0", id: 7, result: ok() },
        { jsonrpc: "2.0", id: "seven", result: ok() },
      ],
    ]);
  });

  test("returns the replies it has yet to post only when a handler answers later", async () => {
    const { peer, sent } = setup();
    peer.handle("ep.now", () => ok());
    peer.handle("ep.later", async () => ok());

    expect(peer.receive(call(1, "ep.now"))).toBeUndefined();
    const pending = peer.receive(call(2, "ep.later"));
    expect(sent).toHaveLength(1);
    await pending;

    expect(sent).toHaveLength(2);
  });

  test("answers JSON-RPC errors for an unknown method, invalid params and a failing handler", () => {
    const { peer, frames, errors } = setup();
    peer.handle("ep.picky", () => {
      throw new InvalidParams();
    });
    peer.handle("ep.broken", () => {
      throw new Error("boom");
    });
    peer.handle("ep.broken_later", async () => {
      throw new Error("later");
    });

    peer.receive([call(1, "ep.nope"), call(2, "ep.picky"), call(3, "ep.broken")]);

    expect(frames()).toEqual([
      [
        { jsonrpc: "2.0", id: 1, error: { code: -32601, message: "Method not found: ep.nope" } },
        { jsonrpc: "2.0", id: 2, error: { code: -32602, message: "Invalid params" } },
        { jsonrpc: "2.0", id: 3, error: { code: -32603, message: "Internal error" } },
      ],
    ]);
    expect(errors).toHaveLength(1);
  });

  test("answers a handler that fails later, with an error", async () => {
    const { peer, frames, errors } = setup();
    peer.handle("ep.broken_later", async () => {
      throw new Error("later");
    });

    await peer.receive(call(1, "ep.broken_later"));

    expect(frames()).toEqual([
      { jsonrpc: "2.0", id: 1, error: { code: -32603, message: "Internal error" } },
    ]);
    expect(errors).toHaveLength(1);
  });

  test("runs notification handlers without answering, and ignores unknown ones", () => {
    const { peer, sent, errors } = setup();
    const seen: unknown[] = [];
    peer.onNotification("ep.note", (params) => seen.push(params));
    peer.onNotification("ep.throws", () => {
      throw new Error("boom");
    });

    peer.receive([
      { jsonrpc: "2.0", method: "ep.note", params: { n: 1 } },
      { jsonrpc: "2.0", method: "ep.other" },
      { jsonrpc: "2.0", method: "ep.throws" },
    ]);

    expect(seen).toEqual([{ n: 1 }]);
    expect(sent).toEqual([]);
    expect(errors).toHaveLength(1);
  });

  test("leaves a message that isn't JSON-RPC to whoever else listens", () => {
    const { peer, sent } = setup();
    const seen: unknown[] = [];
    peer.onNotification("ep.note", (params) => seen.push(params));

    peer.receive({ jsonrpc: "1.0", method: "ep.note" });
    peer.receive("not a message");

    expect(seen).toEqual([]);
    expect(sent).toEqual([]);
  });

  test("answers a request whose id is null", () => {
    const { peer, frames } = setup();
    peer.handle("ep.a", () => ok());

    peer.receive(call(null, "ep.a"));

    expect(frames()).toEqual([{ jsonrpc: "2.0", id: null, result: ok() }]);
  });

  test("answers -32600 for an invalid request, and for each member of an array that isn't one", () => {
    const { peer, frames } = setup();
    peer.handle("ep.a", () => ok());
    const invalid = (id: number | null = null) => ({
      jsonrpc: "2.0",
      id,
      error: { code: -32600, message: "Invalid Request" },
    });

    peer.receive([
      1,
      { jsonrpc: "1.0", method: "ep.a", id: 1 },
      call("2", "ep.a"),
      { jsonrpc: "2.0", method: 1, params: "bar" },
      { jsonrpc: "2.0", method: "ep.a", id: { n: 3 } },
      { jsonrpc: "2.0", method: "ep.a", id: 4, params: "bar" },
      { jsonrpc: "2.0", method: "ep.a" },
    ]);
    peer.receive({ jsonrpc: "2.0", method: "ep.a", params: 5 });
    peer.receive([]);

    expect(frames()).toEqual([
      [
        invalid(),
        invalid(),
        { jsonrpc: "2.0", id: "2", result: ok() },
        invalid(),
        invalid(),
        invalid(4),
      ],
      invalid(),
      invalid(),
    ]);
  });

  test("settles the requests it sent, and rejects them when closed", async () => {
    const { peer, frames } = setup();
    const answered = peer.request("ep.start_request", { x: 1 });
    expect(frames()).toEqual([
      { jsonrpc: "2.0", id: "kit-ep-1", method: "ep.start_request", params: { x: 1 } },
    ]);
    peer.receive({ jsonrpc: "2.0", id: "kit-ep-1", result: ok() });
    await expect(answered).resolves.toEqual(ok());

    const failed = peer.request("ep.start_request");
    peer.receive({ jsonrpc: "2.0", id: "kit-ep-2", error: { code: -32601, message: "no" } });
    await expect(failed).rejects.toThrow("no");

    const dropped = peer.request("ep.start_request");
    peer.close();
    await expect(dropped).rejects.toThrow("closed");
    await expect(peer.request("ep.start_request")).rejects.toThrow("closed");
    await expect(dropped).rejects.toBeInstanceOf(PeerError);
  });

  test("rejects the requests whose signal aborts, ignores their answers, and sends none after", async () => {
    const { peer, sent, errors } = setup();
    const controller = new AbortController();

    const abandoned = Promise.all(
      peer.requestBatch("ep.update_request", [{}, {}], { signal: controller.signal }),
    );
    controller.abort();
    await expect(abandoned).rejects.toThrow("ep.update_request aborted");
    peer.receive([
      { jsonrpc: "2.0", id: "kit-ep-1", result: ok() },
      { jsonrpc: "2.0", id: "kit-ep-2", result: ok() },
    ]);

    const late = peer.request("ep.start_request", {}, { signal: controller.signal });
    await expect(late).rejects.toBeInstanceOf(PeerError);
    expect(sent).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test("stops listening to a request's signal once the request settles", async () => {
    const { peer } = setup();
    const { signal } = new AbortController();
    const stopListening = vi.spyOn(signal, "removeEventListener");

    const answered = peer.request("ep.start_request", {}, { signal });
    peer.receive({ jsonrpc: "2.0", id: "kit-ep-1", result: ok() });

    await expect(answered).resolves.toEqual(ok());
    expect(stopListening).toHaveBeenCalledWith("abort", expect.any(Function));
  });

  test("settles a request only with a response that carries a result or a well-formed error", async () => {
    const { peer, sent } = setup();
    let settled = false;
    const answered = peer.request("ep.start_request").finally(() => (settled = true));

    peer.receive({ jsonrpc: "2.0", id: "kit-ep-1" });
    peer.receive({
      jsonrpc: "2.0",
      id: "kit-ep-1",
      result: ok(),
      error: { code: 1, message: "no" },
    });
    peer.receive({ jsonrpc: "2.0", id: "kit-ep-1", error: "no" });
    peer.receive({ jsonrpc: "2.0", id: "kit-ep-1", error: { code: 1.5, message: "no" } });
    await new Promise((resolve) => setTimeout(resolve));
    expect(settled).toBe(false);
    expect(sent).toHaveLength(1);

    peer.receive({ jsonrpc: "2.0", id: "kit-ep-1", result: ok() });
    await expect(answered).resolves.toEqual(ok());
  });

  test("ignores an answer to a request it never sent", () => {
    const { peer, sent, errors } = setup();

    peer.receive({ jsonrpc: "2.0", id: "kit-ep-9", result: ok() });

    expect(sent).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("sends requests as one array and resolves their answers in request order", async () => {
    const { peer, frames } = setup();

    const answers = Promise.all(peer.requestBatch("ep.update_request", [{ n: 1 }, { n: 2 }]));

    expect(frames()).toEqual([
      [
        { jsonrpc: "2.0", id: "kit-ep-1", method: "ep.update_request", params: { n: 1 } },
        { jsonrpc: "2.0", id: "kit-ep-2", method: "ep.update_request", params: { n: 2 } },
      ],
    ]);
    peer.receive([
      { jsonrpc: "2.0", id: "kit-ep-2", result: ok({ n: 2 }) },
      { jsonrpc: "2.0", id: "kit-ep-1", result: ok({ n: 1 }) },
    ]);
    await expect(answers).resolves.toEqual([ok({ n: 1 }), ok({ n: 2 })]);
  });

  test("settles each answer in an array on its own, so an error leaves the others' answers", async () => {
    const { peer } = setup();

    const [taken, failed] = peer.requestBatch("ep.update_request", [{ n: 1 }, { n: 2 }]);
    peer.receive([
      { jsonrpc: "2.0", id: "kit-ep-1", result: ok({ n: 1 }) },
      { jsonrpc: "2.0", id: "kit-ep-2", error: { code: -32602, message: "Invalid params" } },
    ]);

    await expect(taken).resolves.toEqual(ok({ n: 1 }));
    await expect(failed).rejects.toThrow("Invalid params");
  });

  test("keeps an overlapping batch live when the first batch is aborted and answers late", async () => {
    const frames: { id: string }[][] = [];
    const peer = new Peer({
      send: (frame, transfer) =>
        frames.push(structuredClone(frame, { transfer }) as { id: string }[]),
      onError: (error) => {
        throw error;
      },
    });
    const previous = new AbortController();
    const update = (cart: string) => ({ checkout: { cart_id: `gid://shopify/Cart/${cart}` } });
    const old = peer.requestBatch("ep.update_request", [update("cart-a"), update("cart-b")], {
      signal: previous.signal,
    });
    const current = peer.requestBatch("ep.update_request", [update("cart-c"), update("cart-d")]);
    const outcomes = Promise.allSettled([...old, ...current]);
    expect(frames).toHaveLength(2);
    expect(new Set(frames.flat().map(({ id }) => id)).size).toBe(4);
    const [first, second] = frames;

    previous.abort();
    peer.receive(
      first!.map(({ id }) => ({ jsonrpc: "2.0", id, result: refuse("declined", "Old cart") })),
    );
    const taken = ok({ checkout: { id: "checkout-c" } });
    peer.receive([
      { jsonrpc: "2.0", id: second![1]!.id, error: { code: -32602, message: "Invalid cart D" } },
      { jsonrpc: "2.0", id: second![0]!.id, result: taken },
    ]);

    await expect(outcomes).resolves.toEqual([
      { status: "rejected", reason: new PeerError("ep.update_request aborted") },
      { status: "rejected", reason: new PeerError("ep.update_request aborted") },
      { status: "fulfilled", value: taken },
      { status: "rejected", reason: new PeerError("Invalid cart D") },
    ]);
  });

  test("rejects the requests it could not send", async () => {
    const peer = new Peer({
      send: () => {
        throw new Error("detached");
      },
      onError: () => {},
    });

    await expect(peer.request("ep.start_request")).rejects.toThrow("detached");
    await expect(Promise.all(peer.requestBatch("ep.update_request", [{}, {}]))).rejects.toThrow(
      "detached",
    );
  });

  test("sends a notification without an id, and reports a send that fails", () => {
    const { peer, frames } = setup();
    peer.notify("ep.update", { checkout: { id: "a" } });
    peer.notify("ep.window.dismiss");
    expect(frames()).toEqual([
      { jsonrpc: "2.0", method: "ep.update", params: { checkout: { id: "a" } } },
      { jsonrpc: "2.0", method: "ep.window.dismiss", params: {} },
    ]);

    const errors: unknown[] = [];
    const detached = new Peer({
      send: () => {
        throw new Error("detached");
      },
      onError: (error) => errors.push(error),
    });
    detached.notify("ep.update");
    expect(errors).toHaveLength(1);

    peer.close();
    peer.notify("ep.update");
    expect(frames()).toHaveLength(2);
  });

  test("awaits a handler's promise from another realm", async () => {
    const { peer, frames, errors } = setup();
    peer.handle("ep.a", () => runInNewContext("Promise.resolve(value)", { value: ok() }));
    peer.handle("ep.b", () => runInNewContext("Promise.reject(new Error('later'))"));

    await peer.receive([call(1, "ep.a"), call(2, "ep.b")]);

    expect(frames()).toEqual([
      [
        { jsonrpc: "2.0", id: 1, result: ok() },
        { jsonrpc: "2.0", id: 2, error: { code: -32603, message: "Internal error" } },
      ],
    ]);
    expect(errors).toHaveLength(1);
  });

  test("moves the ports in a result with the reply", () => {
    const { peer, sent } = setup();
    const { port1, port2 } = new MessageChannel();
    peer.handle("ep.ready_request", () => ok({ upgrade: { port: port1 } }));
    peer.handle("ep.window.open_request", () => ok({ window: { id: "w", port: port2 } }));

    peer.receive([call(1, "ep.ready_request"), call(2, "ep.window.open_request")]);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.transfer).toEqual([port1, port2]);
    port1.close();
    port2.close();
  });

  test("stops answering once closed, and reports a reply that cannot be posted", () => {
    const { peer, sent } = setup();
    peer.handle("ep.a", () => ok());
    peer.close();
    peer.receive(call(1, "ep.a"));
    expect(sent).toEqual([]);

    const errors: unknown[] = [];
    const detached = new Peer({
      send: () => {
        throw new Error("detached");
      },
      onError: (error) => errors.push(error),
    });
    detached.handle("ep.a", () => ok());
    detached.receive(call(1, "ep.a"));
    expect(errors).toHaveLength(1);
  });

  test("answers on the channel a frame arrived on", () => {
    const { peer, sent } = setup();
    const replies: unknown[] = [];
    peer.handle("ep.a", () => ok());

    peer.receive(call(1, "ep.a"), (frame) => replies.push(frame));

    expect(replies).toEqual([{ jsonrpc: "2.0", id: 1, result: ok() }]);
    expect(sent).toEqual([]);
  });

  test("refuses what the contract does not list, and what it lists with the wrong shape", () => {
    const host: HostPeer = new Peer<HostContract, ElementContract>({
      send: () => {},
      onError: () => {},
    });

    host.handle("ep.ready_request", () => ok());
    host.handle("ep.commit_request", () => refuse("declined", "No."));
    host.onNotification("ep.update", () => {});
    void host.request("ep.start_request");
    void host.request("ep.start_request", { checkout: { cart_id: "gid://shopify/Cart/1" } });
    void host.requestBatch("ep.update_request", [
      { checkout: { cart_id: "gid://shopify/Cart/2" } },
    ]);
    host.notify("ep.window.dismiss", { id: "w" });

    // @ts-expect-error The host contract has no such request.
    host.handle("ep.start_request", () => ok());
    // @ts-expect-error A handshake is answered with a result, not a number.
    host.handle("ep.ready_request", () => 1);
    // @ts-expect-error The element receives no ep.commit_request.
    void host.request("ep.commit_request");
    // @ts-expect-error A window is dismissed by id.
    host.notify("ep.window.dismiss", { window: "w" });
    // @ts-expect-error A dismissal names the window it closes.
    host.notify("ep.window.dismiss");
    // @ts-expect-error An update carries the checkout it changes.
    void host.request("ep.update_request");
    // @ts-expect-error Only the notifications the host contract lists.
    host.onNotification("ep.start_request", () => {});
    expect(host).toBeInstanceOf(Peer);
  });
});
