import CheckoutKitTelemetry
import EmbeddedCheckoutProtocol
@testable import ShopifyCheckoutKit
import WebKit
import XCTest

@MainActor
class TestableCheckoutWebViewController: CheckoutWebViewController {
    var dismissCalled = false
    var dismissAnimated: Bool = false
    var completesDismissalImmediately = true
    var testIsBeingDismissed = false
    private var dismissCompletion: (() -> Void)?

    override func dismiss(animated flag: Bool, completion: (() -> Void)? = nil) {
        dismissCalled = true
        dismissAnimated = flag
        if completesDismissalImmediately {
            completion?()
        } else {
            dismissCompletion = completion
        }
    }

    func completeDismissal() {
        let completion = dismissCompletion
        dismissCompletion = nil
        completion?()
    }

    override var isBeingDismissed: Bool {
        testIsBeingDismissed
    }
}

@MainActor
class CheckoutWebViewControllerTests: XCTestCase {
    private let url = URL(string: "https://shopify1.shopify.com/checkouts/cn/123")!

    private let sampleError = CheckoutError(code: .cartExpired, message: "Test")

    func test_init_withNilEntryPoint_shouldSetCorrectUserAgent() {
        let viewController = CheckoutWebViewController(checkoutURL: url, entryPoint: nil)

        let expectedUserAgent = CheckoutBridge.applicationName(entryPoint: nil)

        XCTAssertEqual(viewController.checkoutView?.configuration.applicationNameForUserAgent, expectedUserAgent)
    }

    func test_init_withAcceleratedCheckoutsEntryPoint_shouldSetCorrectUserAgent() {
        let viewController = CheckoutWebViewController(checkoutURL: url, entryPoint: .acceleratedCheckouts)

        let expectedUserAgent = CheckoutBridge.applicationName(entryPoint: .acceleratedCheckouts)

        XCTAssertEqual(viewController.checkoutView?.configuration.applicationNameForUserAgent, expectedUserAgent)
    }

    func test_init_adjustsCheckoutContentForSafeArea() {
        let viewController = CheckoutWebViewController(checkoutURL: url, entryPoint: nil)

        XCTAssertEqual(viewController.checkoutView?.scrollView.contentInsetAdjustmentBehavior, .automatic)
    }

    func test_viewDidLoad_extendsCheckoutViewBehindNavigationBar() throws {
        let viewController = CheckoutWebViewController(checkoutURL: url, entryPoint: nil)
        viewController.loadViewIfNeeded()

        let checkoutView = try XCTUnwrap(viewController.checkoutView)
        let topConstraint = try XCTUnwrap(
            viewController.view.constraints.first {
                $0.firstItem === checkoutView && $0.firstAttribute == .top
            }
        )

        XCTAssertTrue(topConstraint.secondItem === viewController.view)
        XCTAssertEqual(topConstraint.secondAttribute, .top)
    }

    func test_regularHeight_keepsCheckoutViewWithinHorizontalSafeArea() throws {
        guard #available(iOS 17.0, *) else { throw XCTSkip("traitOverrides requires iOS 17") }
        let viewController = CheckoutWebViewController(checkoutURL: url, entryPoint: nil)

        viewController.traitOverrides.verticalSizeClass = .regular
        viewController.updateTraitsIfNeeded()

        try assertCheckoutViewHorizontalEdges(of: viewController, pinnedTo: viewController.view.safeAreaLayoutGuide)
    }

    func test_compactHeight_keepsCheckoutViewFullWidth() throws {
        guard #available(iOS 17.0, *) else { throw XCTSkip("traitOverrides requires iOS 17") }
        let viewController = CheckoutWebViewController(checkoutURL: url, entryPoint: nil)
        viewController.traitOverrides.verticalSizeClass = .regular
        viewController.updateTraitsIfNeeded()

        viewController.traitOverrides.verticalSizeClass = .compact
        viewController.updateTraitsIfNeeded()

        try assertCheckoutViewHorizontalEdges(of: viewController, pinnedTo: viewController.view)
    }

