@testable import ShopifyCheckoutKit
import XCTest

@MainActor
final class ComposedCheckoutCommunicationClientTests: XCTestCase {
    func testRunIfUnhandledReturnsMerchantResponseAndSkipsDefault() async {
        let merchant = RecordingClient(response: Self.merchantResponse)
        let defaultClient = RecordingClient(response: Self.defaultResponse)
        let client = ComposedCheckoutCommunicationClient(
            merchant: merchant,
            defaults: [
                "ec.window.open_request": DefaultClientBinding(
                    client: defaultClient,
                    policy: .runIfUnhandled
                )
            ]
        )

        let response = await client.process(Self.windowOpenRequest)
        let merchantMessages = await merchant.messages
        let defaultMessages = await defaultClient.messages

        XCTAssertEqual(response, Self.merchantResponse)
        XCTAssertEqual(merchantMessages, [Self.windowOpenRequest])
        XCTAssertEqual(defaultMessages, [])
    }

    func testRunIfUnhandledReturnsDefaultResponseWhenMerchantHasNoResponse() async {
        let merchant = RecordingClient(response: nil)
        let defaultClient = RecordingClient(response: Self.defaultResponse)
        let client = ComposedCheckoutCommunicationClient(
            merchant: merchant,
            defaults: [
                "ec.window.open_request": DefaultClientBinding(
                    client: defaultClient,
                    policy: .runIfUnhandled
                )
            ]
        )

        let response = await client.process(Self.windowOpenRequest)
        let merchantMessages = await merchant.messages
        let defaultMessages = await defaultClient.messages

        XCTAssertEqual(response, Self.defaultResponse)
        XCTAssertEqual(merchantMessages, [Self.windowOpenRequest])
        XCTAssertEqual(defaultMessages, [Self.windowOpenRequest])
    }

    func testAlwaysRunAfterMerchantRunsDefaultAndKeepsMerchantResponse() async {
        let merchant = RecordingClient(response: Self.merchantResponse)
        let defaultClient = RecordingClient(response: Self.defaultResponse)
        let client = ComposedCheckoutCommunicationClient(
            merchant: merchant,
            defaults: [
                "ec.error": DefaultClientBinding(
                    client: defaultClient,
                    policy: .alwaysRunAfterMerchant
                )
            ]
        )

        let response = await client.process(Self.errorNotification)
        let merchantMessages = await merchant.messages
        let defaultMessages = await defaultClient.messages

        XCTAssertEqual(response, Self.merchantResponse)
        XCTAssertEqual(merchantMessages, [Self.errorNotification])
        XCTAssertEqual(defaultMessages, [Self.errorNotification])
    }

    func testAlwaysRunAfterMerchantReturnsDefaultResponseWhenMerchantHasNoResponse() async {
        let merchant = RecordingClient(response: nil)
        let defaultClient = RecordingClient(response: Self.defaultResponse)
        let client = ComposedCheckoutCommunicationClient(
            merchant: merchant,
            defaults: [
                "ec.error": DefaultClientBinding(
                    client: defaultClient,
                    policy: .alwaysRunAfterMerchant
                )
            ]
        )

        let response = await client.process(Self.errorNotification)
        let merchantMessages = await merchant.messages
        let defaultMessages = await defaultClient.messages

        XCTAssertEqual(response, Self.defaultResponse)
        XCTAssertEqual(merchantMessages, [Self.errorNotification])
        XCTAssertEqual(defaultMessages, [Self.errorNotification])
    }

    func testKitOwnedAnswersWithoutConsultingMerchant() async {
        let merchant = RecordingClient(response: Self.merchantResponse)
        let defaultClient = RecordingClient(response: Self.defaultResponse)
        let client = ComposedCheckoutCommunicationClient(
            merchant: merchant,
            defaults: [
                "ec.ready": DefaultClientBinding(
                    client: defaultClient,
                    policy: .kitOwned
                )
            ]
        )

        let response = await client.process(Self.readyRequest)
        let merchantMessages = await merchant.messages
        let defaultMessages = await defaultClient.messages

        XCTAssertEqual(response, Self.defaultResponse)
        XCTAssertEqual(merchantMessages, [], "kit-owned methods must never reach the merchant client")
        XCTAssertEqual(defaultMessages, [Self.readyRequest])
    }

    func testDefaultBindingOnlyRunsForMatchingMethod() async {
        let defaultClient = RecordingClient(response: Self.defaultResponse)
        let client = ComposedCheckoutCommunicationClient(
            merchant: nil,
            defaults: [
                "ec.window.open_request": DefaultClientBinding(
                    client: defaultClient,
                    policy: .runIfUnhandled
                )
            ]
        )

        let response = await client.process(Self.errorNotification)
        let defaultMessages = await defaultClient.messages

        XCTAssertNil(response)
        XCTAssertEqual(defaultMessages, [])
    }

