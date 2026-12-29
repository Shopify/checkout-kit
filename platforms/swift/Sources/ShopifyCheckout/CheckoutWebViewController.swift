import UIKit
import WebKit

@MainActor
class CheckoutWebViewController: UIViewController, UIAdaptivePresentationControllerDelegate {
    /// Stable identifier consumed by React Native Maestro E2E tests.
    /// Keep this value in sync with the checkout close selector used by E2E flows.
    private static let closeButtonAccessibilityIdentifier = "shopify_checkout_kit_close_button"

    var onStart: ((CheckoutStartEvent) -> Void)?
    var onUpdate: ((CheckoutUpdateEvent) -> Void)?
    var onComplete: ((CheckoutCompleteEvent) -> Void)?
    var onLinkClick: ((CheckoutLink) -> CheckoutLinkAction)?
    var onDismiss: (() -> Void)?
    var onFail: ((CheckoutFailureEvent) -> Void)?
    weak var delegate: (any CheckoutDelegate)?

    var checkoutView: CheckoutWebView?

    lazy var progressBar: ProgressBarView = {
        let progressBar = ProgressBarView(frame: .zero, tintColor: colorScheme.color { $0.progressIndicatorColor })
        progressBar.translatesAutoresizingMaskIntoConstraints = false
        return progressBar
    }()

    var initialNavigation: Bool = true

    private let checkoutURL: URL
    private let configuration: Configuration
    private let colorScheme: CheckoutColorScheme

    private var closeBarButtonItem: UIBarButtonItem {
        let colors = colorScheme.colors(isDark: traitCollection.userInterfaceStyle == .dark)
        let item: UIBarButtonItem

        if colors.closeIcon != nil || colors.closeIconTintColor != nil {
            let defaultSymbolName: String
            if #available(iOS 26.0, *) {
                defaultSymbolName = "xmark"
            } else {
                defaultSymbolName = "xmark.circle.fill"
            }
            item = UIBarButtonItem(
                image: colors.closeIcon ?? UIImage(systemName: defaultSymbolName),
                style: .plain,
                target: self,
                action: #selector(close)
            )
            item.tintColor = colors.closeIconTintColor
        } else {
            item = UIBarButtonItem(
                barButtonSystemItem: .close,
                target: self,
                action: #selector(close)
            )
        }

