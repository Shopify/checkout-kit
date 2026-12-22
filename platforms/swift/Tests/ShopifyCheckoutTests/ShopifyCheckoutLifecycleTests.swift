@testable import ShopifyCheckoutKit
import XCTest

@MainActor
class ShopifyCheckoutLifecycleTests: XCTestCase {
    let checkoutURL = URL(string: "https://shop.example/checkouts/cn/123?key=cart_token")!

    private var originalConfiguration: Configuration!

    override func setUp() async throws {
        try await super.setUp()
        originalConfiguration = ShopifyCheckout.configuration
        ShopifyCheckout.configure { $0.appearance = .app(.dark()) }
    }

    override func tearDown() async throws {
        CheckoutWebView.invalidate()
        ShopifyCheckout.configure { $0 = originalConfiguration }
        try await super.tearDown()
    }

    func test_version_whenAccessed_shouldExist() {
        XCTAssertFalse(ShopifyCheckoutKit.version.isEmpty)
    }

    func test_checkoutErrorLocalizedDescription_usesMessage() {
        let error = CheckoutError(code: .sdkError, message: "Bridge connection failed.")

        XCTAssertEqual(error.localizedDescription, error.message)
    }

    func test_configuration_whenLogLevelChanges_updatesExistingLogger() {
        let logger = OSLogger.shared

        ShopifyCheckout.configure { $0.logLevel = .debug }

        XCTAssertTrue(OSLogger.shared === logger)
        XCTAssertEqual(logger.logLevel, .debug)
    }

    func test_configuration_whenLogLevelSetsSameLevel_instanceRemainsSame() {
        let logger = OSLogger.shared
        let logLevel = logger.logLevel

        ShopifyCheckout.configure { $0.logLevel = logLevel }

        XCTAssertTrue(OSLogger.shared === logger)
        XCTAssertEqual(logger.logLevel, logLevel)
    }

    func test_configuration_logLevelDefaultsToWarn() {
        XCTAssertEqual(
            ShopifyCheckout.configuration.logLevel,
            LogLevel.warn,
            "Default logLevel should be .warn"
        )
        XCTAssertEqual(
            OSLogger.shared.logLevel,
            LogLevel.warn,
            "Default logger logLevel should be .warn"
        )
    }

    func test_configuration_telemetryDefaultsToEnabled() {
        XCTAssertTrue(Configuration().telemetry.enabled)
    }

    func test_configuration_canDisableTelemetry() {
        ShopifyCheckout.configure { $0.telemetry.enabled = false }

        XCTAssertFalse(ShopifyCheckout.configuration.telemetry.enabled)
    }

    func test_configuration_onLogLevelChange_usesExistingInstance() {
        let originalLogger = OSLogger.shared
        let originalLogLevel = OSLogger.shared.logLevel

        ShopifyCheckout.configure { $0.logLevel = originalLogLevel }
        let newLogger = OSLogger.shared

        XCTAssertTrue(
            originalLogger === newLogger,
            "Changing log level should create a new logger instance"
        )
    }

    func test_present_decoratesCheckoutURL() throws {
        let viewController = ShopifyCheckout.present(
            checkout: checkoutURL,
            from: UIViewController()
        )

        try assertDecoratedCheckoutURL(loadedCheckoutURL(from: viewController))
    }

    func test_present_propagatesDelegateAndInstallsInternalEventClient() throws {
        let delegate = MockCheckoutDelegate()
        let presenter = UIViewController()

        let viewController = ShopifyCheckout.present(
            checkout: checkoutURL,
            from: presenter,
            delegate: delegate
        )

        let webViewController = try XCTUnwrap(
            viewController.viewControllers.compactMap { $0 as? CheckoutWebViewController }.first
        )
        XCTAssertTrue(webViewController.delegate === delegate)
        XCTAssertNotNil(webViewController.checkoutView?.client)
    }

