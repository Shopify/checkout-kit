package com.shopify.checkoutkit.checkout
import androidx.core.net.toUri
import com.shopify.checkoutkit.internal.protocol.CheckoutProtocol
import com.shopify.checkoutkit.internal.web.CheckoutUrlDecorator
import org.assertj.core.api.Assertions.assertThat
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.Random

@RunWith(RobolectricTestRunner::class)
class CheckoutUrlDecoratorTest {

    private lateinit var initialConfiguration: Configuration

    @Before
    fun setUp() {
        initialConfiguration = ShopifyCheckout.getConfiguration()
        ShopifyCheckout.configure {
            it.appearance = CheckoutAppearance.App()
        }
    }

    @After
    fun tearDown() {
        ShopifyCheckout.configure {
            it.appearance = initialConfiguration.appearance
            it.preloading = initialConfiguration.preloading
            it.platform = initialConfiguration.platform
            it.logLevel = initialConfiguration.logLevel
        }
    }

    @Test
    fun `decorate adds ec_version and ec_delegate`() {
        val result = CheckoutUrlDecorator.decorate(BASE_URL).toUri()
        assertThat(result.getQueryParameter("ec_version")).isEqualTo(CheckoutProtocol.SPEC_VERSION)
        assertThat(result.getQueryParameter("ec_delegate")).isEqualTo("window.open")
        assertThat(result.getQueryParameter("ec_color_scheme")).isEqualTo("automatic")
        assertThat(result.getQueryParameter("ck_branding")).isEqualTo("app")
    }

    @Test
    fun `decorate is idempotent on re-call`() {
        val once = CheckoutUrlDecorator.decorate(BASE_URL)
        val twice = CheckoutUrlDecorator.decorate(once).toUri()
        assertThat(twice.getQueryParameters("ec_version")).hasSize(1)
        assertThat(twice.getQueryParameters("ec_delegate")).hasSize(1)
        assertThat(twice.getQueryParameters("ec_color_scheme")).hasSize(1)
        assertThat(twice.getQueryParameters("ck_branding")).hasSize(1)
    }

    @Test
    fun `decorate preserves existing query parameters`() {
        val url = "$BASE_URL?key=cart_token&utm_source=email"
        val result = CheckoutUrlDecorator.decorate(url).toUri()
        assertThat(result.getQueryParameter("key")).isEqualTo("cart_token")
        assertThat(result.getQueryParameter("utm_source")).isEqualTo("email")
        assertThat(result.getQueryParameter("ec_version")).isEqualTo(CheckoutProtocol.SPEC_VERSION)
    }

    @Test
    fun `decorate replaces caller-supplied supported ECP params and strips unsupported ECP params`() {
        val url = "$BASE_URL?ec_version=caller-supplied&ec_delegate=custom&ec_auth=token&ec_color_scheme=dark&ck_branding=app"
        val result = CheckoutUrlDecorator.decorate(url).toUri()
        assertThat(result.getQueryParameters("ec_version")).containsExactly(CheckoutProtocol.SPEC_VERSION)
        assertThat(result.getQueryParameters("ec_delegate")).containsExactly("window.open")
        assertThat(result.getQueryParameters("ec_auth")).isEmpty()
        assertThat(result.getQueryParameters("ec_color_scheme")).containsExactly("automatic")
        assertThat(result.getQueryParameters("ck_branding")).containsExactly("app")
    }

    @Test
    fun `decorate derives app branding for app appearances`() {
        assertAppearanceDecoratesWith(CheckoutAppearance.App(ColorScheme.Light()), "light", "app")
        assertAppearanceDecoratesWith(CheckoutAppearance.App(ColorScheme.Dark()), "dark", "app")
        assertAppearanceDecoratesWith(CheckoutAppearance.App(ColorScheme.Automatic()), "automatic", "app")
    }

    @Test
    fun `decorate derives shop branding for storefront appearance`() {
        val customized = CheckoutAppearance.Storefront().customize {
            headerBackgroundColor = Color.SRGB(0xFF008060.toInt())
        }

        assertAppearanceDecoratesWith(CheckoutAppearance.Storefront(), "light", "shop")
        assertAppearanceDecoratesWith(customized, "light", "shop")
    }

    @Test
    fun `undecorated removes what each appearance adds`() {
        val appearances = listOf(
            CheckoutAppearance.App(ColorScheme.Dark()),
            CheckoutAppearance.App(ColorScheme.Light()),
            CheckoutAppearance.Storefront(),
        )

        listOf(BASE_URL, "$BASE_URL?key=cart_token").forEach { url ->
            appearances.forEach { appearance ->
                ShopifyCheckout.configure { it.appearance = appearance }

                assertThat(CheckoutUrlDecorator.undecorated(CheckoutUrlDecorator.decorate(url))).isEqualTo(url)
            }
        }
    }

    @Test
    fun `decorate returns opaque URLs unchanged`() {
        val url = "mailto:buyer@example.com?subject=checkout"

        assertThat(CheckoutUrlDecorator.decorate(url)).isEqualTo(url)
    }

