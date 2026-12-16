#if !COCOAPODS
    import EmbeddedCheckoutProtocol
#endif
import Foundation

enum CheckoutURLDecorator {
    static func decorate(
        _ url: URL,
        configuration: Configuration = ShopifyCheckout.configuration
    ) -> URL {
        let decorated = EmbeddedCheckoutProtocol.url(
            for: url,
            options: .init {
                $0.delegations = CheckoutProtocol.defaultDelegations
                $0.colorScheme = configuration.appearance.colorSchemeValue
            }
        )

        guard var components = URLComponents(url: decorated, resolvingAgainstBaseURL: false) else {
            return decorated
        }

        var queryItems = components.queryItems ?? []
        queryItems.removeAll { $0.name == Self.brandingQueryItemName }
        queryItems.append(URLQueryItem(name: Self.brandingQueryItemName, value: configuration.appearance.brandingValue))
        components.queryItems = queryItems

        return components.url ?? decorated
    }

    /// Returns `url` without the query items that `decorate` adds. Their values depend on the
    /// configuration at the time of decoration, so two decorations of one checkout URL can differ.
    static func undecorated(_ url: URL) -> URL {
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return url
        }

        let queryItems = (components.queryItems ?? []).filter { !decorationQueryItemNames.contains($0.name) }
        components.queryItems = queryItems.isEmpty ? nil : queryItems
        return components.url ?? url
    }

    private static let brandingQueryItemName = "ck_branding"

    /// `ck_branding`, and the items that `EmbeddedCheckoutProtocol.url(for:options:)` replaces.
    private static let decorationQueryItemNames: Set<String> = [
        brandingQueryItemName,
        "ec_version",
        "ec_delegate",
        "ec_auth",
        "ec_color_scheme"
    ]
}

extension CheckoutAppearance {
    fileprivate var colorSchemeValue: String {
        effectiveColorScheme.id
    }

    fileprivate var brandingValue: String {
        switch self {
        case .app:
            return "app"
        case .storefront:
            return "shop"
        }
    }
}
