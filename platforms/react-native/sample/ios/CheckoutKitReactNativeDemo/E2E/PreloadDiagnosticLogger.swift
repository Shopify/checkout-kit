import Foundation
import ShopifyCheckoutKit

/// A preload message that Checkout Kit logs, which the sample's preload markers count.
enum PreloadDiagnostic: String {
  /// The kit presented a ready preload from its cache.
  case cacheHit
  /// The kit held a presented checkout's preload state until checkout is dismissed.
  case stateHeld

  /// Must stay in step with the messages of the SDK version that the sample resolves.
  init?(message: String) {
    if message.contains("Presenting preloaded checkout from cache") {
      self = .cacheHit
    } else if message.contains("Holding preload state until checkout is dismissed") {
      self = .stateHeld
    } else {
      return nil
    }
  }
}

/// Passes every message on to the logger it wraps, and reports each preload diagnostic first.
///
/// The kit writes the diagnostics to its configured logger only at log level `debug`, which the
/// sample sets. `@unchecked Sendable` is safe because both properties are constants, and the
/// report closure only sends an event.
final class PreloadDiagnosticLogger: Logger, @unchecked Sendable {
  private let wrapped: Logger
  private let report: (PreloadDiagnostic) -> Void

  private init(wrapping wrapped: Logger, report: @escaping (PreloadDiagnostic) -> Void) {
    self.wrapped = wrapped
    self.report = report
  }

  func log(_ message: String) {
    if let diagnostic = PreloadDiagnostic(message: message) {
      report(diagnostic)
    }
    wrapped.log(message)
  }

  func clearLogs() {
    wrapped.clearLogs()
  }

  /// Wraps the kit's logger, or replaces the report of a logger installed earlier.
  @MainActor
  static func install(report: @escaping (PreloadDiagnostic) -> Void) {
    ShopifyCheckout.configure { configuration in
      let installed = configuration.logger as? PreloadDiagnosticLogger
      configuration.logger = PreloadDiagnosticLogger(
        wrapping: installed?.wrapped ?? configuration.logger,
        report: report
      )
    }
  }
}
