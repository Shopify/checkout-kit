import { describe, expect, it, vi } from "vitest";

import { ok, refuse } from "@shopify/embedded-protocol/envelope";
import { InvalidParams } from "@shopify/embedded-protocol/peer";

import { Host, type HostOptions } from "./host";

type CommitResult = Awaited<ReturnType<NonNullable<HostOptions["commit"]>>>;

const checkout = (id: string) => ({ id, status: "incomplete", line_items: [{ id: "line" }] });
const naming = (id: string, shopId: unknown) => ({
  ...checkout(id),
  ucp: {
    payment_handlers: {
      "dev.shopify.shop_pay": [{ id: "shop_pay", config: { shop_id: shopId } }],
    },
  },
});
const call = (id: string, method: string, params: object = {}) => ({
  jsonrpc: "2.0",
  id,
  method,
  params,
});
const note = (method: string, params: object) => ({ jsonrpc: "2.0", method, params });
const invalid = (id: string) => ({
  jsonrpc: "2.0",
  id,
  error: { code: -32602, message: "Invalid params" },
});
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

  it("refuses a completed checkout's commit for each shop it completed for, however its shop id is written, or when either names no shop, and takes another shop's with its id", () => {
    const { posted, send } = setup();

    send(note("ep.complete", { checkout: naming("a", "7") }));
    send(note("ep.complete", { checkout: checkout("b") }));
    send([
      call("c1", "ep.commit_request", { checkout: naming("a", "7") }),
      call("c2", "ep.commit_request", { checkout: checkout("a") }),
      call("c3", "ep.commit_request", { checkout: naming("a", "8") }),
      call("c4", "ep.commit_request", { checkout: naming("b", "8") }),
    ]);
    send(note("ep.complete", { checkout: naming("a", "08") }));
    send([
      call("c5", "ep.commit_request", { checkout: naming("a", "07") }),
      call("c6", "ep.commit_request", { checkout: naming("a", 8) }),
      call("c7", "ep.commit_request", { checkout: naming("a", "09") }),
    ]);

    expect(posted).toEqual([
      [
        invalid("c1"),
        invalid("c2"),
        { jsonrpc: "2.0", id: "c3", result: ok({ checkout: naming("a", "8") }) },
        invalid("c4"),
      ],
      [
        invalid("c5"),
        invalid("c6"),
        { jsonrpc: "2.0", id: "c7", result: ok({ checkout: naming("a", "09") }) },
      ],
    ]);
  });

  it("names the shop by the Shop Pay handler's shop id, else by the checkout", () => {
    const { options, send } = setup();

    send(note("ep.update", { checkout: naming("a", "7") }));
    send(call("c1", "ep.commit_request", { checkout: naming("b", "8") }));
    send(note("ep.update", { checkout: naming("c", "shopify-9") }));
    send(note("ep.update", { checkout: naming("d", "007") }));
    send(note("ep.update", { checkout: naming("a", "7") }));
    send(note("ep.update", { checkout: checkout("e") }));
    send(note("ep.update", { checkout: naming("f", 9) }));
    send(
      note("ep.update", {
        checkout: {
          ...checkout("g"),
          ucp: {
            payment_handlers: {
              "dev.shopify.shop_pay": [
                { id: "first", config: { shop_id: "007" } },
                { id: "second", config: { shop_id: "8" } },
                { id: "third", config: { shop_id: "9" } },
              ],
            },
          },
        },
      }),
    );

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
      "f",
      "gid://shopify/Shop/8",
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

  it("returns nothing from receive when its replies post at once, there are none, or it's closed", () => {
    const { host, posted, send } = setup();

    expect(send(call("r1", "ep.ready_request"))).toBeUndefined();
    expect(posted[0]).toEqual({ jsonrpc: "2.0", id: "r1", result: ok() });
    expect(send(note("ep.update", { checkout: checkout("a") }))).toBeUndefined();

    host.close();
    expect(send(call("r2", "ep.ready_request"))).toBeUndefined();
  });

  it("returns from receive a promise that settles once a frame's replies are posted, when one waits on a later answer", async () => {
    let answer!: () => void;
    const { host, posted, send } = setup();
    host.peer.handle(
      "ep.auth_request",
      () => new Promise((resolve) => (answer = () => resolve(ok({ credential: "token" })))),
    );
    let settled = false;

    const replied = send([
      call("a1", "ep.auth_request", { auth: { type: "jwt" } }),
      call("x1", "ep.unknown_request"),
    ]);
    expect(replied).toBeInstanceOf(Promise);
    void replied!.then(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve));
    expect(settled).toBe(false);
    expect(posted).toEqual([]);

    answer();
    await replied;
    expect(posted).toEqual([
      [
        { jsonrpc: "2.0", id: "a1", result: ok({ credential: "token" }) },
        expect.objectContaining({ id: "x1", error: expect.objectContaining({ code: -32601 }) }),
      ],
    ]);
    expect(settled).toBe(true);
  });

  it("tears down on an ep.error with any message that isn't recoverable, and ignores one whose messages all are", () => {
    const { options, send } = setup();

    send(note("ep.error", { error: errorOf("recoverable", "recoverable") }));
    expect(options.onTeardown).not.toHaveBeenCalled();

    send(note("ep.error", { error: errorOf("recoverable", "unrecoverable") }));
    expect(options.onTeardown).toHaveBeenCalledOnce();
  });
});

