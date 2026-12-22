#if !COCOAPODS
    import CheckoutKitTelemetry
    import EmbeddedCheckoutProtocol
#endif
import SafariServices
import UIKit
import WebKit

@MainActor
struct PreloadKey: Hashable {
    let url: URL
    let entryPoint: MetaData.EntryPoint?
}

@MainActor
final class PreloadCache {
    private struct Entry {
        let key: PreloadKey
        let view: CheckoutWebView
        let createdAt: Date
        let now: () -> Date

        private static let ttl: TimeInterval = 5 * 60

        init(key: PreloadKey, view: CheckoutWebView, createdAt: Date, now: @escaping () -> Date) {
            self.key = key
            self.view = view
            self.createdAt = createdAt
            self.now = now
        }

        var isStale: Bool {
            remainingTTL <= 0
        }

        var remainingTTL: TimeInterval {
            Self.ttl - now().timeIntervalSince(createdAt)
        }
    }

    private static let keepAliveInterval: TimeInterval = 0.5

    /// The clock for new entries. Tests replace it on the shared cache to move time without waiting.
    var now: () -> Date
    private var entry: Entry?
    private var keepAliveTimer: Timer?
    /// Tests read it to fire the timer themselves.
    private(set) var expiryTimer: Timer?

    private(set) var state: PreloadState = .idle()

    /// The cache notifies a single observer. Each `preload(checkout:)` call
    /// replaces it, so only the most recently returned `CheckoutPreload` handle
    /// receives state updates; earlier handles stop observing.
    private weak var observer: CheckoutPreload?

    /// A terminal state for a view that was removed while presented. A presented checkout is in
    /// use, so its handle reports the state when the view is dismissed rather than mid-session.
    private struct HeldState {
        weak var view: CheckoutWebView?
        /// The checkout URL of the removed entry. Another view can show that checkout and complete it.
        let checkoutURL: URL
        let state: PreloadState
    }

    private var heldState: HeldState?
    private var pendingCompletions: [(id: UUID, view: CheckoutWebView, waiters: [() -> Void])] = []

    init(now: @escaping () -> Date = Date.init) {
        self.now = now
    }

    func setObserver(_ observer: CheckoutPreload) {
        // A held state describes the previous handle's checkout, not this one.
        heldState = nil
        self.observer = observer
    }

    func store(_ view: CheckoutWebView, for key: PreloadKey, createdAt: Date? = nil) -> Bool {
        invalidate()
        heldState = nil

        let entry = Entry(key: key, view: view, createdAt: createdAt ?? now(), now: now)
        guard !entry.isStale else {
            return false
        }

        view.frame = Self.preloadFrame()
        self.entry = entry
        startKeepAlive(for: view)
        startExpiryTimer(for: view, after: entry.remainingTTL)
        transition(to: .loading)
        return true
    }

    func transition(to newState: PreloadState) {
        guard state != newState else { return }

        state = newState
        observer?.receive(newState)
    }

    /// Evicts the cached view, then notifies observers of the resulting `state`.
    /// Clearing before notifying ensures a preload started re-entrantly from the
    /// callback is not wiped by this invalidation.
    /// An empty cache preserves its last state without notifying observers.
    func evict(with state: PreloadState) {
        guard let cached = entry else { return }

        invalidate()
        if cached.view.isPresented, state.isTerminal {
            OSLogger.shared.debug(CheckoutWebView.preloadStateHeldLogMessage)
            let configuration = ShopifyCheckout.configuration
            if configuration.logLevel == .debug {
                configuration.logger.log(CheckoutWebView.preloadStateHeldLogMessage)
            }
            heldState = HeldState(view: cached.view, checkoutURL: cached.key.url, state: state)
        } else {
            transition(to: state)
        }
    }

    func view(for key: PreloadKey) -> CheckoutWebView? {
        guard let cached = entry, cached.key == key, !cached.isStale, !cached.view.hasCompleted else {
            // A miss is an eviction: a presented view holds the state until its presentation ends.
            if let missed = entry {
                let reason: PreloadState.IdleReason = missed.isStale && !missed.view.hasCompleted ? .expired : .invalidated
                evict(with: .idle(reason: reason))
            }
            return nil
        }

        // A presented view belongs to the controller that shows it, and that controller's cleanup
        // detaches it. The entry stays cached for that presentation; the caller creates a new view.
        guard !cached.view.isPresented else {
            OSLogger.shared.debug("Preloaded checkout is already presented; creating a new webview")
            return nil
        }

        stopKeepAlive()
        stopExpiryTimer()
        cached.view.hasBeenPresented = true
        return cached.view
    }

    /// Retains a dismissed cached view for the remainder of its original preload TTL.
    /// Reports any state held for the view while it was presented.
    ///
    /// The expiry timer is paused while a cached view is presented so it cannot evict a live
    /// checkout session. Re-arm it after dismissal without resetting `createdAt`.
    @discardableResult
    func retainAfterPresentation(_ view: CheckoutWebView) -> Bool {
        if let held = heldState, held.view === view {
            heldState = nil
            transition(to: held.state)
            return false
        }
        guard let cached = entry, cached.view === view else {
            return false
        }
        guard !cached.view.hasCompleted else {
            evict(with: .idle(reason: .invalidated))
            return false
        }
        guard !cached.isStale else {
            expire()
            return false
        }

        startExpiryTimer(for: view, after: cached.remainingTTL)
        return true
    }

    /// Marks `view` completed and updates any matching cached view or held state to `.invalidated`.
    func checkoutDidComplete(in view: CheckoutWebView) {
        view.hasCompleted = true
        if let cached = entry, cached.view === view || showsSameCheckout(view, as: cached.key.url) {
            cached.view.hasCompleted = true
        }
        guard let held = heldState, held.view === view || showsSameCheckout(view, as: held.checkoutURL) else { return }
        held.view?.hasCompleted = true
        heldState = HeldState(view: held.view, checkoutURL: held.checkoutURL, state: .idle(reason: .invalidated))
    }

    /// Replaces a state held for `view` with `.invalidated` when that exact view fails.
    func viewDidFail(_ view: CheckoutWebView) {
        guard let held = heldState, held.view === view else { return }
        heldState = HeldState(view: held.view, checkoutURL: held.checkoutURL, state: .idle(reason: .invalidated))
    }

