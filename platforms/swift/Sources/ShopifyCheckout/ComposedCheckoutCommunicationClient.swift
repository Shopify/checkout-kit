#if !COCOAPODS
    import EmbeddedCheckoutProtocol
#endif
import Foundation

/// Composes a merchant-supplied protocol client with kit-owned default handlers.
///
/// The default bindings make the dispatch policy explicit in one place:
/// kit-owned requests such as `CheckoutProtocol.ready` are answered solely by the
/// kit default and never reach the merchant client; request delegations such as
/// `CheckoutProtocol.windowOpen` only fall back to the kit default when the merchant
/// does not return a response; and mandatory kit notifications such as
/// `CheckoutProtocol.complete` always run after the merchant client.
///
/// `receive(_:onResponse:onProcessed:)` keeps the order in which checkout posted its
/// notifications. See that method.
@MainActor
final class ComposedCheckoutCommunicationClient: CheckoutCommunicationProtocol {
    /// The client of the presentation that shows checkout, or nil between presentations.
    ///
    /// A notification that waits in the queue uses the merchant that was set when it arrived. When
    /// the merchant changes before the notification runs, for example because checkout closed and
    /// opened again, the notification runs only the kit defaults.
    var merchant: (any CheckoutCommunicationProtocol)? {
        didSet { merchantGeneration &+= 1 }
    }

    let defaults: [String: DefaultClientBinding]

    /// Changes each time `merchant` is set.
    private var merchantGeneration = 0

    /// The newest notification that waits or runs.
    private var lastNotificationTask: Task<Void, Never>?

    /// Notifications and actions ordered after them that are waiting or running.
    private var pendingNotificationCount = 0

    init(merchant: (any CheckoutCommunicationProtocol)? = nil, defaults: [String: DefaultClientBinding]) {
        self.merchant = merchant
        self.defaults = defaults
    }

    /// Takes a message in the order that WebKit received it, and processes it later.
    ///
    /// A notification runs after every notification received before it has ended. Each update
    /// carries the whole checkout, so an update that overtakes a later one leaves the app with a
    /// stale checkout. A task for each message does not keep the order, because the tasks
    /// interleave at each `await` in the clients.
    ///
    /// A request runs at once in a task of its own. A request handler can wait for the app, for
    /// example while the app opens a link, and it must not hold back the notifications after it.
    ///
    /// - Parameters:
    ///   - onResponse: Receives the answer to send to checkout, if there is one.
    ///   - onProcessed: Runs after the message and its answer. For a notification, it runs before
    ///     the next notification.
    func receive(
        _ message: String,
        onResponse: @escaping @MainActor @Sendable (String) async -> Void,
        onProcessed: (@MainActor @Sendable () -> Void)? = nil
    ) {
        let receivingMerchantGeneration = merchantGeneration
        let operation: @MainActor @Sendable () async -> Void = { [self] in
            let merchantForMessage = merchantGeneration == receivingMerchantGeneration ? merchant : nil
            if let response = await process(message, merchant: merchantForMessage) {
                await onResponse(response)
            }
            onProcessed?()
        }

        if let method = Self.method(message), CheckoutProtocol.requestMethods.contains(method) {
            Task { await operation() }
        } else {
            enqueue(operation)
        }
    }

    /// Runs `action` now if no notification is pending, or after pending notifications in order.
    func afterPendingNotifications(_ action: @escaping @MainActor @Sendable () -> Void) {
        guard pendingNotificationCount > 0 else {
            action()
            return
        }
        enqueue { action() }
    }

    func drainPendingNotifications() async {
        while pendingNotificationCount > 0, let task = lastNotificationTask {
            await task.value
        }
    }

    private func enqueue(_ work: @escaping @MainActor @Sendable () async -> Void) {
        let previous = lastNotificationTask
        pendingNotificationCount += 1
        lastNotificationTask = Task { [self] in
            defer {
                pendingNotificationCount -= 1
                if pendingNotificationCount == 0 { lastNotificationTask = nil }
            }
            await previous?.value
            await work()
        }
    }

    func process(_ message: String) async -> String? {
        await process(message, merchant: merchant)
    }

    private func process(_ message: String, merchant: (any CheckoutCommunicationProtocol)?) async -> String? {
        guard let method = Self.method(message), let binding = defaults[method] else {
            return await merchant?.process(message)
        }

        switch binding.policy {
        case .kitOwned:
            return await binding.client.process(message)

        case .alwaysRunAfterMerchant:
            let response = await merchant?.process(message)
            let defaultResponse = await binding.client.process(message)
            return response ?? defaultResponse

        case .runIfUnhandled:
            if let response = await merchant?.process(message) {
                return response
            }
            return await binding.client.process(message)
        }
    }

    private static func method(_ message: String) -> String? {
        guard let request = try? JSONDecoder().decode(MethodEnvelope.self, from: Data(message.utf8)) else { return nil }
        return request.method
    }
}

private struct MethodEnvelope: Decodable {
    let method: String
}

struct DefaultClientBinding {
    let client: any CheckoutCommunicationProtocol
    let policy: DefaultClientPolicy
}

enum DefaultClientPolicy {
    case kitOwned
    case alwaysRunAfterMerchant
    case runIfUnhandled
}