    private func assertCheckoutViewHorizontalEdges(
        of viewController: CheckoutWebViewController,
        pinnedTo expectedItem: AnyObject,
        file: StaticString = #filePath,
        line: UInt = #line
    ) throws {
        let checkoutView = try XCTUnwrap(viewController.checkoutView, file: file, line: line)
        for attribute in [NSLayoutConstraint.Attribute.leading, .trailing] {
            let constraints = viewController.view.constraints.filter {
                $0.isActive && $0.firstItem === checkoutView && $0.firstAttribute == attribute
            }

            XCTAssertEqual(constraints.count, 1, "active \(attribute.rawValue) constraints", file: file, line: line)
            XCTAssertTrue(constraints.first?.secondItem === expectedItem, file: file, line: line)
            XCTAssertEqual(constraints.first?.secondAttribute, attribute, file: file, line: line)
        }
    }

    func test_viewDidLoad_keepsProgressBarBelowNavigationBar() throws {
        let viewController = CheckoutWebViewController(checkoutURL: url, entryPoint: nil)
        viewController.loadViewIfNeeded()

        let topConstraint = try XCTUnwrap(
            viewController.view.constraints.first {
                $0.firstItem === viewController.progressBar && $0.firstAttribute == .top
            }
        )

        XCTAssertTrue(topConstraint.secondItem === viewController.view.safeAreaLayoutGuide)
        XCTAssertEqual(topConstraint.secondAttribute, .top)
    }

    func test_close_invokesDismissalAfterDismissCompletes() {
        var lifecycleEvents: [String] = []
        let viewController = TestableCheckoutWebViewController(checkoutURL: url, entryPoint: nil)
        viewController.completesDismissalImmediately = false
        viewController.onDismiss = { lifecycleEvents.append("dismiss") }

        viewController.close()

        XCTAssertTrue(viewController.dismissCalled)
        XCTAssertTrue(viewController.dismissAnimated)
        XCTAssertEqual(lifecycleEvents, [])

        viewController.completeDismissal()

        XCTAssertEqual(lifecycleEvents, ["dismiss"])
    }

    func test_checkoutViewDidFailWithError_invokesFailureThenDismissalAndDismisses() {
        var lifecycleEvents: [String] = []
        let viewController = TestableCheckoutWebViewController(checkoutURL: url, entryPoint: nil)
        viewController.completesDismissalImmediately = false
        viewController.onFail = { _ in lifecycleEvents.append("fail") }
        viewController.onDismiss = { lifecycleEvents.append("dismiss") }

        viewController.checkoutViewDidFailWithError(error: sampleError)

        XCTAssertEqual(lifecycleEvents, ["fail"])
        XCTAssertTrue(viewController.dismissCalled)
        XCTAssertTrue(viewController.dismissAnimated)

        viewController.completeDismissal()

        XCTAssertEqual(lifecycleEvents, ["fail", "dismiss"])
    }

    func test_checkoutViewDidFailWithError_invokesFailureThenDismissalDelegateCallbacks() {
        let delegate = MockCheckoutDelegate()
        let viewController = TestableCheckoutWebViewController(checkoutURL: url, delegate: delegate, entryPoint: nil)

        viewController.checkoutViewDidFailWithError(error: sampleError)

        XCTAssertEqual(delegate.failureEvents.count, 1)
        XCTAssertEqual(delegate.failureEvents.first?.error.code, sampleError.code)
        XCTAssertEqual(delegate.didDismissCount, 1)
    }

    func test_checkoutViewDidFailWithError_notifiesDismissalOnceWhenPresentationAlsoReportsDismissal() {
        let delegate = MockCheckoutDelegate()
        let viewController = TestableCheckoutWebViewController(checkoutURL: url, delegate: delegate, entryPoint: nil)

        viewController.checkoutViewDidFailWithError(error: sampleError)
        viewController.presentationControllerDidDismiss(
            UIPresentationController(presentedViewController: viewController, presenting: nil)
        )

        XCTAssertEqual(delegate.didDismissCount, 1)
    }