        item.accessibilityIdentifier = Self.closeButtonAccessibilityIdentifier
        return item
    }

    var progressObserver: NSKeyValueObservation?
    private var fullWidthConstraints: [NSLayoutConstraint] = []
    private var safeAreaWidthConstraints: [NSLayoutConstraint] = []
    private var hasNotifiedDismissal = false
    private var didComplete = false

    /// The kit refuses an insecure or malformed checkout URL at once, while this controller loads
    /// its view. That happens in `init`, before the app presents checkout or sets a SwiftUI `onFail`
    /// handler, and UIKit would ignore the dismissal. So that failure waits until checkout appears.
    private var isLoadingView = false
    private var failureBeforeAppearance: CheckoutError?

    // MARK: Initializers

    convenience init(checkoutURL url: URL, configuration: Configuration = ShopifyCheckout.configuration, delegate: (any CheckoutDelegate)? = nil, client: (any CheckoutCommunicationProtocol)? = nil, entryPoint: MetaData.EntryPoint? = nil) {
        self.init(preparingCheckout: url, configuration: configuration)
        loadCheckoutView(delegate: delegate, client: client, entryPoint: entryPoint)
    }

    /// Prepare the root without consulting the preload cache. Its observer can call present() again.
    init(preparingCheckout url: URL, configuration: Configuration) {
        checkoutURL = url
        self.configuration = configuration
        colorScheme = configuration.appearance.effectiveColorScheme

        super.init(nibName: nil, bundle: nil)

        overrideUserInterfaceStyle = colorScheme.userInterfaceStyle
        title = configuration.title
        navigationItem.rightBarButtonItem = closeBarButtonItem

        if #available(iOS 17.0, *) {
            registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (controller: CheckoutWebViewController, _) in
                controller.navigationItem.rightBarButtonItem = controller.closeBarButtonItem
            }
            registerForTraitChanges([UITraitVerticalSizeClass.self]) { (controller: CheckoutWebViewController, _) in
                controller.updateCheckoutViewHorizontalConstraints()
            }
        }
    }

    func loadCheckoutView(delegate: (any CheckoutDelegate)?, client: (any CheckoutCommunicationProtocol)?, entryPoint: MetaData.EntryPoint?) {
        self.delegate = delegate
        let checkoutView = CheckoutWebView.for(checkout: checkoutURL, entryPoint: entryPoint)
        checkoutView.applyColorScheme(colorScheme)
        checkoutView.translatesAutoresizingMaskIntoConstraints = false
        checkoutView.scrollView.contentInsetAdjustmentBehavior = .automatic
        self.checkoutView = checkoutView
        checkoutView.beginPresentation(by: self)

        checkoutView.linkActionProvider = { [weak self] link in
            guard let self else { return .default }
            return onLinkClick?(link) ?? delegate?.checkoutAction(for: link) ?? .default
        }

        checkoutView.client = CheckoutEventAdapter(base: client, sink: self)
        checkoutView.viewDelegate = self

        // The app may have accessed the root's view from the preload callback.
        if isViewLoaded {
            attachCheckoutView(checkoutView)
        } else {
            loadViewIfNeeded()
        }
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// An app can release this controller without a dismissal, for example before it shows checkout.
    /// Cleanup then did not run, and the cache can hold a state for the view that only cleanup reports.
    ///
    /// Swift 6.0 does not support isolated deinit, so this work runs on the main actor after deinit.
    deinit {
        guard let checkoutView else { return }

        Task { @MainActor in
            CheckoutWebView.preloadCache.presentationDidEnd(for: checkoutView)
        }
    }

    // MARK: UIViewController Lifecycle

    @available(iOS, deprecated: 17.0)
    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)

        if #unavailable(iOS 17.0), previousTraitCollection?.userInterfaceStyle != traitCollection.userInterfaceStyle {
            navigationItem.rightBarButtonItem = closeBarButtonItem
        }

        if #unavailable(iOS 17.0), previousTraitCollection?.verticalSizeClass != traitCollection.verticalSizeClass {
            updateCheckoutViewHorizontalConstraints()
        }
    }

    override public func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = colorScheme.color { $0.webViewBackgroundColor }
        if let checkoutView {
            attachCheckoutView(checkoutView)
        }
    }

    private func attachCheckoutView(_ checkoutView: CheckoutWebView) {
        view.addSubview(checkoutView)
        fullWidthConstraints = [
            checkoutView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            checkoutView.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ]
        safeAreaWidthConstraints = [
            checkoutView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            checkoutView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor)
        ]
        NSLayoutConstraint.activate([
            checkoutView.topAnchor.constraint(equalTo: view.topAnchor),
            checkoutView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        updateCheckoutViewHorizontalConstraints()

        view.addSubview(progressBar)
        NSLayoutConstraint.activate([
            progressBar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            progressBar.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            progressBar.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            progressBar.heightAnchor.constraint(equalToConstant: 1)
        ])
        view.bringSubviewToFront(progressBar)

        observeProgressChanges(checkoutView)
        isLoadingView = true
        loadCheckout()
        isLoadingView = false
    }

    override public func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)

        if let error = failureBeforeAppearance {
            failureBeforeAppearance = nil
            checkoutViewDidFailWithError(error: error)
        }
    }

    /// Keeps checkout clear of side safe areas, such as the system column on iPhone Duo's outer display.
    /// In compact height (a phone in landscape) checkout stays full width so page overlays still reach the
    /// screen edges.
    private func updateCheckoutViewHorizontalConstraints() {
        let followsSafeArea = traitCollection.verticalSizeClass == .regular
        NSLayoutConstraint.deactivate(followsSafeArea ? fullWidthConstraints : safeAreaWidthConstraints)
        NSLayoutConstraint.activate(followsSafeArea ? safeAreaWidthConstraints : fullWidthConstraints)
    }

    override public func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)

        notifyDismissalAfterInteractiveDismissTransition()
    }

    override public func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)

        if isPresentationBeingDismissed || isMovingFromParent {
            cleanUpCheckoutView()
        }
    }

    /// Whether this controller, or a controller that contains it, is being dismissed.
    ///
    /// UIKit reports `isBeingDismissed` only on the presented controller. Checkout can be nested
    /// below it: in its own navigation controller, or inside the hosting controller of an app's
    /// SwiftUI `.sheet`.
    private var isPresentationBeingDismissed: Bool {
        sequence(first: self as UIViewController, next: \.parent).contains { $0.isBeingDismissed }
    }

    /// Reports a buyer's swipe-down when checkout runs inside a presentation it does not own.
    ///
    /// UIKit tells only the presentation controller's delegate about a swipe-down. For a SwiftUI
    /// `.sheet`, SwiftUI owns that delegate, so `presentationControllerDidDismiss(_:)` never runs
    /// here. The swipe drives an interactive dismissal transition, which this controller observes.
    /// A programmatic dismissal, such as an app setting `isPresented` to `false`, is not
    /// interactive and reports nothing, the same as in the UIKit entry point. A canceled swipe
    /// reports nothing either. A buyer's tap outside the sheet, such as on iPad, is not interactive
    /// either; from here it looks the same as a programmatic dismissal, so it also reports nothing.
    private func notifyDismissalAfterInteractiveDismissTransition() {
        guard isPresentationBeingDismissed,
              let transitionCoordinator,
              transitionCoordinator.initiallyInteractive
        else {
            return
        }

        transitionCoordinator.animate(alongsideTransition: nil) { [weak self] context in
            guard !context.isCancelled else { return }

            self?.didDismiss()
        }
    }

    func observeProgressChanges(_ view: WKWebView) {
        progressObserver = view.observe(\.estimatedProgress, options: [.new]) { [weak self] _, change in
            guard let self else { return }
            Task { @MainActor in
                if let newProgress = change.newValue {
                    let estimatedProgress = Float(newProgress)
                    self.progressBar.setProgress(estimatedProgress, animated: true)
                    if estimatedProgress < 1.0 {
                        self.progressBar.startAnimating()
                    } else {
                        self.progressBar.stopAnimating()
                    }
                }
            }
        }
    }

    private func loadCheckout() {
        guard let checkoutView else { return }

        if checkoutView.url == nil {
            initialNavigation = true
            checkoutView.load(checkout: checkoutURL)
            progressBar.startAnimating()
        } else if checkoutView.isLoading, initialNavigation {
            progressBar.startAnimating()
        }
    }

    @IBAction func close() {
        dismiss(animated: true) { [weak self] in
            self?.didDismiss()
        }
    }

    public func presentationControllerDidDismiss(_: UIPresentationController) {
        didDismiss()
    }

    private func didDismiss() {
        guard !hasNotifiedDismissal else { return }

        hasNotifiedDismissal = true
        onDismiss?()
        delegate?.checkoutDidDismiss()
    }

    func cleanUpCheckoutView() {
        progressObserver?.invalidate()
        progressObserver = nil

        recordConfirmationReached()

        checkoutView?.recordReadyDurationForDismissal()
        checkoutView?.isPresented = false

        if let checkoutView {
            CheckoutWebView.preloadCache.presentationDidEnd(for: checkoutView)
        }

        checkoutView = nil
    }

    /// Measures how often a presentation ends on the confirmation page without `ec.complete`.
    ///
    /// A completed presentation is recorded even before the confirmation page loads, because
    /// `ec.complete` can precede that navigation and integrations often dismiss on completion.
    ///
    /// Counted once per view, not per presentation. `ec.complete` is what evicts a completed
    /// view from the preload cache, so when it is missing, a preloaded view can be presented
    /// again on the confirmation page, and each dismissal would record another `false`.
    private func recordConfirmationReached() {
        guard let checkoutView, !checkoutView.hasRecordedConfirmationReached else { return }
        let isOnConfirmationPage = checkoutView.url.map { CheckoutURL(from: $0).isConfirmationPage() } ?? false
        guard didComplete || isOnConfirmationPage else { return }

        checkoutView.hasRecordedConfirmationReached = true
        checkoutView.telemetry.recordConfirmationReached(.init(completionReceived: didComplete))
    }
}

