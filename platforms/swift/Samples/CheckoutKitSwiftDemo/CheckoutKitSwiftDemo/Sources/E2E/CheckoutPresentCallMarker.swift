import Combine
import UIKit

/// Maps how many times the control link called the kit's `present` to an identifier.
///
/// A flow that opens checkout while it is open checks this count, so that a control link the app
/// did not receive cannot pass for one that the kit ignored.
enum CheckoutPresentCallMarker {
    static func testId(presentCalls: Int) -> String {
        "\(AccessibilityIdentifiers.checkoutPresentCallsPrefix)\(presentCalls)"
    }
}

/// Counts the calls that the control link makes to the kit's `present`.
@MainActor
final class CheckoutPresentCallLog: ObservableObject {
    static let shared = CheckoutPresentCallLog()

    @Published private(set) var presentCalls = 0

    func record() {
        presentCalls += 1
    }
}

/// Publishes the present call count on every screen, so a flow can read it after checkout closes.
///
/// The sample adds it to its window, beside the dismissal marker, and like that marker it reaches
/// accessibility tooling only when the E2E launch turns preload observability on.
final class CheckoutPresentCallMarkerView: UIView {
    private var subscription: AnyCancellable?

    init(log: CheckoutPresentCallLog = .shared, userDefaults: UserDefaults = .standard) {
        super.init(frame: CGRect(x: 0, y: 0, width: 1, height: 1))

        isUserInteractionEnabled = false
        isAccessibilityElement = userDefaults.bool(forKey: AppStorageKeys.preloadObservabilityEnabled.rawValue)
        subscription = log.$presentCalls.sink { [weak self] presentCalls in
            self?.accessibilityIdentifier = CheckoutPresentCallMarker.testId(presentCalls: presentCalls)
        }
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
}