    func test_refusedCheckoutURL_reportsFailureAndDismissesOnceCheckoutAppears() throws {
        var lifecycleEvents: [String] = []
        let delegate = MockCheckoutDelegate()
        let insecureURL = try XCTUnwrap(URL(string: "http://localhost/checkout"))

        // The controller loads its view in init, and the kit refuses the URL there.
        let viewController = TestableCheckoutWebViewController(checkoutURL: insecureURL, delegate: delegate, entryPoint: nil)

        XCTAssertTrue(delegate.failureEvents.isEmpty)
        XCTAssertFalse(viewController.dismissCalled)

        // A SwiftUI app sets its handlers after the controller exists.
        viewController.onFail = { event in lifecycleEvents.append("fail:\(event.error.code.rawValue)") }
        viewController.onDismiss = { lifecycleEvents.append("dismiss") }
        viewController.viewDidAppear(false)

        XCTAssertEqual(delegate.failureEvents.map(\.error.code), [.sdkError])
        XCTAssertEqual(lifecycleEvents, ["fail:sdk_error", "dismiss"])
        XCTAssertTrue(viewController.dismissCalled)

        viewController.viewDidAppear(false)

        XCTAssertEqual(delegate.failureEvents.count, 1)
    }

    func testValidCheckoutLoadsAfterRefusingAURLWithoutAHost() throws {
        let delegate = MockCheckoutDelegate()
        let malformed = try XCTUnwrap(URL(string: "https:checkout"))
        let refused = TestableCheckoutWebViewController(checkoutURL: malformed, delegate: delegate)
        refused.viewDidAppear(false)
        XCTAssertEqual(delegate.failureEvents.map(\.error.code), [.sdkError])
        XCTAssertEqual(delegate.didDismissCount, 1)

        let next = TestableCheckoutWebViewController(checkoutURL: url, delegate: delegate)
        defer { next.cleanUpCheckoutView() }
        next.viewDidAppear(false)
        XCTAssertEqual(next.checkoutView?.loadedCheckoutURL, url)
        XCTAssertFalse(next.dismissCalled)
        XCTAssertEqual(delegate.failureEvents.count, 1)
    }

    func test_close_notifiesDismissalOnceWhenPresentationAlsoReportsDismissal() {
        let delegate = MockCheckoutDelegate()
        let viewController = TestableCheckoutWebViewController(checkoutURL: url, delegate: delegate, entryPoint: nil)
        viewController.completesDismissalImmediately = false

        viewController.close()
        viewController.presentationControllerDidDismiss(
            UIPresentationController(presentedViewController: viewController, presenting: nil)
        )
        viewController.completeDismissal()

        XCTAssertEqual(delegate.didDismissCount, 1)
    }

    func test_programmaticDismissDoesNotNotifyDismissal() async {
        let delegate = MockCheckoutDelegate()
        let checkoutViewController = CheckoutViewController(checkout: url, delegate: delegate)
        let dismissed = expectation(description: "Programmatic dismissal should complete")

        checkoutViewController.dismiss(animated: true) { dismissed.fulfill() }

        await fulfillment(of: [dismissed], timeout: 1.0)
        XCTAssertEqual(delegate.didDismissCount, 0)
    }

    func test_presentationControllerDidDismiss_invokesDelegateCancel() {
        let delegate = MockCheckoutDelegate()
        let viewController = TestableCheckoutWebViewController(checkoutURL: url, delegate: delegate, entryPoint: nil)

        viewController.presentationControllerDidDismiss(UIPresentationController(presentedViewController: viewController, presenting: nil))

        XCTAssertEqual(delegate.didDismissCount, 1)
    }

