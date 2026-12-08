import {
  EmbeddedCheckoutProtocol,
  INTERNAL_ERROR_CODE,
  INTERNAL_ERROR_MESSAGE,
  type WindowOpenRequest,
  type WindowOpenResult,
} from "@shopify/embedded-checkout-protocol";

import type { TelemetryErrorReason } from "@shopify/checkout-kit-core/checkout/telemetry";
import type { Logger } from "@shopify/checkout-kit-core/checkout/logger";
import { embeddedProtocol, type EmbeddedProtocolModule } from "@shopify/checkout-kit-embedded-host";
import { isEmbeddedProtocolFrame } from "@shopify/embedded-protocol/launch";
import {
  isMalformedUniversalCheckoutProtocolEnvelope,
  parseUniversalCheckoutProtocolBatch,
  UNIVERSAL_CHECKOUT_PROTOCOL_VERSION,
  type JSONRPCResponse,
  type UniversalCheckoutProtocolBatch,
  type UniversalCheckoutRequest,
} from "./protocol";
import { UniversalCheckoutReducer } from "./reducer";
import type {
  UniversalCheckoutErrorEventDetail,
  UniversalCheckoutResourceEventDetail,
} from "./universal.types";

export class ShopifyUniversalCheckoutStartEvent extends CustomEvent<UniversalCheckoutResourceEventDetail> {
  declare type: "start";

  constructor(detail: UniversalCheckoutResourceEventDetail) {
    super("start", { detail, bubbles: false });
  }
}

export class ShopifyUniversalCheckoutUpdateEvent extends CustomEvent<UniversalCheckoutResourceEventDetail> {
  declare type: "update";

  constructor(detail: UniversalCheckoutResourceEventDetail) {
    super("update", { detail, bubbles: false });
  }
}

export class ShopifyUniversalCheckoutCompleteEvent extends CustomEvent<UniversalCheckoutResourceEventDetail> {
  declare type: "complete";

  constructor(detail: UniversalCheckoutResourceEventDetail) {
    super("complete", { detail, bubbles: false });
  }
}

export class ShopifyUniversalCheckoutErrorEvent extends CustomEvent<UniversalCheckoutErrorEventDetail> {
  declare type: "error";

  constructor(detail: UniversalCheckoutErrorEventDetail) {
    // Checkout failures belong to the element, not global runtime error handlers.
    super("error", { detail, bubbles: false });
  }
}

interface UniversalCheckoutSessionOptions {
  readonly target: EventTarget;
  readonly logger: Logger;
  readonly openWindow: (request: WindowOpenRequest) => WindowOpenResult;
  /** Must bind both this session and its exact presentation generation. */
  readonly isActive: () => boolean;
  readonly recordDecodeError: (method: string, failureType: "envelope" | "params") => void;
  readonly recordTerminalError: (reason: TelemetryErrorReason) => void;
  readonly recordStart: () => void;
  readonly recordNavigationFailure: () => void;
  readonly sessionId: string;
  readonly close: () => void;
}

/** One Universal Checkout presentation and its independent protocol state. */
export class UniversalCheckoutSession {
  readonly #reducer = new UniversalCheckoutReducer();
  readonly #options: UniversalCheckoutSessionOptions;
  // The first protocol the page speaks is the session's; the other family's frames are dropped.
  #protocol?: "ecp" | "ep";
  #host?: ReturnType<EmbeddedProtocolModule["createHost"]>;

  constructor(options: UniversalCheckoutSessionOptions) {
    this.#options = options;
  }

