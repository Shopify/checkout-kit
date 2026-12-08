// swift-tools-version: 6.0

import PackageDescription

let reactNativeHeaders: [Target.Dependency] = [
    .product(name: "ReactHeaders", package: "ReactNative"),
    .product(name: "ReactNativeHeaders", package: "ReactNative"),
    .product(name: "ReactNativeDependenciesHeaders", package: "ReactNative"),
    .product(name: "ReactAppHeaders", package: "React-GeneratedCode")
]

let package = Package(
    name: "CheckoutKitReactNative",
    platforms: [.iOS(.v15)],
    products: [
        .library(
            name: "CheckoutKitReactNative",
            targets: ["CheckoutKitReactNativeSwift", "CheckoutKitReactNativeObjC"]
        )
    ],
    dependencies: [
        .package(name: "ReactNative", path: "../../../../xcframeworks"),
        .package(name: "React-GeneratedCode", path: "../../../ios"),
        .package(url: "https://github.com/Shopify/checkout-kit", exact: "4.2.0")
    ],
    targets: [
        .target(
            name: "CheckoutKitReactNativeSwift",
            dependencies: reactNativeHeaders + [
                .product(name: "ShopifyCheckoutKit", package: "checkout-kit"),
                .product(name: "ShopifyAcceleratedCheckouts", package: "checkout-kit")
            ],
            path: ".",
            sources: [
                "AcceleratedCheckoutButtons+Extensions.swift",
                "AcceleratedCheckoutButtons.swift",
                "CheckoutAppearanceConfiguration.swift",
                "CheckoutEventBridge.swift",
                "LockedValue.swift",
                "ShopifyCheckoutKit+EventSerialization.swift",
                "ShopifyCheckoutKit.swift"
            ],
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        .target(
            name: "CheckoutKitReactNativeObjC",
            dependencies: reactNativeHeaders + [
                .product(name: "ReactCodegen", package: "React-GeneratedCode")
            ],
            path: ".",
            sources: ["ShopifyCheckoutKit.mm"],
            publicHeadersPath: ".",
            cxxSettings: [
                .define("FOLLY_CFG_NO_COROUTINES", to: "1"),
                .define("DEBUG", .when(configuration: .debug)),
                .define("NDEBUG", .when(configuration: .release))
            ]
        )
    ],
    cxxLanguageStandard: .cxx20
)