    func test_present_duplicatePreservesCheckoutAndDelegate() throws {
        let presenter = RecordingCheckoutPresenter()
        let originalDelegate = MockCheckoutDelegate()
        let checkout = ShopifyCheckout.present(checkout: checkoutURL, from: presenter, delegate: originalDelegate)

        let duplicate = try ShopifyCheckout.present(
            checkout: XCTUnwrap(URL(string: "https://shop.example/checkouts/cn/other")),
            from: presenter,
            delegate: MockCheckoutDelegate()
        )

        XCTAssertTrue(duplicate === checkout)
        XCTAssertEqual(presenter.presentationCount, 1)
        let content = try XCTUnwrap(checkout.viewControllers.first as? CheckoutWebViewController)
        XCTAssertTrue(content.delegate === originalDelegate)
    }

    func test_present_fromCheckoutOrItsChildReturnsExistingCheckout() throws {
        let presenter = RecordingCheckoutPresenter()
        let checkout = ShopifyCheckout.present(checkout: checkoutURL, from: presenter)
        let child = try XCTUnwrap(checkout.viewControllers.first)

        XCTAssertTrue(ShopifyCheckout.present(checkout: checkoutURL, from: checkout) === checkout)
        XCTAssertTrue(ShopifyCheckout.present(checkout: checkoutURL, from: child) === checkout)
        XCTAssertEqual(presenter.presentationCount, 1)
    }

    func test_present_fromContainerChildFindsPresentedCheckout() {
        let presenter = RecordingCheckoutPresenter()
        let child = UIViewController()
        presenter.addChild(child)
        let checkout = ShopifyCheckout.present(checkout: checkoutURL, from: presenter)

        XCTAssertTrue(ShopifyCheckout.present(checkout: checkoutURL, from: child) === checkout)
        XCTAssertEqual(presenter.presentationCount, 1)
    }

    func test_present_acceleratedEntryPointUsesSameGuard() {
        let presenter = RecordingCheckoutPresenter()
        let checkout = ShopifyCheckout.present(checkout: checkoutURL, from: presenter, entryPoint: .acceleratedCheckouts)

        XCTAssertTrue(ShopifyCheckout.present(checkout: checkoutURL, from: presenter) === checkout)
        XCTAssertTrue(ShopifyCheckout.present(checkout: checkoutURL, from: presenter, entryPoint: .acceleratedCheckouts) === checkout)
        XCTAssertEqual(presenter.presentationCount, 1)
    }

    func test_present_afterDismissalCreatesNewCheckoutEvenWhenOldControllerIsRetained() {
        let presenter = RecordingCheckoutPresenter()
        let checkout = ShopifyCheckout.present(checkout: checkoutURL, from: presenter)
        presenter.modal = nil

        let next = ShopifyCheckout.present(checkout: checkoutURL, from: presenter)

        XCTAssertFalse(next === checkout)
        XCTAssertEqual(presenter.presentationCount, 2)
    }

    func test_present_independentPresentersCanPresentTheirOwnCheckout() {
        let first = ShopifyCheckout.present(checkout: checkoutURL, from: RecordingCheckoutPresenter())
        let second = ShopifyCheckout.present(checkout: checkoutURL, from: RecordingCheckoutPresenter())

        XCTAssertFalse(first === second)
    }

