package com.shopify.checkoutkit.androiddemo.e2e

import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.Test

class E2EControlLinkTest {
    private val rejectedNumbers =
        listOf("", "1.5", "abc", "1e3", "0x10", "0b11", "0o17", "2147483648", "99999999999999999999")

    @Test
    fun `returns null when the link is not a control link`() {
        assertThat(E2EControlLink.parse("https://example.com/cart")).isNull()
        assertThat(E2EControlLink.parse("com.shopify.checkoutkit.androiddemo://products/1")).isNull()
        assertThat(E2EControlLink.parse("not a url")).isNull()
    }

    @Test
    fun `parses every app scheme`() {
        val expected = E2EControlLink.Cart(productIndex = 0)
        val schemes = listOf(
            "com.shopify.checkoutkit.androiddemo",
            "com.shopify.checkoutkit.swiftdemo",
            "com.shopify.checkoutkit.reactnativedemo",
        )

        schemes.forEach { scheme ->
            assertThat(E2EControlLink.parse("$scheme://e2e/cart?productIndex=0")).isEqualTo(expected)
        }
    }

    @Test
    fun `parses a scheme the matrix does not declare`() {
        assertThat(E2EControlLink.parse("com.example.anything://e2e/cart?productIndex=0"))
            .isEqualTo(E2EControlLink.Cart(productIndex = 0))
    }

    @Test
    fun `parses the reset command`() {
        assertThat(parse("/reset")).isEqualTo(E2EControlLink.Reset)
    }

    @Test
    fun `rejects unknown parameters`() {
        assertRejects("/reset?productIndex=0", "Unknown reset parameters: productIndex")
        assertRejects("/cart?productIndex=0&quantitiy=5", "Unknown cart parameters: quantitiy")
        assertRejects("/cart?productIndx=0", "Unknown cart parameters: productIndx")
        assertRejects("/cart?productIndex=0&foo=1&bar=2", "Unknown cart parameters: bar, foo")
        assertRejects("/signIn?emial=shopper@example.com", "Unknown signIn parameters: emial")
    }

    @Test
    fun `rejects unknown commands`() {
        assertRejects("", "Unsupported e2e command")
        assertRejects("/", "Unsupported e2e command")
        assertRejects("/teleport?productIndex=0", "Unsupported e2e command")
        assertRejects("/cart/extra?productIndex=0", "Unsupported e2e command")
    }

    @Test
    fun `rejects cart commands without a product selector`() {
        assertRejects("/cart", "Missing variantId or productIndex")
        assertRejects("/cart?", "Missing variantId or productIndex")
        assertRejects("/cart?quantity=2", "Missing variantId or productIndex")
    }

    @Test
    fun `rejects cart commands with both product selectors`() {
        assertRejects(
            "/cart?variantId=gid://shopify/ProductVariant/1&productIndex=0",
            "Use variantId or productIndex, not both",
        )
    }

    @Test
    fun `rejects a blank variant id`() {
        assertRejects("/cart?variantId=", "variantId must not be blank")
        assertRejects("/cart?variantId=%20", "variantId must not be blank")
        assertRejects("/cart?variantId=%0A", "variantId must not be blank")
    }

    @Test
    fun `rejects invalid quantities`() {
        (rejectedNumbers + listOf("0", "-1")).forEach { quantity ->
            assertRejects("/cart?productIndex=0&quantity=$quantity", "quantity must be a positive integer")
        }
    }

    @Test
    fun `rejects invalid product indexes`() {
        (rejectedNumbers + "-1").forEach { productIndex ->
            assertRejects("/cart?productIndex=$productIndex", "productIndex must be a non-negative integer")
        }
    }

    @Test
    fun `rejects invalid buyer identity modes`() {
        listOf("", "member").forEach { buyerIdentityMode ->
            assertRejects(
                "/cart?productIndex=0&buyerIdentityMode=$buyerIdentityMode",
                "buyerIdentityMode must be guest, hardcoded, or customerAccount",
            )
        }
    }

