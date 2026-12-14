@testable import CheckoutKitSwiftDemo
import XCTest

@MainActor
class CheckoutDismissalMarkerTests: XCTestCase {
    func testMarkerTextsMatchTheMaestroFlowAssertions() {
        XCTAssertEqual(CheckoutDismissalMarker.testId(dismissals: 0), "checkout-dismissed-0")
        XCTAssertEqual(CheckoutDismissalMarker.testId(dismissals: 2), "checkout-dismissed-2")
    }

    func testTheLogCountsEachDismissal() {
        let log = CheckoutDismissalLog()

        XCTAssertEqual(log.dismissals, 0)

        log.recordDismissal()
        log.recordDismissal()

        XCTAssertEqual(log.dismissals, 2)
    }

    func testTheMarkerViewFollowsTheCount() {
        let log = CheckoutDismissalLog()
        let view = CheckoutDismissalMarkerView(log: log)

        XCTAssertEqual(view.accessibilityIdentifier, "checkout-dismissed-0")

        log.recordDismissal()

        XCTAssertEqual(view.accessibilityIdentifier, "checkout-dismissed-1")
    }
}
