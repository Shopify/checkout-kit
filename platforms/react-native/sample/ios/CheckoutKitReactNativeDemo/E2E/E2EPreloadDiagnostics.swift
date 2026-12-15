import Foundation
import React

/// Sends each preload diagnostic that Checkout Kit logs to the sample's E2E code, which counts it
/// in the preload markers. The React Native API does not report these.
@objc(E2EPreloadDiagnostics)
final class E2EPreloadDiagnostics: RCTEventEmitter {
  /// Must stay in step with `PRELOAD_DIAGNOSTIC_EVENT` in `src/e2e/preloadDiagnostics.ts`.
  static let eventName = "E2EPreloadDiagnostic"

  override func supportedEvents() -> [String]! {
    [Self.eventName]
  }

  /// Installs the logger that reports the diagnostics, then resolves. JavaScript listens before it
  /// calls this. Installing the logger clears any preload, so JavaScript waits for it before it
  /// asks for one.
  @objc func start(_ resolve: @escaping RCTPromiseResolveBlock, reject _: @escaping RCTPromiseRejectBlock) {
    // The kit takes its configuration on the main actor.
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        PreloadDiagnosticLogger.install { [weak self] diagnostic in
          self?.sendEvent(withName: Self.eventName, body: diagnostic.rawValue)
        }
      }
      resolve(nil)
    }
  }
}
