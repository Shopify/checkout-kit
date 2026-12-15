import Foundation

enum E2EControlLinkError: LocalizedError, Equatable, Hashable {
    case unsupportedCommand
    case unknownParameters(command: String, names: [String])
    case missingProductSelector
    case ambiguousProductSelector
    case blankVariantId
    case invalidQuantity
    case invalidProductIndex
    case invalidBuyerIdentityMode
    case blankEmail
    case invalidScenario
    case invalidPort
    case invalidCart
    case invalidPreloadStatus
    case invalidPreloadingEnabled
    case invalidStatus
    case invalidBadURL
    case invalidAppearance
    case blankTitle
    case invalidAllowedOrigins

    var errorDescription: String? {
        switch self {
        case .unsupportedCommand:
            return "Unsupported e2e command"
        case let .unknownParameters(command, names):
            return "Unknown \(command) parameters: \(names.joined(separator: ", "))"
        case .missingProductSelector:
            return "Missing variantId or productIndex"
        case .ambiguousProductSelector:
            return "Use variantId or productIndex, not both"
        case .blankVariantId:
            return "variantId must not be blank"
        case .invalidQuantity:
            return "quantity must be a positive integer"
        case .invalidProductIndex:
            return "productIndex must be a non-negative integer"
        case .invalidBuyerIdentityMode:
            return "buyerIdentityMode must be guest, hardcoded, or customerAccount"
        case .blankEmail:
            return "email must not be blank"
        case .invalidScenario:
            return "scenario must be comma separated letters, digits, - or _"
        case .invalidPort:
            return "port must be an integer from 1024 to 65535"
        case .invalidCart:
            return "cart must be letters, digits, - or _"
        case .invalidPreloadStatus:
            return "preloadStatus must be an integer from 400 to 599"
        case .invalidPreloadingEnabled:
            return "enabled must be true or false"
        case .invalidStatus:
            return "status must be an integer from 400 to 599"
        case .invalidBadURL:
            return "badUrl must be insecure or malformed"
        case .invalidAppearance:
            return "appearance must be light, dark, automatic, or storefront"
        case .blankTitle:
            return "title must not be blank"
        case .invalidAllowedOrigins:
            return "allowedOrigins must be comma separated origins"
        }
    }
}

enum E2EControlLink: Equatable {
    case reset
    case cart(CartCommand)
    case signIn(email: String?)
    case standIn(StandInCommand)
    case preloadStandIn(StandInCommand)
    case clearPreload
    case preloading(enabled: Bool)

    struct CartCommand: Equatable {
        var variantId: String?
        var productIndex: Int?
        var quantity: Int = 1
        var buyerIdentityMode: BuyerIdentityMode?
    }

    /// Presents the stand-in checkout that the E2E runner serves on this machine.
    struct StandInCommand: Equatable {
        static let defaultPort = 8456

        /// A checkout URL that the kit must refuse. The kit takes a `URL`, which cannot be empty.
        enum BadURL: String {
            case insecure
            case malformed
        }

        var scenario = "ready"
        var port = defaultPort
        /// Stands for the cart the checkout belongs to: a different value is a different checkout
        /// URL, as a changed cart is.
        var cart: String?
        /// The HTTP status the stand-in answers a preload request for this URL with.
        var preloadStatus: Int?
        /// The HTTP status the stand-in answers the checkout page request with.
        var status: Int?
        var badURL: BadURL?
        var settings = CheckoutSettings()

        /// Always loopback: the runner forwards the port to the device, and the link must not
        /// be able to point checkout anywhere else.
        var url: URL {
            var query = "scenario=\(scenario)"
            if let cart {
                query += "&cart=\(cart)"
            }
            if let preloadStatus {
                query += "&preloadStatus=\(preloadStatus)"
            }
            if let status {
                query += "&status=\(status)"
            }
            switch badURL {
            case nil:
                return URL(string: "https://localhost:\(port)/checkout?\(query)")!
            case .insecure:
                return URL(string: "http://localhost:\(port)/checkout?\(query)")!
            case .malformed:
                // No host.
                return URL(string: "https:checkout")!
            }
        }
    }

    /// Checkout Kit settings that a stand-in command applies before it presents checkout. A
    /// setting that the link leaves out keeps the app's own value.
    struct CheckoutSettings: Equatable {
        enum Appearance: String {
            case light
            case dark
            case automatic
            case storefront
        }

        var appearance: Appearance?
        var title: String?
        var allowedOrigins: [String]?