    /// Records a queued `ec.complete` in `view` until `endPendingCompletion(id:)` runs.
    func beginPendingCompletion(in view: CheckoutWebView) -> UUID {
        let id = UUID()
        pendingCompletions.append((id: id, view: view, waiters: []))
        return id
    }

    func endPendingCompletion(id: UUID) {
        guard let index = pendingCompletions.firstIndex(where: { $0.id == id }) else { return }
        let waiters = pendingCompletions.remove(at: index).waiters
        for waiter in waiters {
            waiter()
        }
    }

    /// Reports `.ready` for a live cached or held presented view; ignores failed or completed views
    /// and defers while a matching completion is pending in another view.
    func viewDidBecomeReady(_ view: CheckoutWebView) {
        guard !view.hasFailed, !view.hasCompleted, let checkoutURL = checkoutURLForReadyView(view) else { return }
        if let index = pendingCompletions.lastIndex(where: {
            $0.view === view || showsSameCheckout($0.view, as: checkoutURL)
        }) {
            pendingCompletions[index].waiters.append { [weak self, weak view] in
                guard let self, let view else { return }
                self.viewDidBecomeReady(view)
            }
            return
        }
        transition(to: .ready)
    }

    private func checkoutURLForReadyView(_ view: CheckoutWebView) -> URL? {
        if let cached = entry, cached.view === view, !isExpired(cached) {
            return cached.key.url
        }
        if let held = heldState, held.view === view, case .idle = held.state {
            return held.checkoutURL
        }
        return nil
    }

    private func showsSameCheckout(_ view: CheckoutWebView, as checkoutURL: URL) -> Bool {
        guard let url = view.loadedCheckoutURL, view.hasBeenPresented else { return false }
        return CheckoutURLDecorator.undecorated(url) == CheckoutURLDecorator.undecorated(checkoutURL)
    }

    /// Ends a presentation of `view` for the cache and view when no controller presents it now.
    ///
    /// Called from `CheckoutWebViewController.cleanUpCheckoutView()` on dismissal, and from its
    /// `deinit` when the app releases a controller without dismissing it (for example before
    /// showing checkout). When the cache keeps `view`, clears presentation callbacks and removes it
    /// from its superview; otherwise cleans it up for dismissal.
    func presentationDidEnd(for view: CheckoutWebView) {
        // A later controller can present the cached view before a released controller's deinit
        // task runs. That controller's own cleanup ends its presentation.
        guard !view.isPresented else { return }

        if retainAfterPresentation(view) {
            view.viewDelegate = nil
            view.client = nil
            view.linkActionProvider = nil
            view.removeFromSuperview()
        } else {
            view.cleanUpForDismissal()
        }
    }

    func invalidate() {
        OSLogger.shared.debug("Invalidating preload cache")

        let cachedView = entry?.view
        stopKeepAlive()
        stopExpiryTimer()
        entry = nil

        cachedView?.detachBridge()
    }

    func hasEntry() -> Bool {
        if let entry, isExpired(entry) {
            expire()
            return false
        }

        return entry != nil
    }

    /// Whether the cache holds a view of the checkout at `url`, whatever configuration decorated
    /// either URL and whatever entry point either view has.
    func hasEntry(forCheckout url: URL) -> Bool {
        guard let entry,
              CheckoutURLDecorator.undecorated(entry.key.url) == CheckoutURLDecorator.undecorated(url)
        else {
            return false
        }

        if isExpired(entry) {
            expire()
            return false
        }

        return true
    }

    func contains(_ view: CheckoutWebView) -> Bool {
        guard let entry, entry.view === view else {
            return false
        }

        return !isExpired(entry)
    }

    /// The TTL is paused while the view is presented, so a live checkout is never expired.
    /// Dismissal expires a kept view that has outlived it.
    private func isExpired(_ entry: Entry) -> Bool {
        entry.isStale && !entry.view.isPresented
    }

    func hasActiveKeepAlive() -> Bool {
        return keepAliveTimer != nil
    }

    func hasActiveExpiryTimer() -> Bool {
        return expiryTimer != nil
    }

    /// While the preloaded webview is unparented, WebKit can suspend its web process before
    /// the page finishes loading. Periodically evaluating a no-op keeps the process scheduled
    /// so the preloaded page can finish loading before it is presented. The 500ms cadence is
    /// empirical and intentionally conservative rather than a documented WebKit guarantee.
    private func startKeepAlive(for view: CheckoutWebView) {
        stopKeepAlive()
        let timer = Timer.scheduledTimer(withTimeInterval: Self.keepAliveInterval, repeats: true) { [weak self, weak view] _ in
            Task { @MainActor in
                guard let view else { return }
                do {
                    _ = try await view.evaluateJavaScript("void 0")
                } catch {
                    self?.keepAliveDidFail(for: view)
                }
            }
        }
        timer.tolerance = Self.keepAliveInterval / 2
        keepAliveTimer = timer
    }

    private func startExpiryTimer(for view: CheckoutWebView, after interval: TimeInterval) {
        stopExpiryTimer()
        let timer = Timer.scheduledTimer(withTimeInterval: interval, repeats: false) { [weak self, weak view] _ in
            Task { @MainActor in
                guard let view else { return }
                self?.expiryTimerDidFire(for: view)
            }
        }
        timer.tolerance = min(interval / 2, 1)
        expiryTimer = timer
    }

    /// `stopExpiryTimer()` cannot cancel a task that the timer already queued. That task can run
    /// after the cache stored a newer view, or after checkout presented this one. So it expires
    /// only the view that it was started for, while the cache holds that view off screen.
    func expiryTimerDidFire(for view: CheckoutWebView) {
        guard let cached = entry, cached.view === view, !view.isPresented else { return }
        guard cached.isStale else {
            // The run loop's clock can run ahead of the cache's clock: wait out the rest of the lifetime.
            startExpiryTimer(for: view, after: cached.remainingTTL)
            return
        }

        expire()
    }

    func expire() {
        let reason: PreloadState.IdleReason = entry?.view.hasCompleted == true ? .invalidated : .expired
        evict(with: .idle(reason: reason))
    }

