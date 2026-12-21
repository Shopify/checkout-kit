package com.shopify.checkoutkit.internal.web
import android.net.Uri
import androidx.core.net.toUri
import com.shopify.checkoutkit.checkout.CheckoutAppearance
import com.shopify.checkoutkit.checkout.Configuration
import com.shopify.checkoutkit.checkout.ShopifyCheckout
import com.shopify.checkoutkit.checkout.effectiveColorScheme
import com.shopify.checkoutkit.internal.protocol.CheckoutProtocol
import com.shopify.ucp.embedded.checkout.EmbeddedCheckoutProtocol

internal object CheckoutUrlDecorator {
    fun decorate(
        checkoutUrl: String,
        configuration: Configuration = ShopifyCheckout.getConfiguration(),
    ): String {
        val decorated = EmbeddedCheckoutProtocol.url(
            checkoutUrl,
            options = EmbeddedCheckoutProtocol.Options {
                delegations = CheckoutProtocol.defaultDelegations
                colorScheme = configuration.appearance.effectiveColorScheme.id
            },
        )

        val uri = decorated.toUri()
        if (uri.isOpaque) return decorated

        return uri
            .replacingQueryParameter(CK_BRANDING_PARAM, configuration.appearance.brandingId)
            .toString()
    }

    /**
     * Returns [checkoutUrl] without the query parameters that [decorate] adds. Their values depend on
     * the configuration at the time of decoration, so two decorations of one checkout URL can differ.
     */
    fun undecorated(checkoutUrl: String): String {
        val uri = checkoutUrl.toUri()
        if (uri.isOpaque) return checkoutUrl

        return uri.withoutQueryParameters(DECORATION_PARAMS).toString()
    }

    private const val CK_BRANDING_PARAM = "ck_branding"

    /** [CK_BRANDING_PARAM], and the parameters that [EmbeddedCheckoutProtocol.url] replaces. */
    private val DECORATION_PARAMS = setOf(CK_BRANDING_PARAM, "ec_version", "ec_delegate", "ec_auth", "ec_color_scheme")
}

private val CheckoutAppearance.brandingId: String
    get() = when (this) {
        is CheckoutAppearance.App -> "app"
        is CheckoutAppearance.Storefront -> "shop"
    }

private fun Uri.replacingQueryParameter(name: String, value: String): Uri =
    withoutQueryParameters(setOf(name)).buildUpon().appendQueryParameter(name, value).build()

private fun Uri.withoutQueryParameters(names: Set<String>): Uri {
    val builder = buildUpon().clearQuery()
    queryParameterNames
        .filterNot { it in names }
        .forEach { existingName ->
            getQueryParameters(existingName).forEach { existingValue ->
                builder.appendQueryParameter(existingName, existingValue)
            }
        }
    return builder.build()
}