        var isEmpty: Bool {
            self == CheckoutSettings()
        }
    }

    static let host = "e2e"

    private static let schemeSeparator = "://"
    private static let parseOriginScheme = "https://"

    private static let resetParameters: Set<String> = []
    private static let cartParameters: Set<String> = ["variantId", "productIndex", "quantity", "buyerIdentityMode"]
    private static let signInParameters: Set<String> = ["email"]
    private static let standInParameters: Set<String> = [
        "scenario", "port", "cart", "preloadStatus", "status", "badUrl"
    ]
    /// Only standIn applies settings, so preloadStandIn refuses them rather than ignore them.
    private static let settingsParameters: Set<String> = ["appearance", "title", "allowedOrigins"]
    private static let preloadingParameters: Set<String> = ["enabled"]

    static func parse(_ url: String) throws -> E2EControlLink? {
        guard let separator = url.range(of: schemeSeparator) else {
            return nil
        }

        let authorityAndPath = String(url[separator.upperBound...])

        guard let components = URLComponents(string: parseOriginScheme + authorityAndPath),
              components.host == host
        else {
            return nil
        }

        let parameters = Parameters(percentEncoded: components.percentEncodedQueryItems)

        switch components.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")) {
        case "reset":
            try rejectUnknownParameters("reset", parameters, resetParameters)
            return .reset
        case "cart":
            try rejectUnknownParameters("cart", parameters, cartParameters)
            return try .cart(cartCommand(from: parameters))
        case "signIn":
            try rejectUnknownParameters("signIn", parameters, signInParameters)
            return try .signIn(email: signInEmail(from: parameters))
        case "standIn":
            try rejectUnknownParameters("standIn", parameters, standInParameters.union(settingsParameters))
            return try .standIn(standInCommand(from: parameters))
        case "preloadStandIn":
            try rejectUnknownParameters("preloadStandIn", parameters, standInParameters)
            return try .preloadStandIn(standInCommand(from: parameters))
        case "clearPreload":
            try rejectUnknownParameters("clearPreload", parameters, resetParameters)
            return .clearPreload
        case "preloading":
            try rejectUnknownParameters("preloading", parameters, preloadingParameters)
            return try .preloading(enabled: preloadingEnabled(from: parameters))
        default:
            throw E2EControlLinkError.unsupportedCommand
        }
    }

    private static func rejectUnknownParameters(
        _ command: String,
        _ parameters: Parameters,
        _ allowed: Set<String>
    ) throws {
        let unknown = parameters.names.filter { !allowed.contains($0) }.sorted()

        guard unknown.isEmpty else {
            throw E2EControlLinkError.unknownParameters(command: command, names: unknown)
        }
    }

    private static func cartCommand(from parameters: Parameters) throws -> CartCommand {
        guard !parameters.isEmpty else {
            throw E2EControlLinkError.missingProductSelector
        }

        let quantity = try quantity(from: parameters)
        let buyerIdentityMode = try buyerIdentityMode(from: parameters)

        if parameters.contains("variantId"), parameters.contains("productIndex") {
            throw E2EControlLinkError.ambiguousProductSelector
        }

        if let variantId = parameters.value("variantId") {
            guard !variantId.isEmpty else {
                throw E2EControlLinkError.blankVariantId
            }
            return CartCommand(variantId: variantId, quantity: quantity, buyerIdentityMode: buyerIdentityMode)
        }

        guard let productIndexParameter = parameters.value("productIndex") else {
            throw E2EControlLinkError.missingProductSelector
        }

        guard let productIndex = nonNegativeInteger(from: productIndexParameter) else {
            throw E2EControlLinkError.invalidProductIndex
        }

        return CartCommand(productIndex: productIndex, quantity: quantity, buyerIdentityMode: buyerIdentityMode)
    }

    private static func quantity(from parameters: Parameters) throws -> Int {
        guard let parameter = parameters.value("quantity") else {
            return 1
        }

        guard let quantity = nonNegativeInteger(from: parameter), quantity >= 1 else {
            throw E2EControlLinkError.invalidQuantity
        }

        return quantity
    }

    private static func nonNegativeInteger(from value: String) -> Int? {
        guard !value.isEmpty, value.allSatisfy({ $0.isASCII && $0.isNumber }) else {
            return nil
        }

        guard let parsed = Int(value), parsed <= Int(Int32.max) else {
            return nil
        }

        return parsed
    }

    private static func buyerIdentityMode(from parameters: Parameters) throws -> BuyerIdentityMode? {
        guard let parameter = parameters.value("buyerIdentityMode") else {
            return nil
        }

        guard let buyerIdentityMode = BuyerIdentityMode(rawValue: parameter) else {
            throw E2EControlLinkError.invalidBuyerIdentityMode
        }

        return buyerIdentityMode
    }

    private static func signInEmail(from parameters: Parameters) throws -> String? {
        guard let email = parameters.value("email") else {
            return nil
        }

        guard !email.isEmpty else {
            throw E2EControlLinkError.blankEmail
        }

        return email
    }

    private static func standInCommand(from parameters: Parameters) throws -> StandInCommand {
        var command = StandInCommand()

        // The scenario and cart go into the stand-in URL unencoded, so they keep to URL-safe names.
        let isURLSafe = { (character: Character) in
            character.isASCII && (character.isLetter || character.isNumber || "-_".contains(character))
        }

        if let scenario = parameters.value("scenario") {
            guard !scenario.isEmpty, scenario.allSatisfy({ isURLSafe($0) || $0 == "," }) else {
                throw E2EControlLinkError.invalidScenario
            }
            command.scenario = scenario
        }

        if let cart = parameters.value("cart") {
            guard !cart.isEmpty, cart.allSatisfy(isURLSafe) else {
                throw E2EControlLinkError.invalidCart
            }
            command.cart = cart
        }

        if let parameter = parameters.value("preloadStatus") {
            guard let status = nonNegativeInteger(from: parameter), (400 ... 599).contains(status) else {
                throw E2EControlLinkError.invalidPreloadStatus
            }
            command.preloadStatus = status
        }

        if let parameter = parameters.value("port") {
            guard let port = nonNegativeInteger(from: parameter), (1024 ... 65535).contains(port) else {
                throw E2EControlLinkError.invalidPort
            }
            command.port = port
        }

        if let parameter = parameters.value("status") {
            guard let status = nonNegativeInteger(from: parameter), (400 ... 599).contains(status) else {
                throw E2EControlLinkError.invalidStatus
            }
            command.status = status
        }

        if let parameter = parameters.value("badUrl") {
            guard let badURL = StandInCommand.BadURL(rawValue: parameter) else {
                throw E2EControlLinkError.invalidBadURL
            }
            command.badURL = badURL
        }

        command.settings = try checkoutSettings(from: parameters)

        return command
    }

    private static func checkoutSettings(from parameters: Parameters) throws -> CheckoutSettings {
        var settings = CheckoutSettings()

        if let parameter = parameters.value("appearance") {
            guard let appearance = CheckoutSettings.Appearance(rawValue: parameter) else {
                throw E2EControlLinkError.invalidAppearance
            }
            settings.appearance = appearance
        }

        if let title = parameters.value("title") {
            guard !title.isEmpty else {
                throw E2EControlLinkError.blankTitle
            }
            settings.title = title
        }

        if let parameter = parameters.value("allowedOrigins") {
            let origins = parameter
                .split(separator: ",", omittingEmptySubsequences: false)
                .map { $0.trimmingCharacters(in: .whitespaces) }
            guard !origins.contains(where: \.isEmpty) else {
                throw E2EControlLinkError.invalidAllowedOrigins
            }
            settings.allowedOrigins = origins
        }

        return settings
    }

    private static func preloadingEnabled(from parameters: Parameters) throws -> Bool {
        switch parameters.value("enabled") {
        case "true":
            return true
        case "false":
            return false
        default:
            throw E2EControlLinkError.invalidPreloadingEnabled
        }
    }

    private struct Parameters {
        private let values: [String: String]

        init(percentEncoded queryItems: [URLQueryItem]?) {
            values = (queryItems ?? []).reduce(into: [:]) { result, item in
                let value = Self.decode(item.value ?? "")

                result[Self.decode(item.name)] = value.trimmingCharacters(in: .whitespacesAndNewlines)
            }
        }

        private static func decode(_ value: String) -> String {
            let spaced = value.replacingOccurrences(of: "+", with: " ")

            return spaced.removingPercentEncoding ?? spaced
        }

        var isEmpty: Bool {
            values.isEmpty
        }

        var names: [String] {
            Array(values.keys)
        }

        func contains(_ name: String) -> Bool {
            values[name] != nil
        }

        func value(_ name: String) -> String? {
            values[name]
        }
    }
}
