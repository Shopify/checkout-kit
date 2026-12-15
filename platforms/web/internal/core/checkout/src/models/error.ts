import type { TelemetryErrorReason } from "@shopify/checkout-kit-telemetry";
import type { ErrorResponse } from "@shopify/embedded-checkout-protocol";

/** Stable checkout error reasons applications can use to choose recovery. */
export type CheckoutErrorCode =
  | "unsupported_browser"
  | "sdk_error"
  | "storefront_password_required"
  | "customer_account_required"
  | "cart_expired"
  | "cart_completed"
  | "invalid_cart"
  | "embedded_checkout_unavailable"
  | "unknown";

/** A checkout error with a stable reason and a diagnostic description. */
export interface CheckoutError {
  code: CheckoutErrorCode;
  /** Diagnostic text; use `code` for application behavior. */
  message: string;
}

/**
 * The error codes shared by the checkout elements. `sdk_error` reports a local
 * Checkout Kit failure; unrecognized protocol codes become `unknown`.
 */
export type CheckoutFailureCode = CheckoutErrorCode;

/** A failure a multi-checkout element reports, with a stable code and diagnostic text. */
export interface CheckoutFailure {
  readonly code: CheckoutFailureCode;
  /** Diagnostic text; use `code` for application behavior. */
  readonly message: string;
}

/** Why the browser kept a checkout window from opening. */
export type CheckoutBlockedCode = "popup_blocked";

/** The `blocked` event's detail: the browser kept the checkout window from opening. */
export interface CheckoutBlockedDetail {
  readonly code: CheckoutBlockedCode;
}

// Browser capability and SDK errors originate locally, never from a checkout message.
type ProtocolCheckoutErrorCode = Exclude<CheckoutErrorCode, "unsupported_browser" | "sdk_error">;

interface ErrorMessage {
  type: "error";
  severity?: unknown;
  code?: unknown;
  content?: unknown;
}

const UNKNOWN_ERROR_MESSAGE = "Embedded checkout reported an error.";

/** Maps a protocol error without exposing its envelope or arbitrary codes. */
export function toCheckoutError(
  protocolError: ErrorResponse,
): CheckoutError & { code: ProtocolCheckoutErrorCode } {
  return classifyTerminalError(protocolError).error;
}

/** Select one message for both the public checkout failure and its bounded telemetry reason. */
export function classifyTerminalError(protocolError: ErrorResponse): {
  error: CheckoutError & { code: ProtocolCheckoutErrorCode };
  reason: TelemetryErrorReason;
} {
  // The protocol decoder preserves message contents, including malformed ones.
  const messages: unknown[] = Array.isArray(protocolError.messages) ? protocolError.messages : [];
  const errors = messages.filter(isErrorMessage);
  const representative =
    errors.find((message) => message.severity === "unrecoverable") ?? errors[0];
  const content = representative?.content;

  const reason = terminalErrorReason(representative?.code);
  return {
    error: {
      code: checkoutErrorCode(reason),
      message:
        typeof content === "string" && content.trim() !== "" ? content : UNKNOWN_ERROR_MESSAGE,
    },
    reason,
  };
}

function checkoutErrorCode(reason: TelemetryErrorReason): ProtocolCheckoutErrorCode {
  switch (reason) {
    case "killswitch_enabled":
      return "embedded_checkout_unavailable";
    case "unrecoverable_failure":
      return "unknown";
    default:
      return reason;
  }
}

function isErrorMessage(value: unknown): value is ErrorMessage {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    "type" in value &&
    value.type === "error"
  );
}

function terminalErrorReason(value: unknown): TelemetryErrorReason {
  if (typeof value !== "string") return "unknown";

  // Protocol messages can also contain arbitrary integration-specific codes.
  const code = value.toLowerCase();
  switch (code) {
    case "storefront_password_required":
    case "customer_account_required":
    case "cart_expired":
    case "cart_completed":
    case "unrecoverable_failure":
    case "invalid_cart":
    case "killswitch_enabled":
      return code;
    default:
      return "unknown";
  }
}
