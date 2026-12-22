import EmbeddedCheckoutProtocol
@testable import ShopifyCheckoutKit
import UIKit
import WebKit
import XCTest

/// Slot-ownership rules for the single-slot preload cache.
///
/// The cache holds at most one entry. A view may fire navigation and protocol
/// events both while it is the cached preload and after it has been presented
/// (the entry is retained across presentation so a buyer can reopen the sheet).
/// Every cache mutation triggered by a view must therefore be gated on whether
/// that view is the current slot occupant — an event from any other view must
/// leave the slot untouched.
@MainActor
class PreloadCacheTests: XCTestCase {
    private var url = URL(string: "https://shopify1.shopify.com/checkouts/cn/123")!

    override func setUp() async throws {
        try await super.setUp()
        CheckoutTelemetry.overrideRecorderForTesting(NoOpTestTelemetryRecorder())
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        CheckoutWebView.invalidate()
    }

    override func tearDown() async throws {
        CheckoutWebView.invalidate()
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        ShopifyCheckout.configure { $0.allowedMessageOrigins = [] }
        ShopifyCheckout.configure { $0.appearance = .storefront() }
        CheckoutTelemetry.overrideRecorderForTesting(nil)
        try await super.tearDown()
    }

    // MARK: - A view's own terminal events clear the slot it occupies

    func test_HTTPErrorOnSlotOccupantClearsSlot() {
        let entry = storeCacheEntry()
        entry.load(checkout: url)

        _ = entry.handleResponse(httpResponse(url: entry.url ?? url, statusCode: 500))

        XCTAssertFalse(CheckoutWebView.preloadCache.contains(entry))
    }

    func test_NavigationFailureOnSlotOccupantClearsSlot() {
        let entry = storeCacheEntry()

        entry.webView(entry, didFail: nil, withError: timeoutError())

        XCTAssertFalse(CheckoutWebView.preloadCache.contains(entry))
    }

    func test_WebContentProcessTerminationOnSlotOccupantClearsSlot() {
        let entry = storeCacheEntry()

        entry.webViewWebContentProcessDidTerminate(entry)

        XCTAssertFalse(CheckoutWebView.preloadCache.contains(entry))
        XCTAssertEqual(
            CheckoutWebView.preloadCache.state,
            .failed(reason: .webContentUnavailable, message: "Web content process terminated.")
        )
    }

    func test_WebContentProcessTerminationOnBackgroundedPreloadDoesNotDeliverLifecycleFailure() {
        let entry = storeCacheEntry()
        let delegate = MockCheckoutWebViewDelegate()
        entry.viewDelegate = delegate

        entry.webViewWebContentProcessDidTerminate(entry)

        XCTAssertNil(delegate.errorReceived)
        XCTAssertEqual(delegate.failureCount, 0)
    }

    func test_WebContentProcessTerminationOnPresentedSlotOccupantClearsSlot() throws {
        let entry = storeCacheEntry()
        entry.hasBeenPresented = true
        let delegate = MockCheckoutWebViewDelegate()
        entry.viewDelegate = delegate

        entry.webViewWebContentProcessDidTerminate(entry)

        XCTAssertFalse(CheckoutWebView.preloadCache.contains(entry))
        XCTAssertEqual(CheckoutWebView.preloadCache.state, .idle(reason: .invalidated))
        XCTAssertEqual(try XCTUnwrap(delegate.errorReceived).code, .webContentProcessTerminated)
    }

    func test_CompleteOnSlotOccupantClearsSlot() async {
        let entry = storeCacheEntry()

        _ = await entry.defaultsClient.process(ecCompleteBody())

        XCTAssertFalse(CheckoutWebView.preloadCache.contains(entry))
        XCTAssertEqual(CheckoutWebView.preloadCache.state, .idle(reason: .invalidated))
    }

    func test_CompleteOnPresentedViewClearsMatchingReplacementPreload() async {
        let presented = storeCacheEntry()
        presented.load(checkout: url)
        presented.isPresented = true
        let replacement = CheckoutWebView(entryPoint: nil)
        _ = CheckoutWebView.preloadCache.store(
            replacement,
            for: PreloadKey(url: url, entryPoint: nil)
        )

        _ = await presented.defaultsClient.process(ecCompleteBody())

        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertEqual(CheckoutWebView.preloadCache.state, .idle(reason: .invalidated))
        XCTAssertFalse(replacement.isBridgeAttached)
        XCTAssertTrue(presented.isBridgeAttached)
    }

