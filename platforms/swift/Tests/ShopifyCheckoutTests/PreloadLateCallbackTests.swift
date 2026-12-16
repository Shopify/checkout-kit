import CheckoutKitTelemetry
@testable import ShopifyCheckoutKit
import WebKit
import XCTest

/// A keep-alive call and the expiry timer each end in a task that runs on the main actor later.
/// Before that task runs, the cache can store a newer preload, or checkout can take the preloaded
/// view. The late task must then leave the cache, the app's preload handle and telemetry alone.
@MainActor
final class PreloadLateCallbackTests: XCTestCase {
    private let checkoutURL = URL(string: "https://shopify1.shopify.com/checkouts/cn/123")!
    private let otherCheckoutURL = URL(string: "https://shopify1.shopify.com/checkouts/cn/456")!
    private let lifetime: TimeInterval = 5 * 60
    private let keepAliveFailure = PreloadState.failed(
        reason: .webContentUnavailable,
        message: "Preload keep-alive failed."
    )
    private var telemetryRecorder: PreloadTelemetryRecorder!

    override func setUp() async throws {
        try await super.setUp()
        telemetryRecorder = PreloadTelemetryRecorder()
        CheckoutTelemetry.overrideRecorderForTesting(telemetryRecorder)
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        CheckoutWebView.invalidate()
    }

    override func tearDown() async throws {
        CheckoutWebView.invalidate()
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        CheckoutTelemetry.overrideRecorderForTesting(nil)
        try await super.tearDown()
    }

    // MARK: - Finding #2: a keep-alive call that fails late

    /// The control for the keep-alive tests below: in the same wait, a held failure of the cached
    /// view that checkout never took reaches the cache and fails the preload.
    func test_keepAliveFailure_ofTheCachedPreload_failsThePreload() {
        let cache = CheckoutWebView.preloadCache
        let view = HoldingEvaluateJavaScriptWebView(entryPoint: nil)
        view.holdsCalls = true
        XCTAssertTrue(cache.store(view, for: PreloadKey(url: checkoutURL, entryPoint: nil)))
        let preload = CheckoutPreload(cache: cache)
        var states: [PreloadState] = []
        preload.onStateChange = { states.append($0) }
        waitForKeepAliveCall(on: view)

        view.failHeldCalls()
        letLateTasksRun()

        XCTAssertFalse(cache.contains(view))
        withExtendedLifetime(preload) {
            XCTAssertEqual(states, [.loading, keepAliveFailure])
        }
        XCTAssertEqual(telemetryRecorder.errors.map(\.code), [.connectionLost])
    }

    func test_keepAliveFailure_afterANewPreloadReplacedTheView_keepsTheNewPreload() {
        let cache = CheckoutWebView.preloadCache
        let firstView = HoldingEvaluateJavaScriptWebView(entryPoint: nil)
        firstView.holdsCalls = true
        XCTAssertTrue(cache.store(firstView, for: PreloadKey(url: checkoutURL, entryPoint: nil)))
        let preload = CheckoutPreload(cache: cache)
        var states: [PreloadState] = []
        preload.onStateChange = { states.append($0) }
        waitForKeepAliveCall(on: firstView)

        let secondView = HoldingEvaluateJavaScriptWebView(entryPoint: nil)
        XCTAssertTrue(cache.store(secondView, for: PreloadKey(url: otherCheckoutURL, entryPoint: nil)))
        firstView.failHeldCalls()
        letLateTasksRun()

        XCTAssertTrue(cache.contains(secondView))
        withExtendedLifetime(preload) {
            XCTAssertEqual(states, [.loading])
        }
        XCTAssertTrue(telemetryRecorder.errors.isEmpty)
    }

    func test_keepAliveFailure_afterThePreloadedViewWasPresented_keepsThePresentedCheckout() {
        let cache = CheckoutWebView.preloadCache
        let view = HoldingEvaluateJavaScriptWebView(entryPoint: nil)
        view.holdsCalls = true
        XCTAssertTrue(cache.store(view, for: PreloadKey(url: checkoutURL, entryPoint: nil)))
        let preload = CheckoutPreload(cache: cache)
        var states: [PreloadState] = []
        preload.onStateChange = { states.append($0) }
        waitForKeepAliveCall(on: view)

        let controller = CheckoutWebViewController(checkoutURL: checkoutURL, entryPoint: nil)
        XCTAssertIdentical(controller.checkoutView, view)
        view.failHeldCalls()
        letLateTasksRun()

        XCTAssertTrue(cache.contains(view))
        XCTAssertEqual(states, [.loading])
        XCTAssertTrue(telemetryRecorder.errors.isEmpty)

        controller.cleanUpCheckoutView()

        XCTAssertTrue(cache.contains(view))
        withExtendedLifetime(preload) {
            XCTAssertEqual(states, [.loading])
        }
    }