    /// A keep-alive call can fail after the cache stored a newer view, or after checkout took this
    /// one: `view(for:)` stops the timer, not a call in flight. Such a late failure says nothing
    /// about the cached preload, so only a failure of the cached view that checkout never took
    /// evicts it.
    func keepAliveDidFail(for view: CheckoutWebView) {
        guard let cached = entry, cached.view === view, !view.hasBeenPresented else {
            OSLogger.shared.debug("Ignoring a late preload keep-alive failure")
            return
        }

        OSLogger.shared.debug("Preload keep-alive failed; invalidating preload cache")
        keepAliveDidFail()
    }

    func keepAliveDidFail() {
        entry?.view.telemetry.recordError(
            .init(
                category: .navigation,
                stage: .load,
                code: .connectionLost,
                retryable: false,
                isRetry: false
            )
        )
        evict(with: .failed(
            reason: .webContentUnavailable,
            message: "Preload keep-alive failed."
        ))
    }

    private func stopKeepAlive() {
        keepAliveTimer?.invalidate()
        keepAliveTimer = nil
    }

    private func stopExpiryTimer() {
        expiryTimer?.invalidate()
        expiryTimer = nil
    }

    private static func preloadFrame() -> CGRect {
        let scene = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
        return scene?.coordinateSpace.bounds ?? UIScreen.main.bounds
    }
}

extension PreloadState {
    fileprivate var isTerminal: Bool {
        switch self {
        case .idle, .failed:
            return true
        case .loading, .ready:
            return false
        }
    }
}

private enum LogSafeURL {
    private static let redactedQueryItemNames = Set([
        "checkout[email]",
        "checkout[phone]",
        "code",
        "ec_auth",
        "key",
        "multipass",
        "state",
        "token"
    ])

    static func string(_ url: URL?) -> String {
        guard let url else {
            return "unknown URL"
        }

        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return "redacted URL"
        }

        components.user = components.user.map { _ in "redacted" }
        components.password = components.password.map { _ in "redacted" }
        components.queryItems = components.queryItems?.map(redactedQueryItem)
        components.fragment = nil

        return components.string ?? "redacted URL"
    }

    private static func redactedQueryItem(_ item: URLQueryItem) -> URLQueryItem {
        guard redactedQueryItemNames.contains(item.name) || item.name.hasPrefix("checkout[") else {
            return item
        }

        return URLQueryItem(name: item.name, value: "redacted")
    }
}

@MainActor
protocol CheckoutWebViewDelegate: AnyObject {
    func checkoutViewDidStartNavigation()
    func checkoutViewDidFinishNavigation()
    func checkoutViewDidFailWithError(error: CheckoutError)
}

protocol ExternalURLHandling: Sendable {
    @MainActor func open(_ url: URL) async -> Bool
}

struct UIApplicationExternalURLHandler: ExternalURLHandling {
    @MainActor
    func open(_ url: URL) async -> Bool {
        await withCheckedContinuation { continuation in
            UIApplication.shared.open(url, options: [:]) { didOpen in
                continuation.resume(returning: didOpen)
            }
        }
    }
}

@MainActor
class CheckoutWebView: WKWebView {
    static let preloadCache = PreloadCache()
    static let preloadCacheHitLogMessage = "Presenting preloaded checkout from cache"
    static let preloadStateHeldLogMessage = "Holding preload state until checkout is dismissed"
    private static let purposeHeader = "Shopify-Purpose"
    private static let prefetchPurpose = "prefetch"

    private let navigationClock: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    private var navigationStartedAt: TimeInterval?
    private var didRecordInitialNavigationDuration = false

    /// Separate from `navigationStartedAt`, which `didFinish` consumes before `ec.ready`.
    private var readyStartedAt: TimeInterval?
    private var didRecordReadyDuration = false

    private(set) var checkoutNavigation: WKNavigation?
    private var didRetryCheckoutNavigation = false
    private var navigationRetryReason: TelemetryNavigationRetryReason?
    private var didCancelNavigationForHTTPError = false
    private var checkoutRequest: URLRequest?

    var checkoutBridge: CheckoutBridgeProtocol.Type = CheckoutBridge.self

    var isBridgeAttached = false
    private var bridgeRegistration: ScriptMessageHandlerRegistration?

    /// The protocol client of the presentation that shows this view, or nil between presentations.
    var client: (any CheckoutCommunicationProtocol)? {
        didSet { protocolClient.merchant = client }
    }

    /// Passes checkout's messages to `client` and the kit defaults, in the order checkout posted them.
    lazy var protocolClient = ComposedCheckoutCommunicationClient(defaults: defaultClientBindings)

    var externalURLHandler: any ExternalURLHandling = UIApplicationExternalURLHandler()
    var linkActionProvider: ((CheckoutLink) -> CheckoutLinkAction)?

    /// Resolves whether a navigation targets the main frame. Overridable in tests.
    var navigationIsMainFrame: (WKNavigationAction) -> Bool = { $0.targetFrame?.isMainFrame == true }

    /// Resolves the origin an incoming message was sent from. Overridable in
    /// tests since `WKSecurityOrigin` cannot be constructed directly.
    var messageOrigin: (WKScriptMessage) -> MessageOrigin = { message in
        MessageOrigin(securityOrigin: message.frameInfo.securityOrigin)
    }

    /// Resolves the request URL associated with an incoming message. Overridable
    /// in tests since `WKFrameInfo` cannot be constructed directly.
    var messageRequestURL: (WKScriptMessage) -> URL? = { $0.frameInfo.request.url }

    /// Resolves whether an incoming message came from the main frame. Overridable in tests.
    var messageIsMainFrame: (WKScriptMessage) -> Bool = { $0.frameInfo.isMainFrame }

