import CheckoutKitTelemetry
import EmbeddedCheckoutProtocol
@testable import ShopifyCheckoutKit
import WebKit
import XCTest

@MainActor
class CheckoutWebViewTests: XCTestCase {
    private var view: CheckoutWebView!
    private var mockDelegate: MockCheckoutWebViewDelegate!
    private var telemetryRecorder: MockCheckoutTelemetryRecorder!
    private var url = URL(string: "https://shopify1.shopify.com/checkouts/cn/123")!

    override func setUp() async throws {
        try await super.setUp()
        telemetryRecorder = MockCheckoutTelemetryRecorder()
        CheckoutTelemetry.overrideRecorderForTesting(telemetryRecorder)
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        CheckoutWebView.invalidate()
        view = CheckoutWebView.for(checkout: url)
        mockDelegate = MockCheckoutWebViewDelegate()
        view.viewDelegate = mockDelegate
        view.checkoutBridge = MockCheckoutBridge.self
        view.messageIsMainFrame = { _ in true }
        view.messageRequestURL = { _ in nil }
        MockCheckoutBridge.reset()
    }

    override func tearDown() async throws {
        view.viewDelegate = nil
        CheckoutWebView.invalidate()
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        CheckoutTelemetry.overrideRecorderForTesting(nil)
        try await super.tearDown()
    }

    func testCorrectlyConfiguresWebview() {
        XCTAssertEqual(view.configuration.applicationNameForUserAgent, CheckoutBridge.applicationName)
        XCTAssertTrue(view.configuration.allowsInlineMediaPlayback)
    }

    func testRecordsHTTPFailureWithoutResponseData() throws {
        view.load(checkout: url)
        let link = try XCTUnwrap(view.url)
        let response = try XCTUnwrap(HTTPURLResponse(url: link, statusCode: 503, httpVersion: nil, headerFields: nil))

        _ = view.handleResponse(response)

        XCTAssertEqual(telemetryRecorder.errors.count, 1)
        XCTAssertEqual(telemetryRecorder.errors[0].category, .http)
        XCTAssertEqual(telemetryRecorder.errors[0].stage, .load)
        XCTAssertEqual(telemetryRecorder.errors[0].code, .server)
        XCTAssertTrue(telemetryRecorder.errors[0].retryable)
        XCTAssertFalse(telemetryRecorder.errors[0].isRetry)
    }

    func testImplementsWKNavigationDelegatePolicySelectors() {
        let navigationActionSelector = NSSelectorFromString("webView:decidePolicyForNavigationAction:decisionHandler:")
        let navigationResponseSelector = NSSelectorFromString("webView:decidePolicyForNavigationResponse:decisionHandler:")

        XCTAssertTrue(view.responds(to: navigationActionSelector))
        XCTAssertTrue(view.responds(to: navigationResponseSelector))
    }

    func testDetachBridgeIsIdempotent() {
        XCTAssertTrue(view.isBridgeAttached)

        view.detachBridge()
        view.detachBridge()

        XCTAssertFalse(view.isBridgeAttached)
    }

    func testDetachBridgeWaitsUntilCheckoutIsNoLongerPresented() {
        view.isPresented = true

        view.detachBridge()

        XCTAssertTrue(view.isBridgeAttached)

        view.isPresented = false
        view.detachBridge()

        XCTAssertFalse(view.isBridgeAttached)
    }

    func testHTTPSLinkIsAllowed() throws {
        let link = try XCTUnwrap(URL(string: "https://www.shopify.com/legal/privacy/app-users"))
        let received = expectation(description: "policy decided")

        view.webView(view, decidePolicyFor: MockExternalNavigationAction(url: link)) { policy in
            XCTAssertEqual(policy, .allow)
            received.fulfill()
        }

        wait(for: [received], timeout: 2.0)
    }

    func testDeepLinkIsCancelledAfterAttemptingUIApplicationOpen() throws {
        let link = try XCTUnwrap(URL(string: "unhandled-scheme://nowhere"))
        let handler = MockExternalURLHandler(didOpen: false)
        view.externalURLHandler = handler
        let received = expectation(description: "policy decided")

        view.webView(view, decidePolicyFor: MockExternalNavigationAction(url: link)) { policy in
            XCTAssertEqual(policy, .cancel, "Deep link navigation should not continue in the checkout WebView")
            received.fulfill()
        }

        wait(for: [received], timeout: 2.0)
        XCTAssertEqual(handler.openedURL, link, "The deep link should be routed through the external URL handler")
    }

    func testDeepLinkIsCancelledAndOpenedExternallyWhenExternalHandlerOpens() throws {
        let link = try XCTUnwrap(URL(string: "tel:+15555551234"))
        let handler = MockExternalURLHandler(didOpen: true)
        view.externalURLHandler = handler
        let received = expectation(description: "policy decided")

        view.webView(view, decidePolicyFor: MockExternalNavigationAction(url: link)) { policy in
            XCTAssertEqual(policy, .cancel, "An externally opened deep link must not also navigate the webview")
            received.fulfill()
        }

        wait(for: [received], timeout: 2.0)
        XCTAssertEqual(handler.openedURL, link, "The deep link should be opened via the external URL handler exactly once")
    }

    func testDeepLinkHandledByLinkActionProviderIsNotOpenedExternally() throws {
        let link = try XCTUnwrap(URL(string: "myapp://checkout"))
        let handler = MockExternalURLHandler(didOpen: true)
        view.externalURLHandler = handler
        var handledLink: CheckoutLink?
        view.linkActionProvider = { checkoutLink in
            handledLink = checkoutLink
            return .handled
        }
        let received = expectation(description: "policy decided")

        view.webView(view, decidePolicyFor: MockExternalNavigationAction(url: link)) { policy in
            XCTAssertEqual(policy, .cancel)
            received.fulfill()
        }

        wait(for: [received], timeout: 2.0)
        XCTAssertEqual(handledLink?.url, link)
        XCTAssertNil(handler.openedURL)
    }

    func testDeepLinkCanceledByLinkActionProviderIsNotOpenedExternally() throws {
        let link = try XCTUnwrap(URL(string: "myapp://checkout"))
        let handler = MockExternalURLHandler(didOpen: true)
        view.externalURLHandler = handler
        view.linkActionProvider = { _ in .cancel }
        let received = expectation(description: "policy decided")

        view.webView(view, decidePolicyFor: MockExternalNavigationAction(url: link)) { policy in
            XCTAssertEqual(policy, .cancel)
            received.fulfill()
        }

        wait(for: [received], timeout: 2.0)
        XCTAssertNil(handler.openedURL)
    }

    func testHTTPSubframeRequestIsAllowed() throws {
        let link = try XCTUnwrap(URL(string: "https://shopify1.shopify.com/checkouts/cn/123"))
        let received = expectation(description: "policy decided")

        view.webView(view, decidePolicyFor: MockNavigationAction(url: link)) { policy in
            XCTAssertEqual(policy, .allow)
            received.fulfill()
        }

        wait(for: [received], timeout: 2.0)
    }

    func testInitialHTTPCheckoutLoadIsRejected() throws {
        let insecureURL = try XCTUnwrap(URL(string: "http://shopify1.shopify.com/checkouts/cn/123"))
        let didFail = expectation(description: "checkout failure reported")
        mockDelegate.didFailWithErrorExpectation = didFail

        view.load(checkout: insecureURL)

        wait(for: [didFail], timeout: 2.0)
        let error = try XCTUnwrap(mockDelegate.errorReceived)
        XCTAssertEqual(error.code, .sdkError)
        let underlying = try XCTUnwrap(error.underlyingError)
        XCTAssertTrue(underlying.localizedDescription.contains("requires an HTTPS URL"))
    }

    func testMainFrameHTTPRedirectIsRejected() throws {
        let insecureURL = try XCTUnwrap(URL(string: "http://shopify1.shopify.com/checkouts/cn/123"))
        let policyDecided = expectation(description: "policy decided")
        let didFail = expectation(description: "checkout failure reported")
        mockDelegate.didFailWithErrorExpectation = didFail
        view.navigationIsMainFrame = { _ in true }

        view.webView(view, decidePolicyFor: MockNavigationAction(url: insecureURL)) { policy in
            XCTAssertEqual(policy, .cancel)
            policyDecided.fulfill()
        }

        wait(for: [policyDecided, didFail], timeout: 2.0)
    }

    func test403responseOnCheckoutURLCodeDelegation() throws {
        try view.load(checkout: XCTUnwrap(URL(string: "https://shopify1.shopify.com/checkouts/cn/123")))
        let link = try XCTUnwrap(view.url)
        let didFailWithErrorExpectation = expectation(description: "checkoutViewDidFailWithError was called")

        mockDelegate.didFailWithErrorExpectation = didFailWithErrorExpectation
        view.viewDelegate = mockDelegate

        let urlResponse = try XCTUnwrap(HTTPURLResponse(url: link, statusCode: 403, httpVersion: nil, headerFields: nil))

        let policy = view.handleResponse(urlResponse)
        XCTAssertEqual(policy, .cancel)

        wait(for: [didFailWithErrorExpectation], timeout: 5)
        let error = try XCTUnwrap(mockDelegate.errorReceived)
        XCTAssertEqual(error.code, .httpError)
        XCTAssertEqual(error.message, "forbidden")
        XCTAssertEqual(error.httpStatusCode, 403)
    }

    func testCloudflareManagedChallengeRendersWithoutReportingCheckoutFailure() throws {
        try view.load(checkout: XCTUnwrap(URL(string: "https://shopify1.shopify.com/checkouts/cn/123")))
        view.isPresented = true
        let link = try XCTUnwrap(view.url)
        let didFail = expectation(description: "checkout failure was not reported")
        didFail.isInverted = true
        mockDelegate.didFailWithErrorExpectation = didFail

        let response = try XCTUnwrap(
            HTTPURLResponse(
                url: link,
                statusCode: 403,
                httpVersion: nil,
                headerFields: ["CF-MITIGATED": "  ChAlLeNgE\t"]
            )
        )

        XCTAssertEqual(view.handleResponse(response), .allow)
        wait(for: [didFail], timeout: 0.1)
        XCTAssertNil(mockDelegate.errorReceived)
    }

