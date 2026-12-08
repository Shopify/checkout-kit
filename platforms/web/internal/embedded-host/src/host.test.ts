import { describe, expect, it, vi } from "vitest";

import { ok, refuse } from "@shopify/embedded-protocol/envelope";
import { InvalidParams } from "@shopify/embedded-protocol/peer";

import { Host, type HostOptions } from "./host";

type CommitResult = Awaited<ReturnType<NonNullable<HostOptions["commit"]>>>;

const checkout = (id: string) => ({ id, status: "incomplete", line_items: [{ id: "line" }] });
const call = (id: string, method: string, params: object = {}) => ({
  jsonrpc: "2.0",
  id,
  method,
  params,
});
const note = (method: string, params: object) => ({ jsonrpc: "2.0", method, params });
const errorOf = (...severities: string[]) => ({
  ucp: { version: "2026-08-25", status: "error" },
  messages: severities.map((severity) => ({
    type: "error",
    code: "broken",
    content: "Broken.",
    severity,
  })),
});

function setup(extra: Partial<HostOptions> = {}) {
  const posted: unknown[] = [];
  const source = { postMessage: vi.fn((message: unknown) => posted.push(message)) };
  const options = {
    sessionId: "session-1",
    onNotifications: vi.fn().mockReturnValue([]),
    onStarted: vi.fn(),
    onTeardown: vi.fn(),
    onError: vi.fn(),
  };
  const host = new Host({ ...options, ...extra });
  const send = (data: unknown) => host.receive({ data, source, origin: "https://shop.app" });
  return { host, options, posted, source, send };
}

const context = (revision: number, shop?: string) => ({
  session_id: "session-1",
  revision,
  shop_id: shop,
});

