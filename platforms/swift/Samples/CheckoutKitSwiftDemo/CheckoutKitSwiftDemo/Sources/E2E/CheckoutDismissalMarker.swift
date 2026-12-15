import Combine
import UIKit

/// Maps how many times the kit reported a dismissal to an identifier.
///
/// A count, rather than a flag, lets a flow tell one dismissal callback apart from two, and the
/// first presentation's dismissal apart from a later one's.
enum CheckoutDismissalMarker {
    static func testId(dismissals: Int) -> String {
        "\(AccessibilityIdentifiers.checkoutDismissedPrefix)\(dismissals)"
    }
}

/// Counts the dismissals the kit reports for the checkouts the control link presents.
/// ``CheckoutEventRecorder``, the delegate of those checkouts, passes each dismissal to it.
@MainActor
final class CheckoutDismissalLog: ObservableObject {
    static let shared = CheckoutDismissalLog()

    @Published private(set) var dismissals = 0

    func recordDismissal() {
        dismissals += 1
    }
}

/// Publishes the dismissal count on every screen, so a flow can read it after checkout closes.
///
/// The sample adds it to its window, above every tab. Like the preload markers, it reaches
/// accessibility tooling only when the E2E launch turns preload observability on.
final class CheckoutDismissalMarkerView: UIView {
    private var subscription: AnyCancellable?

    init(log: CheckoutDismissalLog = .shared, userDefaults: UserDefaults = .standard) {
        super.init(frame: CGRect(x: 0, y: 0, width: 1, height: 1))

        isUserInteractionEnabled = false
        isAccessibilityElement = userDefaults.bool(forKey: AppStorageKeys.preloadObservabilityEnabled.rawValue)
        subscription = log.$dismissals.sink { [weak self] dismissals in
            self?.accessibilityIdentifier = CheckoutDismissalMarker.testId(dismissals: dismissals)
        }
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
}