    func testDifferentCloudflareMitigationValueUsesNormalHTTPErrorHandling() throws {
        try view.load(checkout: url)
        let link = try XCTUnwrap(view.url)
        let didFail = expectation(description: "checkout failure was reported")
        mockDelegate.didFailWithErrorExpectation = didFail
        let response = try XCTUnwrap(
            HTTPURLResponse(
                url: link,
                statusCode: 403,
                httpVersion: nil,
                headerFields: ["cf-mitigated": "block"]
            )
        )

        XCTAssertEqual(view.handleResponse(response), .cancel)

        wait(for: [didFail], timeout: 2)
        XCTAssertEqual(mockDelegate.errorReceived?.code, .httpError)
    }

    func test401responseOnCheckoutURLCodeDelegation() throws {
        try view.load(checkout: XCTUnwrap(URL(string: "https://shopify1.shopify.com/checkouts/cn/123")))
        let link = try XCTUnwrap(view.url)
        let didFailWithErrorExpectation = expectation(description: "checkoutViewDidFailWithError was called")

        mockDelegate.didFailWithErrorExpectation = didFailWithErrorExpectation
        view.viewDelegate = mockDelegate

        let urlResponse = try XCTUnwrap(HTTPURLResponse(url: link, statusCode: 401, httpVersion: nil, headerFields: nil))

        let policy = view.handleResponse(urlResponse)
        XCTAssertEqual(policy, .cancel)

        wait(for: [didFailWithErrorExpectation], timeout: 5)
        let error = try XCTUnwrap(mockDelegate.errorReceived)
        XCTAssertEqual(error.code, .httpError)
        XCTAssertEqual(error.message, "unauthorized")
        XCTAssertEqual(error.httpStatusCode, 401)
    }

    func test404responseOnCheckoutURLCodeDelegation() throws {
        try view.load(checkout: XCTUnwrap(URL(string: "https://shopify1.shopify.com/checkouts/cn/123")))
        let link = try XCTUnwrap(view.url)
        let didFailWithErrorExpectation = expectation(description: "checkoutViewDidFailWithError was called")

        mockDelegate.didFailWithErrorExpectation = didFailWithErrorExpectation
        view.viewDelegate = mockDelegate

        let urlResponse = try XCTUnwrap(HTTPURLResponse(url: link, statusCode: 404, httpVersion: nil, headerFields: nil))

        let policy = view.handleResponse(urlResponse)
        XCTAssertEqual(policy, .cancel)

        wait(for: [didFailWithErrorExpectation], timeout: 5)
        let error = try XCTUnwrap(mockDelegate.errorReceived)
        XCTAssertEqual(error.code, .httpError)
        XCTAssertEqual(error.message, "not found")
        XCTAssertEqual(error.httpStatusCode, 404)
    }

    func test410responseOnCheckoutURLCodeDelegation() throws {
        try view.load(checkout: XCTUnwrap(URL(string: "https://shopify1.shopify.com/checkouts/cn/123")))
        let link = try XCTUnwrap(view.url)
        let didFailWithErrorExpectation = expectation(description: "checkoutViewDidFailWithError was called")

        mockDelegate.didFailWithErrorExpectation = didFailWithErrorExpectation
        view.viewDelegate = mockDelegate

        let urlResponse = try XCTUnwrap(HTTPURLResponse(url: link, statusCode: 410, httpVersion: nil, headerFields: nil))

        let policy = view.handleResponse(urlResponse)
        XCTAssertEqual(policy, .cancel)

        wait(for: [didFailWithErrorExpectation], timeout: 5)
        let error = try XCTUnwrap(mockDelegate.errorReceived)
        XCTAssertEqual(error.code, .cartExpired)
        XCTAssertEqual(error.message, HTTPURLResponse.localizedString(forStatusCode: 410))
        XCTAssertEqual(error.httpStatusCode, 410)
    }

    func test5XXResponsesEmitHTTPError() throws {
        try view.load(checkout: XCTUnwrap(URL(string: "https://shopify1.shopify.com/checkouts/cn/123")))
        let link = try XCTUnwrap(view.url)
        view.viewDelegate = mockDelegate

        for statusCode in 500 ... 510 {
            let didFailWithErrorExpectation = expectation(description: "checkoutViewDidFailWithError was called for status code \(statusCode)")
            mockDelegate.didFailWithErrorExpectation = didFailWithErrorExpectation

            let urlResponse = try XCTUnwrap(HTTPURLResponse(url: link, statusCode: statusCode, httpVersion: nil, headerFields: nil))

            let policy = view.handleResponse(urlResponse)
            XCTAssertEqual(policy, .cancel, "Policy should be .cancel for status code \(statusCode)")

            wait(for: [didFailWithErrorExpectation], timeout: 3)
            guard let receivedError = mockDelegate.errorReceived else {
                XCTFail("Expected to receive a `CheckoutError` for status code \(statusCode)")
                return
            }

            XCTAssertEqual(receivedError.code, .httpError)
            XCTAssertEqual(receivedError.httpStatusCode, statusCode)

            mockDelegate.didFailWithErrorExpectation = nil
            mockDelegate.errorReceived = nil
        }
    }

    func testNormalresponseOnNonCheckoutURLCodeDelegation() throws {
        let link = try XCTUnwrap(URL(string: "https://shopify.com/resource_url"))
        let didFailWithErrorExpectation = expectation(description: "checkoutViewDidFailWithError was not called")
        didFailWithErrorExpectation.isInverted = true

        mockDelegate.didFailWithErrorExpectation = didFailWithErrorExpectation
        view.viewDelegate = mockDelegate

        let urlResponse = try XCTUnwrap(HTTPURLResponse(url: link, statusCode: 410, httpVersion: nil, headerFields: nil))

        let policy = view.handleResponse(urlResponse)
        XCTAssertEqual(policy, .allow)

        waitForExpectations(timeout: 0.5, handler: nil)
    }

    func testForReturnsNewWebView() throws {
        let url = try XCTUnwrap(URL(string: "https://shopify1.shopify.com/checkouts/cn/123"))
        let firstView = CheckoutWebView.for(checkout: url)
        let secondView = CheckoutWebView.for(checkout: url)

        XCTAssertNotEqual(firstView, secondView)
        XCTAssertTrue(firstView.isBridgeAttached)
        XCTAssertTrue(secondView.isBridgeAttached)
    }

    func testPreloadLoadsWithShopifyPurposeHeader() {
        let webView = LoadedRequestObservableWebView()

        webView.load(checkout: url, isPreload: true)

        XCTAssertEqual(webView.lastLoadedURLRequest?.value(forHTTPHeaderField: "Shopify-Purpose"), "prefetch")
        XCTAssertTrue(webView.isPreloadRequest)
    }

    func testNormalLoadDoesNotUsePreloadHeader() {
        let webView = LoadedRequestObservableWebView()

        webView.load(checkout: url)

        XCTAssertNil(webView.lastLoadedURLRequest?.value(forHTTPHeaderField: "Shopify-Purpose"))
        XCTAssertFalse(webView.isPreloadRequest)
    }

    func testPreloadDoesNotUseHeaderWhenPreloadingDisabled() {
        ShopifyCheckout.configure { $0.preloading.enabled = false }
        let webView = LoadedRequestObservableWebView()

        webView.load(checkout: url, isPreload: true)

        XCTAssertNil(webView.lastLoadedURLRequest?.value(forHTTPHeaderField: "Shopify-Purpose"))
        XCTAssertFalse(webView.isPreloadRequest)
    }

    func testPreloadCachesWebViewForMatchingPresent() {
        ShopifyCheckout.preload(checkout: url)
        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertTrue(CheckoutWebView.preloadCache.hasActiveKeepAlive())

        let cached = CheckoutWebView.for(checkout: CheckoutURLDecorator.decorate(url))

        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertFalse(CheckoutWebView.preloadCache.hasActiveKeepAlive())
        XCTAssertNil(cached.superview)
        XCTAssertNotNil(cached.url)
    }

    func testRepeatedPreloadForMatchingCheckoutReplacesCachedWebView() {
        let webView = LoadedRequestObservableWebView()
        let checkoutURL = EmbeddedCheckoutProtocol.url(for: url)
        _ = CheckoutWebView.preloadCache.store(webView, for: PreloadKey(url: checkoutURL, entryPoint: nil))

        CheckoutWebView.preload(checkout: checkoutURL)

        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertFalse(CheckoutWebView.preloadCache.contains(webView))
        XCTAssertFalse(webView.isBridgeAttached)
        XCTAssertNil(webView.lastLoadedURLRequest)
    }

    func testRepeatedPreloadReplacesCacheWithoutDisconnectingPresentedCheckout() {
        let webView = LoadedRequestObservableWebView()
        let checkoutURL = EmbeddedCheckoutProtocol.url(for: url)
        _ = CheckoutWebView.preloadCache.store(webView, for: PreloadKey(url: checkoutURL, entryPoint: nil))
        webView.isPresented = true

        CheckoutWebView.preload(checkout: checkoutURL)

        XCTAssertFalse(CheckoutWebView.preloadCache.contains(webView))
        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertTrue(webView.isBridgeAttached)
        XCTAssertNil(webView.lastLoadedURLRequest)
    }

