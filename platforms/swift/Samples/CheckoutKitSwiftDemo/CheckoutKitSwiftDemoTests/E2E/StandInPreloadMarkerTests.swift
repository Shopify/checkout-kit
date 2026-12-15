@testable import CheckoutKitSwiftDemo
import ShopifyCheckoutKit
import XCTest

class StandInPreloadMarkerTests: XCTestCase {
    func testNoHandleReadsNone() {
        XCTAssertEqual(StandInPreloadMarker.testId(for: nil), "preload-status-none")
    }

    func testRequestsMarkerCountsPreloads() {
        XCTAssertEqual(StandInPreloadMarker.testId(requests: 2), "preload-requested-2")
    }

    func testIdleStatesCarryTheirReason() {
        XCTAssertEqual(StandInPreloadMarker.testId(for: .idle()), "preload-status-idle")
        XCTAssertEqual(StandInPreloadMarker.testId(for: .idle(reason: .expired)), "preload-status-idle-expired")
        XCTAssertEqual(StandInPreloadMarker.testId(for: .idle(reason: .invalidated)), "preload-status-idle-invalidated")
    }

    func testLoadingAndReady() {
        XCTAssertEqual(StandInPreloadMarker.testId(for: .loading), "preload-status-loading")
        XCTAssertEqual(StandInPreloadMarker.testId(for: .ready), "preload-status-ready")
    }

    func testFailuresCarryTheirReason() {
        let failures: [(PreloadState.FailureReason, String)] = [
            (.httpError(statusCode: 404), "preload-status-failed-http-404"),
            (.navigationFailed, "preload-status-failed-navigation"),
            (.webContentUnavailable, "preload-status-failed-web-content"),
            (.protocolError, "preload-status-failed-protocol")
        ]

        for (reason, testId) in failures {
            XCTAssertEqual(StandInPreloadMarker.testId(for: .failed(reason: reason, message: "any")), testId)
        }
    }
}