describe("Embedded Protocol host", () => {
  it("answers the handshake, then starts the page bare", async () => {
    const { options, posted, source, send } = setup();

    send(call("r1", "ep.ready_request"));

    expect(posted).toEqual([
      { jsonrpc: "2.0", id: "r1", result: ok() },
      { jsonrpc: "2.0", id: "kit-ep-1", method: "ep.start_request", params: {} },
    ]);
    expect(source.postMessage).toHaveBeenCalledWith(expect.anything(), "https://shop.app", []);

    send({ jsonrpc: "2.0", id: "kit-ep-1", result: ok() });
    await Promise.resolve();
    expect(options.onStarted).toHaveBeenCalledOnce();

    send(call("r2", "ep.ready_request"));
    expect(posted.at(-1)).toMatchObject({ id: "kit-ep-2", method: "ep.start_request" });
  });

  it("ends the session when the page refuses the start", async () => {
    const refused = setup();
    refused.send(call("r1", "ep.ready_request"));
    refused.send({
      jsonrpc: "2.0",
      id: "kit-ep-1",
      result: refuse("nope", "No.", "unrecoverable"),
    });
    await Promise.resolve();

    const [members] = refused.options.onNotifications.mock.calls[0]!;
    expect(members).toEqual([
      {
        jsonrpc: "2.0",
        method: "ec.error",
        params: {
          context: { session_id: "session-1", revision: 3, scope: "session" },
          error: refuse("nope", "No.", "unrecoverable"),
        },
      },
    ]);
    expect(refused.options.onTeardown).toHaveBeenCalledOnce();
  });

  it("accepts commitments as sent, answering an array with an array", () => {
    const { options, posted, send } = setup();

    send([
      call("c1", "ep.commit_request", { checkout: checkout("a") }),
      call("c2", "ep.commit_request", { checkout: checkout("b") }),
    ]);

    expect(posted[0]).toEqual([
      { jsonrpc: "2.0", id: "c1", result: ok({ checkout: checkout("a") }) },
      { jsonrpc: "2.0", id: "c2", result: ok({ checkout: checkout("b") }) },
    ]);
    expect(
      options.onNotifications.mock.calls[0]![0].map((m: { method: string }) => m.method),
    ).toEqual(["ec.start", "ec.start"]);

    send(call("c3", "ep.commit_request", {}));
    expect(posted[1]).toMatchObject({ id: "c3", error: { code: -32602 } });
  });

  it("reports a checkout's first sighting as start, later snapshots as update, and completion", () => {
    const { options, posted, send } = setup();

    send(note("ep.update", { checkout: checkout("a") }));
    send(note("ep.update", { checkout: checkout("a") }));
    send([
      note("ep.complete", { checkout: checkout("a") }),
      note("ep.complete", { checkout: checkout("b") }),
    ]);

    const methods = options.onNotifications.mock.calls.map(([members]) =>
      members.map((member: { method: string }) => member.method),
    );
    expect(methods).toEqual([["ec.start"], ["ec.update"], ["ec.complete", "ec.complete"]]);
    expect(options.onNotifications.mock.calls[2]![0][0].params.context).toEqual(context(3, "a"));
    expect(posted).toEqual([]);

    send(call("late", "ep.commit_request", { checkout: checkout("a") }));
    expect(posted[0]).toMatchObject({ id: "late", error: { code: -32602 } });
  });

  it("reports a checkout's next snapshot as start once it forgets what it saw, and still refuses a completed one's commit", () => {
    const { host, options, posted, send } = setup();

    send(note("ep.update", { checkout: checkout("a") }));
    send(note("ep.complete", { checkout: checkout("b") }));
    host.forgetSeen();
    send(note("ep.update", { checkout: checkout("a") }));
    send(call("c1", "ep.commit_request", { checkout: checkout("b") }));

    const methods = options.onNotifications.mock.calls.map(([members]) =>
      members.map((member: { method: string }) => member.method),
    );
    expect(methods).toEqual([["ec.start"], ["ec.complete"], ["ec.start"]]);
    expect(posted[0]).toMatchObject({ id: "c1", error: { code: -32602 } });
  });

  it("lets the page answer a commitment in place of the echo, and refuses a completed checkout's without asking it", async () => {
    const commit = vi.fn(async () => refuse("payment_failed", "No."));
    const { host, options, posted, send } = setup({ commit });

    send(note("ep.complete", { checkout: checkout("b") }));
    host.forgetSeen();
    send([
      call("c1", "ep.commit_request", { checkout: checkout("a") }),
      call("c2", "ep.commit_request", { checkout: checkout("b") }),
    ]);

    await vi.waitFor(() =>
      expect(posted).toEqual([
        [
          { jsonrpc: "2.0", id: "c1", result: refuse("payment_failed", "No.") },
          { jsonrpc: "2.0", id: "c2", error: { code: -32602, message: "Invalid params" } },
        ],
      ]),
    );
    expect(commit).toHaveBeenCalledExactlyOnceWith({ checkout: checkout("a") });
    const methods = options.onNotifications.mock.calls.map(([members]) =>
      members.map((member: { method: string }) => member.method),
    );
    expect(methods).toEqual([["ec.complete"]]);
  });

  it("leaves a retried commitment to the page, which answers each one from what it knows then", async () => {
    const answers: ((result: CommitResult) => void)[] = [];
    const commit = vi.fn(() => new Promise<CommitResult>((resolve) => answers.push(resolve)));
    const { posted, send } = setup({ commit });
    const processing = ok({ checkout: { ...checkout("a"), status: "complete_in_progress" } });
    const completed = ok({ checkout: { ...checkout("a"), status: "completed" } });

    send(call("c1", "ep.commit_request", { checkout: checkout("a") }));
    send(call("c2", "ep.commit_request", { checkout: checkout("a") }));
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[0]!(processing);
    answers[1]!(completed);
    await vi.waitFor(() => expect(posted).toHaveLength(2));

    expect(posted).toEqual([
      { jsonrpc: "2.0", id: "c1", result: processing },
      { jsonrpc: "2.0", id: "c2", result: completed },
    ]);
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it("asks the page for every commitment, whatever it answered before", async () => {
    const commit = vi
      .fn()
      .mockResolvedValueOnce(refuse("payment_failed", "Declined."))
      .mockResolvedValueOnce(ok({ checkout: checkout("a") }))
      .mockRejectedValueOnce(new Error("gone"))
      .mockResolvedValueOnce(ok({ checkout: { ...checkout("a"), status: "completed" } }));
    const { posted, send } = setup({ commit });

    for (const id of ["c1", "c2", "c3", "c4"]) {
      send(call(id, "ep.commit_request", { checkout: checkout("a") }));
      await vi.waitFor(() => expect(posted.at(-1)).toMatchObject({ id }));
    }

    expect(commit).toHaveBeenCalledTimes(4);
  });

  it("counts a checkout as seen or completed only from a snapshot the component accepts", () => {
    const { options, posted, send } = setup();
    const rejectNext = () => options.onNotifications.mockReturnValueOnce([0]);

    rejectNext();
    send(note("ep.update", { checkout: checkout("a") }));
    send(note("ep.update", { checkout: checkout("a") }));
    rejectNext();
    send(note("ep.complete", { checkout: checkout("a") }));
    send(call("c1", "ep.commit_request", { checkout: checkout("a") }));

    const methods = options.onNotifications.mock.calls.map(([members]) =>
      members.map((member: { method: string }) => member.method),
    );
    expect(methods).toEqual([["ec.start"], ["ec.start"], ["ec.complete"]]);
    expect(posted).toEqual([{ jsonrpc: "2.0", id: "c1", result: ok({ checkout: checkout("a") }) }]);
  });

  it("names the shop by the Shop Pay handler's shop id, else by the checkout", () => {
    const { options, send } = setup();
    const naming = (id: string, shopId: unknown) => ({
      ...checkout(id),
      ucp: {
        payment_handlers: {
          "dev.shopify.shop_pay": [{ id: "shop_pay", config: { shop_id: shopId } }],
        },
      },
    });

    send(note("ep.update", { checkout: naming("a", "7") }));
    send(call("c1", "ep.commit_request", { checkout: naming("b", "8") }));
    send(note("ep.update", { checkout: naming("c", "shopify-9") }));
    send(note("ep.update", { checkout: naming("d", "007") }));
    send(note("ep.update", { checkout: naming("a", "7") }));
    send(note("ep.update", { checkout: checkout("e") }));

    const shops = options.onNotifications.mock.calls.flatMap(([members]) =>
      members.map(
        (member: { params: { context: { shop_id: string } } }) => member.params.context.shop_id,
      ),
    );
    expect(shops).toEqual([
      "gid://shopify/Shop/7",
      "gid://shopify/Shop/8",
      "c",
      "d",
      "gid://shopify/Shop/7",
      "e",
    ]);
  });

  it("tears down on an unrecoverable ep.error and ignores a recoverable one", () => {
    const { options, send } = setup();

    send(note("ep.error", { error: refuse("timeout_error", "Slow.", "recoverable") }));
    expect(options.onNotifications).not.toHaveBeenCalled();
    expect(options.onTeardown).not.toHaveBeenCalled();
    expect(options.onError).toHaveBeenCalledOnce();

    send(note("ep.error", { error: refuse("broken", "Broken.", "unrecoverable") }));
    expect(options.onNotifications.mock.calls[0]![0][0].method).toBe("ec.error");
    expect(options.onTeardown).toHaveBeenCalledOnce();
  });

  it("tears down on an unrecoverable ep.error before the frame's other requests are answered", () => {
    const { host, options, posted, send } = setup();
    host.peer.handle("ep.get_request", () => new Promise(() => {}));

    send([
      note("ep.error", { error: refuse("broken", "Broken.", "unrecoverable") }),
      call("g1", "ep.get_request"),
    ]);

    expect(options.onNotifications.mock.calls[0]![0][0].method).toBe("ec.error");
    expect(options.onTeardown).toHaveBeenCalledOnce();
    expect(posted).toEqual([]);
  });

  it("adds what the page has for the handshake to its answer, before starting the page", async () => {
    const { posted, send } = setup({ handshake: async () => ({ credential: "token" }) });

    send(call("r1", "ep.ready_request", { auth: { type: "jwt" } }));
    await vi.waitFor(() => expect(posted).toHaveLength(2));

    expect(posted).toEqual([
      { jsonrpc: "2.0", id: "r1", result: ok({ credential: "token" }) },
      { jsonrpc: "2.0", id: "kit-ep-1", method: "ep.start_request", params: {} },
    ]);
  });

  it("starts the page after the answer to its newest handshake, not an older one's, when the frame reloads mid-handshake", async () => {
    const answers: ((reply: { credential: string }) => void)[] = [];
    const { posted, send } = setup({
      handshake: () => new Promise((resolve) => answers.push(resolve)),
    });
    send(call("r1", "ep.ready_request", { auth: { type: "jwt" } }));
    send(call("r2", "ep.ready_request", { auth: { type: "jwt" } }));

    answers[0]!({ credential: "old" });
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve));
    expect(posted).toEqual([{ jsonrpc: "2.0", id: "r1", result: ok({ credential: "old" }) }]);

    answers[1]!({ credential: "new" });
    await vi.waitFor(() => expect(posted).toHaveLength(3));
    expect(posted.slice(1)).toEqual([
      { jsonrpc: "2.0", id: "r2", result: ok({ credential: "new" }) },
      { jsonrpc: "2.0", id: "kit-ep-1", method: "ep.start_request", params: {} },
    ]);
  });

  it("starts the page after its newest handshake's answer when an older one's arrives just after it", async () => {
    const answers: ((reply: { credential: string }) => void)[] = [];
    const { posted, send } = setup({
      handshake: () => new Promise((resolve) => answers.push(resolve)),
    });
    send(call("r1", "ep.ready_request", { auth: { type: "jwt" } }));
    send(call("r2", "ep.ready_request", { auth: { type: "jwt" } }));

    answers[1]!({ credential: "new" });
    answers[0]!({ credential: "old" });
    await vi.waitFor(() => expect(posted).toHaveLength(3));
    await new Promise((resolve) => setTimeout(resolve));

    expect(posted).toHaveLength(3);
    expect(posted).toEqual(
      expect.arrayContaining([
        { jsonrpc: "2.0", id: "r1", result: ok({ credential: "old" }) },
        { jsonrpc: "2.0", id: "r2", result: ok({ credential: "new" }) },
        { jsonrpc: "2.0", id: "kit-ep-1", method: "ep.start_request", params: {} },
      ]),
    );
  });

  it("starts nothing after a handshake it answers with an error, until one it answers successfully", async () => {
    const failure = new Error("broken");
    const answers = [
      () => {
        throw new InvalidParams();
      },
      () => Promise.reject(new InvalidParams()),
      () => Promise.reject(failure),
      async () => ({ credential: "token" }),
    ];
    const { options, posted, send } = setup({ handshake: () => answers.shift()!() });

    for (const id of ["r1", "r2", "r3"]) send(call(id, "ep.ready_request"));
    await vi.waitFor(() => expect(posted).toHaveLength(3));
    await new Promise((resolve) => setTimeout(resolve));
    expect(posted).toEqual([
      { jsonrpc: "2.0", id: "r1", error: { code: -32602, message: "Invalid params" } },
      { jsonrpc: "2.0", id: "r2", error: { code: -32602, message: "Invalid params" } },
      { jsonrpc: "2.0", id: "r3", error: { code: -32603, message: "Internal error" } },
    ]);
    expect(options.onError).toHaveBeenCalledExactlyOnceWith(failure);

    send(call("r4", "ep.ready_request"));
    await vi.waitFor(() => expect(posted).toHaveLength(5));
    expect(posted.slice(3)).toEqual([
      { jsonrpc: "2.0", id: "r4", result: ok({ credential: "token" }) },
      { jsonrpc: "2.0", id: "kit-ep-1", method: "ep.start_request", params: {} },
    ]);
  });

  it("starts nothing for a waiting handshake once a newer one has params the page can't have sent", async () => {
    let answer!: (reply: { credential: string }) => void;
    const answers = [
      () => new Promise<{ credential: string }>((resolve) => (answer = resolve)),
      () => {
        throw new InvalidParams();
      },
    ];
    const { posted, send } = setup({ handshake: () => answers.shift()!() });
    send(call("r1", "ep.ready_request", { auth: { type: "jwt" } }));
    send(call("r2", "ep.ready_request", { auth: {} }));

    answer({ credential: "token" });
    await vi.waitFor(() => expect(posted).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve));

    expect(posted).toEqual([
      { jsonrpc: "2.0", id: "r2", error: { code: -32602, message: "Invalid params" } },
      { jsonrpc: "2.0", id: "r1", result: ok({ credential: "token" }) },
    ]);
  });

  it("keeps talking to the page it has when another's handshake has params it can't have sent", async () => {
    const answers = [
      async () => ({}),
      () => {
        throw new InvalidParams();
      },
    ];
    const { host, posted, send } = setup({ handshake: () => answers.shift()!() });
    send(call("r1", "ep.ready_request"));
    await vi.waitFor(() => expect(posted).toHaveLength(2));
    posted.splice(0);

    const other: unknown[] = [];
    const otherSource = { postMessage: vi.fn((message: unknown) => other.push(message)) };
    host.receive({
      data: call("o1", "ep.ready_request"),
      source: otherSource,
      origin: "https://shop.app",
    });
    void host.peer.request("ep.start_request");

    expect(other).toEqual([
      { jsonrpc: "2.0", id: "o1", error: { code: -32602, message: "Invalid params" } },
    ]);
    expect(posted).toEqual([
      { jsonrpc: "2.0", id: "kit-ep-2", method: "ep.start_request", params: {} },
    ]);
  });

  it("doesn't start the page for a message that made no handshake while one is waiting", async () => {
    let answer!: (reply: { credential: string }) => void;
    const { posted, send } = setup({
      handshake: () => new Promise((resolve) => (answer = resolve)),
    });
    send(call("r1", "ep.ready_request", { auth: { type: "jwt" } }));

    send(note("ep.update", { checkout: checkout("a") }));
    await new Promise((resolve) => setTimeout(resolve));
    expect(posted).toEqual([]);

    answer({ credential: "token" });
    await vi.waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]).toMatchObject({ method: "ep.start_request" });
  });

  it("tells the page nothing more once closed, of a frame whose answer it was still waiting on", async () => {
    let answer!: () => void;
    const { host, options, posted, send } = setup();
    host.peer.handle(
      "ep.auth_request",
      () => new Promise((resolve) => (answer = () => resolve(ok({ credential: "token" })))),
    );

    send([
      call("a1", "ep.auth_request", { auth: { type: "jwt" } }),
      note("ep.complete", { checkout: checkout("a") }),
    ]);
    host.close();
    answer();
    await new Promise((resolve) => setTimeout(resolve));

    expect(options.onNotifications).not.toHaveBeenCalled();
    expect(posted).toEqual([]);
  });

  it("tears down on an ep.error with any message that isn't recoverable, and ignores one whose messages all are", () => {
    const { options, send } = setup();

    send(note("ep.error", { error: errorOf("recoverable", "recoverable") }));
    expect(options.onTeardown).not.toHaveBeenCalled();

    send(note("ep.error", { error: errorOf("recoverable", "unrecoverable") }));
    expect(options.onTeardown).toHaveBeenCalledOnce();
  });
});
