import type { ElementContract, HostContract } from "@shopify/embedded-protocol";
import { isRecord, isRefusal, ok, refuse, type Json } from "@shopify/embedded-protocol/envelope";
import { InvalidParams, Peer, type HostPeer } from "@shopify/embedded-protocol/peer";

import { shopIds, shopOf } from "./shop";

type Requests = HostContract["requests"];
type ReadyResult = Requests["ep.ready_request"]["result"];
type CommitResult = Requests["ep.commit_request"]["result"];

// The startup events number handshakes in arrival order and pass errors on as the element sent them.
// Every released component bundles the host, so reading the errors is left to the owner that asks.
// After `close()` they report nothing, except `onStarted` for a start already answered, as before.
// Like `onNotifications`, they run inside the host's own steps, so they must neither throw nor call
// `receive`.
export interface HostOptions {
  readonly sessionId: string;
  /** Returns the indices of the members it rejected, which the host then counts as never sent. */
  readonly onNotifications: (members: readonly Json[]) => readonly number[];
  /** The start that `handshake` led to was answered, and not with a refusal. */
  readonly onStarted?: (handshake: number) => void;
  /**
   * The newest handshake's reply was posted, with the rest of its batch: accepted, so its start goes
   * out next, or answered with an error, so nothing starts.
   */
  readonly onHandshakeSettled?: (handshake: number, accepted: boolean) => void;
  /**
   * The start that `handshake` led to was refused, as the element sent it, which may be malformed,
   * or with the host's own `start_failed` for a JSON-RPC error.
   */
  readonly onStartRefused?: (handshake: number, refusal: unknown) => void;
  /** An unrecoverable `ep.error` ended the session, with the error as the element sent it. */
  readonly onSessionError?: (error: unknown) => void;
  readonly onTeardown: () => void;
  readonly onError: (error: unknown) => void;
  /**
   * More for the handshake's answer when the element asks for it, such as a token. Throwing
   * `InvalidParams` answers the handshake -32602; then, as when its promise rejects, the host starts
   * nothing, not even for an earlier handshake still waiting. `handshake` is its number.
   */
  readonly handshake?: (
    params: unknown,
    handshake: number,
  ) => Promise<{ readonly credential?: string }> | undefined;
  /**
   * Answers a commitment in place of the echo, except a completed checkout's, which is refused. It
   * answers each one, a retry too, so it decides what a retry gets from what it knows then.
   */
  readonly commit?: (params: unknown) => CommitResult | Promise<CommitResult>;
}

interface Window {
  postMessage(message: unknown, targetOrigin: string, transfer?: Transferable[]): void;
}

export interface HostMessage {
  readonly data: unknown;
  readonly source: Window | null;
  readonly origin: string;
}

interface Target {
  readonly source: Window;
  readonly origin: string;
}

interface Outgoing {
  readonly member: Json;
  readonly id?: string;
  readonly completes?: boolean;
  readonly shop?: string | null;
}

// Frames become the batched-ECP-shaped notifications the elements' reducers consume: a checkout's
// first sighting is a start, later snapshots updates, ep.complete a complete, a session error an error.
export class Host {
  readonly peer: HostPeer;
  readonly #options: HostOptions;
  readonly #seen = new Set<string>();
  // The shops of each completed checkout id. A copy that names no shop could be any one's.
  readonly #completed = new Map<string, Set<string | null>>();
  #outgoing: Outgoing[] = [];
  #current?: Target;
  #target?: Target;
  #revision = 0;
  #handshakes = 0;
  #answered = 0;
  #teardown = false;
  #closed = false;