    func test_receive_withBackToBackNotifications_runsThemInReceivedOrder() async {
        // Each notification waits less than the one before it, so they end in reverse order without the queue.
        let merchant = DelayedRecordingClient(delayMillisecondsByMethod: [
            "ec.start": 150,
            "ec.line_items.change": 100,
            "ec.totals.change": 50
        ])
        let client = ComposedCheckoutCommunicationClient(merchant: merchant, defaults: [:])
        let processed = expectation(description: "every notification ran")
        processed.expectedFulfillmentCount = 3

        for notification in [Self.startNotification, Self.lineItemsNotification, Self.totalsNotification] {
            client.receive(notification, onResponse: { _ in }, onProcessed: { processed.fulfill() })
        }

        await fulfillment(of: [processed], timeout: 5.0)
        let merchantMessages = await merchant.messages
        XCTAssertEqual(merchantMessages, [Self.startNotification, Self.lineItemsNotification, Self.totalsNotification])
    }

    func test_receive_withRequestAfterSlowNotification_answersRequestWithoutWaiting() async {
        let merchant = DelayedRecordingClient(delayMillisecondsByMethod: ["ec.line_items.change": 300])
        let client = ComposedCheckoutCommunicationClient(merchant: merchant, defaults: [:])
        let processed = expectation(description: "the notification and the request ran")
        processed.expectedFulfillmentCount = 2

        client.receive(Self.lineItemsNotification, onResponse: { _ in }, onProcessed: { processed.fulfill() })
        client.receive(Self.windowOpenRequest, onResponse: { _ in }, onProcessed: { processed.fulfill() })

        await fulfillment(of: [processed], timeout: 5.0)
        let merchantMessages = await merchant.messages
        XCTAssertEqual(merchantMessages, [Self.windowOpenRequest, Self.lineItemsNotification])
    }

    func test_receive_withMerchantChangedWhileNotificationsWait_runsThemOnlyWithKitDefaults() async {
        let closedMerchant = DelayedRecordingClient()
        let reopenedMerchant = DelayedRecordingClient()
        let defaultClient = RecordingClient(response: nil)
        let client = ComposedCheckoutCommunicationClient(
            merchant: closedMerchant,
            defaults: [
                "ec.complete": DefaultClientBinding(
                    client: defaultClient,
                    policy: .alwaysRunAfterMerchant
                )
            ]
        )
        let processed = expectation(description: "every notification ran")
        processed.expectedFulfillmentCount = 3

        client.receive(Self.lineItemsNotification, onResponse: { _ in }, onProcessed: { processed.fulfill() })
        client.receive(Self.completeNotification, onResponse: { _ in }, onProcessed: { processed.fulfill() })
        client.merchant = reopenedMerchant
        client.receive(Self.totalsNotification, onResponse: { _ in }, onProcessed: { processed.fulfill() })

        await fulfillment(of: [processed], timeout: 5.0)
        let closedMerchantMessages = await closedMerchant.messages
        let reopenedMerchantMessages = await reopenedMerchant.messages
        let defaultMessages = await defaultClient.messages
        XCTAssertEqual(closedMerchantMessages, [])
        XCTAssertEqual(reopenedMerchantMessages, [Self.totalsNotification])
        XCTAssertEqual(defaultMessages, [Self.completeNotification])
    }

    private static let merchantResponse = #"{"jsonrpc":"2.0","id":"merchant","result":{}}"#
    private static let defaultResponse = #"{"jsonrpc":"2.0","id":"default","result":{}}"#
    private static let windowOpenRequest =
        #"{"jsonrpc":"2.0","method":"ec.window.open_request","id":"1","params":{"url":"https://example.com"}}"#
    private static let readyRequest =
        #"{"jsonrpc":"2.0","method":"ec.ready","id":"1","params":{"delegate":[]}}"#
    private static let errorNotification =
        #"{"jsonrpc":"2.0","method":"ec.error","params":{"error":{"messages":[]}}}"#
    private static let startNotification = #"{"jsonrpc":"2.0","method":"ec.start","params":{}}"#
    private static let lineItemsNotification = #"{"jsonrpc":"2.0","method":"ec.line_items.change","params":{}}"#
    private static let totalsNotification = #"{"jsonrpc":"2.0","method":"ec.totals.change","params":{}}"#
    private static let completeNotification = #"{"jsonrpc":"2.0","method":"ec.complete","params":{}}"#
}

private actor RecordingClient: CheckoutCommunicationProtocol {
    let response: String?
    private var receivedMessages: [String] = []

    init(response: String?) {
        self.response = response
    }

    var messages: [String] {
        receivedMessages
    }

    func process(_ message: String) async -> String? {
        receivedMessages.append(message)
        return response
    }
}

/// Records each message when it ends. Each message first waits the delay set for its method.
private actor DelayedRecordingClient: CheckoutCommunicationProtocol {
    private let delayMillisecondsByMethod: [String: UInt64]
    private var endedMessages: [String] = []

    init(delayMillisecondsByMethod: [String: UInt64] = [:]) {
        self.delayMillisecondsByMethod = delayMillisecondsByMethod
    }

    var messages: [String] {
        endedMessages
    }

    func process(_ message: String) async -> String? {
        let method = try? JSONDecoder().decode(MethodEnvelope.self, from: Data(message.utf8)).method
        let delayMilliseconds = method.flatMap { delayMillisecondsByMethod[$0] } ?? 0
        try? await Task.sleep(nanoseconds: delayMilliseconds * 1_000_000)
        endedMessages.append(message)
        return nil
    }

    private struct MethodEnvelope: Decodable {
        let method: String
    }
}