    /// Kit-owned client that handles delegations and kit-mandated notifications. Currently:
    ///   - `ec.ready` - kit-owned handshake. Supported delegations are announced up
    ///     front via the `ec_delegate` URL query param; acceptance is implicit, so the
    ///     ready result carries only the UCP envelope and the kit simply answers the
    ///     delegated calls it supports. It is abstracted from consumers and cannot be
    ///     overridden by a merchant-supplied client.
    ///   - `window.open` - consults the public link action handler, then by default opens web
    ///     URLs in `SFSafariViewController` so buyers stay in an in-app browser surface and
    ///     routes non-web URLs through `externalURLHandler`.
    lazy var defaultsClient: CheckoutProtocol.Client = .init()
        .onDecodeError { [entryPoint] method, error, params in
            OSLogger.shared.error("Failed to decode \(method) payload: \(error)")
            OSLogger.shared.debug("Raw \(method) params: \(String(bytes: params, encoding: .utf8) ?? "")")
            // Resolve the recorder per event; snapshotting it in the capture
            // list would pin whichever client existed when this closure was
            // first built, outliving telemetry disable/re-enable.
            CheckoutTelemetry.recorder(for: entryPoint).recordProtocolDecodeError(
                .init(method: .init(method: method), failureType: .params)
            )
        }
        .on(CheckoutProtocol.ready) { _ in
            EmbeddedCheckoutProtocol.ReadyResult(ucp: .success())
        }
        .on(CheckoutProtocol.complete) { [weak self] _ in
            guard let self else { return }

            // Mark the completed view, any cached view of the same checkout, and any state held
            // for it before inspecting the cache so expiry and late readiness see the completion.
            CheckoutWebView.preloadCache.checkoutDidComplete(in: self)
            let cacheContainsCompletedView = CheckoutWebView.preloadCache.contains(self)
            // The app's completion callback runs first and can end the presentation, so read
            // `hasBeenPresented` here and not `isPresented`.
            let cacheContainsAnotherViewOfIt = if let loadedCheckoutURL, hasBeenPresented {
                CheckoutWebView.preloadCache.hasEntry(forCheckout: loadedCheckoutURL)
            } else {
                false
            }

            // The cache can hold another view of the checkout that this view showed: a preload
            // requested during presentation, or a preload that another controller shows. If the
            // buyer completes that checkout, discard that view too; otherwise the completed cart
            // could be shown when checkout is opened again. That view can have another appearance
            // or entry point, so match the checkout URL.
            guard cacheContainsCompletedView || cacheContainsAnotherViewOfIt else { return }
            CheckoutWebView.preloadCache.evict(with: .idle(reason: .invalidated))
        }
        .on(CheckoutProtocol.windowOpen) { [weak self, externalURLHandler] request in
            guard let target = request.parsedURL else {
                return .rejected(reason: "failed to open URL")
            }

            switch self?.linkActionProvider?(CheckoutLink(url: target)) ?? .default {
            case .handled:
                return .success()
            case .cancel:
                return .rejected(reason: "link opening canceled")
            case .default:
                break
            }

            let scheme = target.scheme?.lowercased()
            guard scheme == "http" || scheme == "https",
                  let presenter = UIApplication.shared.foregroundActiveWindow?.topMostViewController()
            else {
                let didOpen = await externalURLHandler.open(target)
                return didOpen ? .success() : .rejected(reason: "failed to open URL")
            }

            let safari = SFSafariViewController(url: target)
            safari.modalPresentationStyle = .pageSheet
            safari.modalTransitionStyle = .coverVertical
            presenter.present(safari, animated: true)

            return .success()
        }

    var defaultClientBindings: [String: DefaultClientBinding] {
        [
            CheckoutProtocol.ready.method: DefaultClientBinding(
                client: defaultsClient,
                policy: .kitOwned
            ),
            CheckoutProtocol.complete.method: DefaultClientBinding(
                client: defaultsClient,
                policy: .alwaysRunAfterMerchant
            ),
            CheckoutProtocol.windowOpen.method: DefaultClientBinding(
                client: defaultsClient,
                policy: .runIfUnhandled
            )
        ]
    }

    static func `for`(checkout url: URL, entryPoint: MetaData.EntryPoint? = nil) -> CheckoutWebView {
        OSLogger.shared.debug("Creating webview for URL: \(LogSafeURL.string(url))")

        guard ShopifyCheckout.configuration.preloading.enabled else {
            OSLogger.shared.debug("Preloading not enabled")
            return CheckoutWebView(entryPoint: entryPoint)
        }

        let cacheWasReady = preloadCache.state == .ready
        guard let cachedView = preloadCache.view(for: PreloadKey(url: url, entryPoint: entryPoint)) else {
            return CheckoutWebView(entryPoint: entryPoint)
        }

        OSLogger.shared.debug("Presenting cached entry")
        let configuration = ShopifyCheckout.configuration
        if cacheWasReady, configuration.logLevel == .debug {
            configuration.logger.log(preloadCacheHitLogMessage)
        }
        return cachedView
    }

    static func preload(checkout url: URL, entryPoint: MetaData.EntryPoint? = nil, createdAt: Date = Date()) {
        guard ShopifyCheckout.configuration.preloading.enabled else {
            return
        }

        let key = PreloadKey(url: url, entryPoint: entryPoint)
        let view = CheckoutWebView(entryPoint: entryPoint)
        // Keep the preloaded webview out of any window. WebKit derives
        // `document.visibilityState` from window membership, so an unparented webview reports
        // `hidden` while still running JS to completion; adding it to a window at presentation
        // flips it to `visible`. Size it to the presentation viewport so it loads at the right
        // dimensions and avoids a reflow when shown.
        if preloadCache.store(view, for: key, createdAt: createdAt) {
            view.load(checkout: url, isPreload: true)
        }
    }

    static func invalidate() {
        preloadCache.invalidate()
    }

    // MARK: Properties

    weak var viewDelegate: CheckoutWebViewDelegate?

    var isPreloadRequest = false

    /// Latches true once the view is handed off for presentation, from the cache or new. A
    /// presented view is a live session, so its failures report the preload as
    /// invalidated rather than failed, even after dismissal or reuse.
    var hasBeenPresented = false

    /// Tracks whether this view is currently backing a presented checkout.
    /// Background preload requests must not replace or reload a live session.
    ///
    /// A controller presents the view with `beginPresentation(by:)`. That presentation ends when
    /// the controller cleans up, or when the app releases the controller, also before it shows
    /// checkout and so before any dismissal.
    var isPresented: Bool {
        get { presentingController != nil || isPresentedWithoutController }
        set {
            isPresentedWithoutController = newValue
            if newValue {
                hasBeenPresented = true
            } else {
                presentingController = nil
            }
        }
    }

    /// Weak, so that the presentation ends with the controller that owns it.
    private weak var presentingController: UIViewController?
    private var isPresentedWithoutController = false

    /// Marks the view as presented for as long as `controller` lives, or until it cleans up.
    func beginPresentation(by controller: UIViewController) {
        presentingController = controller
        hasBeenPresented = true
    }

    /// Latches true once `checkout_kit_confirmation_reached` is recorded for this view.
    /// Without `ec.complete`, nothing evicts a preloaded view that reached the confirmation
    /// page, so the cache can present it again; this keeps each view counted once.
    var hasRecordedConfirmationReached = false

