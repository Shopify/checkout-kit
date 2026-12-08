import Foundation
import PassKit
import React
import ShopifyCheckoutKit
import SwiftUI
import UIKit

#if canImport(ShopifyAcceleratedCheckouts)
    import ShopifyAcceleratedCheckouts
#endif

// MARK: - AcceleratedCheckout Components

@available(iOS 16.0, *)
final class AcceleratedCheckoutConfiguration: Sendable {
    struct Snapshot: Equatable {
        var configuration: ShopifyAcceleratedCheckouts.Configuration?
        var applePayConfiguration: ShopifyAcceleratedCheckouts.ApplePayConfiguration?

        var available: Bool {
            configuration != nil
        }

        var applePayAvailable: Bool {
            available && applePayConfiguration != nil
        }
    }

    static let shared = AcceleratedCheckoutConfiguration()
    private let state = LockedValue(Snapshot())

    var snapshot: Snapshot {
        get { state.get() }
        set { state.set(newValue) }
    }

    func update(configuration: ShopifyAcceleratedCheckouts.Configuration, applePayConfiguration: ShopifyAcceleratedCheckouts.ApplePayConfiguration?) {
        state.update {
            $0.configuration = configuration
            if let applePayConfiguration {
                $0.applePayConfiguration = applePayConfiguration
            }
        }
    }
}

@objc(RCTAcceleratedCheckoutButtonsManager)
public class RCTAcceleratedCheckoutButtonsManager: RCTViewManager {
    /// Internal property used in tests to simulate legacy devices
    internal var supported: Bool = true

    override public func view() -> UIView! {
        if supported {
            if #available(iOS 16.0, *) {
                return RCTAcceleratedCheckoutButtonsView()
            }
        }

        // Return an empty view for iOS < 16.0 (silent fallback)
        return UIView()
    }

    override public static func requiresMainQueueSetup() -> Bool {
        return true
    }
}

@available(iOS 16.0, *)
class RCTAcceleratedCheckoutButtonsView: UIView {
    private var hostingController: UIHostingController<AnyView>?
    private weak var parentViewController: UIViewController?
    internal var instance: AcceleratedCheckoutButtons?
    private var checkoutIsActive = false
    private var pendingCartRequests: [String: CheckedContinuation<CartResult, Error>] = [:]

    @objc var onSizeChange: RCTDirectEventBlock?

    // MARK: - Props

    // Note that prop values are intentionally nil so that the kit defaults are used

    /**
     * Accepts an existing { cartId }, or { variantId } for Buy Now.
     */
    @objc var checkoutIdentifier: NSDictionary? {
        didSet {
            updateView()
        }
    }

    /** Completes pending Buy Now cart requests from JavaScript. */
    @objc var cartRequestResponses: NSArray? {
        didSet {
            for case let response as NSDictionary in cartRequestResponses ?? [] {
                resolveCartRequest(response)
            }
        }
    }

    @objc var onCartRequest: RCTDirectEventBlock?

    @objc var cornerRadius: NSNumber? {
        didSet {
            updateView()
        }
    }

    @objc var wallets: [String]? {
        didSet {
            invalidateIntrinsicContentSize()
            setNeedsLayout()
            updateView()
        }
    }

    @objc var applePayLabel: String? {
        didSet {
            updateView()
        }
    }

    @objc var applePayStyle: String? {
        didSet {
            updateView()
        }
    }

    @objc var linkAction: String = "default"
    @objc var onDismiss: RCTDirectEventBlock?
    @objc var onRenderStateChange: RCTBubblingEventBlock?
    @objc var onDispatch: RCTDirectEventBlock?

    // MARK: - Private

    /// Compute the wallets to render based on the `wallets` prop.
    /// If `wallets` is provided and empty, render nothing. No fallback here; SDK provides defaults.
    private var shopifyWallets: [Wallet] {
        guard let providedWallets = wallets else { return [] }
        do {
            return try convertToShopifyWallets(providedWallets)
        } catch {
            return []
        }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        setupView()
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        setupView()
    }