    /// Dismissal keeps the view in the cache with `isPresented == false`. The keep-alive call that
    /// started before checkout took the view says nothing about the view now.
    func test_keepAliveFailure_afterThePresentedViewWasDismissed_keepsTheRetainedPreload() {
        let cache = CheckoutWebView.preloadCache
        let view = HoldingEvaluateJavaScriptWebView(entryPoint: nil)
        view.holdsCalls = true
        XCTAssertTrue(cache.store(view, for: PreloadKey(url: checkoutURL, entryPoint: nil)))
        let preload = CheckoutPreload(cache: cache)
        var states: [PreloadState] = []
        preload.onStateChange = { states.append($0) }
        waitForKeepAliveCall(on: view)

        let controller = CheckoutWebViewController(checkoutURL: checkoutURL, entryPoint: nil)
        XCTAssertIdentical(controller.checkoutView, view)
        controller.cleanUpCheckoutView()
        XCTAssertTrue(cache.contains(view))
        XCTAssertFalse(view.isPresented)

        view.failHeldCalls()
        letLateTasksRun()

        XCTAssertTrue(cache.contains(view))
        withExtendedLifetime(preload) {
            XCTAssertEqual(states, [.loading])
        }
        XCTAssertTrue(telemetryRecorder.errors.isEmpty)
    }

    // MARK: - Finding #4: an expiry task that the timer queued before a new preload

    /// The control for the expiry test below: the timer itself expires a preload that nothing
    /// replaced. The test reads the state through the handle: `hasEntry()` would expire a stale
    /// entry by itself.
    func test_expiryTimer_expiresAnUntouchedPreload() {
        let cache = CheckoutWebView.preloadCache
        let view = HoldingEvaluateJavaScriptWebView(entryPoint: nil)
        // The preload started almost a lifetime ago, so its expiry timer is due in one second.
        let createdAt = Date().addingTimeInterval(1 - lifetime)
        XCTAssertTrue(cache.store(view, for: PreloadKey(url: checkoutURL, entryPoint: nil), createdAt: createdAt))
        let preload = CheckoutPreload(cache: cache)
        let expired = expectation(description: "the expiry timer expires the preload")
        var states: [PreloadState] = []
        preload.onStateChange = { state in
            states.append(state)
            if state == .idle(reason: .expired) {
                expired.fulfill()
            }
        }

        wait(for: [expired], timeout: 5)

        XCTAssertFalse(cache.contains(view))
        withExtendedLifetime(preload) {
            XCTAssertEqual(states, [.loading, .idle(reason: .expired)])
        }
    }

    func test_expiryTask_queuedBeforeANewPreloadWasStored_keepsTheNewPreload() throws {
        let cache = CheckoutWebView.preloadCache
        let firstView = HoldingEvaluateJavaScriptWebView(entryPoint: nil)
        XCTAssertTrue(cache.store(firstView, for: PreloadKey(url: checkoutURL, entryPoint: nil)))
        let preload = CheckoutPreload(cache: cache)
        var states: [PreloadState] = []
        preload.onStateChange = { states.append($0) }
        let firstExpiryTimer = try XCTUnwrap(cache.expiryTimer)

        // The timer's block queues the expiry task for the main actor, and returns. The second
        // preload is stored before the main actor runs that task.
        firstExpiryTimer.fire()
        let secondView = HoldingEvaluateJavaScriptWebView(entryPoint: nil)
        XCTAssertTrue(cache.store(secondView, for: PreloadKey(url: otherCheckoutURL, entryPoint: nil)))
        letLateTasksRun()

        XCTAssertTrue(cache.contains(secondView))
        withExtendedLifetime(preload) {
            XCTAssertEqual(states, [.loading])
        }
        XCTAssertTrue(telemetryRecorder.errors.isEmpty)
    }

    // MARK: - Helpers

    private func waitForKeepAliveCall(on view: HoldingEvaluateJavaScriptWebView) {
        let called = expectation(description: "the keep-alive timer calls the preloaded view")
        view.onFirstHeldCall = { called.fulfill() }
        wait(for: [called], timeout: 3)
    }

    /// Runs the main run loop for a moment, so that the late tasks run before the assertions and not
    /// in a later test. One turn of the main queue is not enough: a failed keep-alive call reaches
    /// the cache's task through the Objective-C completion handler of `evaluateJavaScript`.
    private func letLateTasksRun() {
        let nothing = expectation(description: "the main run loop runs until the timeout")
        nothing.isInverted = true
        wait(for: [nothing], timeout: 0.5)
    }
}

/// A checkout view that loads no page, and that answers each JavaScript call at once or, while
/// `holdsCalls` is true, holds each call until the test fails it.
@MainActor
private final class HoldingEvaluateJavaScriptWebView: CheckoutWebView {
    var holdsCalls = false
    var onFirstHeldCall: (() -> Void)?
    private var heldCalls: [CheckedContinuation<Any, Error>] = []

    /// Presentation loads the checkout URL. A real navigation could fail and change the cache, so
    /// only a held JavaScript call can change it in these tests.
    override func load(_: URLRequest) -> WKNavigation? {
        nil
    }

    override func evaluateJavaScript(_: String) async throws -> Any {
        guard holdsCalls else {
            return NSNull()
        }

        return try await withCheckedThrowingContinuation { continuation in
            heldCalls.append(continuation)
            let firstCallHandler = onFirstHeldCall
            onFirstHeldCall = nil
            firstCallHandler?()
        }
    }

    func failHeldCalls() {
        let calls = heldCalls
        heldCalls = []
        for call in calls {
            call.resume(throwing: NSError(domain: "HoldingEvaluateJavaScriptWebView", code: 1))
        }
    }
}