    /// Ensures one terminal failure is handled per checkout session, regardless
    /// of whether it originated from `ec.error` or WebKit process termination.
    private var hasHandledTerminalFailure = false

    /// Latches true when this view fails, so a late `ec.ready` does not report `.ready`.
    private(set) var hasFailed = false

    /// Latches true when checkout completes, so a miss or dismissal reports `.invalidated`.
    var hasCompleted = false

    /// The checkout URL passed to `load(checkout:)`. Used to derive the trusted
    /// cart-url origin for incoming message validation.
    var loadedCheckoutURL: URL?
    private var entryPoint: MetaData.EntryPoint?

    /// A product-scoped view onto the single global telemetry client, resolved
    /// on every access so runtime opt-out and re-enable are always honored.
    /// The view supplies only its entry point; all buffering, export, and
    /// lifecycle state lives in the shared client.
    var telemetry: any CheckoutTelemetryRecording {
        CheckoutTelemetry.recorder(for: entryPoint)
    }

    // MARK: Initializers

    convenience init(frame: CGRect = .zero, entryPoint: MetaData.EntryPoint? = nil) {
        self.init(frame: frame, configuration: WKWebViewConfiguration(), entryPoint: entryPoint)
    }

    init(frame: CGRect = .zero, configuration: WKWebViewConfiguration, entryPoint: MetaData.EntryPoint? = nil) {
        OSLogger.shared.debug("Initializing webview")
        configuration.allowsInlineMediaPlayback = true
        self.entryPoint = entryPoint
        configuration.applicationNameForUserAgent = CheckoutBridge.applicationName(entryPoint: entryPoint)

        super.init(frame: frame, configuration: configuration)

        #if DEBUG
            if #available(iOS 16.4, *) {
                isInspectable = true
            }
        #endif

        navigationDelegate = self
        translatesAutoresizingMaskIntoConstraints = false
        scrollView.contentInsetAdjustmentBehavior = .never

        applyColorScheme(ShopifyCheckout.configuration.appearance.effectiveColorScheme)
        connectBridge()

        if #available(iOS 17.0, *) {
            registerForTraitChanges(UITraitCollection.systemTraitsAffectingColorAppearance) { (view: CheckoutWebView, _) in
                view.setUnderPageBackgroundColor()
            }
        }
    }

    @available(iOS, deprecated: 17.0)
    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)

        if #unavailable(iOS 17.0), traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) {
            setUnderPageBackgroundColor()
        }
    }

    deinit {
        OSLogger.shared.debug("De-allocating webview")
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func connectBridge() {
        OSLogger.shared.debug("Bridging communication to checkout")
        bridgeRegistration = ScriptMessageHandlerRegistration(
            userContentController: configuration.userContentController,
            name: CheckoutBridge.messageHandler,
            handler: MessageHandler(delegate: self)
        )
        isBridgeAttached = true
    }

    public func detachBridge() {
        // Once presented, the controller owns the view and its bridge until dismissal.
        guard !isPresented else { return }
        guard isBridgeAttached else { return }

        OSLogger.shared.debug("Detaching bridge")
        bridgeRegistration?.detach()
        bridgeRegistration = nil
        isBridgeAttached = false
    }

    func cleanUpForDismissal() {
        stopLoading()
        navigationDelegate = nil
        uiDelegate = nil
        viewDelegate = nil
        client = nil
        linkActionProvider = nil
        removeFromSuperview()
        detachBridge()
    }

    func applyColorScheme(_ colorScheme: CheckoutColorScheme) {
        overrideUserInterfaceStyle = colorScheme.userInterfaceStyle
        isOpaque = false
        backgroundColor = colorScheme.color { $0.webViewBackgroundColor }
        setUnderPageBackgroundColor()
    }

    private func setUnderPageBackgroundColor() {
        underPageBackgroundColor = backgroundColor?.resolvedColor(with: traitCollection)
    }

    // MARK: -

    func load(checkout url: URL, isPreload: Bool = false) {
        guard url.scheme?.lowercased() == "https", url.host != nil else {
            handleCachedViewFailure(
                .navigationFailed,
                message: "Checkout URL must use HTTPS."
            )
            viewDelegate?.checkoutViewDidFailWithError(
                error: .sdkError(underlying: InsecureCheckoutURLError(url: url))
            )
            return
        }
        OSLogger.shared.info("Loading checkout URL: \(LogSafeURL.string(url)), isPreload: \(isPreload)")
        loadedCheckoutURL = url
        var request = URLRequest(url: url)

        if isPreload, ShopifyCheckout.configuration.preloading.enabled {
            isPreloadRequest = true
            request.setValue(Self.prefetchPurpose, forHTTPHeaderField: Self.purposeHeader)
        }

        checkoutRequest = request
        didRetryCheckoutNavigation = false
        hasHandledTerminalFailure = false
        hasFailed = false
        hasCompleted = false
        navigationRetryReason = nil
        didCancelNavigationForHTTPError = false
        checkoutNavigation = load(request)
    }

    /// A preload that no controller took. The view's own state decides this, not the cache: the
    /// cache stops reporting an entry past its TTL before the expiry timer fires, for example while
    /// the app is suspended, and no buyer opened that preload either.
    private var isPreloadBackgrounded: Bool {
        isPreloadRequest && !hasBeenPresented
    }

    private func handleCachedViewFailure(
        _ reason: PreloadState.FailureReason,
        message: String
    ) {
        hasFailed = true
        guard CheckoutWebView.preloadCache.contains(self) else {
            CheckoutWebView.preloadCache.viewDidFail(self)
            return
        }

        if hasBeenPresented {
            CheckoutWebView.preloadCache.evict(with: .idle(reason: .invalidated))
        } else {
            CheckoutWebView.preloadCache.evict(with: .failed(reason: reason, message: message))
        }
    }

    /// A preload is ready when checkout sends `ec.ready`, whether or not it has been presented.
    /// A page that is not checkout, such as a bot challenge, never sends `ec.ready`, so a finished
    /// navigation alone does not count. The cache ignores a repeated `.ready`.
    ///
    /// Ordered after pending notifications so `ec.ready` observes a prior `ec.error` or `ec.complete`.
    private func markPreloadReady(method: String?) {
        guard method == CheckoutProtocol.ready.method else { return }

        protocolClient.afterPendingNotifications { [weak self] in
            guard let self else { return }
            CheckoutWebView.preloadCache.viewDidBecomeReady(self)
        }
    }
}

