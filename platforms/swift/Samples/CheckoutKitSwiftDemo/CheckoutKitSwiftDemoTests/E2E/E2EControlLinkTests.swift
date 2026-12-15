@testable import CheckoutKitSwiftDemo
import XCTest

class E2EControlLinkTests: XCTestCase {
    private static let rejectedNumbers = [
        "", "1.5", "abc", "1e3", "0x10", "0b11", "0o17", "2147483648", "99999999999999999999"
    ]

    func testReturnsNilWhenTheLinkIsNotAControlLink() throws {
        XCTAssertNil(try E2EControlLink.parse("https://example.com/cart"))
        XCTAssertNil(try E2EControlLink.parse("com.shopify.checkoutkit.swiftdemo://products/1"))
        XCTAssertNil(try E2EControlLink.parse("not a url"))
    }

    func testParsesEveryAppScheme() throws {
        let expected = E2EControlLink.cart(.init(productIndex: 0, quantity: 1))
        let schemes = [
            "com.shopify.checkoutkit.swiftdemo",
            "com.shopify.checkoutkit.androiddemo",
            "com.shopify.checkoutkit.reactnativedemo"
        ]

        for scheme in schemes {
            XCTAssertEqual(try E2EControlLink.parse("\(scheme)://e2e/cart?productIndex=0"), expected)
        }
    }

    func testParsesASchemeTheMatrixDoesNotDeclare() throws {
        let expected = E2EControlLink.cart(.init(productIndex: 0, quantity: 1))

        XCTAssertEqual(try E2EControlLink.parse("com.example.anything://e2e/cart?productIndex=0"), expected)
    }

    func testParsesTheResetCommand() throws {
        XCTAssertEqual(try parse("/reset"), .reset)
    }

    func testRejectsUnknownParameters() {
        assertThrows(.unknownParameters(command: "reset", names: ["productIndex"]), "/reset?productIndex=0")
        assertThrows(.unknownParameters(command: "cart", names: ["quantitiy"]), "/cart?productIndex=0&quantitiy=5")
        assertThrows(.unknownParameters(command: "cart", names: ["productIndx"]), "/cart?productIndx=0")
        assertThrows(.unknownParameters(command: "cart", names: ["bar", "foo"]), "/cart?productIndex=0&foo=1&bar=2")
        assertThrows(.unknownParameters(command: "signIn", names: ["emial"]), "/signIn?emial=shopper@example.com")
    }

    func testRejectsUnknownCommands() {
        assertThrows(.unsupportedCommand, "")
        assertThrows(.unsupportedCommand, "/")
        assertThrows(.unsupportedCommand, "/teleport?productIndex=0")
        assertThrows(.unsupportedCommand, "/cart/extra?productIndex=0")
    }

    func testRejectsCartCommandsWithoutAProductSelector() {
        assertThrows(.missingProductSelector, "/cart")
        assertThrows(.missingProductSelector, "/cart?")
        assertThrows(.missingProductSelector, "/cart?quantity=2")
    }

    func testRejectsCartCommandsWithBothProductSelectors() {
        assertThrows(.ambiguousProductSelector, "/cart?variantId=gid://shopify/ProductVariant/1&productIndex=0")
    }

    func testRejectsABlankVariantId() {
        assertThrows(.blankVariantId, "/cart?variantId=")
        assertThrows(.blankVariantId, "/cart?variantId=%20")
        assertThrows(.blankVariantId, "/cart?variantId=%0A")
    }

    func testRejectsInvalidQuantities() {
        for quantity in Self.rejectedNumbers + ["0", "-1"] {
            assertThrows(.invalidQuantity, "/cart?productIndex=0&quantity=\(quantity)")
        }
    }

    func testRejectsInvalidProductIndexes() {
        for productIndex in Self.rejectedNumbers + ["-1"] {
            assertThrows(.invalidProductIndex, "/cart?productIndex=\(productIndex)")
        }
    }

    func testRejectsInvalidBuyerIdentityModes() {
        for buyerIdentityMode in ["", "member"] {
            assertThrows(.invalidBuyerIdentityMode, "/cart?productIndex=0&buyerIdentityMode=\(buyerIdentityMode)")
        }
    }

    func testParsesACartCommandWithAVariantId() throws {
        let link = try parse("/cart?variantId=gid://shopify/ProductVariant/1&quantity=2&buyerIdentityMode=guest")

        XCTAssertEqual(link, .cart(.init(variantId: "gid://shopify/ProductVariant/1", quantity: 2, buyerIdentityMode: .guest)))
    }

    func testParsesACartCommandWithAProductIndexAndTheDefaultQuantity() throws {
        let link = try parse("/cart?productIndex=3&buyerIdentityMode=hardcoded")

        XCTAssertEqual(link, .cart(.init(productIndex: 3, quantity: 1, buyerIdentityMode: .hardcoded)))
    }

