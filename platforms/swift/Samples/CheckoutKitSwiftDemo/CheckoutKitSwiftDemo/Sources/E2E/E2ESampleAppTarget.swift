import ApolloAPI
import Foundation
import ShopifyCheckoutKit
import UIKit

@MainActor
struct E2ESampleAppTarget: E2ECommandTarget {
    func selectBuyerIdentityMode(_ mode: BuyerIdentityMode) async {
        appConfiguration.buyerIdentityMode = mode
    }

    func resetCart() async {
        CartManager.shared.resetCart()
    }

    func variantId(atProductIndex index: Int) async throws -> String {
        let network = Network.shared

        let query = Storefront.GetProductsQuery(
            first: .some(Int32(index + 1)),
            after: .none,
            country: network.countryCode,
            language: network.languageCode
        )

        let response = try await network.apollo.fetch(query: query)
        let products = response.data?.products.nodes ?? []

        guard index < products.count, let variantId = products[index].variants.nodes.first?.id else {
            throw E2EControllerError.productIndexOutOfRange(index)
        }

        return variantId
    }

    func addCartLine(variantId: String, quantity: Int) async throws {
        let cart = try await CartManager.shared.performCartLinesAdd(variant: variantId)

        guard quantity > 1, let lineId = cart.lines.nodes.first?.id else {
            return
        }

        _ = try await CartManager.shared.performCartLinesUpdate(id: lineId, quantity: quantity)
    }

    func showCart() async {
        let sceneDelegate = UIApplication.shared.connectedScenes
            .compactMap { $0.delegate as? SceneDelegate }
            .first

        sceneDelegate?.navigateTo(.cart)
    }

    func configureCheckout(_ settings: E2EControlLink.CheckoutSettings) async {
        ShopifyCheckout.configure {
            if let appearance = settings.appearance {
                $0.appearance = appearance.checkoutAppearance
            }
            if let title = settings.title {
                $0.title = title
            }
            if let allowedOrigins = settings.allowedOrigins {
                $0.allowedMessageOrigins = allowedOrigins
            }
        }
    }

    func presentCheckout(url: URL) async {
        guard let window = CheckoutCoordinator.shared?.window, let presenter = window.topMostViewController() else {
            await report(failure: "No window to present checkout from")
            return
        }

        CheckoutEventMarkerView.install(in: window)
        CheckoutPresentCallLog.shared.record()

        // The kit returns the open checkout, and keeps its delegate, when one is already presented.
        ShopifyCheckout.present(checkout: url, from: presenter, delegate: CheckoutEventRecorder.shared)
    }

    func preloadCheckout(url: URL) async {
        StandInPreloadLog.shared.preload(checkout: url)
    }

    func clearPreload() async {
        ShopifyCheckout.clearPreload()
    }

    /// Changes the sample's own preloading setting, as its settings screen does.
    func setPreloadingEnabled(_ enabled: Bool) async {
        UserDefaults.standard.set(enabled, forKey: AppStorageKeys.checkoutPreloadingEnabled.rawValue)
        ShopifyCheckout.configure { $0.preloading.enabled = enabled }
    }

    func report(failure message: String) async {
        print("[E2E] \(message)")
    }
}

extension E2EControlLink.CheckoutSettings.Appearance {
    fileprivate var checkoutAppearance: CheckoutAppearance {
        switch self {
        case .light:
            return .app(.light())
        case .dark:
            return .app(.dark())
        case .automatic:
            return .app(.automatic())
        case .storefront:
            return .storefront()
        }
    }
}