/// Holds a WebKit script-message registration outside CheckoutWebView deinit.
///
/// Swift 6.0 does not support isolated deinit, so this token captures the
/// WebKit registration while on the main actor and schedules fallback teardown
/// back onto the main actor from deinit. Replace this with an isolated deinit
/// on CheckoutWebView once Swift 6.2+ is the minimum supported compiler.
private final class ScriptMessageHandlerRegistration {
    private let userContentController: WKUserContentController
    private let name: String
    private var isAttached = true

    @MainActor
    init(userContentController: WKUserContentController, name: String, handler: WKScriptMessageHandler) {
        self.userContentController = userContentController
        self.name = name
        userContentController.add(handler, name: name)
    }

    @MainActor
    func detach() {
        guard isAttached else { return }

        userContentController.removeScriptMessageHandler(forName: name)
        isAttached = false
    }

    deinit {
        guard isAttached else { return }

        let userContentController = userContentController
        let name = name
        Task { @MainActor in
            userContentController.removeScriptMessageHandler(forName: name)
        }
    }
}

extension CheckoutMessageIngressPolicy {
    /// Adapts WebKit's authenticated transport metadata into the policy's testable input model.
    @MainActor
    fileprivate func evaluate(_ message: WKScriptMessage, in webView: CheckoutWebView) -> Decision {
        let resolveOrigin = webView.messageOrigin
        let resolveRequestURL = webView.messageRequestURL

        return evaluate(
            IncomingCheckoutMessage(
                isMainFrame: webView.messageIsMainFrame(message),
                resolveOrigin: { resolveOrigin(message) },
                resolveRequestURL: { resolveRequestURL(message) }
            )
        )
    }
}

extension CheckoutWebView: WKScriptMessageHandler {
    func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? String else {
            return
        }

        let ingressPolicy = CheckoutMessageIngressPolicy(
            configuredOrigins: ShopifyCheckout.configuration.allowedMessageOrigins,
            checkoutURL: loadedCheckoutURL
        )

        switch ingressPolicy.evaluate(message, in: self) {
        case .accepted:
            break
        case let .rejected(rejection):
            // Child frames are expected ambient traffic during payment flows. Keep them at debug
            // while warning for origin-validation failures that integrators may need to diagnose.
            switch rejection.reason {
            case .childFrame:
                OSLogger.shared.debug("Ignoring checkout message from a child frame.")
            case .unsupportedPort, .originNotAllowed:
                OSLogger.shared.warn(
                    "Rejected checkout message from \(rejection.origin): \(rejection.reason.logDescription)"
                )
            }
            return
        }

        let supportedMethod = CheckoutProtocol.supportedProtocolMethod(body)
        recordReadyDurationIfReady(method: supportedMethod)
        markPreloadReady(method: supportedMethod)

        guard let method = supportedMethod else {
            if isTerminalProtocolError(body) {
                handleTerminalProtocolError(body, malformedEnvelope: true)
            } else if let response = CheckoutProtocol.methodNotFoundResponse(forUnsupportedProtocolRequest: body) {
                Task { @MainActor in
                    await checkoutBridge.sendResponse(self, messageBody: response)
                }
            }
            return
        }

        if method == CheckoutProtocol.error.method {
            handleTerminalProtocolError(body)
            return
        }

        let pendingCompletionID = method == CheckoutProtocol.complete.method
            ? CheckoutWebView.preloadCache.beginPendingCompletion(in: self)
            : nil
        protocolClient.receive(body) { [self] response in
            await checkoutBridge.sendResponse(self, messageBody: response)
        } onProcessed: {
            if let pendingCompletionID {
                CheckoutWebView.preloadCache.endPendingCompletion(id: pendingCompletionID)
            }
        }
    }

    /// Delivers an `ec.error` payload to protocol subscribers, then ends the embedded session.
    ///
    /// Every `ec.error` is terminal regardless of its message severities. The first
    /// unrecoverable error message selects the stable lifecycle code; no qualifying message maps to
    /// `.unknown`. Malformed terminal payloads map to `.sdkError`.
    private func handleTerminalProtocolError(_ body: String, malformedEnvelope: Bool = false) {
        if malformedEnvelope {
            telemetry.recordProtocolDecodeError(
                .init(method: .init(method: "ec.error"), failureType: .envelope)
            )
        }
        // A terminal error ends the session after the notifications that checkout posted before it.
        protocolClient.receive(body) { [self] response in
            await checkoutBridge.sendResponse(self, messageBody: response)
        } onProcessed: { [self] in
            guard !hasHandledTerminalFailure else { return }

            // `ec.error` denotes a terminal session error. Message severity selects the public
            // lifecycle code, but does not keep the embedded session alive.
            let failure: CheckoutError
            let telemetryReason: TelemetryErrorReason
            if !malformedEnvelope,
               let notification = try? JSONDecoder().decode(
                   TerminalErrorNotification.self,
                   from: Data(body.utf8)
               )
            {
                (failure, telemetryReason) = CheckoutError.terminalProtocol(error: notification.params.error)
            } else {
                if !malformedEnvelope {
                    // Valid envelope with undecodable params; the envelope case
                    // was already recorded before this method was called.
                    telemetry.recordProtocolDecodeError(
                        .init(method: .init(method: "ec.error"), failureType: .params)
                    )
                }
                failure = CheckoutError.sdk(message: "Embedded checkout sent an invalid terminal error.")
                telemetryReason = .unknown
            }

            let wasBackgroundedPreload = isPreloadBackgrounded
            handleCachedViewFailure(
                .protocolError,
                message: "Checkout sent a terminal protocol error."
            )
            hasHandledTerminalFailure = true
            guard !wasBackgroundedPreload else { return }

            telemetry.recordError(
                .init(
                    category: .protocol,
                    stage: .message,
                    code: .terminalError,
                    reason: telemetryReason,
                    retryable: false,
                    isRetry: navigationRetryReason != nil
                )
            )
            recordNavigationDuration(result: .failure)
            recordReadyDuration(result: .notReady)
            viewDelegate?.checkoutViewDidFailWithError(error: failure)
        }
    }

    private func isTerminalProtocolError(_ body: String) -> Bool {
        guard
            let data = body.data(using: .utf8),
            let envelope = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let method = envelope["method"] as? String
        else {
            return false
        }

        return method == CheckoutProtocol.error.method
    }
}