    func testParsesACartCommandWithATrailingSlash() throws {
        XCTAssertEqual(try parse("/cart/?productIndex=3"), .cart(.init(productIndex: 3, quantity: 1)))
    }

    func testParsesASignInCommandWithoutAnEmail() throws {
        XCTAssertEqual(try parse("/signIn"), .signIn(email: nil))
    }

    func testParsesASignInCommandWithAnEmail() throws {
        XCTAssertEqual(try parse("/signIn?email=shopper%2Be2e@example.com"), .signIn(email: "shopper+e2e@example.com"))
    }

    func testDecodesALiteralPlusInAQueryValueAsASpace() throws {
        XCTAssertEqual(try parse("/signIn?email=shopper+e2e@example.com"), .signIn(email: "shopper e2e@example.com"))
    }

    func testRejectsABlankSignInEmail() {
        assertThrows(.blankEmail, "/signIn?email=")
        assertThrows(.blankEmail, "/signIn?email=%20")
        assertThrows(.blankEmail, "/signIn?email=%0A")
    }

    func testParsesAStandInCommandWithItsDefaults() throws {
        let link = try parse("/standIn")

        XCTAssertEqual(link, .standIn(.init(scenario: "ready", port: 8456)))
        XCTAssertEqual(
            E2EControlLink.StandInCommand().url.absoluteString,
            "https://localhost:8456/checkout?scenario=ready"
        )
    }

    func testParsesAStandInCommandIntoALoopbackURL() throws {
        guard case let .standIn(command) = try parse("/standIn?scenario=start,complete&port=9001") else {
            return XCTFail("Expected a standIn command")
        }

        XCTAssertEqual(command.url.absoluteString, "https://localhost:9001/checkout?scenario=start,complete")
    }

    func testParsesTheStandInFailures() throws {
        let urls = [
            "/standIn?status=500": "https://localhost:8456/checkout?scenario=ready&status=500",
            "/standIn?badUrl=insecure&port=9001": "http://localhost:9001/checkout?scenario=ready",
            "/standIn?badUrl=malformed": "https:checkout"
        ]

        for (path, url) in urls {
            guard case let .standIn(command) = try parse(path) else {
                return XCTFail("Expected a standIn command for \(path)")
            }
            XCTAssertEqual(command.url.absoluteString, url, path)
        }
    }

    func testRejectsInvalidStandInParameters() {
        assertThrows(.unknownParameters(command: "standIn", names: ["host"]), "/standIn?host=example.com")
        assertThrows(.invalidScenario, "/standIn?scenario=")
        assertThrows(.invalidScenario, "/standIn?scenario=start%26host%3Dexample.com")
        assertThrows(.invalidScenario, "/standIn?scenario=%2F%2Fexample.com")
        for port in ["", "80", "1023", "65536", "-1", "8456x"] {
            assertThrows(.invalidPort, "/standIn?port=\(port)")
        }
        for status in ["", "200", "399", "600", "500x"] {
            assertThrows(.invalidStatus, "/standIn?status=\(status)")
        }
        // The kit takes a URL, which cannot be empty, so only the Kotlin sample has `empty`.
        for badURL in ["", "empty", "https://example.com"] {
            assertThrows(.invalidBadURL, "/standIn?badUrl=\(badURL)")
        }
    }

    func testParsesAStandInCartAndPreloadStatusIntoTheURL() throws {
        guard case let .standIn(command) = try parse("/standIn?cart=second&preloadStatus=404") else {
            return XCTFail("Expected a standIn command")
        }

        XCTAssertEqual(
            command.url.absoluteString,
            "https://localhost:8456/checkout?scenario=ready&cart=second&preloadStatus=404"
        )
    }

    func testParsesThePreloadCommands() throws {
        XCTAssertEqual(
            try parse("/preloadStandIn?scenario=ready&cart=first"),
            .preloadStandIn(.init(scenario: "ready", cart: "first"))
        )
        XCTAssertEqual(try parse("/clearPreload"), .clearPreload)
        XCTAssertEqual(try parse("/preloading?enabled=false"), .preloading(enabled: false))
        XCTAssertEqual(try parse("/preloading?enabled=true"), .preloading(enabled: true))
    }

    func testRejectsInvalidPreloadParameters() {
        assertThrows(.unknownParameters(command: "preloadStandIn", names: ["host"]), "/preloadStandIn?host=example.com")
        assertThrows(.unknownParameters(command: "preloadStandIn", names: ["title"]), "/preloadStandIn?title=Sheet")
        assertThrows(.unknownParameters(command: "clearPreload", names: ["cart"]), "/clearPreload?cart=first")
        assertThrows(.invalidCart, "/preloadStandIn?cart=")
        assertThrows(.invalidCart, "/standIn?cart=a%26host%3Dexample.com")
        assertThrows(.invalidCart, "/standIn?cart=a,b")
        for status in ["", "200", "399", "600", "404x"] {
            assertThrows(.invalidPreloadStatus, "/preloadStandIn?preloadStatus=\(status)")
        }
        for enabled in ["", "yes", "1"] {
            assertThrows(.invalidPreloadingEnabled, "/preloading?enabled=\(enabled)")
        }
        assertThrows(.invalidPreloadingEnabled, "/preloading")
    }