    // MARK: - Completion finds a preload of its checkout URL, whatever decorated either URL

    func test_CompleteOfCheckoutWithItsOwnAppearanceClearsReplacementPreloadOfSameURL() async throws {
        let configuration = ShopifyCheckout(checkout: url).appearance(.app(.dark())).resolvedConfiguration()
        let controller = CheckoutViewController(checkout: url, configuration: configuration)

        let preload = try await complete(controller, afterPreloading: url)

        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry(), "A completed checkout must not be shown again")
        XCTAssertEqual(preload.state, .idle(reason: .invalidated))
    }

    func test_CompleteOfAcceleratedCheckoutClearsReplacementPreloadOfSameURL() async throws {
        let controller = CheckoutViewController(checkout: url, entryPoint: .acceleratedCheckouts)

        let preload = try await complete(controller, afterPreloading: url)

        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry(), "A completed checkout must not be shown again")
        XCTAssertEqual(preload.state, .idle(reason: .invalidated))
    }

    func test_CompleteAfterTheAppChangesItsAppearanceClearsReplacementPreloadOfSameURL() async throws {
        let controller = CheckoutViewController(checkout: url)

        let preload = try await complete(controller, afterPreloading: url) {
            ShopifyCheckout.configure { $0.appearance = .app(.dark()) }
        }

        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry(), "A completed checkout must not be shown again")
        XCTAssertEqual(preload.state, .idle(reason: .invalidated))
    }

    func test_CompleteOfCheckoutWithItsOwnAppearanceKeepsPreloadOfAnotherURL() async throws {
        let configuration = ShopifyCheckout(checkout: url).appearance(.app(.dark())).resolvedConfiguration()
        let controller = CheckoutViewController(checkout: url, configuration: configuration)
        let otherURL = try XCTUnwrap(URL(string: "https://shopify1.shopify.com/checkouts/cn/456"))

        let preload = try await complete(controller, afterPreloading: otherURL)

        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertEqual(preload.state, .loading)
    }

    func test_TerminalErrorOnSlotOccupantClearsSlot() async {
        let entry = storeCacheEntry()
        let preload = CheckoutPreload(cache: CheckoutWebView.preloadCache)
        let failed = preloadFailureExpectation(for: preload)

        entry.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: ecErrorBody(severity: "unrecoverable"))
        )

        await fulfillment(of: [failed], timeout: 2.0)
        XCTAssertFalse(CheckoutWebView.preloadCache.contains(entry))
    }

    func test_MessageRejectionDoesNotFailBackgroundedPreload() {
        ShopifyCheckout.configure { $0.allowedMessageOrigins = ["https://trusted.example.com"] }
        let entry = storeCacheEntry()
        entry.loadedCheckoutURL = url
        entry.messageOrigin = { _ in
            MessageOrigin(scheme: "https", host: "evil.example.com", port: nil)
        }
        let delegate = MockCheckoutWebViewDelegate()
        entry.viewDelegate = delegate

        entry.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: ecReadyBody())
        )

        XCTAssertTrue(CheckoutWebView.preloadCache.contains(entry))
        XCTAssertEqual(CheckoutWebView.preloadCache.state, .loading)
        XCTAssertNil(delegate.errorReceived)
    }

    func test_ChildFrameRejectionDoesNotFailBackgroundedPreload() {
        let entry = storeCacheEntry()
        entry.messageIsMainFrame = { _ in false }
        entry.messageOrigin = { _ in
            MessageOrigin(scheme: "https", host: "checkout.example.com", port: nil)
        }
        let delegate = MockCheckoutWebViewDelegate()
        entry.viewDelegate = delegate

        entry.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: ecReadyBody())
        )

        XCTAssertTrue(CheckoutWebView.preloadCache.contains(entry))
        XCTAssertEqual(CheckoutWebView.preloadCache.state, .loading)
        XCTAssertNil(delegate.errorReceived)
    }

    func test_TerminalErrorOnBackgroundedPreloadDoesNotDeliverLifecycleFailure() async {
        let entry = storeCacheEntry()
        let preload = CheckoutPreload(cache: CheckoutWebView.preloadCache)
        let preloadFailed = preloadFailureExpectation(for: preload)
        let delegate = MockCheckoutWebViewDelegate()
        let didFail = expectation(description: "view delegate does not receive failure")
        didFail.isInverted = true
        delegate.didFailWithErrorExpectation = didFail
        entry.viewDelegate = delegate

        entry.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: ecErrorBody(severity: "unrecoverable"))
        )

        await fulfillment(of: [preloadFailed], timeout: 2.0)
        await fulfillment(of: [didFail], timeout: 0.1)
        XCTAssertEqual(delegate.failureCount, 0)
    }

    func test_WebContentProcessTerminationAfterTerminalErrorOnBackgroundedPreloadDoesNotDeliverLifecycleFailure() async {
        let entry = storeCacheEntry()
        let preload = CheckoutPreload(cache: CheckoutWebView.preloadCache)
        let preloadFailed = preloadFailureExpectation(for: preload)
        let delegate = MockCheckoutWebViewDelegate()
        let didFail = expectation(description: "view delegate does not receive failure")
        didFail.isInverted = true
        delegate.didFailWithErrorExpectation = didFail
        entry.viewDelegate = delegate

        entry.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: ecErrorBody(severity: "unrecoverable"))
        )
        await fulfillment(of: [preloadFailed], timeout: 2.0)

        entry.webViewWebContentProcessDidTerminate(entry)

        await fulfillment(of: [didFail], timeout: 0.1)
        XCTAssertEqual(delegate.failureCount, 0)
        XCTAssertEqual(
            CheckoutWebView.preloadCache.state,
            .failed(reason: .protocolError, message: "Checkout sent a terminal protocol error.")
        )
    }

    func test_TerminalErrorOnPresentedSlotOccupantClearsSlot() async {
        let entry = storeCacheEntry()
        entry.hasBeenPresented = true
        let delegate = MockCheckoutWebViewDelegate()
        let didFail = expectation(description: "view delegate receives failure")
        delegate.didFailWithErrorExpectation = didFail
        entry.viewDelegate = delegate

        entry.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: ecErrorBody(severity: "unrecoverable"))
        )

        await fulfillment(of: [didFail], timeout: 2.0)
        XCTAssertFalse(CheckoutWebView.preloadCache.contains(entry))
    }

    func test_RetainingPresentedPreloadRearmsExpiryForOriginalTTL() {
        let entry = storeCacheEntry()
        let key = PreloadKey(url: url, entryPoint: nil)

        XCTAssertTrue(CheckoutWebView.preloadCache.hasActiveExpiryTimer())
        XCTAssertIdentical(CheckoutWebView.preloadCache.view(for: key), entry)
        XCTAssertFalse(CheckoutWebView.preloadCache.hasActiveExpiryTimer())

        XCTAssertTrue(CheckoutWebView.preloadCache.retainAfterPresentation(entry))
        XCTAssertTrue(CheckoutWebView.preloadCache.hasActiveExpiryTimer())
    }

    func test_PresentationDidEndWhenRetainingViewClearsPresentationCallbacks() {
        let entry = storeCacheEntry()
        let key = PreloadKey(url: url, entryPoint: nil)
        XCTAssertIdentical(CheckoutWebView.preloadCache.view(for: key), entry)
        let parent = UIView()
        parent.addSubview(entry)
        let delegate = MockCheckoutWebViewDelegate()
        entry.viewDelegate = delegate
        entry.client = MockBridgeClient()
        entry.linkActionProvider = { _ in .handled }

        CheckoutWebView.preloadCache.presentationDidEnd(for: entry)

        XCTAssertTrue(CheckoutWebView.preloadCache.contains(entry))
        XCTAssertTrue(CheckoutWebView.preloadCache.hasActiveExpiryTimer())
        XCTAssertNil(entry.viewDelegate)
        XCTAssertNil(entry.client)
        XCTAssertNil(entry.linkActionProvider)
        XCTAssertNil(entry.superview)
        XCTAssertTrue(entry.isBridgeAttached)
        withExtendedLifetime(delegate) {}
    }

    func test_PresentationDidEndWhenNotRetainingViewCleansUpViewForDismissal() {
        let entry = storeCacheEntry()
        let key = PreloadKey(url: url, entryPoint: nil)
        XCTAssertIdentical(CheckoutWebView.preloadCache.view(for: key), entry)
        entry.isPresented = true
        let parent = UIView()
        parent.addSubview(entry)
        let delegate = MockCheckoutWebViewDelegate()
        entry.viewDelegate = delegate
        entry.client = MockBridgeClient()
        entry.linkActionProvider = { _ in .handled }
        CheckoutWebView.preloadCache.evict(with: .idle(reason: .invalidated))
        XCTAssertTrue(entry.isBridgeAttached)

        entry.isPresented = false
        CheckoutWebView.preloadCache.presentationDidEnd(for: entry)

        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertNil(entry.viewDelegate)
        XCTAssertNil(entry.client)
        XCTAssertNil(entry.linkActionProvider)
        XCTAssertNil(entry.navigationDelegate)
        XCTAssertNil(entry.uiDelegate)
        XCTAssertNil(entry.superview)
        XCTAssertFalse(entry.isBridgeAttached)
        withExtendedLifetime(delegate) {}
    }

    func test_PresentationDidEndWhenViewIsPresentedAgainKeepsCurrentPresentationCallbacks() {
        let entry = storeCacheEntry()
        let key = PreloadKey(url: url, entryPoint: nil)
        XCTAssertIdentical(CheckoutWebView.preloadCache.view(for: key), entry)
        entry.isPresented = true
        defer { entry.isPresented = false }
        let parent = UIView()
        parent.addSubview(entry)
        let delegate = MockCheckoutWebViewDelegate()
        entry.viewDelegate = delegate
        entry.client = MockBridgeClient()
        entry.linkActionProvider = { _ in .handled }

        CheckoutWebView.preloadCache.presentationDidEnd(for: entry)

        XCTAssertTrue(CheckoutWebView.preloadCache.contains(entry))
        XCTAssertFalse(CheckoutWebView.preloadCache.hasActiveExpiryTimer())
        XCTAssertTrue(entry.viewDelegate === delegate)
        XCTAssertNotNil(entry.client)
        XCTAssertNotNil(entry.linkActionProvider)
        XCTAssertTrue(entry.superview === parent)
        XCTAssertTrue(entry.isBridgeAttached)
    }

    // MARK: - Events from a non-occupant view must not touch the slot

    func test_HTTPErrorOnForeignViewPreservesSlot() {
        let entry = storeCacheEntry()
        let foreign = CheckoutWebView(entryPoint: nil)
        foreign.load(checkout: url)

        _ = foreign.handleResponse(httpResponse(url: foreign.url ?? url, statusCode: 500))

        XCTAssertTrue(CheckoutWebView.preloadCache.contains(entry))
    }

    func test_NavigationFailureOnForeignViewPreservesSlot() {
        let entry = storeCacheEntry()
        let foreign = CheckoutWebView(entryPoint: nil)

        foreign.webView(foreign, didFail: nil, withError: timeoutError())

        XCTAssertTrue(CheckoutWebView.preloadCache.contains(entry))
    }

    func test_WebContentProcessTerminationOnForeignViewPreservesSlot() {
        let entry = storeCacheEntry()
        let foreign = CheckoutWebView(entryPoint: nil)

        foreign.webViewWebContentProcessDidTerminate(foreign)

        XCTAssertTrue(CheckoutWebView.preloadCache.contains(entry))
    }

    func test_CompleteOnForeignViewPreservesSlot() async {
        let entry = storeCacheEntry()
        let foreign = CheckoutWebView(entryPoint: nil)

        _ = await foreign.defaultsClient.process(ecCompleteBody())

        XCTAssertTrue(CheckoutWebView.preloadCache.contains(entry))
    }

    func test_TerminalErrorOnForeignViewPreservesSlot() async {
        let entry = storeCacheEntry()
        let foreign = CheckoutWebView(entryPoint: nil)
        foreign.messageIsMainFrame = { _ in true }
        let delegate = MockCheckoutWebViewDelegate()
        let didFail = expectation(description: "foreign view delegate receives failure")
        delegate.didFailWithErrorExpectation = didFail
        foreign.viewDelegate = delegate

        foreign.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: ecErrorBody(severity: "unrecoverable"))
        )

        await fulfillment(of: [didFail], timeout: 2.0)
        XCTAssertTrue(CheckoutWebView.preloadCache.contains(entry))
    }

    func test_ProvisionalFailureOnForeignViewPreservesSlot() {
        let entry = storeCacheEntry()
        let foreign = CheckoutWebView(entryPoint: nil)

        foreign.webView(foreign, didFailProvisionalNavigation: nil, withError: timeoutError())

        XCTAssertTrue(CheckoutWebView.preloadCache.contains(entry))
    }

    func test_DidFinishOnForeignViewPreservesSlot() {
        let entry = storeCacheEntry()
        let foreign = CheckoutWebView(entryPoint: nil)

        foreign.webView(foreign, didFinish: nil)

        XCTAssertTrue(CheckoutWebView.preloadCache.contains(entry))
    }

    func test_CompleteOfPresentedViewPastItsTTLReportsInvalidatedAtDismissal() async {
        var now = Date(timeIntervalSince1970: 1000)
        let cache = CheckoutWebView.preloadCache
        cache.now = { now }
        defer { cache.now = Date.init }
        let preload = ShopifyCheckout.preload(checkout: url)
        var states: [PreloadState] = []
        preload?.onStateChange = { states.append($0) }
        let view = CheckoutWebView(entryPoint: nil)
        view.messageIsMainFrame = { _ in true }
        view.messageRequestURL = { _ in nil }
        XCTAssertTrue(cache.store(view, for: PreloadKey(url: url, entryPoint: nil)))
        view.load(checkout: url, isPreload: true)
        XCTAssertTrue(CheckoutWebView.for(checkout: url) === view)
        view.isPresented = true
        defer { view.isPresented = false }

        now.addTimeInterval(10 * 60)
        _ = await view.defaultsClient.process(ecCompleteBody())

        XCTAssertFalse(cache.hasEntry())
        XCTAssertEqual(states, [.loading])

        view.isPresented = false
        XCTAssertFalse(cache.retainAfterPresentation(view))
        withExtendedLifetime(preload) {
            XCTAssertEqual(states, [.loading, .idle(reason: .invalidated)])
        }
    }

    func test_PresentedViewRemovedFromCacheReportsItsStateAtDismissal() {
        let preload = ShopifyCheckout.preload(checkout: url)
        var states: [PreloadState] = []
        preload?.onStateChange = { states.append($0) }
        let cache = CheckoutWebView.preloadCache
        let key = PreloadKey(url: url, entryPoint: nil)
        let view = CheckoutWebView(entryPoint: nil)
        XCTAssertTrue(cache.store(view, for: key))
        XCTAssertTrue(cache.view(for: key) === view)
        view.isPresented = true

        cache.evict(with: .idle(reason: .invalidated))

        XCTAssertFalse(cache.hasEntry())
        XCTAssertEqual(states, [.loading])
        view.isPresented = false
        XCTAssertFalse(cache.retainAfterPresentation(view))
        withExtendedLifetime(preload) {
            XCTAssertEqual(states, [.loading, .idle(reason: .invalidated)])
        }
    }

    func test_PreloadingAgainWhilePresentedDropsTheStateHeldForThePreviousCheckout() {
        let firstPreload = ShopifyCheckout.preload(checkout: url)
        var firstStates: [PreloadState] = []
        firstPreload?.onStateChange = { firstStates.append($0) }
        let cache = CheckoutWebView.preloadCache
        let key = PreloadKey(url: url, entryPoint: nil)
        let view = CheckoutWebView(entryPoint: nil)
        XCTAssertTrue(cache.store(view, for: key))
        XCTAssertTrue(cache.view(for: key) === view)
        view.isPresented = true
        cache.evict(with: .idle(reason: .invalidated))

        let secondPreload = ShopifyCheckout.preload(checkout: url)
        var secondStates: [PreloadState] = []
        secondPreload?.onStateChange = { secondStates.append($0) }
        view.isPresented = false
        XCTAssertFalse(cache.retainAfterPresentation(view))

        withExtendedLifetime((firstPreload, secondPreload)) {
            XCTAssertEqual(firstStates, [.loading])
            XCTAssertEqual(secondStates, [.loading])
        }
        XCTAssertTrue(cache.hasEntry())
    }

    func test_PresentedViewPastItsTTLStillHasAnEntry() {
        var now = Date(timeIntervalSince1970: 1000)
        let cache = PreloadCache(now: { now })
        defer { cache.invalidate() }
        let key = PreloadKey(url: url, entryPoint: nil)
        let view = CheckoutWebView(entryPoint: nil)
        XCTAssertTrue(cache.store(view, for: key))
        XCTAssertTrue(cache.view(for: key) === view)
        view.isPresented = true
        now.addTimeInterval(10 * 60)

        XCTAssertTrue(cache.hasEntry())
        XCTAssertTrue(cache.hasEntry(forCheckout: url))
        XCTAssertEqual(cache.state, .loading)

        view.isPresented = false
        XCTAssertFalse(cache.hasEntry(forCheckout: url))
        XCTAssertEqual(cache.state, .idle(reason: .expired))
    }

    // MARK: - Helpers

    /// Shows checkout in `controller`, preloads `preloadURL` while checkout stays open, and then
    /// completes the shown checkout.
    private func complete(
        _ controller: CheckoutViewController,
        afterPreloading preloadURL: URL,
        beforePreload: () -> Void = {}
    ) async throws -> CheckoutPreload {
        let content = try XCTUnwrap(controller.topViewController as? CheckoutWebViewController)
        content.loadViewIfNeeded()
        let presented = try XCTUnwrap(content.checkoutView)
        XCTAssertTrue(presented.isPresented)
        beforePreload()
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: preloadURL))
        XCTAssertFalse(CheckoutWebView.preloadCache.contains(presented))

        _ = await presented.defaultsClient.process(ecCompleteBody())

        withExtendedLifetime(controller) {}
        return preload
    }

    private func storeCacheEntry() -> CheckoutWebView {
        let entry = CheckoutWebView(entryPoint: nil)
        entry.messageIsMainFrame = { _ in true }
        entry.messageRequestURL = { _ in nil }
        // `CheckoutWebView.preload(checkout:)` loads every view it stores as a preload. Mark it so
        // without starting a navigation.
        entry.isPreloadRequest = true
        _ = CheckoutWebView.preloadCache.store(entry, for: PreloadKey(url: url, entryPoint: nil))
        return entry
    }

    private func httpResponse(url link: URL, statusCode: Int) -> HTTPURLResponse {
        HTTPURLResponse(url: link, statusCode: statusCode, httpVersion: nil, headerFields: nil)!
    }

    private func timeoutError() -> NSError {
        NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut)
    }

    private func ecCompleteBody() -> String {
        """
        {"jsonrpc":"2.0","method":"ec.complete","params":{"checkout":{"currency":"USD","id":"c-1","line_items":[],"links":[],"status":"completed","totals":[],"ucp":{"payment_handlers":{},"version":"\(EmbeddedCheckoutProtocol.specVersion)"}}}}
        """
    }

    private func ecReadyBody() -> String {
        #"{"jsonrpc":"2.0","method":"ec.ready","id":"r1","params":{"delegate":[]}}"#
    }

    private func preloadFailureExpectation(for preload: CheckoutPreload) -> XCTestExpectation {
        let failed = expectation(description: "preload transitions to protocol failure")
        preload.onStateChange = { state in
            if state == .failed(
                reason: .protocolError,
                message: "Checkout sent a terminal protocol error."
            ) {
                failed.fulfill()
            }
        }
        return failed
    }

    private func ecErrorBody(severity: String) -> String {
        """
        {"jsonrpc":"2.0","method":"ec.error","params":{"error":{"ucp":{"status":"error","version":"\(EmbeddedCheckoutProtocol.specVersion)"},"messages":[{"type":"error","code":"session_failed","content":"Session failed","severity":"\(severity)"}]}}}
        """
    }
}