    deinit {
        for continuation in pendingCartRequests.values {
            continuation.resume(throwing: CancellationError())
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        hostingController?.view.frame = bounds
    }

    /// Deprecated in iOS 17 — superseded by registerForTraitChanges in setupView().
    /// Remove this override when dropping iOS 16 support.
    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        if #unavailable(iOS 17.0) {
            if traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) {
                updateView()
            }
        }
    }

    override var intrinsicContentSize: CGSize {
        let height = calculateRequiredHeight()
        return CGSize(width: UIView.noIntrinsicMetric, height: height)
    }

    private func setupView() {
        // Find the parent view controller
        DispatchQueue.main.async { [weak self] in
            self?.parentViewController = self?.findViewController()
        }

        updateView()

        // Replaces traitCollectionDidChange for iOS 17+.
        // When dropping iOS 16 support, remove the traitCollectionDidChange override above.
        if #available(iOS 17.0, *) {
            registerForTraitChanges([UITraitUserInterfaceStyle.self]) { [weak self] (_: RCTAcceleratedCheckoutButtonsView, _: UITraitCollection) in
                self?.updateView()
            }
        }

        // Listen for configuration updates
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(configurationUpdated),
            name: Notification.Name("AcceleratedCheckoutConfigurationUpdated"),
            object: nil
        )

        NotificationCenter.default.addObserver(
            self,
            selector: #selector(configurationUpdated),
            name: Notification.Name("CheckoutKitConfigurationUpdated"),
            object: nil
        )

        // Fire initial size change event
        resizeWallets()
    }

    private func findViewController() -> UIViewController? {
        var responder: UIResponder? = self
        while let nextResponder = responder?.next {
            if let viewController = nextResponder as? UIViewController {
                return viewController
            }
            responder = nextResponder
        }
        return nil
    }

    @objc private func configurationUpdated() {
        updateView()
    }

    private func attachModifiers(to buttons: AcceleratedCheckoutButtons, wallets: [Wallet]?, applePayButtonType: PKPaymentButtonType?, applePayButtonStyle: PKPaymentButtonStyle) -> AcceleratedCheckoutButtons {
        var modifiedButtons = buttons

        if let wallets {
            modifiedButtons = modifiedButtons.wallets(wallets)
        }

        if let applePayButtonType {
            modifiedButtons = modifiedButtons.applePayButtonType(applePayButtonType)
        }

        modifiedButtons = modifiedButtons.applePayButtonStyle(applePayButtonStyle)

        if let cornerRadius {
            modifiedButtons = modifiedButtons.cornerRadius(CGFloat(cornerRadius.doubleValue))
        }

        return modifiedButtons
    }

    private func attachEventListeners(to buttons: AcceleratedCheckoutButtons) -> AcceleratedCheckoutButtons {
        return buttons
            .onStart { [weak self] event in
                self?.checkoutIsActive = true
                self?.dispatchCheckout(.start, checkout: event.checkout)
            }
            .onUpdate { [weak self] event in self?.dispatchCheckout(.update, checkout: event.checkout) }
            .onComplete { [weak self] event in self?.dispatchCheckout(.complete, checkout: event.checkout) }
            .onLinkClick { [weak self] link in
                guard let self, self.checkoutIsActive else { return .cancel }
                self.dispatchEvent(.linkClick, payload: ShopifyEventSerialization.serialize(clickEvent: link.url))
                return checkoutLinkAction(self.linkAction)
            }
            .onFail { [weak self] error in
                self?.handleCheckoutFailed(error)
            }
            .onDismiss { [weak self] in
                self?.handleCheckoutDismissed()
            }
            .onRenderStateChange { [weak self] state in
                self?.handleRenderStateChange(state)
            }
    }

    private func updateView() {
        let snapshot = AcceleratedCheckoutConfiguration.shared.snapshot
        let walletsEmpty = wallets != nil && shopifyWallets.isEmpty

        guard
            let config = snapshot.configuration,
            let checkoutIdentifierDictionary = checkoutIdentifier as? [String: Any],
            !walletsEmpty
        else {
            renderEmptyView()
            return
        }

        // Map wallets if provided; otherwise let the kit decide the defaults
        let shopifyWallets: [Wallet]? = wallets != nil ? shopifyWallets : nil

        var buttons: AcceleratedCheckoutButtons

        if let cartIdentifier = extractCartIdentifier(from: checkoutIdentifierDictionary) {
            buttons = AcceleratedCheckoutButtons(cartID: cartIdentifier)
        } else if let variantIdentifier = extractVariantIdentifier(from: checkoutIdentifierDictionary) {
            buttons = AcceleratedCheckoutButtons(variantID: variantIdentifier) { [weak self] request in
                guard let self else { return .failed }
                return try await self.requestCart(for: request.wallet)
            }
        } else {
            renderEmptyView()
            return
        }

        // Attach modifiers (wallets, applePayLabel, applePayStyle, cornerRadius)
        buttons = attachModifiers(to: buttons, wallets: shopifyWallets, applePayButtonType: PKPaymentButtonType.from(applePayLabel), applePayButtonStyle: PKPaymentButtonStyle.from(applePayStyle))
        // Attach event handlers
        buttons = attachEventListeners(to: buttons)

        var view: AnyView

        let colorScheme: SwiftUI.ColorScheme = traitCollection.userInterfaceStyle == .dark ? .dark : .light

        // Attach config (and Apple Pay config if available)
        if let applePayConfig = snapshot.applePayConfiguration {
            view = AnyView(
                buttons
                    .environment(\.shopifyAcceleratedCheckoutsConfiguration, config)
                    .environment(\.shopifyApplePayConfiguration, applePayConfig)
                    .environment(\.colorScheme, colorScheme)
            )
        } else {
            view = AnyView(
                buttons
                    .environment(\.shopifyAcceleratedCheckoutsConfiguration, config)
                    .environment(\.colorScheme, colorScheme)
            )
        }

        if let hostingController {
            hostingController.rootView = view
        } else {
            hostingController = UIHostingController(rootView: view)
            hostingController?.view.backgroundColor = UIColor.clear

            // Ensure the hosting view can receive touch events
            hostingController?.view.isUserInteractionEnabled = true

            if let hostingView = hostingController?.view {
                addSubview(hostingView)
                hostingView.translatesAutoresizingMaskIntoConstraints = false
                NSLayoutConstraint.activate([
                    hostingView.topAnchor.constraint(equalTo: topAnchor),
                    hostingView.leadingAnchor.constraint(equalTo: leadingAnchor),
                    hostingView.trailingAnchor.constraint(equalTo: trailingAnchor),
                    hostingView.bottomAnchor.constraint(equalTo: bottomAnchor)
                ])
            }
        }

        // Ensure this view can also receive touch events
        isUserInteractionEnabled = true

        instance = buttons

        // Fire size change event
        resizeWallets()
    }

    // MARK: - Event Handlers

    private func handleCheckoutFailed(_ error: CheckoutError) {
        checkoutIsActive = false
        dispatchEvent(.fail, payload: ["error": ShopifyEventSerialization.serialize(checkoutError: error)])
    }

    private func handleCheckoutDismissed() {
        checkoutIsActive = false
        onDismiss?([:])
    }

    private func handleRenderStateChange(_ state: RenderState) {
        onRenderStateChange?(ShopifyEventSerialization.serialize(renderState: state))
    }

    private func dispatchCheckout(_ type: DispatchEventType, checkout: Checkout) {
        guard let json = checkoutEventJSON(type: type, checkout: checkout) else { return }
        onDispatch?(["value": json])
    }

    private func dispatchEvent(_ type: DispatchEventType, payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: ["type": type.rawValue, "payload": payload]),
              let json = String(data: data, encoding: .utf8) else { return }
        onDispatch?(["value": json])
    }

    // MARK: - Helper Methods

    /// Parses `cartId` from `checkoutIdentifier` NSDictionary
    private func extractCartIdentifier(from dictionary: [String: Any]) -> String? {
        guard let rawCartId = dictionary["cartId"] as? String else { return nil }
        let trimmedCartId = rawCartId.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmedCartId.isEmpty ? nil : trimmedCartId
    }

    /// Parses the selected Buy Now variant from `checkoutIdentifier`.
    private func extractVariantIdentifier(from dictionary: [String: Any]) -> String? {
        guard let rawVariantId = dictionary["variantId"] as? String else { return nil }
        let trimmedVariantId = rawVariantId.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmedVariantId.isEmpty ? nil : trimmedVariantId
    }

    /// Requests the app-owned Buy Now cart after a wallet accepts a tap.
    /// Internal so the React Native integration tests can exercise the bridge.
    func requestCart(for wallet: Wallet) async throws -> CartResult {
        guard let onCartRequest else { return .failed }
        let requestId = UUID().uuidString
        return try await withCheckedThrowingContinuation { continuation in
            pendingCartRequests[requestId] = continuation
            onCartRequest(["requestId": requestId, "wallet": wallet.rawValue])
        }
    }

    private func resolveCartRequest(_ response: NSDictionary?) {
        guard
            let response,
            let requestId = response["requestId"] as? String,
            let continuation = pendingCartRequests.removeValue(forKey: requestId)
        else { return }

        if let message = response["error"] as? String {
            continuation.resume(throwing: NSError(domain: "ShopifyAcceleratedCheckouts", code: 1, userInfo: [NSLocalizedDescriptionKey: message]))
        } else if let cartId = response["cartId"] as? String, !cartId.isEmpty {
            continuation.resume(returning: .cart(cartId))
        } else {
            continuation.resume(returning: .failed)
        }
    }

    private func renderEmptyView() {
        instance = nil
        hostingController?.rootView = AnyView(EmptyView())
        onSizeChange?(["height": 0])
    }

    /// Cases for returning 0 height
    /// - No buttons instance available
    /// - Wallets is explicitly an empty array
    /// - OR wallets is provided and maps to empty
    private func calculateRequiredHeight() -> CGFloat {
        guard
            let instance,
            wallets?.isEmpty != true,
            !(wallets != nil && shopifyWallets.isEmpty)
        else {
            return 0
        }

        let numberOfWallets = shopifyWallets.isEmpty
            ? instance.wallets.count
            : max(shopifyWallets.count, 1)

        let buttonHeight: CGFloat = 48
        let gapHeight: CGFloat = 8
        return (CGFloat(numberOfWallets) * buttonHeight) + (CGFloat(numberOfWallets - 1) * gapHeight)
    }

    private func resizeWallets() {
        DispatchQueue.main.async { [weak self] in
            guard let self else {
                return
            }

            let height = self.calculateRequiredHeight()
            self.onSizeChange?(["height": height])
        }
    }

    private func convertToShopifyWallets(_ walletStrings: [String]) throws -> [Wallet] {
        return try walletStrings.compactMap { walletString in
            guard let wallet = Wallet(rawValue: walletString), wallet != nil else {
                let message = "Unknown wallet option: \(String(describing: walletString))"
                print("[ShopifyAcceleratedCheckouts] \(message)")
                throw NSError(domain: "ShopifyAcceleratedCheckouts", code: 1, userInfo: ["message": message])
            }

            return wallet
        }
    }
}