    func testParsesStandInCheckoutSettings() throws {
        let link = try parse(
            "/standIn?appearance=dark&title=Stand-in%20sheet%20title"
                + "&allowedOrigins=https%3A%2F%2F127.0.0.1%3A8456,%20https://*.example.test"
        )

        XCTAssertEqual(link, .standIn(.init(settings: .init(
            appearance: .dark,
            title: "Stand-in sheet title",
            allowedOrigins: ["https://127.0.0.1:8456", "https://*.example.test"]
        ))))
    }

    func testParsesEveryAppearance() throws {
        for appearance in ["light", "dark", "automatic", "storefront"] {
            guard case let .standIn(command) = try parse("/standIn?appearance=\(appearance)") else {
                return XCTFail("Expected a standIn command")
            }

            XCTAssertEqual(command.settings.appearance?.rawValue, appearance)
        }
    }

    func testStandInSettingsLeaveTheCheckoutURLAlone() throws {
        guard case let .standIn(command) = try parse("/standIn?scenario=start&title=Sheet") else {
            return XCTFail("Expected a standIn command")
        }

        XCTAssertEqual(command.settings, .init(title: "Sheet"))
        XCTAssertEqual(command.url.absoluteString, "https://localhost:8456/checkout?scenario=start")
    }

    func testRejectsInvalidStandInSettings() {
        assertThrows(.invalidAppearance, "/standIn?appearance=sepia")
        assertThrows(.invalidAppearance, "/standIn?appearance=")
        assertThrows(.blankTitle, "/standIn?title=")
        assertThrows(.blankTitle, "/standIn?title=%20")
        assertThrows(.invalidAllowedOrigins, "/standIn?allowedOrigins=")
        assertThrows(.invalidAllowedOrigins, "/standIn?allowedOrigins=https://example.test,")
    }

    func testErrorMessagesMatchTheOtherPlatforms() {
        let messages = [
            E2EControlLinkError.unsupportedCommand: "Unsupported e2e command",
            E2EControlLinkError.unknownParameters(command: "reset", names: ["productIndex"]):
                "Unknown reset parameters: productIndex",
            E2EControlLinkError.unknownParameters(command: "cart", names: ["bar", "foo"]):
                "Unknown cart parameters: bar, foo",
            E2EControlLinkError.missingProductSelector: "Missing variantId or productIndex",
            E2EControlLinkError.ambiguousProductSelector: "Use variantId or productIndex, not both",
            E2EControlLinkError.blankVariantId: "variantId must not be blank",
            E2EControlLinkError.invalidQuantity: "quantity must be a positive integer",
            E2EControlLinkError.invalidProductIndex: "productIndex must be a non-negative integer",
            E2EControlLinkError.invalidBuyerIdentityMode: "buyerIdentityMode must be guest, hardcoded, or customerAccount",
            E2EControlLinkError.blankEmail: "email must not be blank",
            E2EControlLinkError.invalidScenario: "scenario must be comma separated letters, digits, - or _",
            E2EControlLinkError.invalidPort: "port must be an integer from 1024 to 65535",
            E2EControlLinkError.invalidCart: "cart must be letters, digits, - or _",
            E2EControlLinkError.invalidPreloadStatus: "preloadStatus must be an integer from 400 to 599",
            E2EControlLinkError.invalidPreloadingEnabled: "enabled must be true or false",
            E2EControlLinkError.invalidStatus: "status must be an integer from 400 to 599",
            E2EControlLinkError.invalidBadURL: "badUrl must be insecure or malformed",
            E2EControlLinkError.invalidAppearance: "appearance must be light, dark, automatic, or storefront",
            E2EControlLinkError.blankTitle: "title must not be blank",
            E2EControlLinkError.invalidAllowedOrigins: "allowedOrigins must be comma separated origins"
        ]

        for (error, message) in messages {
            XCTAssertEqual(error.errorDescription, message)
        }
    }

    private func parse(_ path: String) throws -> E2EControlLink? {
        try E2EControlLink.parse("com.shopify.checkoutkit.swiftdemo://e2e\(path)")
    }

    private func assertThrows(
        _ expected: E2EControlLinkError,
        _ path: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        XCTAssertThrowsError(try parse(path), path, file: file, line: line) { error in
            XCTAssertEqual(error as? E2EControlLinkError, expected, path, file: file, line: line)
        }
    }
}
