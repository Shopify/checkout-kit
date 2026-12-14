@testable import CheckoutKitSwiftDemo
import XCTest

@MainActor
class CheckoutPresentCallMarkerTests: XCTestCase {
    func testMarkerTextsMatchTheMaestroFlowAssertions() {
        XCTAssertEqual(CheckoutPresentCallMarker.testId(presentCalls: 0), "checkout-present-calls-0")
        XCTAssertEqual(CheckoutPresentCallMarker.testId(presentCalls: 2), "checkout-present-calls-2")
    }

    func testTheLogCountsEachPresentCall() {
        let log = CheckoutPresentCallLog()

        XCTAssertEqual(log.presentCalls, 0)

        log.record()
        log.record()

        XCTAssertEqual(log.presentCalls, 2)
    }

    func testTheMarkerViewFollowsTheCount() {
        let log = CheckoutPresentCallLog()
        let view = CheckoutPresentCallMarkerView(log: log)

        XCTAssertEqual(view.accessibilityIdentifier, "checkout-present-calls-0")

        log.record()

        XCTAssertEqual(view.accessibilityIdentifier, "checkout-present-calls-1")
    }
}
