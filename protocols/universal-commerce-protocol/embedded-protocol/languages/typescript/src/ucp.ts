import type { Json } from "./envelope";

// The UCP schemas the contract refers to, as they travel on the wire. The
// protocol carries a checkout as it is, so its fields are decoded where they
// matter, with the UCP models. Keep this file and `UCP_TYPES` in
// scripts/generate_typescript.mjs in step.

/** A UCP checkout. */
export type Checkout = Json;

/** UCP metadata on a successful answer. */
export interface UcpSuccess {
  readonly version: string;
  readonly status: "success";
}

/** UCP metadata on a refusal. */
export interface UcpError {
  readonly version: string;
  readonly status: "error";
}

export interface MessageError {
  readonly type: "error";
  readonly code: string;
  readonly content: string;
  readonly severity:
    | "recoverable"
    | "requires_buyer_input"
    | "requires_buyer_review"
    | "unrecoverable";
  readonly path?: string;
  readonly content_type?: "plain" | "markdown";
}

export interface MessageWarning {
  readonly type: "warning";
  readonly code: string;
  readonly content: string;
  readonly path?: string;
  readonly content_type?: "plain" | "markdown";
  readonly presentation?: string;
  readonly image_url?: string;
  readonly url?: string;
}

export interface MessageInfo {
  readonly type: "info";
  readonly content: string;
  readonly code?: string;
  readonly path?: string;
  readonly content_type?: "plain" | "markdown";
}

export type Message = MessageError | MessageWarning | MessageInfo;

/** What a peer answers when it can't do what a request asked. */
export interface ErrorResponse {
  readonly ucp: UcpError;
  readonly messages: readonly [Message, ...Message[]];
  readonly continue_url?: string;
}
