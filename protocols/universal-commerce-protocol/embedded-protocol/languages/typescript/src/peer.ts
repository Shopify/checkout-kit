import type { Contract as ElementContract } from "./generated/element";
import type { Contract as HostContract } from "./generated/host";
import { isRecord, type Json } from "./envelope";

const INVALID_REQUEST_CODE = -32600;
const METHOD_NOT_FOUND_CODE = -32601;
const INVALID_PARAMS_CODE = -32602;
const INTERNAL_ERROR_CODE = -32603;

/** What one end of a channel receives: its requests, with their params and results, and its notifications. */
export interface Side {
  readonly requests: {
    readonly [method: string]: { readonly params: unknown; readonly result: unknown };
  };
  readonly notifications: { readonly [method: string]: unknown };
}

/** Thrown by a request handler whose params aren't what the method takes; the peer answers -32602. */
export class InvalidParams extends Error {
  override readonly name = "InvalidParams";
}

export class PeerError extends Error {
  override readonly name = "PeerError";
}

export interface PeerOptions {
  readonly send: (frame: unknown, transfer: Transferable[]) => void;
  readonly onError: (error: unknown) => void;
}

type Id = string | number | null;

interface Reply {
  readonly jsonrpc: "2.0";
  readonly id: Id;
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string };
}

interface Pending {
  readonly resolve: (result: unknown) => void;
  readonly reject: (error: PeerError) => void;
}

interface RequestOptions {
  readonly signal?: AbortSignal;
}

// Params may be left out only when an empty object satisfies them.
type ParamsArgument<Params, Rest extends unknown[] = []> =
  Record<string, never> extends Params ? [params?: Params, ...Rest] : [params: Params, ...Rest];

/**
 * One end of a JSON-RPC 2.0 channel. A frame is one message or an array; answers take its
 * form, in order, and go out at once when every handler answered at once.
 *
 * `Receives` is what the other end may send and `Sends` what this end may send. Handlers
 * answer with the contract's result for their method, but receive their params as `unknown`:
 * whatever arrives on the channel is the sender's to get right, so a handler checks it.
 *
 * A message without a method is a response. A request it can't read, and a member of an array that
 * isn't JSON-RPC, are answered `-32600`.
 *
 * The requests it sends are numbered `kit-ep-<n>`, so the other end's logs show who sent them.
 */
export class Peer<Receives extends Side = Side, Sends extends Side = Side> {
  readonly #options: PeerOptions;
  readonly #requests = new Map<string, (params: unknown) => unknown>();
  readonly #notifications = new Map<string, (params: unknown) => void>();
  readonly #pending = new Map<string, Pending>();
  #sent = 0;
  #closed = false;

  constructor(options: PeerOptions) {
    this.#options = options;
  }

  handle<Method extends keyof Receives["requests"] & string>(
    method: Method,
    handler: (
      params: unknown,
    ) => Receives["requests"][Method]["result"] | Promise<Receives["requests"][Method]["result"]>,
  ): this {
    this.#requests.set(method, handler);
    return this;
  }

  onNotification<Method extends keyof Receives["notifications"] & string>(
    method: Method,
    handler: (params: unknown) => void,
  ): this {
    this.#notifications.set(method, handler);
    return this;
  }