    func test_present_reentrantPresentFromPreloadHandlerOnIdleReturnsFirstCheckout() throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let presenter = RecordingCheckoutPresenter()
        let outerDelegate = MockCheckoutDelegate()
        let innerDelegate = MockCheckoutDelegate()
        let preloadURL = checkoutURL
        let otherURL = try XCTUnwrap(URL(string: "https://shop.example/checkouts/cn/other?key=other_token"))
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: preloadURL))
        var listenerPresentations: [CheckoutViewController] = []
        var rootDuringCallback: UIViewController?
        preload.onStateChange = { state in
            if state == .idle(reason: .invalidated) {
                let checkout = ShopifyCheckout.present(checkout: preloadURL, from: presenter, delegate: innerDelegate)
                listenerPresentations.append(checkout)
                rootDuringCallback = checkout.topViewController
                XCTAssertNotNil(rootDuringCallback)
                rootDuringCallback?.loadViewIfNeeded()
            }
        }

        let presented = ShopifyCheckout.present(checkout: otherURL, from: presenter, delegate: outerDelegate)

        try withExtendedLifetime(preload) {
            XCTAssertEqual(presenter.presentationCount, 1)
            XCTAssertTrue(presenter.presentedViewController === presented)
            XCTAssertEqual(listenerPresentations.count, 1)
            XCTAssertTrue(listenerPresentations.first === presented)
            let content = try XCTUnwrap(presented.viewControllers.first as? CheckoutWebViewController)
            XCTAssertTrue(content === rootDuringCallback)
            XCTAssertTrue(content.delegate === outerDelegate)
            XCTAssertTrue(content.checkoutView?.superview === content.view)
            XCTAssertEqual(
                try CheckoutURLDecorator.undecorated(loadedCheckoutURL(from: presented)),
                otherURL
            )
        }

        presenter.modal = nil
        let next = ShopifyCheckout.present(checkout: otherURL, from: presenter)
        XCTAssertFalse(next === presented)
        XCTAssertEqual(presenter.presentationCount, 2)
    }

    func test_present_reentrantPresentFromPreloadHandlerOnExpiredIdleReturnsFirstCheckout() throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        var now = Date()
        CheckoutWebView.preloadCache.now = { now }
        defer { CheckoutWebView.preloadCache.now = Date.init }

        let presenter = RecordingCheckoutPresenter()
        let preloadURL = checkoutURL
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: preloadURL))
        var listenerPresentations: [CheckoutViewController] = []
        preload.onStateChange = { state in
            if state == .idle(reason: .expired) {
                listenerPresentations.append(
                    ShopifyCheckout.present(checkout: preloadURL, from: presenter)
                )
            }
        }

        now.addTimeInterval(10 * 60)
        let presented = ShopifyCheckout.present(checkout: preloadURL, from: presenter)

        withExtendedLifetime(preload) {
            XCTAssertEqual(presenter.presentationCount, 1)
            XCTAssertTrue(presenter.presentedViewController === presented)
            XCTAssertEqual(listenerPresentations.count, 1)
            XCTAssertTrue(listenerPresentations.first === presented)
        }
    }

    func test_present_reentrantPresentFromChildControllerInPreloadHandlerReturnsFirstCheckout() throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let presenter = RecordingCheckoutPresenter()
        let child = RecordingCheckoutPresenter()
        presenter.addChild(child)
        let preloadURL = checkoutURL
        let otherURL = try XCTUnwrap(URL(string: "https://shop.example/checkouts/cn/other?key=other_token"))
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: preloadURL))
        var listenerPresentations: [CheckoutViewController] = []
        preload.onStateChange = { state in
            if state == .idle(reason: .invalidated) {
                listenerPresentations.append(
                    ShopifyCheckout.present(checkout: preloadURL, from: child)
                )
            }
        }

        let presented = ShopifyCheckout.present(checkout: otherURL, from: presenter)

        withExtendedLifetime(preload) {
            XCTAssertEqual(presenter.presentationCount, 1)
            XCTAssertEqual(child.presentationCount, 0)
            XCTAssertTrue(presenter.presentedViewController === presented)
            XCTAssertEqual(listenerPresentations.count, 1)
            XCTAssertTrue(listenerPresentations.first === presented)
        }
    }

    func test_present_reentrantPresentFromPreloadHandlerOnEntryPointMismatchReturnsFirstCheckout() throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let presenter = RecordingCheckoutPresenter()
        let preloadURL = checkoutURL
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: preloadURL))
        var listenerPresentations: [CheckoutViewController] = []
        preload.onStateChange = { state in
            if state == .idle(reason: .invalidated) {
                listenerPresentations.append(
                    ShopifyCheckout.present(checkout: preloadURL, from: presenter)
                )
            }
        }

        let presented = ShopifyCheckout.present(
            checkout: preloadURL,
            from: presenter,
            entryPoint: .acceleratedCheckouts
        )

        withExtendedLifetime(preload) {
            XCTAssertEqual(presenter.presentationCount, 1)
            XCTAssertTrue(presenter.presentedViewController === presented)
            XCTAssertEqual(listenerPresentations.count, 1)
            XCTAssertTrue(listenerPresentations.first === presented)
        }
    }

    func test_present_reentrantPresentFromIndependentPresenterInPreloadHandlerOpensOwnCheckout() throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let firstPresenter = RecordingCheckoutPresenter()
        let secondPresenter = RecordingCheckoutPresenter()
        let preloadURL = checkoutURL
        let otherURL = try XCTUnwrap(URL(string: "https://shop.example/checkouts/cn/other?key=other_token"))
        let preload = try XCTUnwrap(ShopifyCheckout.preload(checkout: preloadURL))
        var listenerPresentations: [CheckoutViewController] = []
        preload.onStateChange = { state in
            if state == .idle(reason: .invalidated) {
                listenerPresentations.append(
                    ShopifyCheckout.present(checkout: preloadURL, from: secondPresenter)
                )
            }
        }

        let presented = ShopifyCheckout.present(checkout: otherURL, from: firstPresenter)

        withExtendedLifetime(preload) {
            XCTAssertEqual(firstPresenter.presentationCount, 1)
            XCTAssertEqual(secondPresenter.presentationCount, 1)
            XCTAssertEqual(listenerPresentations.count, 1)
            XCTAssertTrue(firstPresenter.presentedViewController === presented)
            XCTAssertTrue(secondPresenter.presentedViewController === listenerPresentations.first)
            XCTAssertFalse(listenerPresentations.first === presented)
        }
    }

    func test_logger_withDifferentLogLevels_shouldHaveCorrectLogLevel() {
        ShopifyCheckout.configure { $0.logLevel = .debug }
        XCTAssertEqual(
            OSLogger.shared.logLevel,
            .debug,
            "Logger should have .debug log level"
        )

        ShopifyCheckout.configure { $0.logLevel = .debug }
        XCTAssertEqual(
            OSLogger.shared.logLevel,
            .debug,
            "Logger should have .debug log level"
        )

        ShopifyCheckout.configure { $0.logLevel = .error }
        XCTAssertEqual(
            OSLogger.shared.logLevel,
            .error,
            "Logger should have .error log level"
        )

        ShopifyCheckout.configure { $0.logLevel = .none }
        XCTAssertEqual(
            OSLogger.shared.logLevel,
            .none,
            "Logger should have .none log level"
        )
    }

    func test_preload_returnsNilWhenDisabled() {
        ShopifyCheckout.configure { $0.preloading.enabled = false }
        XCTAssertNil(ShopifyCheckout.preload(checkout: checkoutURL))
    }

    func test_preload_decoratesCheckoutURL() throws {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let preload = ShopifyCheckout.preload(checkout: checkoutURL)
        let expectedURL = CheckoutURLDecorator.decorate(checkoutURL)
        let checkoutView = try XCTUnwrap(
            CheckoutWebView.preloadCache.view(
                for: PreloadKey(url: expectedURL, entryPoint: nil)
            )
        )

        try assertDecoratedCheckoutURL(checkoutView.loadedCheckoutURL)
        withExtendedLifetime(preload) {}
    }

    func test_preload_returnsPreloadWhenEnabled() {
        ShopifyCheckout.configure { $0.preloading.enabled = true }
        let preload = ShopifyCheckout.preload(checkout: checkoutURL)
        var states: [PreloadState] = []

        preload?.onStateChange = { state in
            states.append(state)
        }

        XCTAssertNotNil(preload)
        XCTAssertEqual(preload?.state, .loading)
        XCTAssertTrue(
            states.contains(PreloadState.loading),
            "States should include .loading after starting preload"
        )
    }
}

@MainActor
private final class RecordingCheckoutPresenter: UIViewController {
    var modal: UIViewController?
    private(set) var presentationCount = 0

    override var presentedViewController: UIViewController? {
        modal
    }

    override func present(_ viewControllerToPresent: UIViewController, animated _: Bool, completion: (() -> Void)? = nil) {
        presentationCount += 1
        modal = viewControllerToPresent
        completion?()
    }
}