describe("the host's startup events", () => {
  /** A host whose handshakes, events and posts are recorded in one ordered list. */
  function recorded(extra: Partial<HostOptions> = {}) {
    const events: [kind: string, detail: unknown][] = [];
    const { handshake } = extra;
    const host = setup({
      onStarted: vi.fn((number: number) => events.push(["started", number])),
      onHandshakeSettled: (number, accepted) => events.push(["settled", { number, accepted }]),
      onStartRefused: (number, refusal) => events.push(["refused", { number, refusal }]),
      onSessionError: (error) => events.push(["session error", error]),
      ...extra,
      handshake: (params, number) => {
        events.push(["handshake", number]);
        return handshake?.(params, number);
      },
    });
    host.source.postMessage.mockImplementation((message: unknown) => {
      const members = Array.isArray(message) ? message : [message];
      events.push([
        "posted",
        members.map((member: { id?: string; method?: string }) => member.method ?? member.id),
      ]);
      return host.posted.push(message);
    });
    return { ...host, events };
  }

  it("numbers each valid handshake when it asks for its answer, in arrival order", () => {
    const { events, send } = recorded();

    send(call("r1", "ep.ready_request"));
    send(call("r2", "ep.ready_request"));

    expect(events.filter(([kind]) => kind === "handshake")).toEqual([
      ["handshake", 1],
      ["handshake", 2],
    ]);
  });

  it("asks for no answer and reports nothing for a ready request the peer rejects", () => {
    const { events, send } = recorded();

    send({ jsonrpc: "2.0", id: "r1", method: "ep.ready_request", params: "x" });
    send({ jsonrpc: "2.0", method: "ep.ready_request", params: {} });

    expect(events.filter(([kind]) => kind !== "posted")).toEqual([]);
  });

  it("settles an accepted handshake after its reply posts, then starts", () => {
    const { events, send } = recorded();

    send(call("r1", "ep.ready_request"));

    expect(events).toEqual([
      ["handshake", 1],
      ["posted", ["r1"]],
      ["settled", { number: 1, accepted: true }],
      ["posted", ["ep.start_request"]],
    ]);
  });

  it("settles a handshake whose answer waits only once that answer posts", async () => {
    let release!: (fields: { credential?: string }) => void;
    const { events, send } = recorded({
      handshake: () => new Promise((resolve) => (release = resolve)),
    });

    send(call("r1", "ep.ready_request"));
    await Promise.resolve();
    expect(events).toEqual([["handshake", 1]]);

    release({});
    await vi.waitFor(() =>
      expect(events.slice(1)).toEqual([
        ["posted", ["r1"]],
        ["settled", { number: 1, accepted: true }],
        ["posted", ["ep.start_request"]],
      ]),
    );
  });

  it.each([
    [
      "throws InvalidParams (-32602)",
      () => {
        throw new InvalidParams();
      },
      -32602,
    ],
    ["rejects (-32603)", () => Promise.reject(new Error("no")), -32603],
  ])(
    "settles a handshake whose answer %s as not accepted, after its reply posts",
    async (_, handshake, code) => {
      const { events, posted, send } = recorded({
        handshake: handshake as HostOptions["handshake"],
      });

      send(call("r1", "ep.ready_request"));

      await vi.waitFor(() =>
        expect(events.slice(1)).toEqual([
          ["posted", ["r1"]],
          ["settled", { number: 1, accepted: false }],
        ]),
      );
      expect(posted).toEqual([
        { jsonrpc: "2.0", id: "r1", error: expect.objectContaining({ code }) },
      ]);
    },
  );

  it("settles only the batch's newest handshake, after the batch posts, then starts once", () => {
    const { events, send } = recorded();

    send([call("r1", "ep.ready_request"), call("r2", "ep.ready_request")]);

    expect(events).toEqual([
      ["handshake", 1],
      ["handshake", 2],
      ["posted", ["r1", "r2"]],
      ["settled", { number: 2, accepted: true }],
      ["posted", ["ep.start_request"]],
    ]);
  });

  it("settles a handshake only once every reply in its batch posts", async () => {
    let answer!: (result: CommitResult) => void;
    const { events, send } = recorded({
      commit: () => new Promise<CommitResult>((resolve) => (answer = resolve)),
    });

    send([
      call("r1", "ep.ready_request"),
      call("c1", "ep.commit_request", { checkout: checkout("a") }),
    ]);
    await Promise.resolve();
    expect(events).toEqual([["handshake", 1]]);

    answer(ok({ checkout: checkout("a") }));
    await vi.waitFor(() =>
      expect(events.slice(1)).toEqual([
        ["posted", ["r1", "c1"]],
        ["settled", { number: 1, accepted: true }],
        ["posted", ["ep.start_request"]],
      ]),
    );
  });

  it("settles only the newest handshake", async () => {
    let release!: (fields: { credential?: string }) => void;
    let calls = 0;
    const { events, send } = recorded({
      handshake: () => (++calls === 1 ? new Promise((resolve) => (release = resolve)) : undefined),
    });

    send(call("r1", "ep.ready_request"));
    send(call("r2", "ep.ready_request"));
    release({});
    await vi.waitFor(() => expect(events).toContainEqual(["posted", ["r1"]]));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(events.filter(([kind]) => kind === "settled")).toEqual([
      ["settled", { number: 2, accepted: true }],
    ]);
  });

  it("numbers a handshake that arrives while an earlier one's answer waits after it", async () => {
    let release!: (fields: { credential?: string }) => void;
    let calls = 0;
    const { events, send } = recorded({
      handshake: () => (++calls === 1 ? new Promise((resolve) => (release = resolve)) : undefined),
    });

    send(call("r1", "ep.ready_request"));
    send(call("r2", "ep.ready_request"));
    send(call("r3", "ep.ready_request"));
    release({});
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(events.filter(([kind]) => kind === "handshake")).toEqual([
      ["handshake", 1],
      ["handshake", 2],
      ["handshake", 3],
    ]);
    expect(events.filter(([kind]) => kind === "settled")).toEqual([
      ["settled", { number: 2, accepted: true }],
      ["settled", { number: 3, accepted: true }],
    ]);
  });

  it.each([
    ["answered", { result: ok() }, ["started", 1]],
    [
      "refused",
      { result: errorOf("unrecoverable") },
      ["refused", { number: 1, refusal: errorOf("unrecoverable") }],
    ],
    [
      "answered with a JSON-RPC error",
      { error: { code: -32603, message: "No." } },
      [
        "refused",
        { number: 1, refusal: refuse("start_failed", "The page did not start.", "unrecoverable") },
      ],
    ],
  ])(
    "reports an older handshake's start under its own number when it's %s after a newer handshake",
    async (_, reply, expected) => {
      const { events, send } = recorded();
      send(call("r1", "ep.ready_request"));
      send(call("r2", "ep.ready_request"));

      send({ jsonrpc: "2.0", id: "kit-ep-1", ...reply });

      await vi.waitFor(() =>
        expect(events.filter(([kind]) => kind === "started" || kind === "refused")).toEqual([
          expected,
        ]),
      );
    },
  );

  it("reports the start the handshake led to as started when it's answered", async () => {
    const { events, send } = recorded();
    send(call("r1", "ep.ready_request"));
    send(call("r2", "ep.ready_request"));

    send({ jsonrpc: "2.0", id: "kit-ep-2", result: ok() });

    await vi.waitFor(() =>
      expect(events.filter(([kind]) => kind === "started" || kind === "refused")).toEqual([
        ["started", 2],
      ]),
    );
  });

  it.each([
    ["refused", errorOf("unrecoverable"), errorOf("unrecoverable")],
    [
      "refused with what isn't a well-formed refusal",
      { ucp: { status: "error" } },
      { ucp: { status: "error" } },
    ],
  ])(
    "reports the start the handshake led to as refused, as the page sent it, when it's %s",
    async (_, result, refusal) => {
      const { events, options, send } = recorded();
      send(call("r1", "ep.ready_request"));

      send({ jsonrpc: "2.0", id: "kit-ep-1", result });

      await vi.waitFor(() => expect(options.onTeardown).toHaveBeenCalledOnce());
      expect(events.filter(([kind]) => kind === "started" || kind === "refused")).toEqual([
        ["refused", { number: 1, refusal }],
      ]);
      expect(options.onNotifications).toHaveBeenCalledWith([
        expect.objectContaining({
          method: "ec.error",
          params: expect.objectContaining({ error: refusal }),
        }),
      ]);
    },
  );

  it("reports a start answered with a JSON-RPC error as refused with its own start_failed", async () => {
    const { events, options, send } = recorded();
    send(call("r1", "ep.ready_request"));

    send({ jsonrpc: "2.0", id: "kit-ep-1", error: { code: -32603, message: "No." } });

    await vi.waitFor(() => expect(options.onTeardown).toHaveBeenCalledOnce());
    const refusal = refuse("start_failed", "The page did not start.", "unrecoverable");
    expect(events.filter(([kind]) => kind === "started" || kind === "refused")).toEqual([
      ["refused", { number: 1, refusal }],
    ]);
    expect(options.onNotifications).toHaveBeenCalledWith([
      expect.objectContaining({
        method: "ec.error",
        params: expect.objectContaining({ error: refusal }),
      }),
    ]);
  });

  it("reports an unrecoverable ep.error as the page sent it, and not a recoverable one", () => {
    const { events, send } = recorded();
    const malformed = { messages: [{ severity: "unrecoverable" }] };

    send(note("ep.error", { error: errorOf("recoverable") }));
    send(note("ep.error", { error: malformed }));

    expect(events.filter(([kind]) => kind === "session error")).toEqual([
      ["session error", malformed],
    ]);
  });

  it("reports no settled handshake once closed, though its answer came after", async () => {
    const { events, host, posted, send } = recorded({ handshake: () => Promise.resolve({}) });
    send(call("r1", "ep.ready_request"));

    host.close();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(events.filter(([kind]) => kind !== "posted")).toEqual([["handshake", 1]]);
    expect(posted).toEqual([]);
  });

  it("reports no session error once the owner closed it earlier in the same batch", () => {
    const { events, host, send } = recorded({
      handshake: () => {
        host.close();
        return undefined;
      },
    });

    send([call("r1", "ep.ready_request"), note("ep.error", { error: errorOf("unrecoverable") })]);

    expect(events.filter(([kind]) => kind === "session error")).toEqual([]);
  });

  it("still reports a start the page answered just before the owner closed it, with its number", async () => {
    const { events, host, send } = recorded();
    send(call("r1", "ep.ready_request"));
    send({ jsonrpc: "2.0", id: "kit-ep-1", result: ok() });

    host.close();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(events.filter(([kind]) => kind === "started" || kind === "refused")).toEqual([
      ["started", 1],
    ]);
  });

  it("reports no refused start once closed, though the page refused it just before", async () => {
    const { events, host, options, send } = recorded();
    send(call("r1", "ep.ready_request"));
    send({ jsonrpc: "2.0", id: "kit-ep-1", result: errorOf("unrecoverable") });

    host.close();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(events.filter(([kind]) => kind === "refused")).toEqual([]);
    expect(options.onTeardown).not.toHaveBeenCalled();
  });
});