    func test_linkClickUsesDelegateAction() async throws {
        let delegate = MockCheckoutDelegate()
        delegate.linkAction = .handled
        let viewController = TestableCheckoutWebViewController(checkoutURL: url, delegate: delegate, entryPoint: nil)
        let body = #"{"jsonrpc":"2.0","method":"ec.window.open_request","id":"link-1","params":{"url":"https://example.com/policy"}}"#

        let rawResponse = await viewController.checkoutView?.defaultsClient.process(body)
        let response = try XCTUnwrap(rawResponse)
        let parsed = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
        let result = try XCTUnwrap(parsed["result"] as? [String: Any])
        let ucp = try XCTUnwrap(result["ucp"] as? [String: Any])

        XCTAssertEqual(ucp["status"] as? String, "success")
        XCTAssertEqual(delegate.clickedLinks, try [CheckoutLink(url: XCTUnwrap(URL(string: "https://example.com/policy")))])
    }

    func test_userContentController_withBackToBackNotifications_passesEventsToDelegateInPostedOrder() async throws {
        let delegate = OrderRecordingCheckoutDelegate()
        let viewController = TestableCheckoutWebViewController(
            checkoutURL: url,
            delegate: delegate,
            client: EarlierMessagesAnswerLaterClient(),
            entryPoint: nil
        )
        let checkoutView = try XCTUnwrap(viewController.checkoutView)
        checkoutView.messageIsMainFrame = { _ in true }
        checkoutView.messageRequestURL = { _ in nil }
        let postedMessages: [(method: String, total: Int)] = [
            ("ec.start", 1000),
            ("ec.line_items.change", 4000),
            ("ec.totals.change", 3500),
            ("ec.fulfillment.change", 3000),
            ("ec.messages.change", 2500),
            ("ec.complete", 2500)
        ]
        let delivered = expectation(description: "every checkout event reaches the delegate")
        delivered.expectedFulfillmentCount = postedMessages.count
        delegate.onEvent = { delivered.fulfill() }

        for message in postedMessages {
            checkoutView.userContentController(
                WKUserContentController(),
                didReceive: MockScriptMessage(body: checkoutNotification(method: message.method, total: message.total))
            )
        }

        await fulfillment(of: [delivered], timeout: 5.0)
        XCTAssertEqual(delegate.events, [
            "start 1000",
            "update 4000",
            "update 3500",
            "update 3000",
            "update 2500",
            "complete 2500"
        ])
    }