  constructor(options: HostOptions) {
    this.#options = options;
    this.peer = new Peer<HostContract, ElementContract>({
      send: (frame, transfer) =>
        this.#target?.source.postMessage(frame, this.#target.origin, transfer),
      onError: options.onError,
    })
      .handle("ep.ready_request", (params) => this.#ready(params))
      .handle("ep.commit_request", (params) => this.#commit(params))
      .onNotification("ep.update", (params) => this.#checkout("update", params))
      .onNotification("ep.complete", (params) => this.#checkout("complete", params))
      .onNotification("ep.error", (params) => this.#error(params));
  }

  get origin(): string | undefined {
    return this.#target?.origin;
  }

  /** Returns once the message's replies are posted, when any of them waits on a later answer. */
  receive({ data, source, origin }: HostMessage): Promise<void> | undefined {
    if (!source || this.#closed) return undefined;
    this.#revision += 1;
    this.#current = { source, origin };
    const before = this.#handshakes;
    const replied = this.peer.receive(data, (frame, transfer) =>
      source.postMessage(frame, origin, transfer),
    );
    this.#current = undefined;
    const handshake = this.#handshakes === before ? undefined : this.#handshakes;
    // A session error tears down at once, not after the frame's other requests are answered.
    if (this.#teardown) this.#flush();
    if (replied) return replied.then(() => this.#received(handshake));
    this.#received(handshake);
    return undefined;
  }

  // What the host was holding for the page is let go, though the page may keep a pending answer.
  close(): void {
    this.#closed = true;
    this.#outgoing = [];
    this.peer.close();
  }

  /** A new purchase: each checkout's next snapshot is its start. Completed ones stay completed. */
  forgetSeen(): void {
    this.#seen.clear();
  }

  // Runs once the batch's replies were posted. The start follows a successful answer to the newest
  // handshake, which may wait.
  #received(handshake: number | undefined): void {
    if (handshake === this.#handshakes) {
      const accepted = handshake === this.#answered;
      if (!this.#closed) this.#options.onHandshakeSettled?.(handshake, accepted);
      if (accepted) this.#start(handshake);
    }
    this.#flush();
  }

  // Params the element can't have sent don't take its window, but are its newest handshake.
  #ready(params: unknown): ReadyResult | Promise<ReadyResult> {
    const handshake = ++this.#handshakes;
    const more = this.#options.handshake?.(params, handshake);
    this.#target = this.#current;
    const answer = (fields: { readonly credential?: string } = {}): ReadyResult => {
      if (handshake === this.#handshakes) this.#answered = handshake;
      return ok(fields);
    };
    return more ? more.then(answer) : answer();
  }

  #start(handshake: number): void {
    this.peer.request("ep.start_request").then(
      (result) =>
        isRefusal(result)
          ? this.#startFailed(handshake, result)
          : this.#options.onStarted?.(handshake),
      () => this.#startFailed(handshake),
    );
  }

  // Closed, the host reports nothing and tears nothing down: `#flush` drops the session error.
  #startFailed(handshake: number, refusal?: unknown): void {
    const error = refusal ?? refuse("start_failed", "The page did not start.", "unrecoverable");
    if (!this.#closed) this.#options.onStartRefused?.(handshake, error);
    this.#revision += 1;
    this.#outgoing.push({ member: sessionError(this.#options.sessionId, this.#revision, error) });
    this.#teardown = true;
    this.#flush();
  }

  // The echo is the acceptance, not a decision for the host.
  #commit(params: unknown): CommitResult | Promise<CommitResult> {
    const checkout = isRecord(params) ? params.checkout : undefined;
    const id = checkoutId(checkout);
    const shop = shopOf(checkout);
    const completed = id === undefined ? undefined : this.#completed.get(id);
    if (
      !isRecord(checkout) ||
      id === undefined ||
      (completed && (!shop || completed.has(null) || completed.has(shop)))
    ) {
      throw new InvalidParams();
    }
    const { commit } = this.#options;
    if (commit) return commit(params);
    if (!this.#seen.has(id)) this.#push("ec.start", id, checkout);
    return ok({ checkout });
  }

  #checkout(kind: "update" | "complete", params: unknown): void {
    const checkout = isRecord(params) ? params.checkout : undefined;
    const id = checkoutId(checkout);
    const unseen = id !== undefined && !this.#seen.has(id);
    this.#push(
      kind === "complete" ? "ec.complete" : unseen ? "ec.start" : "ec.update",
      id,
      checkout,
    );
  }

  // UCP requires a host to tear down on a session error.
  #error(params: unknown): void {
    const error = isRecord(params) ? params.error : undefined;
    if (isRecoverable(error)) {
      this.#options.onError(new Error("ignored a recoverable ep.error"));
      return;
    }
    if (!this.#closed) this.#options.onSessionError?.(error);
    this.#outgoing.push({ member: sessionError(this.#options.sessionId, this.#revision, error) });
    this.#teardown = true;
  }

  #push(method: string, id: string | undefined, checkout: unknown): void {
    const member = {
      jsonrpc: "2.0",
      method,
      params: {
        context: {
          session_id: this.#options.sessionId,
          revision: this.#revision,
          shop_id: shopGid(checkout) ?? id,
        },
        checkout,
      },
    };
    this.#outgoing.push({
      member,
      id,
      completes: method === "ec.complete",
      shop: shopOf(checkout),
    });
  }

  // Closed, the host tells the page nothing more, even of a frame whose answers it was waiting on.
  #flush(): void {
    const outgoing = this.#outgoing;
    this.#outgoing = [];
    if (this.#closed) return;
    if (outgoing.length > 0) {
      const rejected = this.#options.onNotifications(outgoing.map(({ member }) => member));
      for (const [index, { id, completes, shop }] of outgoing.entries()) {
        if (id === undefined || rejected.includes(index)) continue;
        this.#seen.add(id);
        if (completes)
          this.#completed.set(id, (this.#completed.get(id) ?? new Set()).add(shop ?? null));
      }
    }
    if (this.#teardown) {
      this.#teardown = false;
      this.#options.onTeardown();
    }
  }
}

export function createHost(options: HostOptions): Host {
  return new Host(options);
}

export function checkoutId(checkout: unknown): string | undefined {
  return isRecord(checkout) && typeof checkout.id === "string" && checkout.id !== ""
    ? checkout.id
    : undefined;
}

function isRecoverable(error: unknown): boolean {
  const messages = isRecord(error) && Array.isArray(error.messages) ? error.messages : [];
  return (
    messages.length > 0 &&
    messages.every((message) => isRecord(message) && message.severity === "recoverable")
  );
}

function sessionError(sessionId: string, revision: number, error: unknown): Json {
  return {
    jsonrpc: "2.0",
    method: "ec.error",
    params: { context: { session_id: sessionId, revision, scope: "session" }, error },
  };
}

function shopGid(checkout: unknown): string | undefined {
  const shopId = shopIds(checkout).find(
    (each): each is string => typeof each === "string" && /^[1-9]\d*$/.test(each),
  );
  return shopId === undefined ? undefined : `gid://shopify/Shop/${shopId}`;
}