  /** Called only after the element has validated the active source and origin. */
  handleMessage(event: MessageEvent): void {
    if (!this.#options.isActive()) return;
    if (this.#protocol !== "ecp" && (this.#host || isEmbeddedProtocolFrame(event.data))) {
      this.#handleEmbeddedProtocol(event);
      return;
    }
    const batch = parseUniversalCheckoutProtocolBatch(event.data);
    if (!batch) {
      if (isMalformedUniversalCheckoutProtocolEnvelope(event.data)) {
        this.#options.logger.error("dropped malformed Universal Checkout protocol batch");
        this.#options.recordDecodeError("unknown", "envelope");
      }
      return;
    }
    if (batch.requests.length + batch.notifications.length > 0) this.#protocol = "ecp";

    const { logger, isActive } = this.#options;
    this.#reportInvalidEntries(batch);

    const responses: JSONRPCResponse[] = [];
    for (const request of batch.requests) {
      if (!isActive()) return;
      responses.push(this.#responseFor(request));
    }
    if (responses.length > 0 && event.source && isActive()) {
      try {
        // Both values were checked against the active presentation by the
        // element. Do not retarget a response to a newly opened presentation.
        (event.source as WindowProxy).postMessage(responses, event.origin);
      } catch {
        logger.error("failed to send a Universal Checkout protocol response");
      }
    }

    this.#apply(batch);
  }

  close(): void {
    this.#host?.close();
  }

  #handleEmbeddedProtocol(event: MessageEvent): void {
    const module = embeddedProtocol.loaded;
    if (!module) return;
    this.#protocol = "ep";
    // EP announces no shop count, so a shop can still arrive after every known one has resolved.
    this.#reducer.expectShops(Number.POSITIVE_INFINITY);
    this.#host ??= module.createHost({
      sessionId: this.#options.sessionId,
      onNotifications: (members) => {
        const batch = parseUniversalCheckoutProtocolBatch(members);
        if (!batch) return [...members.keys()];
        this.#reportInvalidEntries(batch, "unknown");
        this.#apply(batch);
        return batch.invalidEntries.map(({ index }) => index);
      },
      onTeardown: () => {
        if (this.#options.isActive()) this.#options.close();
      },
      onError: (error) => this.#options.logger.error("an Embedded Protocol message failed", error),
    });
    this.#host.receive({
      data: event.data,
      source: event.source as Window | null,
      origin: event.origin,
    });
  }

  #reportInvalidEntries(batch: UniversalCheckoutProtocolBatch, method?: string): void {
    const { logger, recordDecodeError } = this.#options;
    for (const entry of batch.invalidEntries) {
      const revision = entry.revision === undefined ? "" : ` at revision ${entry.revision}`;
      logger.error(
        `dropped ${entry.method} member ${entry.index}${revision}: ${entry.field} ${entry.reason}`,
      );
      recordDecodeError(method ?? entry.method, "params");
    }
  }

  #apply(batch: UniversalCheckoutProtocolBatch): void {
    const { target, isActive, recordTerminalError, recordStart, recordNavigationFailure } =
      this.#options;
    if (!isActive()) return;
    const readyCount = batch.requests.filter(({ kind }) => kind === "ready").length;
    if (readyCount > 0) this.#reducer.expectShops(readyCount);
    // The entire accepted batch is reduced before the first listener runs.
    const { events, acceptedTerminalReasons } = this.#reducer.reduce(batch.notifications);
    for (const reason of acceptedTerminalReasons) recordTerminalError(reason);

    // End the initial navigation at the first accepted start or session-wide
    // failure, before a host listener can close or replace this presentation.
    const navigationOutcome = events.find(
      (lifecycle) =>
        lifecycle.type === "start" ||
        (lifecycle.type === "error" &&
          lifecycle.detail.some(({ context }) => context?.shopId === undefined)),
    );
    if (navigationOutcome?.type === "start") recordStart();
    else if (navigationOutcome?.type === "error") recordNavigationFailure();

    for (const { type, detail } of events) {
      if (!isActive()) break;
      switch (type) {
        case "start":
          target.dispatchEvent(new ShopifyUniversalCheckoutStartEvent(detail));
          break;
        case "update":
          target.dispatchEvent(new ShopifyUniversalCheckoutUpdateEvent(detail));
          break;
        case "complete":
          target.dispatchEvent(new ShopifyUniversalCheckoutCompleteEvent(detail));
          break;
        case "error":
          target.dispatchEvent(new ShopifyUniversalCheckoutErrorEvent(detail));
          break;
      }
    }
  }

  #responseFor(request: UniversalCheckoutRequest): JSONRPCResponse {
    switch (request.kind) {
      case "reject":
        return request.response;
      case "ready":
        return {
          jsonrpc: "2.0",
          id: request.id,
          result: EmbeddedCheckoutProtocol.Event.ready.encode({
            ucp: { version: UNIVERSAL_CHECKOUT_PROTOCOL_VERSION, status: "success" },
          }),
        };
      case "windowOpen":
        try {
          return {
            jsonrpc: "2.0",
            id: request.id,
            result: EmbeddedCheckoutProtocol.Event.windowOpen.encode(
              this.#options.openWindow(request.request),
            ),
          };
        } catch {
          this.#options.logger.error("failed to handle a delegated window request");
          return {
            jsonrpc: "2.0",
            id: request.id,
            error: { code: INTERNAL_ERROR_CODE, message: INTERNAL_ERROR_MESSAGE },
          };
        }
    }
  }
}