    @Test
    fun `parses a cart command with a variant id`() {
        val link = parse("/cart?variantId=gid://shopify/ProductVariant/1&quantity=2&buyerIdentityMode=guest")

        assertThat(link).isEqualTo(
            E2EControlLink.Cart(
                variantId = "gid://shopify/ProductVariant/1",
                quantity = 2,
                buyerIdentityMode = E2EBuyerIdentityMode.GUEST,
            ),
        )
    }

    @Test
    fun `parses a cart command with a product index and the default quantity`() {
        val link = parse("/cart?productIndex=3&buyerIdentityMode=hardcoded")

        assertThat(link).isEqualTo(
            E2EControlLink.Cart(productIndex = 3, quantity = 1, buyerIdentityMode = E2EBuyerIdentityMode.HARDCODED),
        )
    }

    @Test
    fun `parses a cart command with a trailing slash`() {
        assertThat(parse("/cart/?productIndex=3")).isEqualTo(E2EControlLink.Cart(productIndex = 3))
    }

    @Test
    fun `parses a sign in command without an email`() {
        assertThat(parse("/signIn")).isEqualTo(E2EControlLink.SignIn())
    }

    @Test
    fun `parses a sign in command with an email`() {
        assertThat(parse("/signIn?email=shopper%2Be2e@example.com"))
            .isEqualTo(E2EControlLink.SignIn(email = "shopper+e2e@example.com"))
    }

    @Test
    fun `decodes a literal plus in a query value as a space`() {
        assertThat(parse("/signIn?email=shopper+e2e@example.com"))
            .isEqualTo(E2EControlLink.SignIn(email = "shopper e2e@example.com"))
    }

    @Test
    fun `rejects a blank sign in email`() {
        assertRejects("/signIn?email=", "email must not be blank")
        assertRejects("/signIn?email=%20", "email must not be blank")
        assertRejects("/signIn?email=%0A", "email must not be blank")
    }

    @Test
    fun `parses a stand-in command with its defaults`() {
        val link = parse("/standIn")

        assertThat(link).isEqualTo(E2EControlLink.StandIn(scenario = "ready", port = 8456))
        assertThat((link as E2EControlLink.StandIn).url).isEqualTo("https://localhost:8456/checkout?scenario=ready")
    }

    @Test
    fun `parses a stand-in command into a loopback url`() {
        val link = parse("/standIn?scenario=start,complete&port=9001") as E2EControlLink.StandIn

        assertThat(link.url).isEqualTo("https://localhost:9001/checkout?scenario=start,complete")
    }

    @Test
    fun `parses the stand-in failures`() {
        val urls = mapOf(
            "/standIn?status=500" to "https://localhost:8456/checkout?scenario=ready&status=500",
            "/standIn?badUrl=insecure&port=9001" to "http://localhost:9001/checkout?scenario=ready",
            "/standIn?badUrl=malformed" to "https:checkout",
            "/standIn?badUrl=empty" to "",
        )

        urls.forEach { (path, url) ->
            assertThat((parse(path) as E2EControlLink.StandIn).url).describedAs(path).isEqualTo(url)
        }
    }

    @Test
    fun `rejects invalid stand-in parameters`() {
        assertRejects("/standIn?host=example.com", "Unknown standIn parameters: host")
        val scenarioMessage = "scenario must be comma separated letters, digits, - or _"
        assertRejects("/standIn?scenario=", scenarioMessage)
        assertRejects("/standIn?scenario=start%26host%3Dexample.com", scenarioMessage)
        assertRejects("/standIn?scenario=%2F%2Fexample.com", scenarioMessage)
        for (port in listOf("", "80", "1023", "65536", "-1", "8456x")) {
            assertRejects("/standIn?port=$port", "port must be an integer from 1024 to 65535")
        }
        for (status in listOf("", "200", "399", "600", "500x")) {
            assertRejects("/standIn?status=$status", "status must be an integer from 400 to 599")
        }
        for (badUrl in listOf("", "https://example.com")) {
            assertRejects("/standIn?badUrl=$badUrl", "badUrl must be insecure, malformed or empty")
        }
    }

    @Test
    fun `parses a stand-in cart and preload status into the url`() {
        val link = parse("/standIn?cart=second&preloadStatus=404") as E2EControlLink.StandIn

        assertThat(link.url).isEqualTo("https://localhost:8456/checkout?scenario=ready&cart=second&preloadStatus=404")
    }