extension CheckoutWebViewController: CheckoutEventSink {
    func checkoutDidStart(_ checkout: Checkout) {
        let event = CheckoutStartEvent(checkout: checkout)
        onStart?(event)
        delegate?.checkoutDidStart(event)
    }

    func checkoutDidUpdate(_ checkout: Checkout) {
        let event = CheckoutUpdateEvent(checkout: checkout)
        onUpdate?(event)
        delegate?.checkoutDidUpdate(event)
    }

    func checkoutDidComplete(_ checkout: Checkout) {
        didComplete = true
        // The app's callbacks can open another checkout or dismantle this one before the kit's
        // completion handler runs. Mark completion on the view and any held state first.
        if let checkoutView {
            CheckoutWebView.preloadCache.checkoutDidComplete(in: checkoutView)
        }
        let event = CheckoutCompleteEvent(checkout: checkout)
        onComplete?(event)
        delegate?.checkoutDidComplete(event)
    }
}

extension CheckoutWebViewController: CheckoutWebViewDelegate {
    func checkoutViewDidStartNavigation() {}

    func checkoutViewDidFinishNavigation() {
        initialNavigation = false
        progressBar.stopAnimating()
        let checkoutView = checkoutView
        UIView.animate(withDuration: UINavigationController.hideShowBarDuration) { [weak checkoutView] in
            checkoutView?.alpha = 1
        }
    }

    func checkoutViewDidFailWithError(error: CheckoutError) {
        guard !isLoadingView else {
            failureBeforeAppearance = failureBeforeAppearance ?? error
            return
        }

        let event = CheckoutFailureEvent(error: error)
        onFail?(event)
        delegate?.checkoutDidFail(event)
        dismiss(animated: true) { [weak self] in
            self?.didDismiss()
        }
    }
}