private struct TerminalErrorNotification: Decodable {
    let params: EmbeddedCheckoutProtocol.JSONRPCErrorParams
}

extension UIApplication {
    var foregroundActiveWindow: UIWindow? {
        let activeScenes = connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .filter { $0.activationState == .foregroundActive }

        if #available(iOS 15.0, *) {
            return activeScenes.compactMap(\.keyWindow).first
        } else {
            return activeScenes.flatMap(\.windows).first { $0.isKeyWindow }
        }
    }
}

extension UIWindow {
    func topMostViewController() -> UIViewController? {
        guard var topController = rootViewController else {
            return nil
        }

        while let presentedViewController = topController.presentedViewController {
            topController = presentedViewController
        }

        return topController
    }
}

extension CheckoutWebView: WKNavigationDelegate {
    func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        // Handle rare cases where the url is nil
        guard let url = action.request.url else {
            decisionHandler(.allow)
            return
        }

        // Handle non-HTTP links triggered on external surfaces by opening them with UIApplication
        // Scenarios include:
        // 	- mailto:, tel: etc
        // 	- Deep links on offsite payment sites
        //
        if CheckoutURL(from: url).isDeepLink() {
            Task { @MainActor [externalURLHandler, linkActionProvider] in
                switch linkActionProvider?(CheckoutLink(url: url)) ?? .default {
                case .handled:
                    OSLogger.shared.debug("Raw navigation link handled by host")
                case .cancel:
                    OSLogger.shared.debug("Raw navigation link canceled by host")
                case .default:
                    if await externalURLHandler.open(url) {
                        OSLogger.shared.debug("Raw navigation link opened with SDK default handler")
                    } else {
                        OSLogger.shared.error("Raw navigation link rejected by SDK default handler")
                    }
                }
                decisionHandler(.cancel)
            }
            return
        }

        if navigationIsMainFrame(action), url.scheme?.lowercased() != "https" {
            handleCachedViewFailure(
                .navigationFailed,
                message: "Checkout URL must use HTTPS."
            )
            viewDelegate?.checkoutViewDidFailWithError(
                error: .sdkError(underlying: InsecureCheckoutURLError(url: url))
            )
            return decisionHandler(.cancel)
        }

