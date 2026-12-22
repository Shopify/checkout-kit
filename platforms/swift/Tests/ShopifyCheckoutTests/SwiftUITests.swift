import EmbeddedCheckoutProtocol
@testable import ShopifyCheckoutKit
import SwiftUI
import WebKit
import XCTest

@MainActor
class CheckoutViewControllerTests: XCTestCase {
    var checkoutURL: URL!
    var checkoutViewController: CheckoutViewController!

    override func setUp() async throws {
        try await super.setUp()
        ShopifyCheckout.configure {
            $0 = Configuration()
            $0.appearance = .app(.dark())
            $0.preloading.enabled = false
        }
        checkoutURL = URL(string: "https://www.shopify.com?key=cart_token")
        checkoutViewController = CheckoutViewController(checkout: checkoutURL)
    }

    override func tearDown() async throws {
        CheckoutWebView.invalidate()
        ShopifyCheckout.configure { $0 = Configuration() }
        try await super.tearDown()
    }

    func testInit() {
        XCTAssertNotNil(checkoutViewController)
    }

    func testInitDecoratesCheckoutURL() throws {
        try assertDecoratedCheckoutURL(loadedCheckoutURL(from: checkoutViewController))
    }

    func testInitWithPreviouslyDecoratedURLDoesNotDuplicateCheckoutParams() throws {
        let viewController = CheckoutViewController(checkout: CheckoutProtocol.url(for: checkoutURL))

        try assertDecoratedCheckoutURL(loadedCheckoutURL(from: viewController))
    }

    func testInitReusesCheckoutPreloadedFromTheSameUndecoratedURL() throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let preload = ShopifyCheckout.preload(checkout: checkoutURL)
        let preloadedView = try XCTUnwrap(
            CheckoutWebView.preloadCache.view(
                for: PreloadKey(url: CheckoutURLDecorator.decorate(checkoutURL), entryPoint: nil)
            )
        )

        let viewController = CheckoutViewController(checkout: checkoutURL)
        let webViewController = try XCTUnwrap(
            viewController.viewControllers.compactMap { $0 as? CheckoutWebViewController }.first
        )