    @Test
    fun `arbitrary URLs round-trip idempotently preserving unrelated query items paths and fragments`() {
        val random = Random(PROPERTY_SEED)

        for (i in 0 until PROPERTY_ITERATIONS) {
            val (url, expectedUnrelated) = generateRandomUrl(random)
            // A failure names the seed, the iteration and the input, so it can be repeated.
            val case = "seed $PROPERTY_SEED, iteration $i, url $url"
            val originalUri = url.toUri()

            val once = CheckoutUrlDecorator.decorate(url)
            val twice = CheckoutUrlDecorator.decorate(once)

            assertThat(twice).describedAs("idempotence (%s)", case).isEqualTo(once)

            val onceUri = once.toUri()
            assertThat(onceUri.scheme?.lowercase()).describedAs("scheme (%s)", case)
                .isEqualTo(originalUri.scheme?.lowercase())
            assertThat(onceUri.host).describedAs("host (%s)", case).isEqualTo(originalUri.host)
            assertThat(onceUri.port).describedAs("port (%s)", case).isEqualTo(originalUri.port)
            // Compare encoded forms: decoding hides a change such as %2F becoming a path separator.
            assertThat(onceUri.encodedPath).describedAs("path (%s)", case).isEqualTo(originalUri.encodedPath)
            if (originalUri.encodedFragment.isNullOrEmpty()) {
                assertThat(onceUri.encodedFragment).describedAs("fragment (%s)", case).isNullOrEmpty()
            } else {
                assertThat(onceUri.encodedFragment).describedAs("fragment (%s)", case)
                    .isEqualTo(originalUri.encodedFragment)
            }

            assertThat(onceUri.getQueryParameters("ec_version")).describedAs("ec_version (%s)", case)
                .containsExactly(CheckoutProtocol.SPEC_VERSION)
            assertThat(onceUri.getQueryParameters("ec_delegate")).describedAs("ec_delegate (%s)", case)
                .containsExactly("window.open")
            assertThat(onceUri.getQueryParameters("ec_color_scheme")).describedAs("ec_color_scheme (%s)", case)
                .containsExactly("automatic")
            assertThat(onceUri.getQueryParameters("ck_branding")).describedAs("ck_branding (%s)", case)
                .containsExactly("app")
            assertThat(onceUri.getQueryParameters("ec_auth")).describedAs("ec_auth (%s)", case).isEmpty()

            for ((key, expectedValues) in expectedUnrelated) {
                assertThat(onceUri.getQueryParameters(key))
                    .describedAs("preserved query param %s (%s)", key, case)
                    .containsExactlyElementsOf(expectedValues)
            }

            ShopifyCheckout.configure { it.appearance = CheckoutAppearance.Storefront() }
            val storefrontUrl = CheckoutUrlDecorator.decorate(once)
            val storefrontUri = storefrontUrl.toUri()
            assertThat(storefrontUri.getQueryParameters("ck_branding")).describedAs("storefront ck_branding (%s)", case)
                .containsExactly("shop")
            assertThat(storefrontUri.getQueryParameters("ec_color_scheme"))
                .describedAs("storefront ec_color_scheme (%s)", case)
                .containsExactly("light")

            val directStorefront = CheckoutUrlDecorator.decorate(url)
            assertThat(storefrontUrl).describedAs("storefront redecoration (%s)", case).isEqualTo(directStorefront)

            ShopifyCheckout.configure { it.appearance = CheckoutAppearance.App() }
        }
    }

    private fun generateRandomUrl(random: Random): Pair<String, Map<String, List<String>>> {
        val schemes = listOf("https", "HTTPS")
        val hosts = listOf("shop.example.com", "sub.checkout.example:8443", "[2001:db8::1]:443")
        val paths = listOf("/cart/c/abc", "/cart/123:1", "/checkouts/c/a%2Fb", "/path%20test")
        val fragments = listOf("#payment", "#shipping%20address", "#", "")

        val scheme = schemes[random.nextInt(schemes.size)]
        val host = hosts[random.nextInt(hosts.size)]
        val path = paths[random.nextInt(paths.size)]
        val fragment = fragments[random.nextInt(fragments.size)]

        val paramCount = random.nextInt(5)
        val unrelatedParams = mutableMapOf<String, MutableList<String>>()
        val queryParts = mutableListOf<String>()

        repeat(paramCount) {
            val k = "unrelated_${random.nextInt(100)}"
            val n = random.nextInt(10_000)
            // Each pair is the text after the param's name and the value that getQueryParameters decodes.
            val forms = listOf(
                "=val_$n" to "val_$n",
                "=a%20b_$n" to "a b_$n",
                "=a%26b%3Dc" to "a&b=c",
                "=caf%C3%A9" to "caf\u00e9",
                "=" to "",
                "" to "",
            )
            val (suffix, value) = forms[random.nextInt(forms.size)]
            unrelatedParams.getOrPut(k) { mutableListOf() }.add(value)
            queryParts.add("$k$suffix")
        }

        if (random.nextBoolean()) {
            queryParts.add("ec_auth=token-${random.nextInt(100)}")
        }

        if (random.nextBoolean()) {
            queryParts.add("ec_version=stale-${random.nextInt(100)}")
            queryParts.add("ck_branding=shop")
            queryParts.add("ec_color_scheme=dark")
            queryParts.add("ec_delegate=custom")
        }

        val queryString = if (queryParts.isEmpty()) "" else "?" + queryParts.joinToString("&")
        val url = "$scheme://$host$path$queryString$fragment"
        return url to unrelatedParams
    }

    private fun assertAppearanceDecoratesWith(
        appearance: CheckoutAppearance,
        expectedColorScheme: String,
        expectedBranding: String,
    ) {
        ShopifyCheckout.configure {
            it.appearance = appearance
        }

        val result = CheckoutUrlDecorator.decorate(BASE_URL).toUri()

        assertThat(result.getQueryParameter("ec_color_scheme")).isEqualTo(expectedColorScheme)
        assertThat(result.getQueryParameter("ck_branding")).isEqualTo(expectedBranding)
    }

    private companion object {
        private const val BASE_URL = "https://shop.com/cart/c/abc"
        private const val PROPERTY_SEED = 1337L
        private const val PROPERTY_ITERATIONS = 100
    }
}
