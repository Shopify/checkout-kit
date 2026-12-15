import Foundation
import ShopifyCheckoutKit

/// Maps a checkout event the app received to an identifier.
///
/// The identifier names the event, one key field from it, and how many times the app received
/// that event with that key, as `checkout-event-<event>:<key>:<count>`. The count lets a flow
/// check that an event the kit passed once reached the app once.
enum CheckoutEventMarker {
    static let prefix = "checkout-event-"

    static func testId(event: String, key: String?, count: Int) -> String {
        let name = [event, key].compactMap { $0 }.joined(separator: ":")
        return "\(prefix)\(name):\(count)"
    }
}

/// Records the checkout events the kit passed to the app, for the E2E tests to read.
///
/// The kit passes the line items, totals, delivery and messages changes to the app as one update
/// callback. The log counts each callback as `update`, and also names it by what changed since the
/// last checkout state it saw.
@MainActor
final class CheckoutEventLog {
    static let shared = CheckoutEventLog()

    /// The identifiers to show, in the order their events first arrived.
    private(set) var markers: [String] = []

    /// Called with the identifiers each time an event arrives.
    var onChange: (([String]) -> Void)?

    private struct Received: Hashable {
        let event: String
        let key: String?
    }

    private var counts: [Received: Int] = [:]
    private var order: [Received] = []
    private var latest: [String: String] = [:]

    func recordStart(_ checkout: ShopifyCheckoutKit.Checkout) {
        latest = Self.facets(of: checkout)
        record(event: "start", key: checkout.id)
    }

    func recordUpdate(_ checkout: ShopifyCheckoutKit.Checkout) {
        // Count the callback itself, so a change that never arrived or arrived twice shows even
        // when the facets that follow it look the same.
        record(event: "update", key: nil)

        let facets = Self.facets(of: checkout)
        for event in Self.facetOrder {
            guard let key = facets[event], latest[event] != key else { continue }
            record(event: event, key: key)
        }
        latest = facets
    }

    func recordCompletion(_ checkout: ShopifyCheckoutKit.Checkout) {
        latest = Self.facets(of: checkout)
        record(event: "complete", key: checkout.order?.id ?? "none")
    }

    func recordFailure(code: String) {
        record(event: "fail", key: code)
    }

    private func record(event: String, key: String?) {
        let received = Received(event: event, key: key)
        if counts[received] == nil {
            order.append(received)
        }
        counts[received, default: 0] += 1

        markers = order.map { received in
            CheckoutEventMarker.testId(event: received.event, key: received.key, count: counts[received] ?? 0)
        }
        onChange?(markers)
    }

    private static let facetOrder = ["line-items", "totals", "delivery", "messages"]

    /// The key field of each part of checkout that an update can change.
    private static func facets(of checkout: ShopifyCheckoutKit.Checkout) -> [String: String] {
        let quantity = checkout.lineItems.reduce(0) { $0 + $1.quantity }
        let total = checkout.totals.first { $0.type == "total" }?.amount
        let destinations = (checkout.fulfillment?.methods ?? []).compactMap(\.selectedDestinationID)
        let messages = (checkout.messages ?? []).compactMap(\.code)

        return [
            "line-items": String(quantity),
            "totals": total.map(String.init) ?? "none",
            "delivery": destinations.isEmpty ? "none" : destinations.joined(separator: "+"),
            "messages": messages.isEmpty ? "none" : messages.joined(separator: "+")
        ]
    }
}

/// Passes the events of a checkout that the E2E controller presents to ``CheckoutEventLog``,
/// and its dismissals to ``CheckoutDismissalLog``.
@MainActor
final class CheckoutEventRecorder: CheckoutDelegate {
    static let shared = CheckoutEventRecorder()

    private let log: CheckoutEventLog
    private let dismissals: CheckoutDismissalLog

    init(log: CheckoutEventLog = .shared, dismissals: CheckoutDismissalLog = .shared) {
        self.log = log
        self.dismissals = dismissals
    }

    func checkoutDidStart(_ event: CheckoutStartEvent) {
        log.recordStart(event.checkout)
    }

    func checkoutDidUpdate(_ event: CheckoutUpdateEvent) {
        log.recordUpdate(event.checkout)
    }

    func checkoutDidComplete(_ event: CheckoutCompleteEvent) {
        log.recordCompletion(event.checkout)
    }

    /// Dismissal ends the presentation and carries no checkout, so the event log leaves it out.
    /// The presenting and closing tests read the dismissal count instead.
    func checkoutDidDismiss() {
        dismissals.recordDismissal()
    }

    func checkoutDidFail(_ event: CheckoutFailureEvent) {
        log.recordFailure(code: event.error.code.rawValue)
    }
}
