import { SPEC_VERSION } from "./generated/version";
import type { ErrorResponse, Message, UcpSuccess } from "./ucp";

/** A JSON object whose members haven't been checked. */
export type Json = { readonly [key: string]: unknown };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A successful answer: UCP metadata, optional messages, and the fields a method adds. */
export type SuccessResult<Fields extends object = object> = {
  readonly ucp: UcpSuccess;
  readonly messages?: readonly Message[];
} & Fields;

export function ok(): SuccessResult;
export function ok<Fields extends object>(fields: Fields): SuccessResult<Fields>;
export function ok(fields: object = {}): SuccessResult {
  return { ucp: { version: SPEC_VERSION, status: "success" }, ...fields };
}

/** A refusal with one error message; `unrecoverable` ends the session. */
export function refuse(
  code: string,
  content: string,
  severity: "recoverable" | "unrecoverable" = "recoverable",
): ErrorResponse {
  return {
    ucp: { version: SPEC_VERSION, status: "error" },
    messages: [{ type: "error", code, content, severity }],
  };
}

/** Whether a peer's answer is a refusal. The answer is the peer's to shape, so only its status is read. */
export function isRefusal(result: unknown): result is ErrorResponse {
  return isRecord(result) && isRecord(result.ucp) && result.ucp.status === "error";
}