    @Test
    fun `parses the preload commands`() {
        assertThat(parse("/preloadStandIn?scenario=ready&cart=first"))
            .isEqualTo(E2EControlLink.PreloadStandIn(E2EControlLink.StandIn(scenario = "ready", cart = "first")))
        assertThat(parse("/clearPreload")).isEqualTo(E2EControlLink.ClearPreload)
        assertThat(parse("/preloading?enabled=false")).isEqualTo(E2EControlLink.Preloading(enabled = false))
        assertThat(parse("/preloading?enabled=true")).isEqualTo(E2EControlLink.Preloading(enabled = true))
    }

    @Test
    fun `rejects invalid preload parameters`() {
        assertRejects("/preloadStandIn?host=example.com", "Unknown preloadStandIn parameters: host")
        assertRejects("/preloadStandIn?title=Sheet", "Unknown preloadStandIn parameters: title")
        assertRejects("/clearPreload?cart=first", "Unknown clearPreload parameters: cart")
        val cartMessage = "cart must be letters, digits, - or _"
        assertRejects("/preloadStandIn?cart=", cartMessage)
        assertRejects("/standIn?cart=a%26host%3Dexample.com", cartMessage)
        assertRejects("/standIn?cart=a,b", cartMessage)
        for (status in listOf("", "200", "399", "600", "404x")) {
            assertRejects("/preloadStandIn?preloadStatus=$status", "preloadStatus must be an integer from 400 to 599")
        }
        for (enabled in listOf("", "yes", "1")) {
            assertRejects("/preloading?enabled=$enabled", "enabled must be true or false")
        }
        assertRejects("/preloading", "enabled must be true or false")
    }

    @Test
    fun `parses the close command`() {
        assertThat(parse("/close")).isEqualTo(E2EControlLink.Close)
    }

    @Test
    fun `rejects close parameters`() {
        assertRejects("/close?scenario=ready", "Unknown close parameters: scenario")
    }

    @Test
    fun `parses stand-in checkout settings`() {
        val link = parse(
            "/standIn?appearance=dark&title=Stand-in%20sheet%20title" +
                "&allowedOrigins=https%3A%2F%2F127.0.0.1%3A8456,%20https://*.example.test",
        )

        assertThat(link).isEqualTo(
            E2EControlLink.StandIn(
                settings = E2ECheckoutSettings(
                    appearance = E2EAppearance.DARK,
                    title = "Stand-in sheet title",
                    allowedOrigins = setOf("https://127.0.0.1:8456", "https://*.example.test"),
                ),
            ),
        )
    }

    @Test
    fun `parses every appearance`() {
        listOf("light", "dark", "automatic", "storefront").forEach { appearance ->
            val link = parse("/standIn?appearance=$appearance") as E2EControlLink.StandIn

            assertThat(link.settings.appearance?.parameterValue).isEqualTo(appearance)
        }
    }

    @Test
    fun `stand-in settings leave the checkout url alone`() {
        val link = parse("/standIn?scenario=start&title=Sheet") as E2EControlLink.StandIn

        assertThat(link.settings).isEqualTo(E2ECheckoutSettings(title = "Sheet"))
        assertThat(link.url).isEqualTo("https://localhost:8456/checkout?scenario=start")
    }

    @Test
    fun `rejects invalid stand-in settings`() {
        val appearanceMessage = "appearance must be light, dark, automatic, or storefront"
        assertRejects("/standIn?appearance=sepia", appearanceMessage)
        assertRejects("/standIn?appearance=", appearanceMessage)
        assertRejects("/standIn?title=", "title must not be blank")
        assertRejects("/standIn?title=%20", "title must not be blank")
        assertRejects("/standIn?allowedOrigins=", "allowedOrigins must be comma separated origins")
        assertRejects("/standIn?allowedOrigins=https://example.test,", "allowedOrigins must be comma separated origins")
    }

    private fun parse(path: String) = E2EControlLink.parse("com.shopify.checkoutkit.androiddemo://e2e$path")

    private fun assertRejects(path: String, message: String) {
        assertThatThrownBy { parse(path) }
            .describedAs(path)
            .isInstanceOf(IllegalArgumentException::class.java)
            .hasMessage(message)
    }
}
