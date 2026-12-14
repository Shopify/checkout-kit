package com.shopify.checkoutkit.androiddemo.e2e

import java.net.URI
import java.net.URISyntaxException
import java.net.URLDecoder

enum class E2EBuyerIdentityMode(val parameterValue: String) {
    GUEST("guest"),
    HARDCODED("hardcoded"),
    CUSTOMER_ACCOUNT("customerAccount"),
    ;

    companion object {
        fun from(parameterValue: String) = entries.firstOrNull { it.parameterValue == parameterValue }
    }
}

/** The kit's appearances, as the control link names them. */
enum class E2EAppearance(val parameterValue: String) {
    LIGHT("light"),
    DARK("dark"),
    AUTOMATIC("automatic"),
    STOREFRONT("storefront"),
    ;

    companion object {
        fun from(parameterValue: String) = entries.firstOrNull { it.parameterValue == parameterValue }
    }
}

/**
 * Checkout Kit settings that a stand-in command applies before it presents checkout. A setting that
 * the link leaves out keeps the app's own value.
 */
data class E2ECheckoutSettings(
    val appearance: E2EAppearance? = null,
    val title: String? = null,
    val allowedOrigins: Set<String>? = null,
) {
    fun isEmpty() = this == E2ECheckoutSettings()
}

sealed interface E2EControlLink {
    data object Reset : E2EControlLink

    data class Cart(
        val variantId: String? = null,
        val productIndex: Int? = null,
        val quantity: Int = 1,
        val buyerIdentityMode: E2EBuyerIdentityMode? = null,
    ) : E2EControlLink

    data class SignIn(val email: String? = null) : E2EControlLink

    /**
     * Presents the stand-in checkout that the E2E runner serves on this machine.
     *
     * [cart] stands for the cart the checkout belongs to: a different value is a different checkout
     * URL, as a changed cart is. [preloadStatus] is the HTTP status the stand-in answers a preload
     * request for this URL with. [status] is the HTTP status the stand-in answers the checkout page
     * request with, and [badUrl] a checkout URL that the kit must refuse.
     */
    data class StandIn(
        val scenario: String = "ready",
        val port: Int = DEFAULT_PORT,
        val cart: String? = null,
        val preloadStatus: Int? = null,
        val status: Int? = null,
        val badUrl: BadUrl? = null,
        val settings: E2ECheckoutSettings = E2ECheckoutSettings(),
    ) : E2EControlLink {
        enum class BadUrl(val parameterValue: String) {
            INSECURE("insecure"),
            MALFORMED("malformed"),
            EMPTY("empty"),
            ;

            companion object {
                fun from(parameterValue: String) = entries.firstOrNull { it.parameterValue == parameterValue }
            }
        }

        // Always loopback: the runner forwards the port to the device, and the link must not be
        // able to point checkout anywhere else.
        val url: String
            get() {
                val query = buildString {
                    append("scenario=$scenario")
                    cart?.let { append("&cart=$it") }
                    preloadStatus?.let { append("&preloadStatus=$it") }
                    status?.let { append("&status=$it") }
                }
                return when (badUrl) {
                    null -> "https://localhost:$port/checkout?$query"
                    BadUrl.INSECURE -> "http://localhost:$port/checkout?$query"
                    // No host.
                    BadUrl.MALFORMED -> "https:checkout"
                    BadUrl.EMPTY -> ""
                }
            }

        companion object {
            const val DEFAULT_PORT = 8456
        }
    }

    /** Preloads the stand-in checkout that [standIn] presents. */
    data class PreloadStandIn(val standIn: StandIn) : E2EControlLink

    data object ClearPreload : E2EControlLink

    /** Turns the sample's preloading setting on or off. */
    data class Preloading(val enabled: Boolean) : E2EControlLink

    /** Closes the presented checkout from app code, through the handle the kit returned. */
    data object Close : E2EControlLink

