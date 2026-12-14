@testable import CheckoutKitSwiftDemo
import ShopifyCheckoutKit
import XCTest

@MainActor
class CheckoutEventLogTests: XCTestCase {
    func testMarkerMatchesTheMaestroFlowAssertion() {
        XCTAssertEqual(
            CheckoutEventMarker.testId(event: "complete", key: "order_test_1", count: 1),
            "checkout-event-complete:order_test_1:1"
        )
        XCTAssertEqual(CheckoutEventMarker.testId(event: "update", key: nil, count: 2), "checkout-event-update:2")
    }

    func testStartCompleteAndFailureEachShowTheirKeyField() throws {
        let log = CheckoutEventLog()

        try log.recordStart(checkout())
        try log.recordCompletion(checkout(order: #"{"id": "order_test_1", "permalink_url": "https://example.test"}"#))
        log.recordFailure(code: "invalid_cart")

        XCTAssertEqual(log.markers, [
            "checkout-event-start:checkout_test_1:1",
            "checkout-event-complete:order_test_1:1",
            "checkout-event-fail:invalid_cart:1"
        ])
    }

    func testAnUpdateIsNamedByWhatChanged() throws {
        let log = CheckoutEventLog()

        try log.recordStart(checkout())
        try log.recordUpdate(checkout(total: 1500))
        try log.recordUpdate(checkout(total: 1500, fulfillment: Self.fulfillment))
        try log.recordUpdate(checkout(total: 1500, fulfillment: Self.fulfillment, messages: Self.messages))
        try log.recordUpdate(checkout(quantity: 2, total: 1500, fulfillment: Self.fulfillment, messages: Self.messages))

        XCTAssertEqual(log.markers, [
            "checkout-event-start:checkout_test_1:1",
            "checkout-event-update:4",
            "checkout-event-totals:1500:1",
            "checkout-event-delivery:destination_1:1",
            "checkout-event-messages:inventory_updated:1",
            "checkout-event-line-items:2:1"
        ])
    }

    func testAnUpdateThatChangesNothingStillCounts() throws {
        let log = CheckoutEventLog()

        try log.recordStart(checkout())
        try log.recordUpdate(checkout(total: 1500))
        try log.recordUpdate(checkout(total: 1500))

        XCTAssertEqual(log.markers, [
            "checkout-event-start:checkout_test_1:1",
            "checkout-event-update:2",
            "checkout-event-totals:1500:1"
        ])
    }

    func testAnEventReceivedAgainCountsAgain() throws {
        let log = CheckoutEventLog()
        var published: [String] = []
        log.onChange = { published = $0 }

        try log.recordStart(checkout())
        log.recordFailure(code: "invalid_cart")
        try log.recordStart(checkout())
        log.recordFailure(code: "invalid_cart")

        XCTAssertEqual(published, ["checkout-event-start:checkout_test_1:2", "checkout-event-fail:invalid_cart:2"])
    }

    func testRecorderPassesTheKitsCallbacksToTheLog() throws {
        let log = CheckoutEventLog()
        let dismissals = CheckoutDismissalLog()
        let recorder = CheckoutEventRecorder(log: log, dismissals: dismissals)

        try recorder.checkoutDidStart(CheckoutStartEvent(checkout: checkout()))
        try recorder.checkoutDidUpdate(CheckoutUpdateEvent(checkout: checkout(quantity: 2)))
        try recorder.checkoutDidComplete(CheckoutCompleteEvent(checkout: checkout(
            quantity: 2,
            order: #"{"id": "order_test_1", "permalink_url": "https://example.test"}"#
        )))
        recorder.checkoutDidDismiss()

        XCTAssertEqual(log.markers, [
            "checkout-event-start:checkout_test_1:1",
            "checkout-event-update:1",
            "checkout-event-line-items:2:1",
            "checkout-event-complete:order_test_1:1"
        ])
        XCTAssertEqual(dismissals.dismissals, 1)
    }

    private static let fulfillment = """
    {"methods": [{"id": "method_1", "type": "shipping", "line_item_ids": ["li_1"],
      "selected_destination_id": "destination_1"}]}
    """

    private static let messages = """
    [{"type": "warning", "code": "inventory_updated", "content": "Inventory changed."}]
    """

    /// Decodes the stand-in checkout's synthetic checkout, as the kit would pass it to the app.
    private func checkout(
        quantity: Int = 1,
        total: Int = 2000,
        fulfillment: String? = nil,
        messages: String? = nil,
        order: String? = nil
    ) throws -> ShopifyCheckoutKit.Checkout {
        let optional = [
            fulfillment.map { #""fulfillment": \#($0)"# },
            messages.map { #""messages": \#($0)"# },
            order.map { #""order": \#($0)"# }
        ].compactMap { $0 }
        let json = """
        {
          "id": "checkout_test_1",
          "currency": "USD",
          "status": "\(order == nil ? "incomplete" : "completed")",
          "line_items": [{
            "id": "li_1",
            "item": {"id": "variant_1", "title": "Test Product", "price": 2000},
            "quantity": \(quantity),
            "totals": [{"type": "total", "amount": \(quantity * 2000)}]
          }],
          "totals": [{"type": "total", "amount": \(total)}],
          "links": []\(optional.map { ",\n  \($0)" }.joined())
        }
        """
        return try JSONDecoder().decode(ShopifyCheckoutKit.Checkout.self, from: Data(json.utf8))
    }
}