    func testPresentingMatchingCheckoutReusesCachedWebViewWithoutEvictingIt() {
        ShopifyCheckout.preload(checkout: url)
        let first = CheckoutWebView.for(checkout: CheckoutURLDecorator.decorate(url))
        let second = CheckoutWebView.for(checkout: CheckoutURLDecorator.decorate(url))

        XCTAssertTrue(first === second)
        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())
    }

    func testMatchingPresentLogsTheCacheHitThroughTheConfiguredLoggerAtDebugLevel() {
        withRecordingLogger(logLevel: .debug) { logger in
            // Keep this literal independent from preloadCacheHitLogMessage: the sample parses
            // this exact diagnostic across the SDK boundary.
            let expectedMessage = "Presenting preloaded checkout from cache"
            ShopifyCheckout.preload(checkout: url)
            CheckoutWebView.preloadCache.transition(to: .ready)

            XCTAssertFalse(logger.messages.contains(expectedMessage))

            _ = CheckoutWebView.for(checkout: CheckoutURLDecorator.decorate(url))

            XCTAssertEqual(logger.messages.filter { $0 == expectedMessage }.count, 1)
        }
    }

    func testMatchingPresentDoesNotLogTheCacheHitBeforePreloadIsReady() {
        withRecordingLogger(logLevel: .debug) { logger in
            ShopifyCheckout.preload(checkout: url)

            _ = CheckoutWebView.for(checkout: CheckoutURLDecorator.decorate(url))

            XCTAssertFalse(logger.messages.contains(CheckoutWebView.preloadCacheHitLogMessage))
        }
    }

    func testMatchingPresentDoesNotLogTheCacheHitThroughTheConfiguredLoggerAboveDebugLevel() {
        withRecordingLogger(logLevel: .warn) { logger in
            ShopifyCheckout.preload(checkout: url)
            CheckoutWebView.preloadCache.transition(to: .ready)

            _ = CheckoutWebView.for(checkout: CheckoutURLDecorator.decorate(url))

            XCTAssertFalse(logger.messages.contains(CheckoutWebView.preloadCacheHitLogMessage))
        }
    }

    func testFreshPresentDoesNotLogTheCacheHit() {
        withRecordingLogger(logLevel: .debug) { logger in
            _ = CheckoutWebView.for(checkout: CheckoutURLDecorator.decorate(url))

            XCTAssertFalse(logger.messages.contains(CheckoutWebView.preloadCacheHitLogMessage))
        }
    }

    func testPresentWithDifferentURLDoesNotReusePreloadedWebView() throws {
        try withRecordingLogger(logLevel: .debug) { logger in
            ShopifyCheckout.preload(checkout: url)
            CheckoutWebView.preloadCache.transition(to: .ready)
            let otherURL = try XCTUnwrap(URL(string: "https://shopify1.shopify.com/checkouts/cn/456"))

            let fresh = CheckoutWebView.for(checkout: EmbeddedCheckoutProtocol.url(for: otherURL))

            XCTAssertNil(fresh.url)
            XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry())
            XCTAssertFalse(CheckoutWebView.preloadCache.hasActiveKeepAlive())
            XCTAssertFalse(logger.messages.contains(CheckoutWebView.preloadCacheHitLogMessage))
        }
    }

    func testEvictingAPresentedPreloadLogsTheHeldStateThroughTheConfiguredLogger() {
        withRecordingLogger(logLevel: .debug) { logger in
            // Keep this literal independent from preloadStateHeldLogMessage: the sample parses
            // this exact diagnostic across the SDK boundary.
            let expectedMessage = "Holding preload state until checkout is dismissed"
            ShopifyCheckout.preload(checkout: url)
            let view = CheckoutWebView.for(checkout: CheckoutURLDecorator.decorate(url))
            view.isPresented = true
            defer { view.isPresented = false }

            CheckoutWebView.preloadCache.evict(with: .idle(reason: .invalidated))

            XCTAssertTrue(logger.messages.contains(expectedMessage))
        }
    }

    func testEvictingAPresentedPreloadDoesNotLogTheHeldStateThroughTheConfiguredLoggerAboveDebugLevel() {
        withRecordingLogger(logLevel: .warn) { logger in
            ShopifyCheckout.preload(checkout: url)
            let view = CheckoutWebView.for(checkout: CheckoutURLDecorator.decorate(url))
            view.isPresented = true
            defer { view.isPresented = false }

            CheckoutWebView.preloadCache.evict(with: .idle(reason: .invalidated))

            XCTAssertFalse(logger.messages.contains(CheckoutWebView.preloadStateHeldLogMessage))
        }
    }

    func testEvictingABackgroundPreloadDoesNotLogTheHeldState() {
        withRecordingLogger(logLevel: .debug) { logger in
            ShopifyCheckout.preload(checkout: url)

            CheckoutWebView.preloadCache.evict(with: .idle(reason: .invalidated))

            XCTAssertFalse(logger.messages.contains(CheckoutWebView.preloadStateHeldLogMessage))
        }
    }

    private func withRecordingLogger(
        logLevel: LogLevel,
        perform: (RecordingLogger) throws -> Void
    ) rethrows {
        let originalConfiguration = ShopifyCheckout.configuration
        defer { ShopifyCheckout.configure { $0 = originalConfiguration } }
        let logger = RecordingLogger()
        var configuration = originalConfiguration
        configuration.logger = logger
        configuration.logLevel = logLevel
        ShopifyCheckout.configure { $0 = configuration }

        try perform(logger)
    }

    func testPresentWithDifferentEntryPointDoesNotReusePreloadedWebView() {
        CheckoutWebView.preload(checkout: EmbeddedCheckoutProtocol.url(for: url), entryPoint: .acceleratedCheckouts)

        let fresh = CheckoutWebView.for(checkout: EmbeddedCheckoutProtocol.url(for: url), entryPoint: nil)

        XCTAssertNil(fresh.url)
        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertFalse(CheckoutWebView.preloadCache.hasActiveKeepAlive())
    }

    func testClearPreloadClearsPreloadCache() {
        ShopifyCheckout.preload(checkout: url)
        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertTrue(CheckoutWebView.preloadCache.hasActiveKeepAlive())

        ShopifyCheckout.clearPreload()

        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertFalse(CheckoutWebView.preloadCache.hasActiveKeepAlive())
    }

    func testStalePreloadCacheIsRejectedImmediately() {
        let staleCreatedAt = Date(timeIntervalSinceNow: -6 * 60)
        CheckoutWebView.preload(checkout: EmbeddedCheckoutProtocol.url(for: url), createdAt: staleCreatedAt)

        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertFalse(CheckoutWebView.preloadCache.hasActiveKeepAlive())

        let fresh = CheckoutWebView.for(checkout: EmbeddedCheckoutProtocol.url(for: url))

        XCTAssertNil(fresh.url)
        XCTAssertTrue(fresh.isBridgeAttached)
        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertFalse(CheckoutWebView.preloadCache.hasActiveKeepAlive())
    }

    func testPreloadCacheExpiresAndStopsKeepAlive() {
        let nearlyStaleCreatedAt = Date(timeIntervalSinceNow: -(5 * 60 - 1))
        CheckoutWebView.preload(checkout: EmbeddedCheckoutProtocol.url(for: url), createdAt: nearlyStaleCreatedAt)
        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertTrue(CheckoutWebView.preloadCache.hasActiveKeepAlive())

        let expired = expectation(description: "preload cache expired")
        let deadline = Date(timeIntervalSinceNow: 3)
        func pollForExpiry() {
            if !CheckoutWebView.preloadCache.hasEntry(), !CheckoutWebView.preloadCache.hasActiveKeepAlive() {
                expired.fulfill()
            } else if Date() < deadline {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                    Task { @MainActor in
                        pollForExpiry()
                    }
                }
            }
        }

        pollForExpiry()

        wait(for: [expired], timeout: 3)
    }

    func testPreloadKeepAliveFailureInvalidatesCache() {
        let webView = ThrowingEvaluateJavaScriptWebView()
        _ = CheckoutWebView.preloadCache.store(webView, for: PreloadKey(url: EmbeddedCheckoutProtocol.url(for: url), entryPoint: nil))
        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertTrue(CheckoutWebView.preloadCache.hasActiveKeepAlive())

        let invalidated = expectation(description: "preload cache invalidated")
        let deadline = Date(timeIntervalSinceNow: 2)
        func pollForInvalidation() {
            if !CheckoutWebView.preloadCache.hasEntry(), !CheckoutWebView.preloadCache.hasActiveKeepAlive() {
                invalidated.fulfill()
            } else if Date() < deadline {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                    Task { @MainActor in
                        pollForInvalidation()
                    }
                }
            }
        }

        pollForInvalidation()

        wait(for: [invalidated], timeout: 3)
    }

    func testClearPreloadDetachesCachedPreloadedWebView() {
        ShopifyCheckout.preload(checkout: url)
        let cached = CheckoutWebView.for(checkout: CheckoutURLDecorator.decorate(url))
        XCTAssertTrue(cached.isBridgeAttached)

        ShopifyCheckout.clearPreload()

        XCTAssertFalse(cached.isBridgeAttached)
        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry())
    }

    func testHTTPErrorInvalidatesPreloadCache() throws {
        ShopifyCheckout.preload(checkout: url)
        let cached = CheckoutWebView.for(checkout: CheckoutURLDecorator.decorate(url))
        let link = try XCTUnwrap(cached.url)
        let response = try XCTUnwrap(HTTPURLResponse(url: link, statusCode: 403, httpVersion: nil, headerFields: nil))

        _ = cached.handleResponse(response)

        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry())
    }

    func testCheckoutURLLogsRedactSensitiveValues() throws {
        let originalLogger = OSLogger.shared
        let logger = TestableOSLogger(prefix: "ShopifyCheckoutKit", logLevel: .debug)
        OSLogger.shared = logger.logger
        defer { OSLogger.shared = originalLogger }

        let sensitiveURL = try XCTUnwrap(
            URL(
                string: "https://buyer:secret@shopify1.shopify.com/checkouts/cn/123?ec_version=caller-supplied&ec_auth=test-jwt-token&ec_delegate=payment.instruments_change&checkout[email]=buyer@example.com#fragment"
            )
        )

        view.load(checkout: sensitiveURL)

        let combinedLogs = logger.capturedMessages.map(\.message).joined(separator: "\n")
        XCTAssertFalse(combinedLogs.contains("secret"))
        XCTAssertFalse(combinedLogs.contains("test-jwt-token"))
        XCTAssertFalse(combinedLogs.contains("buyer@example.com"))
        XCTAssertFalse(combinedLogs.contains("fragment"))
        XCTAssertTrue(combinedLogs.contains("ec_auth=redacted"))
        XCTAssertTrue(combinedLogs.contains("checkout%5Bemail%5D=redacted"))
    }

    func testCheckoutURLLogsRedactOAuthQueryItemsAndKeepBenignItems() throws {
        let originalLogger = OSLogger.shared
        let logger = TestableOSLogger(prefix: "ShopifyCheckoutKit", logLevel: .debug)
        OSLogger.shared = logger.logger
        defer { OSLogger.shared = originalLogger }

        let sensitiveURL = try XCTUnwrap(
            URL(
                string: "https://example.test/callback?code=authorization-code&state=opaque-state&locale=en"
            )
        )

        view.load(checkout: sensitiveURL)

        let combinedLogs = logger.capturedMessages.map(\.message).joined(separator: "\n")
        XCTAssertFalse(combinedLogs.contains("authorization-code"))
        XCTAssertFalse(combinedLogs.contains("opaque-state"))
        XCTAssertTrue(combinedLogs.contains("code=redacted"))
        XCTAssertTrue(combinedLogs.contains("state=redacted"))
        XCTAssertTrue(combinedLogs.contains("locale=en"))
    }

    func testWebViewDidFailWithError() throws {
        let url = try XCTUnwrap(URL(string: "https://shopify1.shopify.com/checkouts/cn/123"))
        let view = CheckoutWebView.for(checkout: url)
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut, userInfo: nil)

        let didFailWithErrorExpectation = expectation(description: "checkoutViewDidFailWithError was called")

        mockDelegate.didFailWithErrorExpectation = didFailWithErrorExpectation
        view.viewDelegate = mockDelegate

        view.webView(view, didFail: nil, withError: error)

        wait(for: [didFailWithErrorExpectation], timeout: 5)
        let receivedError = try XCTUnwrap(mockDelegate.errorReceived)
        XCTAssertEqual(receivedError.code, .networkError)
        let nsError = try XCTUnwrap(receivedError.underlyingError as NSError?)
        XCTAssertEqual(nsError.domain, NSURLErrorDomain)
        XCTAssertEqual(nsError.code, NSURLErrorTimedOut)
    }

    func testWebViewDidFailWithNonretryableError() throws {
        let url = try XCTUnwrap(URL(string: "http://shopify1.shopify.com/checkouts/cn/123"))
        let view = CheckoutWebView.for(checkout: url)
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorBadURL, userInfo: nil)

        let didFailWithErrorExpectation = expectation(description: "checkoutViewDidFailWithError was called")
        mockDelegate.didFailWithErrorExpectation = didFailWithErrorExpectation
        view.viewDelegate = mockDelegate

        view.webView(view, didFail: nil, withError: error)

        wait(for: [didFailWithErrorExpectation], timeout: 5)
        let receivedError = try XCTUnwrap(mockDelegate.errorReceived)
        XCTAssertEqual(receivedError.code, .unknown)
        XCTAssertEqual(receivedError.underlyingError as NSError?, error)
    }

    func testWebContentProcessTerminationEmitsLifecycleFailure() throws {
        view.webViewWebContentProcessDidTerminate(view)

        let error = try XCTUnwrap(mockDelegate.errorReceived)
        XCTAssertEqual(error.code, .webContentProcessTerminated)
        XCTAssertEqual(error.message, "Web content process terminated.")
        XCTAssertNil(error.underlyingError)
    }

    func testWebContentProcessTerminationDuringRetryRecordsIsRetry() throws {
        view.load(checkout: url)
        let initialNavigation = try XCTUnwrap(view.checkoutNavigation)
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut, userInfo: nil)
        view.webView(view, didFailProvisionalNavigation: initialNavigation, withError: error)
        XCTAssertEqual(telemetryRecorder.navigationRetries.map(\.result), [.started])

        view.webViewWebContentProcessDidTerminate(view)

        let metric = try XCTUnwrap(telemetryRecorder.errors.last(where: { $0.category == .renderProcess }))
        XCTAssertTrue(metric.isRetry)
    }

    @MainActor
    func testDecodeErrorUsesRecorderInstalledAtEventTime() async throws {
        _ = view.defaultsClient // Builds the decode-error closure under the setUp recorder.
        let lateRecorder = MockCheckoutTelemetryRecorder()
        CheckoutTelemetry.overrideRecorderForTesting(lateRecorder)

        let body = #"{"jsonrpc":"2.0","method":"ec.complete","params":{"unexpected":true}}"#
        view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: body))

        for _ in 0 ..< 100 where lateRecorder.decodeErrors.isEmpty {
            try await Task.sleep(nanoseconds: 10_000_000)
        }

        XCTAssertEqual(lateRecorder.decodeErrors.map(\.failureType), [.params])
        XCTAssertTrue(
            telemetryRecorder.decodeErrors.isEmpty,
            "Decode errors must reach the recorder installed at event time, not capture time"
        )
    }

    @MainActor
    func testTerminalErrorWithMalformedParamsRecordsParamsDecodeError() async throws {
        let body = #"{"jsonrpc":"2.0","method":"ec.error","params":{"bogus":true}}"#
        view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: body))

        for _ in 0 ..< 100 where telemetryRecorder.decodeErrors.isEmpty {
            try await Task.sleep(nanoseconds: 10_000_000)
        }

        XCTAssertEqual(telemetryRecorder.decodeErrors.map(\.failureType), [.params])
        XCTAssertEqual(telemetryRecorder.decodeErrors.first?.method.rawValue, "ec.error")
    }

    func testWebViewDoesNotEmitDidFailForCancelledRedirect() throws {
        let url = try XCTUnwrap(URL(string: "https://shopify1.shopify.com/checkouts/cn/123"))
        let view = CheckoutWebView.for(checkout: url)
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorCancelled, userInfo: nil)

        view.viewDelegate = mockDelegate
        view.webView(view, didFail: nil, withError: error)

        XCTAssertNil(mockDelegate.errorReceived)
    }

    func testWebViewRetriesRetryableInitialProvisionalFailureOnce() throws {
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut, userInfo: nil)
        view.load(checkout: url)
        let initialNavigation = try XCTUnwrap(view.checkoutNavigation)

        view.webView(view, didFailProvisionalNavigation: initialNavigation, withError: error)

        let retryNavigation = try XCTUnwrap(view.checkoutNavigation)
        XCTAssertFalse(retryNavigation === initialNavigation)
        XCTAssertNil(mockDelegate.errorReceived)

        let didFailWithErrorExpectation = expectation(description: "checkoutViewDidFailWithError was called")
        mockDelegate.didFailWithErrorExpectation = didFailWithErrorExpectation

        view.webView(view, didFailProvisionalNavigation: retryNavigation, withError: error)

        wait(for: [didFailWithErrorExpectation], timeout: 5)
        XCTAssertEqual(telemetryRecorder.navigationRetries.map(\.result), [.started, .failed])
        XCTAssertEqual(telemetryRecorder.navigationRetries.map(\.reason), [.timeout, .timeout])
        let finalError = try XCTUnwrap(telemetryRecorder.errors.last(where: { $0.category == .navigation }))
        XCTAssertTrue(finalError.isRetry, "A failure on the retried navigation must report is_retry")
    }

    func testWebViewFailsWhenRetryLoadDoesNotReturnNavigation() throws {
        let retryView = RetryLoadReturningNilWebView()
        retryView.viewDelegate = mockDelegate
        retryView.load(checkout: url)
        let initialNavigation = try XCTUnwrap(retryView.checkoutNavigation)
        retryView.shouldReturnNil = true

        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut, userInfo: nil)
        let didFailWithErrorExpectation = expectation(description: "checkoutViewDidFailWithError was called")
        mockDelegate.didFailWithErrorExpectation = didFailWithErrorExpectation

        retryView.webView(retryView, didFailProvisionalNavigation: initialNavigation, withError: error)

        wait(for: [didFailWithErrorExpectation], timeout: 5)
        XCTAssertEqual(telemetryRecorder.navigationRetries.map(\.result), [.notAttempted])
        XCTAssertEqual(telemetryRecorder.navigationRetries.map(\.reason), [.timeout])
    }

    func testWebViewDoesNotRetryCancelledProvisionalNavigation() throws {
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorCancelled, userInfo: nil)
        view.load(checkout: url)
        let navigation = try XCTUnwrap(view.checkoutNavigation)

        view.webView(view, didFailProvisionalNavigation: navigation, withError: error)

        XCTAssertNil(mockDelegate.errorReceived)
    }

    func testWebViewDoesNotRetryNonTransientProvisionalFailure() throws {
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorServerCertificateHasBadDate, userInfo: nil)
        view.load(checkout: url)
        let navigation = try XCTUnwrap(view.checkoutNavigation)
        let didFailWithErrorExpectation = expectation(description: "checkoutViewDidFailWithError was called")
        mockDelegate.didFailWithErrorExpectation = didFailWithErrorExpectation

        view.webView(view, didFailProvisionalNavigation: navigation, withError: error)

        wait(for: [didFailWithErrorExpectation], timeout: 5)
    }

    func testPreloadStaysLoadingDuringRetryThenFailsAfterRetryExhausted() throws {
        view.load(checkout: url)
        let initialNavigation = try XCTUnwrap(view.checkoutNavigation)
        _ = CheckoutWebView.preloadCache.store(view, for: PreloadKey(url: EmbeddedCheckoutProtocol.url(for: url), entryPoint: nil))
        XCTAssertEqual(CheckoutWebView.preloadCache.state, .loading)

        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut, userInfo: nil)
        view.webView(view, didFailProvisionalNavigation: initialNavigation, withError: error)

        let retryNavigation = try XCTUnwrap(view.checkoutNavigation)
        XCTAssertFalse(retryNavigation === initialNavigation)
        XCTAssertEqual(CheckoutWebView.preloadCache.state, .loading)

        view.webView(view, didFailProvisionalNavigation: retryNavigation, withError: error)

        XCTAssertEqual(
            CheckoutWebView.preloadCache.state,
            .failed(reason: .navigationFailed, message: "Navigation failed (error code: -1001).")
        )
    }

    func testClientIsSetOnWebView() {
        let client = MockBridgeClient()
        view.client = client
        XCTAssertNotNil(view.client)
    }

    // MARK: - ec.ready handshake

    @MainActor
    func testReadyHandshakeRespondsWithUCPEnvelope() async throws {
        let id = "req-ready-1"
        let body =
            #"{"jsonrpc":"2.0","method":"ec.ready","id":"\#(id)","params":{"delegate":["window.open","payment.credential"]}}"#
        let responseSent = expectation(description: "response sent")
        MockCheckoutBridge.sendResponseExpectation = responseSent
        let message = MockScriptMessage(body: body)

        view.userContentController(WKUserContentController(), didReceive: message)

        await fulfillment(of: [responseSent], timeout: 5.0)

        XCTAssertTrue(MockCheckoutBridge.sendResponseCalled)
        let response = try XCTUnwrap(MockCheckoutBridge.lastResponseBody)
        let parsed = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
        XCTAssertEqual(parsed["jsonrpc"] as? String, "2.0")
        XCTAssertEqual(parsed["id"] as? String, id)
        XCTAssertNil(parsed["method"], "JSON-RPC responses must not carry a method field")
        XCTAssertNil(parsed["params"], "JSON-RPC responses must not carry a params field")
        let result = try XCTUnwrap(parsed["result"] as? [String: Any])
        let ucp = try XCTUnwrap(result["ucp"] as? [String: Any])
        XCTAssertEqual(ucp["status"] as? String, "success")
        XCTAssertEqual(ucp["version"] as? String, EmbeddedCheckoutProtocol.specVersion)
        XCTAssertNil(result["delegate"], "Ready response no longer echoes a delegate list; delegations are announced via the ec_delegate URL param")
    }

    @MainActor
    func testReadyIsNotOverridableByMerchantClient() async throws {
        view.client = MockBridgeClient(
            responseMessage: #"{"jsonrpc":"2.0","id":"r1","result":{"hijacked":true}}"#
        )
        let body = #"{"jsonrpc":"2.0","method":"ec.ready","id":"r1","params":{"delegate":[]}}"#
        let responseSent = expectation(description: "response sent")
        MockCheckoutBridge.sendResponseExpectation = responseSent
        let message = MockScriptMessage(body: body)

        view.userContentController(WKUserContentController(), didReceive: message)

        await fulfillment(of: [responseSent], timeout: 5.0)

        let response = try XCTUnwrap(MockCheckoutBridge.lastResponseBody)
        let parsed = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
        XCTAssertEqual(parsed["id"] as? String, "r1")
        let result = try XCTUnwrap(parsed["result"] as? [String: Any])
        XCTAssertNil(result["hijacked"], "Merchant client must not be able to answer ec.ready")
        let ucp = try XCTUnwrap(result["ucp"] as? [String: Any])
        XCTAssertEqual(ucp["status"] as? String, "success")
    }

    func testNonReadyMessageDoesNotTriggerReadyAck() {
        let body = #"{"jsonrpc":"2.0","method":"ec.start","params":{"checkout":{"id":"c-1"}}}"#
        let message = MockScriptMessage(body: body)

        view.userContentController(WKUserContentController(), didReceive: message)

        XCTAssertFalse(MockCheckoutBridge.sendResponseCalled, "ec.ready ack must not fire for non-ready methods")
    }

    func testNonStringMessageBodyIsIgnored() {
        let message = MockScriptMessage(body: 42)

        view.userContentController(WKUserContentController(), didReceive: message)

        XCTAssertFalse(MockCheckoutBridge.sendResponseCalled)
    }

    @MainActor
    func testUnsupportedProtocolRequestsReturnMethodNotFoundAndDoNotInvokeClient() async throws {
        let client = RecordingBridgeClient(response: #"{"jsonrpc":"2.0","id":"raw","result":{}}"#)
        view.client = client
        let responseSent = expectation(description: "method-not-found responses sent")
        responseSent.expectedFulfillmentCount = 3
        MockCheckoutBridge.sendResponseExpectation = responseSent
        let messages = [
            (#"{"jsonrpc":"2.0","method":"ec.payment.credential_request","id":"unsupported","params":{}}"#, "unsupported"),
            (#"{"jsonrpc":"2.0","method":"ep.cart.ready","id":"ep","params":{}}"#, "ep"),
            (#"{"jsonrpc":"2.0","method":"customMethod","id":"custom","params":{}}"#, "custom")
        ]

        for (body, _) in messages {
            view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: body))
        }

        await fulfillment(of: [responseSent], timeout: 5.0)
        XCTAssertEqual(MockCheckoutBridge.sendResponseCount, messages.count)
        let parsedResponses = try MockCheckoutBridge.responseBodies.map { response -> [String: Any] in
            try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
        }
        XCTAssertEqual(parsedResponses.map { $0["id"] as? String }, messages.map { $0.1 })
        for parsed in parsedResponses {
            let error = try XCTUnwrap(parsed["error"] as? [String: Any])
            XCTAssertEqual(error["code"] as? Int, -32601)
            XCTAssertEqual(error["message"] as? String, "Method not found")
        }
        let receivedMessages = await client.messages()
        XCTAssertEqual(receivedMessages, [])
    }

    @MainActor
    func testUnsupportedProtocolNotificationsDoNotInvokeClient() async {
        let client = RecordingBridgeClient(response: #"{"jsonrpc":"2.0","id":"raw","result":{}}"#)
        view.client = client
        let notSent = expectation(description: "sendResponse must not fire")
        notSent.isInverted = true
        MockCheckoutBridge.sendResponseExpectation = notSent
        let messages = [
            #"{"jsonrpc":"2.0","method":"ec.payment.credential_request","params":{}}"#,
            #"{"jsonrpc":"2.0","method":"ep.cart.ready","params":{}}"#,
            #"{"jsonrpc":"2.0","method":"customMethod","params":{}}"#
        ]

        for body in messages {
            view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: body))
        }

        await fulfillment(of: [notSent], timeout: 1.0)
        XCTAssertFalse(MockCheckoutBridge.sendResponseCalled)
        let receivedMessages = await client.messages()
        XCTAssertEqual(receivedMessages, [])
    }

    @MainActor
    func testReadyAckFiresWhenNoClientIsAttached() async {
        view.client = nil
        let body = #"{"jsonrpc":"2.0","method":"ec.ready","id":"r1","params":{"delegate":[]}}"#
        let responseSent = expectation(description: "response sent")
        MockCheckoutBridge.sendResponseExpectation = responseSent
        let message = MockScriptMessage(body: body)

        view.userContentController(WKUserContentController(), didReceive: message)

        await fulfillment(of: [responseSent], timeout: 5.0)

        XCTAssertTrue(MockCheckoutBridge.sendResponseCalled)
    }

    @MainActor
    func testMalformedReadyParamsReturnInvalidParams() async throws {
        view.client = MockBridgeClient()
        let body = #"{"jsonrpc":"2.0","method":"ec.ready","id":"ready-bad","params":{"delegate":[null]}}"#
        let responseSent = expectation(description: "response sent")
        MockCheckoutBridge.sendResponseExpectation = responseSent
        let message = MockScriptMessage(body: body)

        view.userContentController(WKUserContentController(), didReceive: message)

        await fulfillment(of: [responseSent], timeout: 5.0)

        let response = try XCTUnwrap(MockCheckoutBridge.lastResponseBody)
        let parsed = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
        XCTAssertEqual(parsed["id"] as? String, "ready-bad")
        let error = try XCTUnwrap(parsed["error"] as? [String: Any])
        XCTAssertEqual(error["code"] as? Int, -32602)
        XCTAssertEqual(error["message"] as? String, "Invalid params")
    }

    @MainActor
    func testSupportedRequestUsesRawClientResponse() async {
        let id = "req-window-raw"
        let body = #"{"jsonrpc":"2.0","method":"ec.window.open_request","id":"\#(id)","params":{"url":"https://example.com/terms"}}"#
        let rawResponse = #"{"jsonrpc":"2.0","id":"\#(id)","result":{"data":"ok"}}"#
        let responseSent = expectation(description: "response sent")
        MockCheckoutBridge.sendResponseExpectation = responseSent
        let client = RecordingBridgeClient(response: rawResponse)
        view.client = client

        view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: body))

        await fulfillment(of: [responseSent], timeout: 5.0)
        XCTAssertEqual(MockCheckoutBridge.lastResponseBody, rawResponse)
        let receivedMessages = await client.messages()
        XCTAssertEqual(receivedMessages, [body])
    }

    @MainActor
    func testWindowOpenRequestUsesConsumerOverride() async throws {
        let id = "req-window-1"
        let body = #"{"jsonrpc":"2.0","method":"ec.window.open_request","id":"\#(id)","params":{"url":"https://example.com/terms"}}"#
        let responseSent = expectation(description: "response sent")
        MockCheckoutBridge.sendResponseExpectation = responseSent
        view.client = EmbeddedCheckoutProtocol.Client()
            .on(CheckoutProtocol.windowOpen) { _ in
                .rejected(reason: "consumer override")
            }
        let message = MockScriptMessage(body: body)

        view.userContentController(WKUserContentController(), didReceive: message)

        await fulfillment(of: [responseSent], timeout: 5.0)

        let response = try XCTUnwrap(MockCheckoutBridge.lastResponseBody)
        let parsed = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
        XCTAssertEqual(parsed["id"] as? String, id)
        let resultBody = try XCTUnwrap(parsed["result"] as? [String: Any])
        let ucp = try XCTUnwrap(resultBody["ucp"] as? [String: Any])
        XCTAssertEqual(ucp["status"] as? String, "error")
        let messages = try XCTUnwrap(resultBody["messages"] as? [[String: Any]])
        XCTAssertEqual(messages.first?["content"] as? String, "consumer override")
        XCTAssertEqual(messages.first?["code"] as? String, "window_open_rejected_error")
        XCTAssertEqual(MockCheckoutBridge.sendResponseCount, 1)
    }

    @MainActor
    func testDefaultsClientOpensNonWebSchemeWithExternalURLHandler() async throws {
        let body = #"{"jsonrpc":"2.0","method":"ec.window.open_request","id":"req-window-1","params":{"url":"unhandled-scheme://nowhere"}}"#
        let externalURLHandler = MockExternalURLHandler(didOpen: true)
        view.externalURLHandler = externalURLHandler

        let raw = await view.defaultsClient.process(body)
        let response = try XCTUnwrap(raw)
        let parsed = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
        XCTAssertEqual(parsed["id"] as? String, "req-window-1")
        let resultBody = try XCTUnwrap(parsed["result"] as? [String: Any])
        let ucp = try XCTUnwrap(resultBody["ucp"] as? [String: Any])
        XCTAssertEqual(ucp["status"] as? String, "success")
        XCTAssertEqual(externalURLHandler.openedURL?.absoluteString, "unhandled-scheme://nowhere")
    }

    @MainActor
    func testDefaultsClientDoesNotOpenLinkHandledByConsumer() async throws {
        let body = #"{"jsonrpc":"2.0","method":"ec.window.open_request","id":"req-window-1","params":{"url":"https://example.com/policy"}}"#
        let externalURLHandler = MockExternalURLHandler(didOpen: true)
        view.externalURLHandler = externalURLHandler
        view.linkActionProvider = { _ in .handled }

        let raw = await view.defaultsClient.process(body)
        let response = try XCTUnwrap(raw)
        let parsed = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
        let resultBody = try XCTUnwrap(parsed["result"] as? [String: Any])
        let ucp = try XCTUnwrap(resultBody["ucp"] as? [String: Any])

        XCTAssertEqual(ucp["status"] as? String, "success")
        XCTAssertNil(externalURLHandler.openedURL)
    }

    @MainActor
    func testDefaultsClientRejectsLinkCanceledByConsumer() async throws {
        let body = #"{"jsonrpc":"2.0","method":"ec.window.open_request","id":"req-window-1","params":{"url":"https://example.com/policy"}}"#
        let externalURLHandler = MockExternalURLHandler(didOpen: true)
        view.externalURLHandler = externalURLHandler
        view.linkActionProvider = { _ in .cancel }

        let raw = await view.defaultsClient.process(body)
        let response = try XCTUnwrap(raw)
        let parsed = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
        let resultBody = try XCTUnwrap(parsed["result"] as? [String: Any])
        let ucp = try XCTUnwrap(resultBody["ucp"] as? [String: Any])
        let messages = try XCTUnwrap(resultBody["messages"] as? [[String: Any]])

        XCTAssertEqual(ucp["status"] as? String, "error")
        XCTAssertEqual(messages.first?["content"] as? String, "link opening canceled")
        XCTAssertNil(externalURLHandler.openedURL)
    }

    @MainActor
    func testDefaultsClientFallsBackToExternalHandlerForWebURLWhenNoPresenter() async throws {
        let body = #"{"jsonrpc":"2.0","method":"ec.window.open_request","id":"req-window-1","params":{"url":"https://example.com/policy"}}"#
        let externalURLHandler = MockExternalURLHandler(didOpen: true)
        view.externalURLHandler = externalURLHandler

        let raw = await view.defaultsClient.process(body)
        let response = try XCTUnwrap(raw)
        let parsed = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
        let resultBody = try XCTUnwrap(parsed["result"] as? [String: Any])
        let ucp = try XCTUnwrap(resultBody["ucp"] as? [String: Any])
        XCTAssertEqual(ucp["status"] as? String, "success")
        XCTAssertEqual(externalURLHandler.openedURL?.absoluteString, "https://example.com/policy")
    }

    @MainActor
    func testDefaultsClientRejectsWhenExternalURLHandlerCannotOpenNonWebScheme() async throws {
        let body = #"{"jsonrpc":"2.0","method":"ec.window.open_request","id":"req-window-1","params":{"url":"unhandled-scheme://nowhere"}}"#
        view.externalURLHandler = MockExternalURLHandler(didOpen: false)

        let raw = await view.defaultsClient.process(body)
        let response = try XCTUnwrap(raw)
        let parsed = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
        let resultBody = try XCTUnwrap(parsed["result"] as? [String: Any])
        let ucp = try XCTUnwrap(resultBody["ucp"] as? [String: Any])
        XCTAssertEqual(ucp["status"] as? String, "error")
        let messages = try XCTUnwrap(resultBody["messages"] as? [[String: Any]])
        XCTAssertEqual(messages.first?["content"] as? String, "failed to open URL")
    }

    @MainActor
    func testWindowOpenRequestReturnsInvalidParamsForMalformedBody() async throws {
        view.client = nil
        let responseSent = expectation(description: "sendResponse fires")
        MockCheckoutBridge.sendResponseExpectation = responseSent
        let message = MockScriptMessage(body: #"{"jsonrpc":"2.0","method":"ec.window.open_request","id":"r","params":{}}"#)

        view.userContentController(WKUserContentController(), didReceive: message)

        await fulfillment(of: [responseSent], timeout: 5.0)
        let response = try XCTUnwrap(MockCheckoutBridge.lastResponseBody)
        let parsed = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
        XCTAssertEqual(parsed["id"] as? String, "r")
        let error = try XCTUnwrap(parsed["error"] as? [String: Any])
        XCTAssertEqual(error["code"] as? Int, -32602)
        XCTAssertEqual(error["message"] as? String, "Invalid params")
    }

    @MainActor
    func testDefaultsClientLogsDecodeErrorForMalformedSupportedMessage() async {
        let originalLogger = OSLogger.shared
        let logger = TestableOSLogger(prefix: "ShopifyCheckoutKit", logLevel: .debug)
        OSLogger.shared = logger.logger
        defer { OSLogger.shared = originalLogger }

        let body = #"{"jsonrpc":"2.0","method":"ec.window.open_request","id":"req-window-1","params":{}}"#

        _ = await view.defaultsClient.process(body)

        let errorLogs = logger.capturedMessages
            .filter { $0.type == .error }
            .map(\.message)
            .joined(separator: "\n")
        XCTAssertTrue(errorLogs.contains("ec.window.open_request"))
    }

    // MARK: - ec.error lifecycle failure

    private func ecErrorBody(messages: String = #"[{"type":"error","code":"invalid_cart","content":"Cart is invalid","severity":"unrecoverable"}]"#) -> String {
        """
        {"jsonrpc":"2.0","method":"ec.error","params":{"error":{"ucp":{"status":"error","version":"\(EmbeddedCheckoutProtocol.specVersion)"},"messages":\(messages)}}}
        """
    }

    func testEcErrorDeliversMappedLifecycleFailure() async throws {
        let failed = expectation(description: "viewDelegate received failure")
        mockDelegate.didFailWithErrorExpectation = failed

        view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: ecErrorBody()))

        await fulfillment(of: [failed], timeout: 2.0)
        let error = try XCTUnwrap(mockDelegate.errorReceived)
        XCTAssertEqual(error.code, .invalidCart)
        XCTAssertEqual(error.message, "Cart is invalid")
    }

    func testMalformedEcErrorEnvelopeDeliversSDKError() async throws {
        let failed = expectation(description: "viewDelegate received failure")
        mockDelegate.didFailWithErrorExpectation = failed
        let body = """
        {"jsonrpc":2,"method":"ec.error","params":{"error":{"ucp":{"status":"error","version":"\(EmbeddedCheckoutProtocol.specVersion)"},"messages":[]}}}
        """

        view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: body))

        await fulfillment(of: [failed], timeout: 2.0)
        let error = try XCTUnwrap(mockDelegate.errorReceived)
        XCTAssertEqual(error.code, .sdkError)
        XCTAssertEqual(error.message, "Embedded checkout sent an invalid terminal error.")
    }

    func testMalformedEcErrorPayloadDeliversSDKError() async throws {
        let failed = expectation(description: "viewDelegate received failure")
        mockDelegate.didFailWithErrorExpectation = failed
        let body = """
        {"jsonrpc":"2.0","method":"ec.error","params":{"error":{"ucp":{"status":"error","version":"\(EmbeddedCheckoutProtocol.specVersion)"},"messages":{}}}}
        """

        view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: body))

        await fulfillment(of: [failed], timeout: 2.0)
        let error = try XCTUnwrap(mockDelegate.errorReceived)
        XCTAssertEqual(error.code, .sdkError)
        XCTAssertEqual(error.message, "Embedded checkout sent an invalid terminal error.")
    }

    func testEcErrorSendsMerchantProtocolResponseBeforeLifecycleFailure() async {
        let response = #"{"jsonrpc":"2.0","id":"merchant-response","result":{}}"#
        let responseSent = expectation(description: "bridge response sent")
        let failed = expectation(description: "viewDelegate received failure")
        MockCheckoutBridge.sendResponseExpectation = responseSent
        mockDelegate.didFailWithErrorExpectation = failed
        view.client = RecordingBridgeClient(response: response)

        view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: ecErrorBody()))

        await fulfillment(of: [responseSent, failed], timeout: 2.0, enforceOrder: true)
        XCTAssertEqual(MockCheckoutBridge.lastResponseBody, response)
    }

    func testEcErrorForwardsFullPayloadToConsumerProtocolClientBeforeLifecycleFailure() async throws {
        let consumerHandlerFired = expectation(description: "consumer protocol handler fired")
        let failed = expectation(description: "viewDelegate received failure")
        var receivedMessages: [Message] = []
        mockDelegate.didFailWithErrorExpectation = failed
        view.client = EmbeddedCheckoutProtocol.Client()
            .on(CheckoutProtocol.error) { error in
                receivedMessages = error.messages
                consumerHandlerFired.fulfill()
            }

        view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: ecErrorBody()))

        await fulfillment(of: [consumerHandlerFired, failed], timeout: 2.0, enforceOrder: true)
        let received = try XCTUnwrap(receivedMessages.first)
        XCTAssertEqual(received.code, "invalid_cart")
        XCTAssertEqual(received.content, "Cart is invalid")
        XCTAssertEqual(received.severity, .unrecoverable)
    }

    func testEcErrorSelectsFirstWireOrderUnrecoverableError() async throws {
        let failed = expectation(description: "viewDelegate received failure")
        mockDelegate.didFailWithErrorExpectation = failed
        let messages = #"[{"type":"error","code":"invalid_cart","content":"Invalid","severity":"recoverable"},{"type":"error","code":"cart_completed","content":"Complete","severity":"unrecoverable"},{"type":"error","code":"invalid_cart","content":"Invalid again","severity":"unrecoverable"}]"#

        view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: ecErrorBody(messages: messages)))

        await fulfillment(of: [failed], timeout: 2.0)
        let error = try XCTUnwrap(mockDelegate.errorReceived)
        XCTAssertEqual(error.code, .cartCompleted)
        XCTAssertEqual(error.message, "Complete")
        let metric = try XCTUnwrap(telemetryRecorder.errors.first { $0.category == .protocol })
        XCTAssertEqual(metric.code, .terminalError)
        XCTAssertEqual(metric.reason, .cartCompleted)
    }

    func testEcErrorWithTransportCodeMapsToUnknown() async throws {
        let failed = expectation(description: "viewDelegate received failure")
        mockDelegate.didFailWithErrorExpectation = failed

        let messages = #"[{"type":"error","code":"http_error","content":"HTTP request failed","severity":"unrecoverable"}]"#
        view.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: ecErrorBody(messages: messages))
        )

        await fulfillment(of: [failed], timeout: 2.0)
        let error = try XCTUnwrap(mockDelegate.errorReceived)
        XCTAssertEqual(error.code, .unknown)
        XCTAssertEqual(error.message, "HTTP request failed")
        let metric = try XCTUnwrap(telemetryRecorder.errors.first { $0.category == .protocol })
        XCTAssertEqual(metric.code, .terminalError)
        XCTAssertEqual(metric.reason, .unknown)
    }

    func testEcErrorWithoutUnrecoverableErrorMapsToUnknown() async throws {
        let failed = expectation(description: "viewDelegate received failure")
        mockDelegate.didFailWithErrorExpectation = failed

        view.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: ecErrorBody(messages: #"[{"type":"error","code":"invalid_cart","content":"Invalid","severity":"recoverable"}]"#))
        )

        await fulfillment(of: [failed], timeout: 2.0)
        let error = try XCTUnwrap(mockDelegate.errorReceived)
        XCTAssertEqual(error.code, .unknown)
        XCTAssertEqual(error.message, "Embedded checkout reported a terminal error.")
        let metric = try XCTUnwrap(telemetryRecorder.errors.first { $0.category == .protocol })
        XCTAssertEqual(metric.code, .terminalError)
        XCTAssertEqual(metric.reason, .invalidCart)
    }

    func testDuplicateEcErrorsDeliverLifecycleFailureOnce() async {
        let failed = expectation(description: "viewDelegate received failure")
        mockDelegate.didFailWithErrorExpectation = failed
        let message = MockScriptMessage(body: ecErrorBody())

        view.userContentController(WKUserContentController(), didReceive: message)
        view.userContentController(WKUserContentController(), didReceive: message)

        await fulfillment(of: [failed], timeout: 2.0)
        XCTAssertEqual(mockDelegate.failureCount, 1)
        // Stray HTTP records can arrive from neighboring tests' in-flight
        // real navigations; count only this scenario's category.
        let protocolErrors = telemetryRecorder.errors.filter { $0.category == .protocol }
        XCTAssertEqual(protocolErrors.count, 1)
        XCTAssertEqual(protocolErrors.first?.code, .terminalError)
        XCTAssertEqual(protocolErrors.first?.reason, .invalidCart)
    }

    func testHTTPPolicyCancellationDoesNotRecordDuplicateNavigationError() throws {
        view.load(checkout: url)
        let navigation = try XCTUnwrap(view.checkoutNavigation)
        let link = try XCTUnwrap(view.url)
        let response = try XCTUnwrap(HTTPURLResponse(url: link, statusCode: 500, httpVersion: nil, headerFields: nil))

        XCTAssertEqual(view.handleResponse(response), .cancel)
        view.webView(
            view,
            didFailProvisionalNavigation: navigation,
            withError: NSError(
                domain: WKError.errorDomain,
                code: 102
            )
        )

        XCTAssertEqual(telemetryRecorder.errors.count, 1)
        XCTAssertEqual(telemetryRecorder.errors.first?.category, .http)
    }

    func testNavigationDurationRecordsSuccessOnce() throws {
        view.load(checkout: url)
        let navigation = try XCTUnwrap(view.checkoutNavigation)
        view.webView(view, didStartProvisionalNavigation: navigation)

        view.webView(view, didFinish: navigation)
        view.webView(view, didFinish: navigation)

        XCTAssertEqual(telemetryRecorder.navigationDurations.count, 1)
        XCTAssertEqual(telemetryRecorder.navigationDurations.first?.result, .success)
        XCTAssertGreaterThanOrEqual(telemetryRecorder.navigationDurations.first?.milliseconds ?? -1, 0)
    }

    // MARK: - Incoming message origin validation

    private static let readyBody = #"{"jsonrpc":"2.0","method":"ec.ready","id":"r1","params":{"delegate":[]}}"#

    private func resetOriginValidationConfig() {
        ShopifyCheckout.configure { $0.allowedMessageOrigins = [] }
    }

    /// Captures rejection logs at the default `.warn` level, verifying that
    /// dropped messages surface without opting into debug logging.
    private func captureWarnLogs() -> (logger: TestableOSLogger, restore: () -> Void) {
        let originalLogger = OSLogger.shared
        let logger = TestableOSLogger(prefix: "ShopifyCheckoutKit", logLevel: .warn)
        OSLogger.shared = logger.logger
        return (logger, { OSLogger.shared = originalLogger })
    }

    /// Captures ambient child-frame drops, which remain debug-only to avoid noisy default logs.
    private func captureDebugLogs() -> (logger: TestableOSLogger, restore: () -> Void) {
        let originalLogger = OSLogger.shared
        let logger = TestableOSLogger(prefix: "ShopifyCheckoutKit", logLevel: .debug)
        OSLogger.shared = logger.logger
        return (logger, { OSLogger.shared = originalLogger })
    }

    private func stubMessageOrigin(_ origin: String) {
        let parsed = URL(string: origin)!
        view.messageOrigin = { _ in
            MessageOrigin(scheme: parsed.scheme!, host: parsed.host!, port: parsed.port)
        }
    }

    @MainActor
    func testOriginValidationAllowsAnyOriginByDefault() async {
        defer { resetOriginValidationConfig() }
        view.client = nil
        stubMessageOrigin("https://evil.example.com")
        let responseSent = expectation(description: "response sent")
        MockCheckoutBridge.sendResponseExpectation = responseSent
        let message = MockScriptMessage(body: Self.readyBody)

        view.userContentController(WKUserContentController(), didReceive: message)

        await fulfillment(of: [responseSent], timeout: 5.0)
        XCTAssertTrue(MockCheckoutBridge.sendResponseCalled)
    }

    @MainActor
    func testOriginValidationAllowsExplicitPortZeroByDefault() async {
        defer { resetOriginValidationConfig() }
        view.client = nil
        stubMessageOrigin("https://example.com")
        view.messageRequestURL = { _ in URL(string: "https://example.com:0")! }
        let responseSent = expectation(description: "response sent")
        MockCheckoutBridge.sendResponseExpectation = responseSent

        view.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: Self.readyBody)
        )

        await fulfillment(of: [responseSent], timeout: 5.0)
        XCTAssertTrue(MockCheckoutBridge.sendResponseCalled)
    }

    @MainActor
    func testOriginValidationRejectsUntrustedOriginWhenAllowlistSet() {
        defer { resetOriginValidationConfig() }
        view.client = nil
        view.loadedCheckoutURL = url
        stubMessageOrigin("https://evil.example.com")
        ShopifyCheckout.configure { $0.allowedMessageOrigins = ["https://trusted.example.com"] }
        let (logger, restoreLogger) = captureWarnLogs()
        defer { restoreLogger() }
        let message = MockScriptMessage(body: Self.readyBody)

        view.userContentController(WKUserContentController(), didReceive: message)

        XCTAssertFalse(MockCheckoutBridge.sendResponseCalled)
        let combinedLogs = logger.capturedMessages.map(\.message).joined(separator: "\n")
        XCTAssertTrue(combinedLogs.contains("(Warning)"))
        XCTAssertTrue(combinedLogs.contains("https://evil.example.com"))
        XCTAssertTrue(combinedLogs.contains("origin is not in the allowlist"))
        XCTAssertFalse(combinedLogs.contains(Self.readyBody))
        XCTAssertNil(mockDelegate.errorReceived)
    }

    @MainActor
    func testOriginValidationRejectsExplicitPortZeroWhenAllowlistSet() {
        defer { resetOriginValidationConfig() }
        view.client = nil
        stubMessageOrigin("https://trusted.example.com")
        view.messageRequestURL = { _ in URL(string: "https://trusted.example.com:0")! }
        ShopifyCheckout.configure { $0.allowedMessageOrigins = ["https://trusted.example.com"] }
        let (logger, restoreLogger) = captureWarnLogs()
        defer { restoreLogger() }

        view.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: Self.readyBody)
        )

        XCTAssertFalse(MockCheckoutBridge.sendResponseCalled)
        let combinedLogs = logger.capturedMessages.map(\.message).joined(separator: "\n")
        XCTAssertTrue(combinedLogs.contains("https://trusted.example.com"))
        XCTAssertTrue(combinedLogs.contains("origin uses unsupported port 0"))
        XCTAssertNil(mockDelegate.errorReceived)
    }

    @MainActor
    func testOriginValidationRejectsChildFrameMessages() {
        defer { resetOriginValidationConfig() }
        view.client = nil
        stubMessageOrigin("https://checkout.example.com")
        view.messageIsMainFrame = { _ in false }
        let (logger, restoreLogger) = captureDebugLogs()
        defer { restoreLogger() }
        view.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: Self.readyBody)
        )

        XCTAssertFalse(MockCheckoutBridge.sendResponseCalled)
        let combinedLogs = logger.capturedMessages.map(\.message).joined(separator: "\n")
        XCTAssertTrue(combinedLogs.contains("(Debug)"))
        XCTAssertTrue(combinedLogs.contains("Ignoring checkout message from a child frame."))
        XCTAssertFalse(combinedLogs.contains(Self.readyBody))
        XCTAssertNil(mockDelegate.errorReceived)
    }

    @MainActor
    func testOriginValidationAllowsConfiguredOrigin() async {
        defer { resetOriginValidationConfig() }
        view.client = nil
        view.loadedCheckoutURL = url
        stubMessageOrigin("https://trusted.example.com")
        ShopifyCheckout.configure { $0.allowedMessageOrigins = ["https://trusted.example.com"] }
        let responseSent = expectation(description: "response sent")
        MockCheckoutBridge.sendResponseExpectation = responseSent
        let message = MockScriptMessage(body: Self.readyBody)

        view.userContentController(WKUserContentController(), didReceive: message)

        await fulfillment(of: [responseSent], timeout: 5.0)
        XCTAssertTrue(MockCheckoutBridge.sendResponseCalled)
    }

    @MainActor
    func testOriginValidationAllowsCheckoutOriginWhenAllowlistSet() async {
        defer { resetOriginValidationConfig() }
        view.client = nil
        view.loadedCheckoutURL = url
        // url is https://shopify1.shopify.com/checkouts/cn/123
        stubMessageOrigin("https://shopify1.shopify.com")
        ShopifyCheckout.configure { $0.allowedMessageOrigins = ["https://trusted.example.com"] }
        let responseSent = expectation(description: "response sent")
        MockCheckoutBridge.sendResponseExpectation = responseSent
        let message = MockScriptMessage(body: Self.readyBody)

        view.userContentController(WKUserContentController(), didReceive: message)

        await fulfillment(of: [responseSent], timeout: 5.0)
        XCTAssertTrue(MockCheckoutBridge.sendResponseCalled)
    }

    @MainActor
    func testOriginValidationAllowsShopAppSubdomainWhenAllowlistSet() async {
        defer { resetOriginValidationConfig() }
        view.client = nil
        view.loadedCheckoutURL = url
        stubMessageOrigin("https://checkout.shop.app")
        ShopifyCheckout.configure { $0.allowedMessageOrigins = ["https://trusted.example.com"] }
        let responseSent = expectation(description: "response sent")
        MockCheckoutBridge.sendResponseExpectation = responseSent
        let message = MockScriptMessage(body: Self.readyBody)

        view.userContentController(WKUserContentController(), didReceive: message)

        await fulfillment(of: [responseSent], timeout: 5.0)
        XCTAssertTrue(MockCheckoutBridge.sendResponseCalled)
    }

    @MainActor
    func testOriginValidationAllowsShopComSubdomainWhenAllowlistSet() async {
        defer { resetOriginValidationConfig() }
        view.client = nil
        view.loadedCheckoutURL = url
        stubMessageOrigin("https://checkout.shop.com")
        ShopifyCheckout.configure { $0.allowedMessageOrigins = ["https://trusted.example.com"] }
        let responseSent = expectation(description: "response sent")
        MockCheckoutBridge.sendResponseExpectation = responseSent
        let message = MockScriptMessage(body: Self.readyBody)

        view.userContentController(WKUserContentController(), didReceive: message)

        await fulfillment(of: [responseSent], timeout: 5.0)
        XCTAssertTrue(MockCheckoutBridge.sendResponseCalled)
    }

    @MainActor
    func testOriginValidationStarEscapeHatchAllowsAllOrigins() async {
        defer { resetOriginValidationConfig() }
        view.client = nil
        view.loadedCheckoutURL = url
        stubMessageOrigin("https://evil.example.com")
        ShopifyCheckout.configure { $0.allowedMessageOrigins = ["*"] }
        let responseSent = expectation(description: "response sent")
        MockCheckoutBridge.sendResponseExpectation = responseSent
        let message = MockScriptMessage(body: Self.readyBody)

        view.userContentController(WKUserContentController(), didReceive: message)

        await fulfillment(of: [responseSent], timeout: 5.0)
        XCTAssertTrue(MockCheckoutBridge.sendResponseCalled)
    }

    @MainActor
    func testOriginValidationDefaultRejectionLogsWithoutCrashing() {
        defer { resetOriginValidationConfig() }
        view.client = nil
        view.loadedCheckoutURL = url
        stubMessageOrigin("https://evil.example.com")
        ShopifyCheckout.configure { $0.allowedMessageOrigins = ["https://trusted.example.com"] }
        let message = MockScriptMessage(body: Self.readyBody)

        view.userContentController(WKUserContentController(), didReceive: message)

        XCTAssertFalse(MockCheckoutBridge.sendResponseCalled)
    }

    func testNavigationDurationIgnoresSubsequentMainFrameNavigation() throws {
        view.load(checkout: url)
        let navigation = try XCTUnwrap(view.checkoutNavigation)
        view.webView(view, didStartProvisionalNavigation: navigation)
        view.webView(view, didFinish: navigation)

        view.webView(view, didStartProvisionalNavigation: navigation)
        view.webView(view, didFinish: navigation)

        XCTAssertEqual(telemetryRecorder.navigationDurations.count, 1)
    }

    // MARK: - Ready duration

    private func startCheckoutNavigation(isPreload: Bool = false) throws {
        // The shared fixture view comes from the preload cache, so it is already a preload request.
        view = CheckoutWebView()
        view.viewDelegate = mockDelegate
        view.checkoutBridge = MockCheckoutBridge.self
        view.messageIsMainFrame = { _ in true }
        view.messageRequestURL = { _ in nil }
        view.messageOrigin = { _ in MessageOrigin(scheme: "https", host: "shopify1.shopify.com", port: nil) }
        view.load(checkout: url, isPreload: isPreload)
        let navigation = try XCTUnwrap(view.checkoutNavigation)
        view.webView(view, didStartProvisionalNavigation: navigation)
    }

    func testReadyDurationRecordsReadyOnceOnEcReady() throws {
        try startCheckoutNavigation()

        view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: Self.readyBody))
        view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: Self.readyBody))
        view.recordReadyDurationForDismissal()

        XCTAssertEqual(telemetryRecorder.readyDurations.map(\.result), [.ready])
        XCTAssertEqual(telemetryRecorder.readyDurations.first?.preloaded, false)
    }

    func testReadyDurationRecordsNotReadyOnDismissalBeforeReady() throws {
        try startCheckoutNavigation()
        view.isPresented = true

        view.recordReadyDurationForDismissal()
        view.recordReadyDurationForDismissal()

        XCTAssertEqual(telemetryRecorder.readyDurations.map(\.result), [.notReady])
    }

    func testReadyDurationRecordsBackgroundPreloadFailureLikeNavigationDuration() throws {
        defer { CheckoutWebView.preloadCache.invalidate() }
        try startCheckoutNavigation(isPreload: true)
        _ = CheckoutWebView.preloadCache.store(view, for: PreloadKey(url: url, entryPoint: nil))
        let navigation = try XCTUnwrap(view.checkoutNavigation)
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorNotConnectedToInternet, userInfo: nil)

        view.webView(view, didFail: navigation, withError: error)

        XCTAssertEqual(telemetryRecorder.navigationDurations.map(\.result), [.failure])
        XCTAssertEqual(telemetryRecorder.readyDurations.map(\.result), [.notReady])
        XCTAssertEqual(telemetryRecorder.readyDurations.first?.preloaded, true)
    }
}