    func test_userContentController_withNotificationsQueuedWhenCheckoutCloses_doesNotPassThemToReopenedCheckout() async throws {
        ShopifyCheckout.clearPreload()
        defer { ShopifyCheckout.clearPreload() }
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        ShopifyCheckout.preload(checkout: url)
        let checkoutURL = CheckoutURLDecorator.decorate(url)
        let closedDelegate = OrderRecordingCheckoutDelegate()
        let closedCheckout = TestableCheckoutWebViewController(
            checkoutURL: checkoutURL,
            delegate: closedDelegate,
            client: EarlierMessagesAnswerLaterClient(),
            entryPoint: nil
        )
        closedCheckout.loadViewIfNeeded()
        let checkoutView = try XCTUnwrap(closedCheckout.checkoutView)
        checkoutView.messageIsMainFrame = { _ in true }
        checkoutView.messageRequestURL = { _ in nil }
        checkoutView.messageOrigin = { _ in MessageOrigin(scheme: "https", host: "shopify1.shopify.com", port: nil) }
        let queuedMessages: [(method: String, total: Int)] = [
            ("ec.start", 1000),
            ("ec.line_items.change", 4000),
            ("ec.totals.change", 3500)
        ]
        for message in queuedMessages {
            checkoutView.userContentController(
                WKUserContentController(),
                didReceive: MockScriptMessage(body: checkoutNotification(method: message.method, total: message.total))
            )
        }

        closedCheckout.testIsBeingDismissed = true
        closedCheckout.viewDidDisappear(false)
        let reopenedDelegate = OrderRecordingCheckoutDelegate()
        let reopenedCheckout = TestableCheckoutWebViewController(
            checkoutURL: checkoutURL,
            delegate: reopenedDelegate,
            entryPoint: nil
        )
        XCTAssertTrue(reopenedCheckout.checkoutView === checkoutView)
        let delivered = expectation(description: "the reopened checkout's update reaches its delegate")
        delivered.assertForOverFulfill = false
        reopenedDelegate.onEvent = { delivered.fulfill() }
        checkoutView.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: checkoutNotification(method: "ec.totals.change", total: 3000))
        )

        await fulfillment(of: [delivered], timeout: 5.0)
        XCTAssertEqual(reopenedDelegate.events, ["update 3000"])
        XCTAssertEqual(closedDelegate.events, [])
    }

    func testReopeningCachedCheckoutDeliversEventsOnceToTheCurrentDelegate() async throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        defer { ShopifyCheckout.clearPreload() }
        ShopifyCheckout.preload(checkout: url)
        let checkoutURL = CheckoutURLDecorator.decorate(url)
        let first = OrderRecordingCheckoutDelegate()
        let second = OrderRecordingCheckoutDelegate()
        var firstView: CheckoutWebView?

        for delegate in [first, second] {
            let controller = TestableCheckoutWebViewController(checkoutURL: checkoutURL, delegate: delegate)
            let view = try XCTUnwrap(controller.checkoutView)
            if let firstView {
                XCTAssertTrue(view === firstView)
            } else {
                firstView = view
            }
            view.messageIsMainFrame = { _ in true }
            view.messageRequestURL = { _ in nil }
            view.messageOrigin = { _ in MessageOrigin(scheme: "https", host: "shopify1.shopify.com", port: nil) }
            let delivered = expectation(description: "start and update")
            delivered.expectedFulfillmentCount = 2
            delegate.onEvent = { delivered.fulfill() }
            for (method, total) in [("ec.start", 1000), ("ec.line_items.change", 2000)] {
                let body = checkoutNotification(method: method, total: total)
                view.userContentController(WKUserContentController(), didReceive: MockScriptMessage(body: body))
            }
            await fulfillment(of: [delivered], timeout: 5)
            controller.testIsBeingDismissed = true
            controller.viewDidDisappear(false)
        }

        XCTAssertEqual(first.events, ["start 1000", "update 2000"])
        XCTAssertEqual(second.events, ["start 1000", "update 2000"])
    }

    private func checkoutNotification(method: String, total: Int) -> String {
        let status = method == "ec.complete" ? "completed" : "incomplete"
        return """
        {"jsonrpc":"2.0","method":"\(method)","params":{"checkout":{
          "currency":"USD",
          "id":"checkout-1",
          "line_items":[],
          "links":[{"type":"privacy_policy","url":"https://example.com/privacy"}],
          "messages":[],
          "status":"\(status)",
          "totals":[{"amount":\(total),"type":"total"}],
          "ucp":{"payment_handlers":{},"version":"\(EmbeddedCheckoutProtocol.specVersion)"}
        }}}
        """
    }

    func test_presentationControllerDidDismiss_doesNotCleanUpBeforeViewDisappears() throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        ShopifyCheckout.preload(checkout: url)
        let viewController = TestableCheckoutWebViewController(checkoutURL: CheckoutURLDecorator.decorate(url), entryPoint: nil)
        viewController.loadViewIfNeeded()

        let checkoutView = try XCTUnwrap(viewController.checkoutView)
        XCTAssertTrue(checkoutView.isBridgeAttached)
        XCTAssertNotNil(checkoutView.superview)
        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())

        viewController.presentationControllerDidDismiss(UIPresentationController(presentedViewController: viewController, presenting: nil))

        XCTAssertNotNil(viewController.checkoutView)
        XCTAssertNotNil(checkoutView.superview)
        XCTAssertTrue(checkoutView.isBridgeAttached)
    }

    func test_viewDidDisappear_cleansUpConsumedPreloadedWebViewWhenDismissed() throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        ShopifyCheckout.preload(checkout: url)
        let viewController = TestableCheckoutWebViewController(checkoutURL: CheckoutURLDecorator.decorate(url), entryPoint: nil)
        viewController.loadViewIfNeeded()

        let checkoutView = try XCTUnwrap(viewController.checkoutView)
        XCTAssertTrue(checkoutView.isBridgeAttached)
        XCTAssertNotNil(checkoutView.superview)
        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())

        viewController.testIsBeingDismissed = true
        viewController.viewDidDisappear(false)

        XCTAssertNil(viewController.checkoutView)
        XCTAssertNil(checkoutView.superview)
        XCTAssertNil(checkoutView.viewDelegate)
        XCTAssertNil(checkoutView.client)
        XCTAssertTrue(checkoutView.isBridgeAttached)
        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())
    }

    func test_viewDidDisappear_preservesReplacementPreloadWhenPresentedCheckoutIsDismissed() throws {
        ShopifyCheckout.clearPreload()
        defer { ShopifyCheckout.clearPreload() }
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        ShopifyCheckout.preload(checkout: url)
        let checkoutURL = CheckoutURLDecorator.decorate(url)
        let viewController = TestableCheckoutWebViewController(checkoutURL: checkoutURL, entryPoint: nil)
        viewController.loadViewIfNeeded()
        let presentedView = try XCTUnwrap(viewController.checkoutView)

        ShopifyCheckout.preload(checkout: url)
        let replacementView = CheckoutWebView.for(checkout: checkoutURL)

        XCTAssertFalse(replacementView === presentedView)
        XCTAssertTrue(CheckoutWebView.preloadCache.contains(replacementView))
        XCTAssertTrue(presentedView.isBridgeAttached)

        viewController.testIsBeingDismissed = true
        viewController.viewDidDisappear(false)

        XCTAssertFalse(presentedView.isBridgeAttached)
        XCTAssertTrue(replacementView.isBridgeAttached)
        XCTAssertTrue(CheckoutWebView.preloadCache.contains(replacementView))
    }

    /// The kit handles a completion after the app's completion callback, and an app can close
    /// checkout in that callback. The kit must still discard a preload of the completed checkout
    /// that the app requested while checkout was open. Otherwise the buyer sees the completed
    /// checkout again the next time the app opens it.
    func test_completion_whenAppClosesCheckoutInItsCallback_discardsReplacementPreload() async throws {
        ShopifyCheckout.clearPreload()
        defer { ShopifyCheckout.clearPreload() }
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        ShopifyCheckout.preload(checkout: url)
        let viewController = CheckoutWebViewController(checkoutURL: CheckoutURLDecorator.decorate(url), entryPoint: nil)
        viewController.loadViewIfNeeded()
        let presentedView = try XCTUnwrap(viewController.checkoutView)
        presentedView.messageIsMainFrame = { _ in true }
        presentedView.messageRequestURL = { _ in nil }
        presentedView.messageOrigin = { _ in MessageOrigin(scheme: "https", host: "shopify1.shopify.com", port: nil) }

        let replacement = try XCTUnwrap(ShopifyCheckout.preload(checkout: url))
        XCTAssertTrue(CheckoutWebView.preloadCache.hasEntry())
        XCTAssertFalse(CheckoutWebView.preloadCache.contains(presentedView))

        let completed = expectation(description: "the app receives the completion")
        viewController.onComplete = { [weak viewController] _ in
            viewController?.cleanUpCheckoutView()
            completed.fulfill()
        }
        let discarded = expectation(description: "the kit discards the replacement preload")
        replacement.onStateChange = { state in
            if state == .idle(reason: .invalidated) {
                discarded.fulfill()
            }
        }

        presentedView.userContentController(
            WKUserContentController(),
            didReceive: MockScriptMessage(body: checkoutNotification(method: "ec.complete", total: 1000))
        )

        await fulfillment(of: [completed, discarded], timeout: 5.0, enforceOrder: true)
        XCTAssertFalse(presentedView.isPresented)
        XCTAssertFalse(CheckoutWebView.preloadCache.hasEntry(), "A completed checkout must not be shown again")
        XCTAssertEqual(replacement.state, .idle(reason: .invalidated))
        withExtendedLifetime(viewController) {}
    }

    func test_checkoutViewDidFailWithError_doesNotCleanUpBeforeViewDisappears() throws {
        let viewController = TestableCheckoutWebViewController(checkoutURL: url, entryPoint: nil)
        viewController.loadViewIfNeeded()
        let checkoutView = try XCTUnwrap(viewController.checkoutView)

        viewController.checkoutViewDidFailWithError(error: sampleError)

        XCTAssertNotNil(viewController.checkoutView)
        XCTAssertNotNil(checkoutView.superview)
        XCTAssertTrue(checkoutView.isBridgeAttached)
    }

    func test_viewDidDisappear_cleansUpPresentedWebViewWhenDismissed() throws {
        let viewController = TestableCheckoutWebViewController(checkoutURL: url, entryPoint: nil)
        viewController.loadViewIfNeeded()
        let checkoutView = try XCTUnwrap(viewController.checkoutView)

        viewController.testIsBeingDismissed = true
        viewController.viewDidDisappear(false)

        XCTAssertNil(viewController.checkoutView)
        XCTAssertNil(checkoutView.superview)
        XCTAssertFalse(checkoutView.isBridgeAttached)
    }

    func test_cleanUp_recordsConfirmationReachedWithoutCompletion() {
        let recorder = ConfirmationTelemetryRecorder()
        CheckoutTelemetry.overrideRecorderForTesting(recorder)
        defer { CheckoutTelemetry.overrideRecorderForTesting(nil) }
        let viewController = CheckoutWebViewController(checkoutURL: url, entryPoint: nil)
        viewController.checkoutView = StubURLCheckoutWebView(currentURL: confirmationURL)

        viewController.cleanUpCheckoutView()

        XCTAssertEqual(recorder.completionReceived, [false])
    }

    func test_cleanUp_recordsConfirmationReachedAfterCompletion() {
        let recorder = ConfirmationTelemetryRecorder()
        CheckoutTelemetry.overrideRecorderForTesting(recorder)
        defer { CheckoutTelemetry.overrideRecorderForTesting(nil) }
        let viewController = CheckoutWebViewController(checkoutURL: url, entryPoint: nil)
        viewController.checkoutView = StubURLCheckoutWebView(currentURL: confirmationURL)

        viewController.checkoutDidComplete(
            Checkout(id: "checkout-1", status: .completed, currency: "USD", lineItems: [], totals: [])
        )
        viewController.cleanUpCheckoutView()

        XCTAssertEqual(recorder.completionReceived, [true])
    }

    func test_cleanUp_recordsConfirmationReachedOncePerViewWhenPresentedAgain() {
        let recorder = ConfirmationTelemetryRecorder()
        CheckoutTelemetry.overrideRecorderForTesting(recorder)
        defer { CheckoutTelemetry.overrideRecorderForTesting(nil) }
        let checkoutView = StubURLCheckoutWebView(currentURL: confirmationURL)
        let firstPresentation = CheckoutWebViewController(checkoutURL: url, entryPoint: nil)
        firstPresentation.checkoutView = checkoutView
        firstPresentation.cleanUpCheckoutView()

        let secondPresentation = CheckoutWebViewController(checkoutURL: url, entryPoint: nil)
        secondPresentation.checkoutView = checkoutView
        secondPresentation.cleanUpCheckoutView()

        XCTAssertEqual(recorder.completionReceived, [false])
    }

    func test_cleanUp_recordsCompletionDismissedBeforeConfirmationPage() {
        let recorder = ConfirmationTelemetryRecorder()
        CheckoutTelemetry.overrideRecorderForTesting(recorder)
        defer { CheckoutTelemetry.overrideRecorderForTesting(nil) }
        let viewController = CheckoutWebViewController(checkoutURL: url, entryPoint: nil)
        viewController.checkoutView = StubURLCheckoutWebView(currentURL: url)

        viewController.checkoutDidComplete(
            Checkout(id: "checkout-1", status: .completed, currency: "USD", lineItems: [], totals: [])
        )
        viewController.cleanUpCheckoutView()

        XCTAssertEqual(recorder.completionReceived, [true])
    }

    func test_cleanUp_doesNotRecordConfirmationReachedBeforeConfirmationPage() {
        let recorder = ConfirmationTelemetryRecorder()
        CheckoutTelemetry.overrideRecorderForTesting(recorder)
        defer { CheckoutTelemetry.overrideRecorderForTesting(nil) }
        let viewController = CheckoutWebViewController(checkoutURL: url, entryPoint: nil)
        viewController.checkoutView = StubURLCheckoutWebView(currentURL: url)

        viewController.cleanUpCheckoutView()

        XCTAssertEqual(recorder.completionReceived, [])
    }

    private let confirmationURL = URL(string: "https://shopify1.shopify.com/checkouts/cn/123/thank-you")!
}