        XCTAssertTrue(webViewController.checkoutView === preloadedView)
        withExtendedLifetime(preload) {}
    }

    /// A second controller can ask for a preload that a first controller shows: for example, a SwiftUI
    /// `ShopifyCheckout` whose identity changes before SwiftUI dismantles the old one.
    func testSecondControllerForAPresentedPreloadKeepsItsOwnViewAfterTheFirstIsCleanedUp() throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let preload = ShopifyCheckout.preload(checkout: checkoutURL)
        let secondDelegate = MockCheckoutDelegate()
        let first = CheckoutViewController(checkout: checkoutURL)
        let second = CheckoutViewController(checkout: checkoutURL, delegate: secondDelegate)
        let firstContent = try XCTUnwrap(first.topViewController as? CheckoutWebViewController)
        let secondContent = try XCTUnwrap(second.topViewController as? CheckoutWebViewController)
        let preloadedView = try XCTUnwrap(firstContent.checkoutView)
        let secondView = try XCTUnwrap(secondContent.checkoutView)
        firstContent.loadViewIfNeeded()
        secondContent.loadViewIfNeeded()

        XCTAssertTrue(CheckoutWebView.preloadCache.contains(preloadedView), "The first controller must reuse the preload")
        XCTAssertFalse(secondView === preloadedView, "A presented preload must not be given to a second controller")

        ShopifyCheckout.dismantleUIViewController(first, coordinator: ())

        XCTAssertTrue(secondContent.checkoutView === secondView)
        XCTAssertTrue(secondView.isPresented)
        XCTAssertTrue(secondView.superview === secondContent.view)
        XCTAssertTrue(secondView.viewDelegate === secondContent)
        XCTAssertNotNil(secondView.client)
        let link = CheckoutLink(url: checkoutURL)
        XCTAssertEqual(secondView.linkActionProvider?(link), .default)
        XCTAssertEqual(secondDelegate.clickedLinks, [link])
        XCTAssertTrue(
            CheckoutWebView.preloadCache.contains(preloadedView),
            "Cleanup of the first controller keeps its preload for a later checkout"
        )
        XCTAssertEqual(preload?.state, .loading)
        withExtendedLifetime(preload) {}
    }

    /// An app can remove a checkout in its completion callback. The kit handles the completion after
    /// that callback, and it must still discard the preload of the completed checkout, also when
    /// another controller shows that preload.
    func testCompletionInASecondControllerThatTheAppRemovesInItsCallbackDiscardsThePreload() async throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: checkoutURL))
        let secondDelegate = MockCheckoutDelegate()
        let first = CheckoutViewController(checkout: checkoutURL)
        let second = CheckoutViewController(checkout: checkoutURL, delegate: secondDelegate)
        let firstContent = try XCTUnwrap(first.topViewController as? CheckoutWebViewController)
        let secondContent = try XCTUnwrap(second.topViewController as? CheckoutWebViewController)
        firstContent.loadViewIfNeeded()
        secondContent.loadViewIfNeeded()
        let preloadedView = try XCTUnwrap(firstContent.checkoutView)
        let secondView = try XCTUnwrap(secondContent.checkoutView)
        XCTAssertTrue(CheckoutWebView.preloadCache.contains(preloadedView), "The first controller must reuse the preload")
        XCTAssertFalse(secondView === preloadedView)
        secondView.messageIsMainFrame = { _ in true }
        secondView.messageRequestURL = { _ in nil }
        let completed = expectation(description: "the app receives the completion of the second checkout")
        secondDelegate.onComplete = {
            ShopifyCheckout.dismantleUIViewController(second, coordinator: ())
            completed.fulfill()
        }
        let discarded = expectation(description: "the kit discards the preload of the completed checkout")
        preload.onStateChange = { state in
            if state == .idle(reason: .invalidated) {
                discarded.fulfill()
            }
        }

        secondView.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: Self.completeNotification)
        )
        await fulfillment(of: [completed], timeout: 5.0)
        ShopifyCheckout.dismantleUIViewController(first, coordinator: ())

        await fulfillment(of: [discarded], timeout: 5.0)
        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry(), "A completed checkout must not be shown again")
        XCTAssertEqual(secondDelegate.completeEvents.count, 1)
        withExtendedLifetime(preload) {}
    }

    /// An app can make a controller and release it before it shows checkout. The presentation of
    /// that controller ends with it, so the next controller reuses the preload and reports its state.
    func testControllerReleasedBeforeItShowsCheckoutLeavesThePreloadToTheNextController() async throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: checkoutURL))
        weak var releasedContent: CheckoutWebViewController?
        var preloadedView: CheckoutWebView?
        do {
            let released = CheckoutViewController(checkout: checkoutURL)
            releasedContent = released.topViewController as? CheckoutWebViewController
            preloadedView = releasedContent?.checkoutView
        }
        try await waitForRelease { releasedContent }
        let view = try XCTUnwrap(preloadedView)
        XCTAssertTrue(CheckoutWebView.preloadCache.contains(view))
        XCTAssertFalse(view.isPresented, "A released controller no longer presents the preload")

        let next = CheckoutViewController(checkout: checkoutURL)
        let nextContent = try XCTUnwrap(next.topViewController as? CheckoutWebViewController)
        XCTAssertTrue(nextContent.checkoutView === view, "The next controller must reuse the preload")

        ShopifyCheckout.clearPreload()
        ShopifyCheckout.dismantleUIViewController(next, coordinator: ())

        XCTAssertEqual(preload.state, .idle(reason: .invalidated))
    }

    /// An app can make two controllers for one preload, clear the preload while both exist, and
    /// release the first before it shows checkout. The handle must still report the cleared preload
    /// when the app then removes the second controller, which shows another view.
    func testControllerReleasedBeforeItShowsCheckoutReportsTheClearedPreload() async throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: checkoutURL))
        let invalidated = expectation(description: "the handle reports the cleared preload")
        preload.onStateChange = { state in
            if state == .idle(reason: .invalidated) {
                invalidated.fulfill()
            }
        }
        weak var releasedContent: CheckoutWebViewController?
        let second: CheckoutViewController
        do {
            let released = CheckoutViewController(checkout: checkoutURL)
            releasedContent = released.topViewController as? CheckoutWebViewController
            second = CheckoutViewController(checkout: checkoutURL)
            ShopifyCheckout.clearPreload()
            withExtendedLifetime(released) {}
        }

        try await waitForRelease { releasedContent }
        ShopifyCheckout.dismantleUIViewController(second, coordinator: ())

        await fulfillment(of: [invalidated], timeout: 5.0)
        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry())
    }

    /// The cache keeps the preload of a controller that the app released before it showed checkout
    /// only for the rest of its TTL. Then the preload expires with no other call.
    func testPreloadOfAControllerReleasedBeforeItShowsCheckoutExpiresOnItsOwn() async throws {
        let cache = CheckoutWebView.preloadCache
        let start = Date()
        var now = start
        cache.now = { now }
        defer { cache.now = Date.init }
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: checkoutURL))
        let expired = expectation(description: "the retained preload expires")
        preload.onStateChange = { state in
            if state == .idle(reason: .expired) {
                expired.fulfill()
            }
        }
        weak var releasedContent: CheckoutWebViewController?
        var preloadedView: CheckoutWebView?
        do {
            let released = CheckoutViewController(checkout: checkoutURL)
            releasedContent = released.topViewController as? CheckoutWebViewController
            preloadedView = releasedContent?.checkoutView
        }
        XCTAssertFalse(cache.hasActiveExpiryTimer(), "Presentation pauses preload expiry")

        // Leave 0.2 seconds of the TTL, so that the release arms an expiry timer that fires soon.
        now = start.addingTimeInterval(5 * 60 - 0.2)
        try await waitForRelease { releasedContent }
        let view = try XCTUnwrap(preloadedView)
        XCTAssertFalse(view.isPresented, "A released controller no longer presents the preload")
        try await waitForExpiryTimer(of: cache)

        // The timer finds the preload stale only once the clock passes the TTL. Nothing else reads
        // the cache before the expectation, so only the expiry timer can end the preload.
        now = start.addingTimeInterval(5 * 60 + 1)
        await fulfillment(of: [expired], timeout: 5.0)
        XCTAssertEqual(preload.state, .idle(reason: .expired))
        XCTAssertFalse(cache.contains(view))
        XCTAssertFalse(cache.hasEntry())
        XCTAssertFalse(cache.hasActiveExpiryTimer())
    }

    func testControllerReleasedBeforeItShowsCheckoutLetsAnotherCartInvalidateThePreloadAtOnce() async throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: checkoutURL))
        let otherURL = try XCTUnwrap(URL(string: "https://www.shopify.com?key=other_cart_token"))
        weak var releasedContent: CheckoutWebViewController?
        do {
            releasedContent = CheckoutViewController(checkout: checkoutURL).topViewController as? CheckoutWebViewController
        }
        try await waitForRelease { releasedContent }
        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())
        let next = CheckoutViewController(checkout: otherURL)
        defer { ShopifyCheckout.dismantleUIViewController(next, coordinator: ()) }
        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertEqual(preload.state, .idle(reason: .invalidated))
    }

    func testControllerReleasedBeforeItShowsCheckoutReportsTheStateHeldWhenAnotherCartOpened() async throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: checkoutURL))
        let invalidated = expectation(description: "the handle reports the held state")
        preload.onStateChange = { if $0 == .idle(reason: .invalidated) { invalidated.fulfill() } }
        let otherURL = try XCTUnwrap(URL(string: "https://www.shopify.com?key=other_cart_token"))
        weak var releasedContent: CheckoutWebViewController?
        let next: CheckoutViewController
        do {
            let released = CheckoutViewController(checkout: checkoutURL)
            releasedContent = released.topViewController as? CheckoutWebViewController
            next = CheckoutViewController(checkout: otherURL)
            XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry())
            XCTAssertEqual(preload.state, .loading)
            withExtendedLifetime(released) {}
        }
        defer { ShopifyCheckout.dismantleUIViewController(next, coordinator: ()) }
        try await waitForRelease { releasedContent }
        await fulfillment(of: [invalidated], timeout: 5.0)
        XCTAssertEqual(preload.state, .idle(reason: .invalidated))
    }

    func testControllerReleasedBeforeItShowsCheckoutClearsCallbacksAndReleasesClientOnCachedView() async throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: checkoutURL))
        var strongClient: ReleasedControllerRecordingClient? = ReleasedControllerRecordingClient()
        weak var weakClient = strongClient
        weak var releasedContent: CheckoutWebViewController?
        var preloadedView: CheckoutWebView?
        do {
            let released = CheckoutViewController(checkout: checkoutURL, client: strongClient)
            releasedContent = released.topViewController as? CheckoutWebViewController
            preloadedView = releasedContent?.checkoutView
            let view = try XCTUnwrap(preloadedView)
            XCTAssertTrue(CheckoutWebView.preloadCache.contains(view))
            XCTAssertNotNil(view.client)
            XCTAssertNotNil(view.linkActionProvider)
            XCTAssertNotNil(view.viewDelegate)
        }

        try await waitForRelease { releasedContent }
        try await waitForExpiryTimer(of: CheckoutWebView.preloadCache)

        let view = try XCTUnwrap(preloadedView)
        XCTAssertTrue(CheckoutWebView.preloadCache.contains(view))
        XCTAssertNil(view.client)
        XCTAssertNil(view.linkActionProvider)
        XCTAssertNil(view.viewDelegate)

        deliver(Self.startNotification, to: view)
        await view.protocolClient.drainPendingNotifications()
        if let client = strongClient {
            let received = await client.messages
            XCTAssertTrue(
                received.isEmpty,
                "The idle cached view must not send protocol events to a released controller's client"
            )
        }

        strongClient = nil
        try await waitForRelease("The idle cached view must not keep the released controller's client alive") {
            weakClient
        }
        withExtendedLifetime(preload) {}
    }

    func testControllerReleasedAfterClearPreloadCleansUpViewForDismissal() async throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: checkoutURL))
        let invalidated = expectation(description: "the handle reports the cleared preload")
        preload.onStateChange = { if $0 == .idle(reason: .invalidated) { invalidated.fulfill() } }
        var strongClient: ReleasedControllerRecordingClient? = ReleasedControllerRecordingClient()
        weak var weakClient = strongClient
        weak var releasedContent: CheckoutWebViewController?
        var preloadedView: CheckoutWebView?
        do {
            let released = CheckoutViewController(checkout: checkoutURL, client: strongClient)
            releasedContent = released.topViewController as? CheckoutWebViewController
            preloadedView = releasedContent?.checkoutView
            ShopifyCheckout.clearPreload()
            withExtendedLifetime(released) {}
        }

        try await waitForRelease { releasedContent }
        await fulfillment(of: [invalidated], timeout: 5.0)

        let view = try XCTUnwrap(preloadedView)
        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertEqual(preload.state, .idle(reason: .invalidated))
        XCTAssertFalse(view.isBridgeAttached)
        XCTAssertNil(view.navigationDelegate)
        XCTAssertNil(view.uiDelegate)
        XCTAssertNil(view.viewDelegate)
        XCTAssertNil(view.client)
        XCTAssertNil(view.linkActionProvider)

        strongClient = nil
        try await waitForRelease("A dismissed view must not keep the released controller's client alive") {
            weakClient
        }
    }

    func testMissAndSynchronousDismantleInCompletionCallbackPastTheTTLReportsInvalidated() async throws {
        try await assertDismantleInCompletionCallbackPastTheTTL(missInCallback: false)
        try await assertDismantleInCompletionCallbackPastTheTTL(missInCallback: true)
    }

    func testCartCompletedFailureAfterAMissPastTheTTL() async throws {
        try await assertCartCompletedFailurePastTheTTL(inSecondView: false, expected: .idle(reason: .invalidated))
        try await assertCartCompletedFailurePastTheTTL(inSecondView: true, expected: .idle(reason: .expired))
    }

    func testCompletionInASecondControllerAfterAMissPastTheTTLReportsInvalidated() async throws {
        try await assertCompletionInASecondController(expected: .idle(reason: .invalidated)) {
            CheckoutViewController(checkout: checkoutURL, delegate: $0)
        }
        var light = ShopifyCheckout.configuration
        light.appearance = .app(.light())
        try await assertCompletionInASecondController(expected: .idle(reason: .invalidated)) {
            CheckoutViewController(checkout: checkoutURL, configuration: light, delegate: $0)
        }
        try await assertCompletionInASecondController(expected: .idle(reason: .invalidated)) {
            CheckoutViewController(checkout: checkoutURL, delegate: $0, entryPoint: .acceleratedCheckouts)
        }
        let otherCartURL = try XCTUnwrap(URL(string: "https://www.shopify.com?key=other_cart_token"))
        try await assertCompletionInASecondController(expected: .idle(reason: .expired), afterLateReady: .ready) {
            CheckoutViewController(checkout: otherCartURL, delegate: $0)
        }
    }

    private func assertDismantleInCompletionCallbackPastTheTTL(missInCallback: Bool) async throws {
        try await withPresentedPreloadPastTTL { preload, controller, _, delegate, view in
            let beforeCallback = missInCallback ? nil : CheckoutViewController(checkout: checkoutURL)
            defer { if let beforeCallback { ShopifyCheckout.dismantleUIViewController(beforeCallback, coordinator: ()) } }
            XCTAssertEqual(CheckoutWebView.preloadCache.hasEntry(), missInCallback)
            XCTAssertEqual(preload.state, .loading)
            let completed = expectation(description: "the app receives the completion")
            delegate.onComplete = {
                if missInCallback {
                    ShopifyCheckout.dismantleUIViewController(CheckoutViewController(checkout: self.checkoutURL), coordinator: ())
                }
                ShopifyCheckout.dismantleUIViewController(controller, coordinator: ())
                completed.fulfill()
            }
            deliver(Self.completeNotification, to: view)
            await fulfillment(of: [completed], timeout: 5.0)
            XCTAssertEqual(preload.state, .idle(reason: .invalidated))
        }
    }

    private func assertCartCompletedFailurePastTheTTL(inSecondView: Bool, expected: PreloadState) async throws {
        try await withPresentedPreloadPastTTL { preload, controller, content, _, view in
            let second = CheckoutViewController(checkout: checkoutURL)
            defer { ShopifyCheckout.dismantleUIViewController(second, coordinator: ()) }
            let (secondContent, secondView) = try loadedCheckout(from: second)
            XCTAssertFalse(secondView === view)
            XCTAssertEqual(preload.state, .loading)
            let failed = expectation(description: "checkout reports failure")
            (inSecondView ? secondContent : content).onFail = {
                XCTAssertEqual($0.error.code, .cartCompleted)
                failed.fulfill()
            }
            deliver(Self.cartCompletedErrorNotification, to: inSecondView ? secondView : view)
            await fulfillment(of: [failed], timeout: 5.0)
            XCTAssertEqual(preload.state, .loading)
            ShopifyCheckout.dismantleUIViewController(controller, coordinator: ())
            XCTAssertEqual(preload.state, expected)
        }
    }

    private func assertCompletionInASecondController(
        expected: PreloadState,
        afterLateReady: PreloadState = .loading,
        _ makeSecond: (MockCheckoutDelegate) -> CheckoutViewController
    ) async throws {
        try await withPresentedPreloadPastTTL { preload, controller, _, _, view in
            let secondDelegate = MockCheckoutDelegate()
            let second = makeSecond(secondDelegate)
            defer { ShopifyCheckout.dismantleUIViewController(second, coordinator: ()) }
            let (_, secondView) = try loadedCheckout(from: second)
            XCTAssertFalse(secondView === view)
            XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry())
            XCTAssertEqual(preload.state, .loading)
            var states: [PreloadState] = []
            preload.onStateChange = { states.append($0) }
            let completed = expectation(description: "the app receives the completion of the second checkout")
            secondDelegate.onComplete = { completed.fulfill() }
            deliver(Self.completeNotification, to: secondView)
            deliver(Self.readyNotification, to: view)
            await fulfillment(of: [completed], timeout: 5.0)
            await secondView.protocolClient.drainPendingNotifications()
            XCTAssertEqual(states, afterLateReady == .ready ? [.loading, .ready] : [.loading])
            ShopifyCheckout.dismantleUIViewController(controller, coordinator: ())
            XCTAssertEqual(preload.state, expected)
        }
    }

    private func withPresentedPreloadPastTTL(
        _ body: @MainActor (CheckoutPreload, CheckoutViewController, CheckoutWebViewController, MockCheckoutDelegate, CheckoutWebView) async throws -> Void
    ) async throws {
        let cache = CheckoutWebView.preloadCache
        var now = Date()
        cache.now = { now }
        defer { cache.now = Date.init }
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: checkoutURL))
        let delegate = MockCheckoutDelegate()
        let controller = CheckoutViewController(checkout: checkoutURL, delegate: delegate)
        let (content, view) = try loadedCheckout(from: controller)
        XCTAssertTrue(cache.contains(view))
        now.addTimeInterval(10 * 60)
        try await body(preload, controller, content, delegate, view)
    }

    private func loadedCheckout(from controller: CheckoutViewController) throws -> (CheckoutWebViewController, CheckoutWebView) {
        let content = try XCTUnwrap(controller.topViewController as? CheckoutWebViewController)
        content.loadViewIfNeeded()
        return try (content, XCTUnwrap(content.checkoutView))
    }

    private func deliver(_ body: String, to view: CheckoutWebView) {
        view.messageIsMainFrame = { _ in true }
        view.messageRequestURL = { _ in nil }
        view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: body))
    }

    private static let readyNotification = #"{"jsonrpc":"2.0","method":"ec.ready","id":"r1","params":{"delegate":[]}}"#
    private static let cartCompletedErrorNotification = #"{"jsonrpc":"2.0","method":"ec.error","params":{"error":{"ucp":{"status":"error","version":"\#(EmbeddedCheckoutProtocol.specVersion)"},"messages":[{"type":"error","code":"cart_completed","content":"Complete","severity":"unrecoverable"}]}}}"#

    /// UIKit can release a controller some time after the app drops its last reference.
    private func waitForRelease(
        _ message: String = "The app released the first controller",
        of object: () -> AnyObject?
    ) async throws {
        let deadline = Date().addingTimeInterval(5)
        while object() != nil, Date() < deadline {
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        XCTAssertNil(object(), message)
    }

    /// A released controller ends its presentation on the main actor after its deinit, and that
    /// arms the expiry timer of the preload.
    private func waitForExpiryTimer(of cache: PreloadCache) async throws {
        let deadline = Date().addingTimeInterval(5)
        while !cache.hasActiveExpiryTimer(), Date() < deadline {
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        XCTAssertTrue(cache.hasActiveExpiryTimer(), "The release of the controller restarts preload expiry")
    }

    private static let startNotification = """
    {"jsonrpc":"2.0","method":"ec.start","params":{"checkout":{
      "currency":"USD",
      "id":"checkout-1",
      "line_items":[],
      "links":[{"type":"privacy_policy","url":"https://example.com/privacy"}],
      "messages":[],
      "status":"incomplete",
      "totals":[{"amount":1000,"type":"total"}],
      "ucp":{"payment_handlers":{},"version":"\(EmbeddedCheckoutProtocol.specVersion)"}
    }}}
    """

    private static let completeNotification = """
    {"jsonrpc":"2.0","method":"ec.complete","params":{"checkout":{
      "currency":"USD",
      "id":"checkout-1",
      "line_items":[],
      "links":[{"type":"privacy_policy","url":"https://example.com/privacy"}],
      "messages":[],
      "status":"completed",
      "totals":[{"amount":1000,"type":"total"}],
      "ucp":{"payment_handlers":{},"version":"\(EmbeddedCheckoutProtocol.specVersion)"}
    }}}
    """

    func testEntryPointInitDecoratesCheckoutURL() throws {
        let viewController = CheckoutViewController(
            checkout: checkoutURL,
            entryPoint: .acceleratedCheckouts
        )

        try assertDecoratedCheckoutURL(loadedCheckoutURL(from: viewController))
    }
}

@MainActor
class ShopifyCheckoutTests: XCTestCase {
    var checkoutURL: URL!
    var shopifyCheckout: ShopifyCheckout!

    override func setUp() async throws {
        try await super.setUp()
        ShopifyCheckout.configure {
            $0 = Configuration()
            $0.appearance = .app(.dark())
            $0.preloading.enabled = false
        }
        checkoutURL = URL(string: "https://www.shopify.com?key=cart_token")
        shopifyCheckout = ShopifyCheckout(checkout: checkoutURL)
    }

    override func tearDown() async throws {
        ShopifyCheckout.configure { $0 = Configuration() }
        try await super.tearDown()
    }

    func testOnDismiss() {
        var dismissActionCalled = false

        let sheet = shopifyCheckout.onDismiss {
            dismissActionCalled = true
        }
        sheet.onDismissAction?()
        XCTAssertTrue(dismissActionCalled)
    }

    func testOnFail() {
        var actionCalled = false
        var actionData: CheckoutFailureEvent?
        let error = CheckoutError(code: .httpError, message: "error", httpStatusCode: 500)

        let sheet = shopifyCheckout.onFail { failure in
            actionCalled = true
            actionData = failure
        }

        sheet.onFailAction?(CheckoutFailureEvent(error: error))
        XCTAssertTrue(actionCalled)
        XCTAssertEqual(actionData?.error.code, error.code)
    }

    func testLifecycleModifiers() {
        let sheet = shopifyCheckout
            .onStart { _ in }
            .onUpdate { _ in }
            .onComplete { _ in }

        XCTAssertNotNil(sheet.onStartAction)
        XCTAssertNotNil(sheet.onUpdateAction)
        XCTAssertNotNil(sheet.onCompleteAction)
    }

    func testOnLinkClick() throws {
        let expectedLink = try CheckoutLink(url: XCTUnwrap(URL(string: "https://example.com/policy")))
        var receivedLink: CheckoutLink?

        let sheet = shopifyCheckout.onLinkClick { link in
            receivedLink = link
            return .handled
        }

        XCTAssertEqual(sheet.onLinkClickAction?(expectedLink), .handled)
        XCTAssertEqual(receivedLink, expectedLink)
    }

    func testCheckoutViewControllerDecoratesCheckoutURLAfterAppearanceModifierRuns() async throws {
        let sheet = shopifyCheckout.appearance(.storefront())
        try await withHostedCheckout(sheet) { checkoutViewController, _ in
            try assertDecoratedCheckoutURL(
                loadedCheckoutURL(from: checkoutViewController),
                colorScheme: "light",
                branding: "shop"
            )
        }
    }

    func test_makeUIViewController_usesSharedDefaultsChangedAfterViewCreation() async throws {
        let sheet = ShopifyCheckout(checkout: checkoutURL)

        ShopifyCheckout.configure {
            $0.appearance = .app(.light())
            $0.title = "Updated shared title"
        }

        try await withHostedCheckout(sheet) { controller, _ in
            XCTAssertEqual(controller.topViewController?.title, "Updated shared title")
            XCTAssertEqual(controller.overrideUserInterfaceStyle, .light)
            try assertDecoratedCheckoutURL(loadedCheckoutURL(from: controller), colorScheme: "light", branding: "app")
        }
    }

    func test_makeUIViewController_modifiersOverrideLaterSharedDefaults() async throws {
        let sheet = ShopifyCheckout(checkout: checkoutURL)
            .appearance(.app(.light()))
            .title("Instance title")

        ShopifyCheckout.configure {
            $0.appearance = .storefront()
            $0.title = "Updated shared title"
        }

        try await withHostedCheckout(sheet) { controller, _ in
            XCTAssertEqual(controller.topViewController?.title, "Instance title")
            XCTAssertEqual(controller.overrideUserInterfaceStyle, .light)
            try assertDecoratedCheckoutURL(loadedCheckoutURL(from: controller), colorScheme: "light", branding: "app")
        }
    }

    func test_updateUIViewController_preservesDefaultsResolvedWhenMounted() async throws {
        ShopifyCheckout.configure { $0.title = "Original title" }
        let sheet = ShopifyCheckout(checkout: checkoutURL)

        try await withHostedCheckout(sheet) { controller, host in
            XCTAssertEqual(controller.topViewController?.title, "Original title")
            XCTAssertEqual(controller.overrideUserInterfaceStyle, .dark)

            ShopifyCheckout.configure {
                $0.appearance = .app(.light())
                $0.title = "Updated shared title"
            }

            // Re-evaluate the SwiftUI content without changing its identity.
            var updatedCallbackCalled = false
            host.rootView = ShopifyCheckout(checkout: checkoutURL)
                .onDismiss { updatedCallbackCalled = true }
            for _ in 0 ..< 10 {
                host.view.layoutIfNeeded()
                await Task.yield()
            }

            XCTAssertTrue(descendantCheckoutViewController(from: host) === controller)
            let content = try XCTUnwrap(controller.topViewController as? CheckoutWebViewController)
            content.onDismiss?()
            XCTAssertTrue(updatedCallbackCalled, "SwiftUI must apply the updated view before checking configuration stability")
            XCTAssertEqual(controller.topViewController?.title, "Original title")
            XCTAssertEqual(controller.overrideUserInterfaceStyle, .dark)
            try assertDecoratedCheckoutURL(loadedCheckoutURL(from: controller), colorScheme: "dark", branding: "app")
        }
    }

    private func withHostedCheckout(
        _ sheet: ShopifyCheckout,
        assertions: @MainActor (CheckoutViewController, UIHostingController<ShopifyCheckout>) async throws -> Void
    ) async throws {
        let hostingController = UIHostingController(rootView: sheet)
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = hostingController
        window.makeKeyAndVisible()
        defer {
            window.isHidden = true
            window.rootViewController = nil
        }
        hostingController.loadViewIfNeeded()

        var descendant: CheckoutViewController?
        for _ in 0 ..< 10 where descendant == nil {
            hostingController.view.layoutIfNeeded()
            descendant = descendantCheckoutViewController(from: hostingController)
            await Task.yield()
        }

        let controller = try XCTUnwrap(descendant)
        try await assertions(controller, hostingController)
    }

    private func descendantCheckoutViewController(from viewController: UIViewController) -> CheckoutViewController? {
        if let checkoutViewController = viewController as? CheckoutViewController {
            return checkoutViewController
        }

        return viewController.children.lazy.compactMap(descendantCheckoutViewController).first
    }
}

@MainActor
class CheckoutConfigurableTests: XCTestCase {
    var checkoutURL: URL!
    var shopifyCheckout: ShopifyCheckout!

    override func setUp() async throws {
        try await super.setUp()
        ShopifyCheckout.configure { $0 = Configuration() }
        checkoutURL = URL(string: "https://www.shopify.com")
        shopifyCheckout = ShopifyCheckout(checkout: checkoutURL)
    }

    override func tearDown() async throws {
        ShopifyCheckout.configure { $0 = Configuration() }
        try await super.tearDown()
    }

    func testAppearanceIsCapturedWithoutChangingGlobalConfiguration() {
        let globalAppearance = ShopifyCheckout.configuration.appearance
        let appearance = CheckoutAppearance.app(.light())

        let sheet = shopifyCheckout.appearance(appearance)

        XCTAssertEqual(sheet.resolvedConfiguration().appearance, appearance)
        XCTAssertEqual(shopifyCheckout.resolvedConfiguration().appearance, globalAppearance)
        XCTAssertEqual(ShopifyCheckout.configuration.appearance, globalAppearance)
    }

    func testAppearanceDecoratesCheckoutURLFromCapturedConfiguration() throws {
        let sheet = shopifyCheckout.appearance(.app(.dark()))
        let decoratedURL = CheckoutURLDecorator.decorate(checkoutURL, configuration: sheet.resolvedConfiguration())
        let items = try XCTUnwrap(URLComponents(url: decoratedURL, resolvingAgainstBaseURL: false)?.queryItems)

        XCTAssertEqual(items.first(where: { $0.name == "ec_color_scheme" })?.value, "dark")
        XCTAssertEqual(items.first(where: { $0.name == "ck_branding" })?.value, "app")
    }

    func testAppearanceColorsAreCapturedWithoutChangingGlobalConfiguration() {
        let globalAppearance = ShopifyCheckout.configuration.appearance
        let colors = CheckoutColors(webViewBackgroundColor: .red, progressIndicatorColor: .blue, closeIconTintColor: .green)

        let sheet = shopifyCheckout.appearance(.app(.light(colors: colors)))

        XCTAssertEqual(sheet.resolvedConfiguration().appearance.effectiveColorScheme.colors(isDark: false), colors)
        XCTAssertEqual(ShopifyCheckout.configuration.appearance, globalAppearance)
    }

    func testTitleIsCapturedWithoutChangingGlobalConfiguration() {
        let globalTitle = ShopifyCheckout.configuration.title
        let title = "Test Title"

        let sheet = shopifyCheckout.title(title)

        XCTAssertEqual(sheet.resolvedConfiguration().title, title)
        XCTAssertEqual(shopifyCheckout.resolvedConfiguration().title, globalTitle)
        XCTAssertEqual(ShopifyCheckout.configuration.title, globalTitle)
    }

    func testNonOverriddenSettingsFollowSharedConfiguration() {
        let sheet = shopifyCheckout.title("Instance title")

        ShopifyCheckout.configure { $0.appearance = .app(.dark()) }

        let resolved = sheet.resolvedConfiguration()
        XCTAssertEqual(resolved.title, "Instance title")
        XCTAssertEqual(resolved.appearance, .app(.dark()))
    }

    func testOverridesTakePrecedenceOverLaterSharedConfiguration() {
        let sheet = shopifyCheckout.appearance(.app(.light())).title("Instance title")

        ShopifyCheckout.configure {
            $0.appearance = .app(.dark())
            $0.title = "Shared title"
        }

        let resolved = sheet.resolvedConfiguration()
        XCTAssertEqual(resolved.appearance, .app(.light()))
        XCTAssertEqual(resolved.title, "Instance title")
    }

    func testModifiersDoNotInvalidatePreload() {
        ShopifyCheckout.preload(checkout: checkoutURL)
        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())

        _ = shopifyCheckout
            .appearance(.app(.dark(colors: CheckoutColors(webViewBackgroundColor: .red))))
            .title("Instance checkout")

        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())
    }
}

private actor ReleasedControllerRecordingClient: CheckoutCommunicationProtocol {
    private var receivedMessages: [String] = []

    var messages: [String] {
        receivedMessages
    }

    func process(_ message: String) async -> String? {
        receivedMessages.append(message)
        return nil
    }
}