  /** Returns when the replies are posted, if any handler answered later. */
  receive(
    data: unknown,
    send: (frame: unknown, transfer: Transferable[]) => void = this.#options.send,
  ): Promise<void> | undefined {
    if (this.#closed) return undefined;
    const framed = Array.isArray(data);
    const answers: (Reply | Promise<Reply>)[] = [];
    for (const member of framed ? data : [data]) {
      const answer = this.#take(member, framed);
      if (answer) answers.push(answer);
    }
    // An empty array is one invalid request, answered alone.
    const empty = framed && data.length === 0;
    if (empty) answers.push(invalidRequest(null));
    if (answers.length === 0) return undefined;
    const post = (replies: Reply[]) => {
      if (this.#closed) return;
      try {
        send(
          framed && !empty ? replies : replies[0],
          replies.flatMap(({ result }) => portsIn(result)),
        );
      } catch (error) {
        this.#options.onError(error);
      }
    };
    if (answers.every((answer) => !(answer instanceof Promise))) {
      post(answers as Reply[]);
      return undefined;
    }
    return Promise.all(answers).then(post);
  }

  /**
   * Resolves with the other end's answer as it came: a result, which may be a refusal. Rejects on a
   * JSON-RPC error, or once `signal` aborts; the other end isn't told, and may still act on it.
   */
  request<Method extends keyof Sends["requests"] & string>(
    method: Method,
    ...[params, options]: ParamsArgument<
      Sends["requests"][Method]["params"],
      [options?: RequestOptions]
    >
  ): Promise<unknown> {
    const [answer = Promise.reject(new PeerError("no request"))] = this.#send(
      method,
      [params ?? {}],
      false,
      options?.signal,
    );
    return answer;
  }

  /**
   * Several requests travel as one array. Each answer settles on its own, as `request()`'s does,
   * in request order, so one member's JSON-RPC error leaves the others' answers.
   */
  requestBatch<Method extends keyof Sends["requests"] & string>(
    method: Method,
    paramsList: readonly Sends["requests"][Method]["params"][],
    options?: RequestOptions,
  ): Promise<unknown>[] {
    return this.#send(method, paramsList, true, options?.signal);
  }

  notify<Method extends keyof Sends["notifications"] & string>(
    method: Method,
    ...[params]: ParamsArgument<Sends["notifications"][Method]>
  ): void {
    if (this.#closed) return;
    try {
      this.#options.send({ jsonrpc: "2.0", method, params: params ?? {} }, []);
    } catch (error) {
      this.#options.onError(error);
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const { reject } of this.#pending.values()) reject(new PeerError("the peer closed"));
    this.#pending.clear();
  }

  #send(
    method: string,
    paramsList: readonly unknown[],
    framed: boolean,
    signal?: AbortSignal,
  ): Promise<unknown>[] {
    if (this.#closed) {
      return paramsList.map(() => Promise.reject(new PeerError(`${method} on a closed peer`)));
    }
    if (signal?.aborted) {
      return paramsList.map(() =>
        Promise.reject(new PeerError(`${method} aborted`, { cause: signal.reason })),
      );
    }
    const messages = paramsList.map((params) => ({
      jsonrpc: "2.0",
      id: `kit-ep-${++this.#sent}`,
      method,
      params,
    }));
    const answers = messages.map(({ id }) => {
      const answer = new Promise<unknown>((resolve, reject: (error: PeerError) => void) => {
        this.#pending.set(id, { resolve, reject });
      });
      if (!signal) return answer;
      const abort = () => {
        this.#pending.get(id)?.reject(new PeerError(`${method} aborted`, { cause: signal.reason }));
        this.#pending.delete(id);
      };
      signal.addEventListener("abort", abort, { once: true });
      return answer.finally(() => signal.removeEventListener("abort", abort));
    });
    try {
      this.#options.send(framed ? messages : messages[0], []);
    } catch (error) {
      for (const { id } of messages) {
        this.#pending.get(id)?.reject(new PeerError(String(error)));
        this.#pending.delete(id);
      }
    }
    return answers;
  }

  // A lone message that isn't JSON-RPC is another sender's on the same window.
  #take(member: unknown, framed: boolean): Reply | Promise<Reply> | undefined {
    if (!isRecord(member) || member.jsonrpc !== "2.0") {
      return framed ? invalidRequest(null) : undefined;
    }
    const { id, method, params } = member;
    if (method === undefined) {
      this.#settle(member);
      return undefined;
    }
    if (id !== undefined && !isId(id)) return invalidRequest(null);
    if (typeof method !== "string" || !(params === undefined || isStructured(params))) {
      return invalidRequest(id ?? null);
    }
    if (id === undefined) {
      this.#notified(method, params);
      return undefined;
    }
    return this.#answer(id, method, params);
  }

  #notified(method: string, params: unknown): void {
    try {
      this.#notifications.get(method)?.(params);
    } catch (error) {
      this.#options.onError(error);
    }
  }

  #settle({ id, result, error }: Record<string, unknown>): void {
    const pending = typeof id === "string" ? this.#pending.get(id) : undefined;
    if (!pending || typeof id !== "string") return;
    if (error === undefined && result !== undefined) {
      this.#pending.delete(id);
      pending.resolve(result);
    } else if (result === undefined && isErrorObject(error)) {
      this.#pending.delete(id);
      pending.reject(new PeerError(error.message));
    }
  }

  #answer(id: Id, method: string, params: unknown): Reply | Promise<Reply> {
    const handler = this.#requests.get(method);
    if (!handler) return failed(id, METHOD_NOT_FOUND_CODE, `Method not found: ${method}`);
    const fail = (error: unknown): Reply => {
      if (error instanceof InvalidParams) return failed(id, INVALID_PARAMS_CODE, "Invalid params");
      this.#options.onError(error);
      return failed(id, INTERNAL_ERROR_CODE, "Internal error");
    };
    try {
      const result = handler(params);
      // A promise from another realm, such as a frame's, isn't an instance of this one's Promise.
      return isPromiseLike(result)
        ? Promise.resolve(result).then((value) => ({ jsonrpc: "2.0", id, result: value }), fail)
        : { jsonrpc: "2.0", id, result };
    } catch (error) {
      return fail(error);
    }
  }
}

/** The host's end of the channel: it receives what the host contract lists, and sends the element's. */
export type HostPeer = Peer<HostContract, ElementContract>;

/** The element's end of the channel: the other end of a `HostPeer`. */
export type ElementPeer = Peer<ElementContract, HostContract>;

// The two places a result carries a MessagePort, which moves with the reply.
function portsIn(result: unknown): MessagePort[] {
  const { window, upgrade }: Json = isRecord(result) ? result : {};
  return [window, upgrade].flatMap((part) =>
    isRecord(part) && isPort(part.port) ? [part.port] : [],
  );
}

function isPort(value: unknown): value is MessagePort {
  return (
    isRecord(value) && typeof value.postMessage === "function" && typeof value.start === "function"
  );
}

function failed(id: Id, code: number, message: string): Reply {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function invalidRequest(id: Id): Reply {
  return failed(id, INVALID_REQUEST_CODE, "Invalid Request");
}

function isId(value: unknown): value is Id {
  return typeof value === "string" || typeof value === "number" || value === null;
}

function isStructured(value: unknown): boolean {
  return isRecord(value) || Array.isArray(value);
}

function isErrorObject(
  value: unknown,
): value is { readonly code: number; readonly message: string } {
  return isRecord(value) && Number.isInteger(value.code) && typeof value.message === "string";
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}
