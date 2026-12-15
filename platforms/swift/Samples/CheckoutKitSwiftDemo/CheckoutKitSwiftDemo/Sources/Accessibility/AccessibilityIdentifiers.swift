enum AccessibilityIdentifiers {
    static let appReady = "checkout-kit-sample-ready"
    static let preloadStatePrefix = "preload-state-"
    static let preloadCacheHitPrefix = "preload-cache-hit-"
    static let preloadWhenHeldPrefix = "preload-when-held-"
    static let preloadStatusPrefix = "preload-status-"
    static let preloadRequestedPrefix = "preload-requested-"
    static let checkoutDismissedPrefix = "checkout-dismissed-"
    static let checkoutPresentCallsPrefix = "checkout-present-calls-"

    enum Cart {
        static let checkoutReady = "cart-checkout-ready"
        static let checkoutButton = "checkout-button"
        static let emptyMessage = "cart-empty-message"
    }

    enum Tabs {
        static let cart = "cart-tab"
    }
}