@MainActor
private final class StubURLCheckoutWebView: CheckoutWebView {
    private var currentURL: URL?

    convenience init(currentURL: URL) {
        self.init()
        self.currentURL = currentURL
    }

    override var url: URL? {
        currentURL
    }
}

private final class ConfirmationTelemetryRecorder: CheckoutTelemetryRecording, @unchecked Sendable {
    private(set) var completionReceived: [Bool] = []

    func recordError(_: TelemetryErrorMetric) {}
    func recordProtocolDecodeError(_: TelemetryProtocolDecodeErrorMetric) {}
    func recordConfirmationReached(_ metric: TelemetryConfirmationReachedMetric) {
        completionReceived.append(metric.completionReceived)
    }

    func recordNavigationRetry(_: TelemetryNavigationRetryMetric) {}
    func recordNavigationDuration(_: TelemetryNavigationDurationMetric) {}
    func recordReadyDuration(_: TelemetryReadyDurationMetric) {}
}

/// Records the start, update and complete events in one list, so a test can check their order.
@MainActor
private final class OrderRecordingCheckoutDelegate: CheckoutDelegate {
    private(set) var events: [String] = []
    var onEvent: (() -> Void)?

    func checkoutDidStart(_ event: CheckoutStartEvent) {
        record("start", total: event.checkout.totals.first?.amount)
    }