        decisionHandler(.allow)
    }

    func webView(_: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping @MainActor @Sendable (WKNavigationResponsePolicy) -> Void) {
        if let response = navigationResponse.response as? HTTPURLResponse {
            decisionHandler(
                handleResponse(
                    response,
                    isForMainFrame: navigationResponse.isForMainFrame
                )
            )
            return
        }
        decisionHandler(.allow)
    }

    func handleResponse(
        _ response: HTTPURLResponse,
        isForMainFrame: Bool = true
    ) -> WKNavigationResponsePolicy {
        let statusCode = response.statusCode
        let errorMessageForStatusCode = HTTPURLResponse.localizedString(
            forStatusCode: statusCode
        )

        guard isCheckout(url: response.url) else {
            return .allow
        }

        if isCloudflareManagedChallenge(response) {
            guard isForMainFrame,
                  CheckoutWebView.preloadCache.contains(self),
                  !isPresented
            else {
                OSLogger.shared.debug("Allowing Cloudflare managed challenge response to render")
                return .allow
            }

            OSLogger.shared.debug("Discarding cached Cloudflare managed challenge response")
            didCancelNavigationForHTTPError = true
            stopLoading()
            handleCachedViewFailure(
                .httpError(statusCode: statusCode),
                message: "HTTP response returned status code \(statusCode)."
            )
            return .cancel
        }

        if statusCode >= 400 {
            handleCachedViewFailure(
                .httpError(statusCode: statusCode),
                message: "HTTP response returned status code \(statusCode)."
            )
            let isServerError = statusCode >= 500
            telemetry.recordError(
                .init(
                    category: .http,
                    stage: .load,
                    code: isServerError ? .server : .client,
                    retryable: isServerError,
                    isRetry: navigationRetryReason != nil
                )
            )
            recordNavigationDuration(result: .failure)
            recordReadyDuration(result: .notReady)
            didCancelNavigationForHTTPError = true

            OSLogger.shared.debug("Handling response for URL: \(LogSafeURL.string(response.url)), status code: \(statusCode)")

            viewDelegate?.checkoutViewDidFailWithError(
                error: CheckoutError.http(statusCode: statusCode, message: errorMessageForStatusCode)
            )

            return .cancel
        }

        return .allow
    }

    private func isCloudflareManagedChallenge(_ response: HTTPURLResponse) -> Bool {
        response.value(forHTTPHeaderField: "cf-mitigated")?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .caseInsensitiveCompare("challenge") == .orderedSame
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation _: WKNavigation!) {
        let url = LogSafeURL.string(webView.url)
        OSLogger.shared.info("Started provisional navigation - url:\(url)")
        if navigationStartedAt == nil, !didRecordInitialNavigationDuration {
            navigationStartedAt = navigationClock()
        }
        if readyStartedAt == nil, !didRecordReadyDuration {
            readyStartedAt = navigationClock()
        }
        didCancelNavigationForHTTPError = false
        viewDelegate?.checkoutViewDidStartNavigation()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let nsError = error as NSError
        let url = LogSafeURL.string(webView.url)

        if didCancelNavigationForHTTPError {
            didCancelNavigationForHTTPError = false
            OSLogger.shared.debug("Ignoring provisional navigation cancelled by HTTP response policy - url:\(url)")
            return
        }

        if isCancelledNavigationError(nsError) {
            navigationStartedAt = nil
            OSLogger.shared.debug("Ignoring cancelled provisional navigation - url:\(url)")
            return
        }

        guard navigation === checkoutNavigation,
              !didRetryCheckoutNavigation,
              isRetryableProvisionalNavigationError(nsError),
              let checkoutRequest
        else {
            OSLogger.shared.error("Provisional navigation failed - domain:\(nsError.domain) code:\(nsError.code) url:\(url)")
            failNavigation(with: error)
            return
        }

        didRetryCheckoutNavigation = true
        OSLogger.shared.warn("Retrying checkout navigation - domain:\(nsError.domain) code:\(nsError.code) url:\(url)")

        guard let retryNavigation = load(checkoutRequest) else {
            telemetry.recordNavigationRetry(.init(error: nsError, result: .notAttempted))
            OSLogger.shared.error("Checkout navigation retry failed to start - domain:\(nsError.domain) code:\(nsError.code) url:\(url)")
            failNavigation(with: error)
            return
        }

        let retry = TelemetryNavigationRetryMetric(error: nsError, result: .started)
        telemetry.recordNavigationRetry(retry)
        // Remember the reason so the later `.failed` event and `is_retry`
        // flags report the same one across delegate callbacks.
        navigationRetryReason = retry.reason
        checkoutNavigation = retryNavigation
    }

    func webView(_: WKWebView, didFinish navigation: WKNavigation!) {
        viewDelegate?.checkoutViewDidFinishNavigation()

        if let startTime = navigationStartedAt {
            let diff = milliseconds(from: startTime) / 1000
            let message = "Loaded checkout in \(String(format: "%.2f", diff))s"

            ShopifyCheckout.configuration.logger.log(message)
        }
        recordNavigationDuration(result: .success)

        if navigation === checkoutNavigation {
            resetProvisionalNavigationRetryState()
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard !hasHandledTerminalFailure else { return }
        hasHandledTerminalFailure = true
        // Capture before the reset below so a crash during a retried
        // navigation still reports is_retry.
        let wasRetry = navigationRetryReason != nil
        resetProvisionalNavigationRetryState()
        let wasBackgroundedPreload = isPreloadBackgrounded
        handleCachedViewFailure(
            .webContentUnavailable,
            message: "Web content process terminated."
        )

        guard !wasBackgroundedPreload else {
            navigationStartedAt = nil
            readyStartedAt = nil
            return
        }

        telemetry.recordError(
            .init(
                category: .renderProcess,
                stage: .presentation,
                code: .unknown,
                retryable: false,
                isRetry: wasRetry
            )
        )
        recordNavigationDuration(result: .failure)
        recordReadyDuration(result: .notReady)
        OSLogger.shared.error("Web content process terminated - url:\(LogSafeURL.string(webView.url))")
        viewDelegate?.checkoutViewDidFailWithError(
            error: CheckoutError.webContentProcessTerminated(
                message: "Web content process terminated."
            )
        )
    }

    func webView(_ webView: WKWebView, didFail _: WKNavigation!, withError error: Error) {
        let nsError = error as NSError

        if didCancelNavigationForHTTPError {
            didCancelNavigationForHTTPError = false
            OSLogger.shared.debug("Ignoring committed navigation cancelled by HTTP response policy")
            return
        }

        if isCancelledNavigationError(nsError) {
            navigationStartedAt = nil
            OSLogger.shared.debug("Ignoring cancelled committed navigation - code:NSURLErrorCancelled")
            return
        }

        let url = LogSafeURL.string(webView.url)
        OSLogger.shared.error("Committed navigation failed - domain:\(nsError.domain) code:\(nsError.code) url:\(url)")
        failNavigation(with: error)
    }

    private func isRetryableProvisionalNavigationError(_ error: NSError) -> Bool {
        guard error.domain == NSURLErrorDomain else {
            return false
        }

        let retryableErrorCodes = [
            NSURLErrorTimedOut,
            NSURLErrorNetworkConnectionLost,
            NSURLErrorCannotConnectToHost,
            NSURLErrorDNSLookupFailed
        ]

        return retryableErrorCodes.contains(error.code)
    }

    private func isCancelledNavigationError(_ error: NSError) -> Bool {
        return error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled
    }

    private func resetProvisionalNavigationRetryState() {
        checkoutRequest = nil
        checkoutNavigation = nil
        didRetryCheckoutNavigation = false
        navigationRetryReason = nil
    }

    private func failNavigation(with error: Error) {
        let nsError = error as NSError
        if let navigationRetryReason {
            telemetry.recordNavigationRetry(
                .init(reason: navigationRetryReason, result: .failed)
            )
        }
        telemetry.recordError(
            .init(
                category: .navigation,
                stage: .load,
                code: CheckoutTelemetry.errorCode(for: nsError),
                retryable: isRetryableProvisionalNavigationError(nsError),
                isRetry: navigationRetryReason != nil
            )
        )
        recordNavigationDuration(result: .failure)
        recordReadyDuration(result: .notReady)
        resetProvisionalNavigationRetryState()
        handleCachedViewFailure(
            .navigationFailed,
            message: "Navigation failed (error code: \(nsError.code))."
        )
        let failure = isRetryableProvisionalNavigationError(nsError)
            ? CheckoutError.network(message: error.localizedDescription, underlyingError: error)
            : CheckoutError.unknown(message: error.localizedDescription, underlyingError: error)
        viewDelegate?.checkoutViewDidFailWithError(error: failure)
    }

    private func recordNavigationDuration(result: TelemetryNavigationDurationResult) {
        guard let startTime = navigationStartedAt else { return }
        navigationStartedAt = nil
        didRecordInitialNavigationDuration = true
        telemetry.recordNavigationDuration(
            .init(
                milliseconds: milliseconds(from: startTime),
                result: result,
                preloaded: isPreloadRequest
            )
        )
    }

    /// Records once per load, at the same failure sites as navigation duration.
    private func recordReadyDuration(result: TelemetryReadyDurationResult) {
        guard let startTime = readyStartedAt else { return }
        readyStartedAt = nil
        didRecordReadyDuration = true
        telemetry.recordReadyDuration(
            .init(
                milliseconds: milliseconds(from: startTime),
                result: result,
                preloaded: isPreloadRequest
            )
        )
    }

    private func recordReadyDurationIfReady(method: String?) {
        guard method == CheckoutProtocol.ready.method else { return }
        recordReadyDuration(result: .ready)
    }

    /// Called when a presented checkout is dismissed, before the view is detached.
    func recordReadyDurationForDismissal() {
        recordReadyDuration(result: .notReady)
    }

    private func milliseconds(from startTime: TimeInterval) -> Double {
        return (navigationClock() - startTime) * 1000
    }

    private func isCheckout(url: URL?) -> Bool {
        return self.url == url
    }
}

private struct InsecureCheckoutURLError: LocalizedError {
    let url: URL

    var errorDescription: String? {
        "Checkout requires an HTTPS URL: \(LogSafeURL.string(url))"
    }
}