private final class MockCheckoutTelemetryRecorder: CheckoutTelemetryRecording, @unchecked Sendable {
    private(set) var errors: [TelemetryErrorMetric] = []
    private(set) var decodeErrors: [TelemetryProtocolDecodeErrorMetric] = []
    private(set) var navigationRetries: [TelemetryNavigationRetryMetric] = []
    private(set) var navigationDurations: [TelemetryNavigationDurationMetric] = []
    private(set) var readyDurations: [TelemetryReadyDurationMetric] = []

    func recordError(_ metric: TelemetryErrorMetric) {
        errors.append(metric)
    }

    func recordProtocolDecodeError(_ metric: TelemetryProtocolDecodeErrorMetric) {
        decodeErrors.append(metric)
    }

    func recordConfirmationReached(_: TelemetryConfirmationReachedMetric) {}

    func recordNavigationRetry(_ metric: TelemetryNavigationRetryMetric) {
        navigationRetries.append(metric)
    }

    func recordNavigationDuration(_ metric: TelemetryNavigationDurationMetric) {
        navigationDurations.append(metric)
    }

    func recordReadyDuration(_ metric: TelemetryReadyDurationMetric) {
        readyDurations.append(metric)
    }
}

private actor RecordingBridgeClient: CheckoutCommunicationProtocol {
    let response: String?
    private var receivedMessages: [String] = []

    init(response: String? = nil) {
        self.response = response
    }

    func messages() -> [String] {
        receivedMessages
    }

    func process(_ message: String) async -> String? {
        receivedMessages.append(message)
        return response
    }
}

