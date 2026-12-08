#if !COCOAPODS
    import CheckoutKitTelemetry
    import EmbeddedCheckoutProtocol
#endif
import Foundation

/// Stable, consumer-facing reason for a terminal checkout presentation failure.
public enum CheckoutErrorCode: String, Codable, CaseIterable, Sendable {
    /// The storefront requires a password and cannot be used by Checkout Kit.
    case storefrontPasswordRequired = "storefront_password_required"

    /// Checkout requires a customer account that is not available to the current session.
    case customerAccountRequired = "customer_account_required"

    /// The cart or checkout session is no longer available. Create a new cart before retrying.
    case cartExpired = "cart_expired"

    /// The cart has already completed checkout.
    case cartCompleted = "cart_completed"

    /// The cart is invalid or cannot be used to continue checkout.
    case invalidCart = "invalid_cart"

    /// Checkout returned an HTTP error response. See ``CheckoutError/httpStatusCode``.
    case httpError = "http_error"

    /// Checkout navigation failed before an HTTP response was available.
    case networkError = "network_error"

    /// The WebKit content process was terminated.
    case webContentProcessTerminated = "web_content_process_terminated"

    /// An internal Checkout Kit error occurred, for example when a protocol message could not be decoded.
    case sdkError = "sdk_error"

    /// An unexpected error occurred.
    case unknown
}

/// A terminal checkout presentation failure delivered through ``CheckoutDelegate/checkoutDidFail(_:)``
/// or ``ShopifyCheckout/onFail(_:)``.
///
/// Use ``code`` for application behavior. Use ``message`` and ``underlyingError`` only for debugging
/// and logging. ``httpStatusCode`` is present only when an HTTP response caused failure. Your app owns
/// recovery actions such as retrying, recreating a cart, authenticating a buyer, and reopening checkout.
public struct CheckoutError: LocalizedError {
    /// Stable code for this failure.
    public let code: CheckoutErrorCode

    /// Diagnostic description. Do not use it as a stable recovery or analytics key.
    public let message: String

    /// HTTP status for an HTTP-response failure, otherwise `nil`.
    public let httpStatusCode: Int?

    /// Native diagnostic cause, when one is available. This value is not guaranteed to be Sendable.
    public let underlyingError: (any Error)?

    /// Creates a terminal checkout presentation failure.
    public init(
        code: CheckoutErrorCode,
        message: String,
        httpStatusCode: Int? = nil,
        underlyingError: (any Error)? = nil
    ) {
        self.code = code
        self.message = message
        self.httpStatusCode = httpStatusCode
        self.underlyingError = underlyingError
    }

    public var errorDescription: String? {
        message
    }

    /// Creates an SDK failure using an underlying native error as diagnostic context.
    internal static func sdkError(underlying: any Error) -> Self {
        Self(code: .sdkError, message: underlying.localizedDescription, underlyingError: underlying)
    }
}

extension CheckoutError {
    internal static func http(statusCode: Int, message: String) -> CheckoutError {
        CheckoutError(
            code: statusCode == 410 ? .cartExpired : .httpError,
            message: message,
            httpStatusCode: statusCode
        )
    }

    internal static func network(message: String, underlyingError: (any Error)? = nil) -> CheckoutError {
        CheckoutError(code: .networkError, message: message, underlyingError: underlyingError)
    }

    internal static func webContentProcessTerminated(
        message: String,
        underlyingError: (any Error)? = nil
    ) -> CheckoutError {
        CheckoutError(code: .webContentProcessTerminated, message: message, underlyingError: underlyingError)
    }

    internal static func sdk(message: String, underlyingError: (any Error)? = nil) -> CheckoutError {
        CheckoutError(code: .sdkError, message: message, underlyingError: underlyingError)
    }

    internal static func unknown(message: String, underlyingError: (any Error)? = nil) -> CheckoutError {
        CheckoutError(code: .unknown, message: message, underlyingError: underlyingError)
    }

    internal static func terminalProtocol(error: EmbeddedCheckoutProtocol.ErrorResponse) -> (CheckoutError, TelemetryErrorReason) {
        let representative = error.messages.first {
            $0.type == .error && $0.severity == .unrecoverable
        }

        let metricMessage = representative ?? error.messages.first { $0.type == .error }
        let (code, telemetryReason): (CheckoutErrorCode, TelemetryErrorReason) = switch metricMessage?.code?.lowercased() {
        case "storefront_password_required": (.storefrontPasswordRequired, .storefrontPasswordRequired)
        case "customer_account_required": (.customerAccountRequired, .customerAccountRequired)
        case "cart_expired": (.cartExpired, .cartExpired)
        case "cart_completed": (.cartCompleted, .cartCompleted)
        case "invalid_cart": (.invalidCart, .invalidCart)
        case "unrecoverable_failure": (.unknown, .unrecoverableFailure)
        default: (.unknown, .unknown)
        }
        let failure = CheckoutError(
            code: representative == nil ? .unknown : code,
            message: representative?.content ?? "Embedded checkout reported a terminal error."
        )
        return (failure, telemetryReason)
    }
}