    companion object {
        const val HOST = "e2e"

        private const val SCHEME_SEPARATOR = "://"
        private const val PARSE_ORIGIN_SCHEME = "https://"

        private val RESET_PARAMETERS = emptySet<String>()
        private val CART_PARAMETERS = setOf("variantId", "productIndex", "quantity", "buyerIdentityMode")
        private val SIGN_IN_PARAMETERS = setOf("email")
        private val STAND_IN_PARAMETERS = setOf("scenario", "port", "cart", "preloadStatus", "status", "badUrl")

        // Only standIn applies settings, so preloadStandIn refuses them rather than ignore them.
        private val SETTINGS_PARAMETERS = setOf("appearance", "title", "allowedOrigins")
        private val PRELOADING_PARAMETERS = setOf("enabled")
        private val CLOSE_PARAMETERS = emptySet<String>()

        // The scenario and cart go into the stand-in URL unencoded, so they keep to URL-safe names.
        private val SCENARIO = Regex("[A-Za-z0-9,_-]+")
        private val CART = Regex("[A-Za-z0-9_-]+")
        private val PORTS = 1024..65535
        private val ERROR_STATUSES = 400..599

        // Malformed external control links are intentionally treated as non-control links.
        @Suppress("SwallowedException")
        fun parse(url: String): E2EControlLink? {
            val separatorIndex = url.indexOf(SCHEME_SEPARATOR)

            if (separatorIndex < 0) {
                return null
            }

            val authorityAndPath = url.substring(separatorIndex + SCHEME_SEPARATOR.length)
            val uri = try {
                URI(PARSE_ORIGIN_SCHEME + authorityAndPath)
            } catch (error: URISyntaxException) {
                return null
            }

            if (uri.host != HOST) {
                return null
            }

            val parameters = parameters(uri.rawQuery)

            return when (uri.path.orEmpty().trim('/')) {
                "reset" -> {
                    rejectUnknownParameters("reset", parameters, RESET_PARAMETERS)

                    Reset
                }

                "cart" -> {
                    rejectUnknownParameters("cart", parameters, CART_PARAMETERS)

                    cart(parameters)
                }

                "signIn" -> {
                    rejectUnknownParameters("signIn", parameters, SIGN_IN_PARAMETERS)

                    SignIn(email = signInEmail(parameters))
                }

                "standIn" -> {
                    rejectUnknownParameters("standIn", parameters, STAND_IN_PARAMETERS + SETTINGS_PARAMETERS)

                    standIn(parameters)
                }

                "preloadStandIn" -> {
                    rejectUnknownParameters("preloadStandIn", parameters, STAND_IN_PARAMETERS)

                    PreloadStandIn(standIn(parameters))
                }

                "clearPreload" -> {
                    rejectUnknownParameters("clearPreload", parameters, RESET_PARAMETERS)

                    ClearPreload
                }

                "preloading" -> {
                    rejectUnknownParameters("preloading", parameters, PRELOADING_PARAMETERS)

                    Preloading(preloadingEnabled(parameters))
                }

                "close" -> {
                    rejectUnknownParameters("close", parameters, CLOSE_PARAMETERS)

                    Close
                }

                else -> throw IllegalArgumentException("Unsupported e2e command")
            }
        }

        private fun rejectUnknownParameters(
            command: String,
            parameters: Map<String, String>,
            allowed: Set<String>,
        ) {
            val unknown = parameters.keys.filterNot { allowed.contains(it) }.sorted()

            require(unknown.isEmpty()) { "Unknown $command parameters: ${unknown.joinToString(", ")}" }
        }

        private fun cart(parameters: Map<String, String>): Cart {
            require(parameters.isNotEmpty()) { "Missing variantId or productIndex" }

            val quantity = quantity(parameters)
            val buyerIdentityMode = buyerIdentityMode(parameters)
            val variantId = parameters["variantId"]
            val productIndexParameter = parameters["productIndex"]

            require(variantId == null || productIndexParameter == null) {
                "Use variantId or productIndex, not both"
            }

            if (variantId != null) {
                require(variantId.isNotEmpty()) { "variantId must not be blank" }

                return Cart(variantId = variantId, quantity = quantity, buyerIdentityMode = buyerIdentityMode)
            }

            requireNotNull(productIndexParameter) { "Missing variantId or productIndex" }

            val productIndex = productIndexParameter.toIntOrNull()

            require(productIndex != null && productIndex >= 0) { "productIndex must be a non-negative integer" }

            return Cart(productIndex = productIndex, quantity = quantity, buyerIdentityMode = buyerIdentityMode)
        }

        private fun quantity(parameters: Map<String, String>): Int {
            val parameter = parameters["quantity"] ?: return 1
            val quantity = parameter.toIntOrNull()

            require(quantity != null && quantity >= 1) { "quantity must be a positive integer" }

            return quantity
        }

        private fun buyerIdentityMode(parameters: Map<String, String>): E2EBuyerIdentityMode? {
            val parameter = parameters["buyerIdentityMode"] ?: return null

            return requireNotNull(E2EBuyerIdentityMode.from(parameter)) {
                "buyerIdentityMode must be guest, hardcoded, or customerAccount"
            }
        }

        private fun signInEmail(parameters: Map<String, String>): String? {
            val email = parameters["email"] ?: return null

            require(email.isNotEmpty()) { "email must not be blank" }

            return email
        }

        private fun standIn(parameters: Map<String, String>): StandIn {
            val scenario = parameters["scenario"] ?: StandIn().scenario
            val port = parameters["port"]?.let { it.toIntOrNull() ?: -1 } ?: StandIn.DEFAULT_PORT
            val status = parameters["status"]?.let { it.toIntOrNull() ?: -1 }
            val badUrl = parameters["badUrl"]?.let { StandIn.BadUrl.from(it) }

            require(SCENARIO.matches(scenario)) { "scenario must be comma separated letters, digits, - or _" }
            require(port in PORTS) { "port must be an integer from 1024 to 65535" }
            require(status == null || status in ERROR_STATUSES) { "status must be an integer from 400 to 599" }
            require(badUrl != null || "badUrl" !in parameters) { "badUrl must be insecure, malformed or empty" }

            val cart = parameters["cart"]
            require(cart == null || CART.matches(cart)) { "cart must be letters, digits, - or _" }

            val preloadStatus = parameters["preloadStatus"]?.let { it.toIntOrNull() ?: -1 }
            require(preloadStatus == null || preloadStatus in ERROR_STATUSES) {
                "preloadStatus must be an integer from 400 to 599"
            }

            return StandIn(
                scenario = scenario,
                port = port,
                cart = cart,
                preloadStatus = preloadStatus,
                status = status,
                badUrl = badUrl,
                settings = checkoutSettings(parameters),
            )
        }

        private fun checkoutSettings(parameters: Map<String, String>): E2ECheckoutSettings {
            val appearance = parameters["appearance"]?.let {
                requireNotNull(E2EAppearance.from(it)) { "appearance must be light, dark, automatic, or storefront" }
            }
            val title = parameters["title"]?.also { require(it.isNotEmpty()) { "title must not be blank" } }
            val allowedOrigins = parameters["allowedOrigins"]?.let { parameter ->
                val origins = parameter.split(",").map { it.trim() }

                require(origins.none { it.isEmpty() }) { "allowedOrigins must be comma separated origins" }

                origins.toSet()
            }

            return E2ECheckoutSettings(appearance = appearance, title = title, allowedOrigins = allowedOrigins)
        }

        private fun preloadingEnabled(parameters: Map<String, String>): Boolean = when (parameters["enabled"]) {
            "true" -> true
            "false" -> false
            else -> throw IllegalArgumentException("enabled must be true or false")
        }

        private fun parameters(rawQuery: String?): Map<String, String> {
            if (rawQuery.isNullOrEmpty()) {
                return emptyMap()
            }

            return rawQuery
                .split("&")
                .filter { it.isNotEmpty() }
                .associate { pair ->
                    val separatorIndex = pair.indexOf('=')

                    if (separatorIndex < 0) {
                        decode(pair) to ""
                    } else {
                        decode(pair.substring(0, separatorIndex)) to decode(pair.substring(separatorIndex + 1))
                    }
                }
        }

        private fun decode(value: String) = URLDecoder.decode(value, "UTF-8").trim()
    }
}