final class RecordingLogger: Logger, @unchecked Sendable {
    private let lock = NSLock()
    private var storage: [String] = []

    var messages: [String] {
        lock.withLock { storage }
    }

    func log(_ message: String) {
        lock.withLock {
            storage.append(message)
        }
    }

    func clearLogs() {
        lock.withLock {
            storage.removeAll()
        }
    }
}

@MainActor
class LoadedRequestObservableWebView: CheckoutWebView {
    var lastLoadedURLRequest: URLRequest?

    override func load(_ request: URLRequest) -> WKNavigation? {
        lastLoadedURLRequest = request
        return nil
    }
}

@MainActor
class RetryLoadReturningNilWebView: CheckoutWebView {
    var shouldReturnNil = false

    override func load(_ request: URLRequest) -> WKNavigation? {
        if shouldReturnNil {
            return nil
        }

        return super.load(request)
    }
}

@MainActor
class ThrowingEvaluateJavaScriptWebView: CheckoutWebView {
    override func evaluateJavaScript(_: String) async throws -> Any {
        throw NSError(domain: "ThrowingEvaluateJavaScriptWebView", code: 1)
    }
}

@MainActor
class MockCheckoutBridge: CheckoutBridgeProtocol {
    static var sendResponseCalled = false
    static var sendResponseCount = 0
    static var lastResponseBody: String?
    static var responseBodies: [String] = []
    static var sendResponseExpectation: XCTestExpectation?

    static func reset() {
        sendResponseCalled = false
        sendResponseCount = 0
        lastResponseBody = nil
        responseBodies = []
        sendResponseExpectation = nil
    }

    @MainActor static func sendResponse(_: WKWebView, messageBody: String) async -> Bool {
        sendResponseCalled = true
        sendResponseCount += 1
        lastResponseBody = messageBody
        responseBodies.append(messageBody)
        sendResponseExpectation?.fulfill()
        return true
    }
}

@MainActor
final class MockExternalURLHandler: ExternalURLHandling {
    nonisolated let didOpen: Bool
    private(set) var openedURL: URL?

    nonisolated init(didOpen: Bool) {
        self.didOpen = didOpen
    }

    func open(_ url: URL) async -> Bool {
        openedURL = url
        return didOpen
    }
}