    func checkoutDidUpdate(_ event: CheckoutUpdateEvent) {
        record("update", total: event.checkout.totals.first?.amount)
    }

    func checkoutDidComplete(_ event: CheckoutCompleteEvent) {
        record("complete", total: event.checkout.totals.first?.amount)
    }

    func checkoutDidDismiss() {}

    func checkoutDidFail(_: CheckoutFailureEvent) {}

    private func record(_ kind: String, total: Int?) {
        events.append("\(kind) \(total.map(String.init) ?? "none")")
        onEvent?()
    }
}

/// A merchant client that answers each message later than the message that checkout posts after
/// it. A later event then reaches the delegate first, unless the kit keeps the posted order.
private struct EarlierMessagesAnswerLaterClient: CheckoutCommunicationProtocol {
    private static let delayMillisecondsByMethod: [String: UInt64] = [
        "ec.start": 250,
        "ec.line_items.change": 200,
        "ec.totals.change": 150,
        "ec.fulfillment.change": 100,
        "ec.messages.change": 50
    ]

    func process(_ message: String) async -> String? {
        let method = try? JSONDecoder().decode(MethodEnvelope.self, from: Data(message.utf8)).method
        let delayMilliseconds = method.flatMap { Self.delayMillisecondsByMethod[$0] } ?? 0
        try? await Task.sleep(nanoseconds: delayMilliseconds * 1_000_000)
        return nil
    }

    private struct MethodEnvelope: Decodable {
        let method: String
    }
}
