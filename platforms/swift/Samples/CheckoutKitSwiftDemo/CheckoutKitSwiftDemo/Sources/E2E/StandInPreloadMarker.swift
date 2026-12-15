import Combine
import ShopifyCheckoutKit
import UIKit

/// Maps the state of the stand-in preload, with its reason, to an identifier.
///
/// `none` means the kit returned no preload handle, as it does with preloading turned off.
enum StandInPreloadMarker {
    static func testId(for state: PreloadState?) -> String {
        "\(AccessibilityIdentifiers.preloadStatusPrefix)\(value(for: state))"
    }

    /// A count lets a flow wait until the app handled a second preload link, before it reads the
    /// state that preload reports.
    static func testId(requests: Int) -> String {
        "\(AccessibilityIdentifiers.preloadRequestedPrefix)\(requests)"
    }

    static func value(for state: PreloadState?) -> String {
        switch state {
        case .none:
            return "none"
        case let .idle(reason):
            return reason.map { "idle-\($0.rawValue)" } ?? "idle"
        case .loading:
            return "loading"
        case .ready:
            return "ready"
        case let .failed(reason, _):
            switch reason {
            case let .httpError(statusCode):
                return "failed-http-\(statusCode)"
            case .navigationFailed:
                return "failed-navigation"
            case .webContentUnavailable:
                return "failed-web-content"
            case .protocolError:
                return "failed-protocol"
            }
        }
    }
}

/// Preloads the checkouts the control link names, and keeps the handle the kit returns.
@MainActor
final class StandInPreloadLog: ObservableObject {
    static let shared = StandInPreloadLog()

    /// How many preloads the control link asked for. The markers stay hidden until the first, so
    /// they add nothing to the tests that preload a real checkout from the cart.
    @Published private(set) var requests = 0
    @Published private(set) var state: PreloadState?

    private var handle: CheckoutPreload?

    func preload(checkout url: URL) {
        requests += 1
        state = nil
        handle = ShopifyCheckout.preload(checkout: url)
        handle?.onStateChange = { [weak self] state in
            self?.state = state
        }
    }
}

/// Shows the stand-in preload's requests and state, and the kit's cache hits, on every screen, so a
/// flow can read them after checkout closes.
///
/// The sample adds it to its window, above every tab. Like the other preload markers, it reaches
/// accessibility tooling only when the E2E launch turns preload observability on.
final class StandInPreloadMarkerView: UIView {
    private let stateElement = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
    private let cacheHitElement = UIView(frame: CGRect(x: 2, y: 0, width: 1, height: 1))
    private let requestsElement = UIView(frame: CGRect(x: 4, y: 0, width: 1, height: 1))
    private var subscriptions: Set<AnyCancellable> = []

    init(
        log: StandInPreloadLog = .shared,
        cacheHits: PreloadCacheHitLog = .shared,
        userDefaults: UserDefaults = .standard
    ) {
        // The bottom left corner keeps clear of the markers other E2E tests put on the window.
        super.init(frame: CGRect(x: 0, y: 0, width: 5, height: 1))

        isUserInteractionEnabled = false
        autoresizingMask = [.flexibleTopMargin, .flexibleRightMargin]
        addSubview(stateElement)
        addSubview(cacheHitElement)
        addSubview(requestsElement)

        let isObservable = userDefaults.bool(forKey: AppStorageKeys.preloadObservabilityEnabled.rawValue)

        log.$requests.sink { [weak self] requests in
            guard let self else { return }
            for element in [stateElement, cacheHitElement, requestsElement] {
                element.isAccessibilityElement = isObservable && requests > 0
            }
            requestsElement.accessibilityIdentifier = StandInPreloadMarker.testId(requests: requests)
        }.store(in: &subscriptions)

        log.$state.sink { [weak self] state in
            self?.stateElement.accessibilityIdentifier = StandInPreloadMarker.testId(for: state)
        }.store(in: &subscriptions)

        cacheHits.$hits.receive(on: DispatchQueue.main).sink { [weak self] hits in
            self?.cacheHitElement.accessibilityIdentifier = PreloadCacheHitMarker.testId(hits: hits)
        }.store(in: &subscriptions)
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func didMoveToSuperview() {
        super.didMoveToSuperview()

        guard let superview else { return }
        frame.origin = CGPoint(x: 0, y: superview.bounds.height - frame.height)
    }
}
