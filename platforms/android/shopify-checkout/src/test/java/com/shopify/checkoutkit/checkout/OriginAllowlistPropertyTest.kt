package com.shopify.checkoutkit.checkout

import com.shopify.checkoutkit.internal.web.OriginAllowlist
import io.kotest.common.ExperimentalKotest
import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.bind
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.enum
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.orNull
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import org.assertj.core.api.Assertions.assertThat
import org.junit.Test

@OptIn(ExperimentalKotest::class)
class OriginAllowlistPropertyTest {

    private val wildcardCase: Arb<WildcardCase> = Arb.bind(
        Arb.bind(
            OriginArbitraries.dnsHost,
            OriginArbitraries.dnsLabel,
            OriginArbitraries.subdomainPrefix,
        ) { base, sub, nested -> Triple(base, sub, nested) },
        Arb.bind(OriginArbitraries.scheme, OriginArbitraries.port, Arb.boolean()) { s, p, slash ->
            Triple(s, p, slash)
        },
        Arb.bind(OriginArbitraries.scheme, OriginArbitraries.port, Arb.boolean()) { os, op, keepPort ->
            Triple(os, op, keepPort)
        },
    ) { (base, sub, nested), (s, p, slash), (os, op, keepPort) ->
        WildcardCase(
            baseDomain = base,
            subLabel = sub,
            nestedPrefix = nested,
            scheme = s,
            port = p,
            trailingSlash = slash,
            otherScheme = os,
            otherPort = if (keepPort) p else op,
        )
    }

    private val allowlistCase: Arb<AllowlistCase> = Arb.bind(
        Arb.bind(
            Arb.enum<AllowlistMode>(),
            Arb.list(OriginArbitraries.origin, 1..3),
            OriginArbitraries.dnsHost.orNull(nullProbability = 0.5),
            OriginArbitraries.subdomainPrefix,
        ) { mode, configured, wildcardBase, wildcardSubPrefix ->
            AllowlistConfig(mode, configured, wildcardBase, wildcardSubPrefix)
        },
        OriginArbitraries.origin.orNull(nullProbability = 0.35),
        OriginArbitraries.shopOrigin,
        OriginArbitraries.untrustedOrigin,
    ) { config, checkout, shopOrigin, untrusted ->
        AllowlistCase(
            mode = config.mode,
            configured = config.configured,
            wildcardBase = config.wildcardBase,
            wildcardSubPrefix = config.wildcardSubPrefix,
            checkout = checkout,
            shopOrigin = shopOrigin,
            untrusted = untrusted,
        )
    }

    @Test
    fun `exact pattern matches its own origin across spelling variations`() = runTest {
        checkAll(
            config(1001L),
            OriginArbitraries.origin,
            Arb.enum<OriginSpelling>(),
        ) { origin, spelling ->
            val spelled = spelling.format(origin)
            val patternsFromSpelled = OriginAllowlist.effectivePatterns(null, setOf(spelled))
            assertThat(patternsFromSpelled).isNotNull()
            assertThat(OriginAllowlist.isAllowed(origin.serialized, patternsFromSpelled))
                .describedAs("pattern %s should allow %s", spelled, origin.serialized).isTrue()

            val patternsFromOrigin = OriginAllowlist.effectivePatterns(null, setOf(origin.serialized))
            assertThat(OriginAllowlist.isAllowed(spelled, patternsFromOrigin))
                .describedAs("pattern %s should allow spelled origin %s", origin.serialized, spelled).isTrue()
        }
    }

    @Test
    fun `exact pattern requires matching scheme and effective port`() = runTest {
        checkAll(
            config(1002L),
            OriginArbitraries.origin,
            OriginArbitraries.scheme,
            OriginArbitraries.port,
            Arb.boolean(),
        ) { origin, candidateScheme, candidatePort, keepOriginPort ->
            val effectiveCandidatePort = if (keepOriginPort) origin.port else candidatePort
            val candidate = OriginParts(
                scheme = candidateScheme,
                host = origin.host,
                port = effectiveCandidatePort,
            )
            val patterns = OriginAllowlist.effectivePatterns(null, setOf(origin.serialized))
            val expected =
                origin.normalizedScheme == candidate.normalizedScheme && origin.effectivePort == candidate.effectivePort
            assertThat(OriginAllowlist.isAllowed(candidate.serialized, patterns))
                .describedAs("pattern %s against candidate %s", origin.serialized, candidate.serialized)
                .isEqualTo(expected)
        }
    }

    @Test
    fun `wildcard subdomain pattern matches only proper subdomains with matching scheme and port`() = runTest {
        checkAll(
            config(1003L),
            wildcardCase,
        ) { case ->
            val portSuffix = case.port?.let { ":$it" }.orEmpty()
            val pattern = "${case.scheme}://*.${case.baseDomain}$portSuffix${if (case.trailingSlash) "/" else ""}"
            val patterns = OriginAllowlist.effectivePatterns(null, setOf(pattern))
            assertThat(patterns).isNotNull()

            val directSub = OriginParts(case.scheme, "${case.subLabel}.${case.baseDomain}", case.port)
            val nestedSub = OriginParts(
                scheme = case.scheme,
                host = "${case.nestedPrefix}.${case.subLabel}.${case.baseDomain}",
                port = case.port,
            )
            val apex = OriginParts(case.scheme, case.baseDomain, case.port)
            val bareSuffix = OriginParts(case.scheme, "${case.subLabel}${case.baseDomain}", case.port)

            assertThat(OriginAllowlist.isAllowed(directSub.serialized, patterns))
                .describedAs("wildcard %s should allow %s", pattern, directSub.serialized).isTrue()
            assertThat(OriginAllowlist.isAllowed(nestedSub.serialized, patterns))
                .describedAs("wildcard %s should allow %s", pattern, nestedSub.serialized).isTrue()
            assertThat(OriginAllowlist.isAllowed(apex.serialized, patterns))
                .describedAs("wildcard %s must reject apex %s", pattern, apex.serialized).isFalse()
            assertThat(OriginAllowlist.isAllowed(bareSuffix.serialized, patterns))
                .describedAs("wildcard %s must reject bare suffix %s", pattern, bareSuffix.serialized).isFalse()

            val varied = OriginParts(case.otherScheme, "${case.subLabel}.${case.baseDomain}", case.otherPort)
            val expected = directSub.normalizedScheme == varied.normalizedScheme && directSub.effectivePort == varied.effectivePort
            assertThat(OriginAllowlist.isAllowed(varied.serialized, patterns))
                .describedAs("wildcard %s against %s", pattern, varied.serialized).isEqualTo(expected)
        }
    }

    @Test
    fun `invalid configured patterns are ignored and never allow origins`() = runTest {
        checkAll(
            config(1004L),
            OriginArbitraries.origin,
            Arb.enum<InvalidPatternKind>(),
            OriginArbitraries.unsupportedScheme,
            OriginArbitraries.hostileText,
        ) { origin, invalidKind, unsupportedScheme, hostileText ->
            val invalidPattern = invalidKind.format(origin, unsupportedScheme)
            val patterns = OriginAllowlist.effectivePatterns(null, setOf(invalidPattern))
            assertThat(patterns).isNotNull()
            assertThat(OriginAllowlist.isAllowed(origin.serialized, patterns))
                .describedAs("invalid pattern %s must not allow %s", invalidPattern, origin.serialized).isFalse()

            val hostilePatterns = OriginAllowlist.effectivePatterns(null, setOf(hostileText))
            if (hostilePatterns != null) {
                assertThat(OriginAllowlist.isAllowed("not a valid origin", hostilePatterns)).isFalse()
            }
        }
    }

    @Test
    fun `effective allowlist trusts open defaults or configured checkout and Shopify origins`() = runTest {
        checkAll(
            config(1005L),
            allowlistCase,
        ) { case ->
            val configuredSet = buildSet {
                addAll(case.mode.configuredSet(case.configured))
                if (case.mode == AllowlistMode.STRICT && case.wildcardBase != null) {
                    add("https://*.${case.wildcardBase}")
                }
            }
            val patterns = OriginAllowlist.effectivePatterns(case.checkout?.serialized, configuredSet)

            if (case.mode.isOpen) {
                assertThat(patterns).isNull()
                assertThat(OriginAllowlist.isAllowed(case.untrusted.serialized, patterns)).isTrue()
                assertThat(OriginAllowlist.isAllowed("not a url", patterns)).isTrue()
            } else {
                assertThat(patterns).isNotNull()
                for (trusted in case.configured) {
                    assertThat(OriginAllowlist.isAllowed(trusted.serialized, patterns))
                        .describedAs("configured origin %s should be allowed", trusted.serialized).isTrue()
                }
                case.wildcardBase?.let { base ->
                    assertThat(OriginAllowlist.isAllowed("https://${case.wildcardSubPrefix}.$base", patterns))
                        .describedAs("wildcard subdomain for %s should be allowed", base).isTrue()
                }
                case.checkout?.let { checkout ->
                    assertThat(OriginAllowlist.isAllowed(checkout.serialized, patterns))
                        .describedAs("checkout origin %s should be allowed", checkout.serialized).isTrue()
                }
                assertThat(OriginAllowlist.isAllowed(case.shopOrigin.serialized, patterns))
                    .describedAs("Shopify origin %s should be allowed", case.shopOrigin.serialized).isTrue()
                assertThat(OriginAllowlist.isAllowed(case.untrusted.serialized, patterns))
                    .describedAs("untrusted origin %s must be rejected", case.untrusted.serialized).isFalse()
                val httpShop = case.shopOrigin.copy(scheme = "http", port = null)
                assertThat(OriginAllowlist.isAllowed(httpShop.serialized, patterns))
                    .describedAs("non-HTTPS Shopify origin %s must be rejected", httpShop.serialized).isFalse()
            }
        }
    }

    @Test
    fun `originFromUrl normalizes valid URLs and returns null for invalid URLs`() = runTest {
        checkAll(
            config(1006L),
            OriginArbitraries.origin,
            OriginArbitraries.urlSuffix,
            Arb.enum<InvalidUrlKind>(),
            OriginArbitraries.unsupportedScheme,
            OriginArbitraries.hostileText,
        ) { origin, suffix, invalidKind, unsupportedScheme, hostileText ->
            val fullUrl = suffix.attachTo(origin)
            val extracted = OriginAllowlist.originFromUrl(fullUrl)
            assertThat(extracted).describedAs("originFromUrl(%s)", fullUrl).isEqualTo(origin.canonical)
            assertThat(OriginAllowlist.originFromUrl(extracted!!))
                .describedAs("originFromUrl idempotence on %s", extracted).isEqualTo(extracted)

            val invalidUrl = invalidKind.format(origin, unsupportedScheme)
            assertThat(OriginAllowlist.originFromUrl(invalidUrl))
                .describedAs("invalid URL %s should return null", invalidUrl).isNull()

            val hostileResult = OriginAllowlist.originFromUrl(hostileText)
            if (hostileResult != null) {
                assertThat(OriginAllowlist.originFromUrl(hostileResult)).isEqualTo(hostileResult)
            }
        }
    }

    @Test
    fun `isHttpsUrl accepts only credential-free HTTPS URLs`() = runTest {
        checkAll(
            config(1007L),
            OriginArbitraries.origin,
            OriginArbitraries.urlSuffix,
            Arb.enum<InvalidUrlKind>(),
            OriginArbitraries.unsupportedScheme,
            OriginArbitraries.hostileText,
        ) { origin, suffix, invalidKind, unsupportedScheme, hostileText ->
            val fullUrl = suffix.attachTo(origin)
            assertThat(OriginAllowlist.isHttpsUrl(fullUrl))
                .describedAs("isHttpsUrl(%s)", fullUrl).isEqualTo(origin.normalizedScheme == "https")

            val invalidUrl = invalidKind.format(origin, unsupportedScheme)
            assertThat(OriginAllowlist.isHttpsUrl(invalidUrl))
                .describedAs("invalid URL %s must not be classified as HTTPS", invalidUrl).isFalse()

            val extracted = OriginAllowlist.originFromUrl(hostileText)
            assertThat(OriginAllowlist.isHttpsUrl(hostileText))
                .describedAs("isHttpsUrl consistency on %s", hostileText)
                .isEqualTo(extracted != null && extracted.startsWith("https://"))
        }
    }

    private fun config(seed: Long): PropTestConfig =
        PropTestConfig(seed = seed, iterations = PROPERTY_TEST_ITERATIONS)

    private enum class OriginSpelling {
        AS_WRITTEN,
        UPPERCASED,
        LOWERCASED,
        TRAILING_SLASH,
        EXPLICIT_DEFAULT_PORT,
        SURROUNDING_WHITESPACE,
        ;

        fun format(origin: OriginParts): String = when (this) {
            AS_WRITTEN -> origin.serialized
            UPPERCASED -> origin.serialized.uppercase()
            LOWERCASED -> origin.serialized.lowercase()
            TRAILING_SLASH -> "${origin.serialized}/"
            EXPLICIT_DEFAULT_PORT -> origin.withExplicitDefaultPort()
            SURROUNDING_WHITESPACE -> "  ${origin.serialized} \t"
        }
    }

    private enum class InvalidPatternKind(
        private val build: (origin: OriginParts, authority: String, unsupportedScheme: String) -> String,
    ) {
        PATH({ origin, _, _ -> "${origin.serialized}/checkout" }),
        OVERSIZED_PATH({ origin, _, _ -> "${origin.serialized}/${"p".repeat(OVERSIZED_MIN_CHARS)}" }),
        QUERY({ origin, _, _ -> "${origin.serialized}?shop=1" }),
        OVERSIZED_QUERY({ origin, _, _ -> "${origin.serialized}?q=${"q".repeat(OVERSIZED_MIN_CHARS)}" }),
        FRAGMENT({ origin, _, _ -> "${origin.serialized}#payment" }),
        OVERSIZED_FRAGMENT({ origin, _, _ -> "${origin.serialized}#${"f".repeat(OVERSIZED_MIN_CHARS)}" }),
        USERINFO({ origin, authority, _ -> "${origin.scheme}://buyer:secret@$authority" }),
        OVERSIZED_USERINFO({ origin, authority, _ ->
            "${origin.scheme}://buyer:${"s".repeat(OVERSIZED_MIN_CHARS)}@$authority"
        }),
        UNSUPPORTED_SCHEME({ _, authority, unsupportedScheme -> "$unsupportedScheme://$authority" }),
        MISSING_SCHEME({ _, authority, _ -> authority }),
        EMPTY_HOST({ origin, _, _ -> "${origin.scheme}://" }),
        EMPTY_WILDCARD({ origin, _, _ -> "${origin.scheme}://*." }),
        WILDCARD_WITH_PATH({ origin, _, _ -> "${origin.scheme}://*.example.org/path" }),
        WILDCARD_PORT_OVERFLOW({ origin, _, _ -> "${origin.scheme}://*.example.org:999999999999" }),
        OVERSIZED_WILDCARD_PORT_OVERFLOW({ origin, _, _ ->
            "${origin.scheme}://*.example.org:9${"9".repeat(OVERSIZED_MIN_CHARS)}"
        }),
        OPAQUE_NULL({ _, _, _ -> "null" }),
        ;

        fun format(origin: OriginParts, unsupportedScheme: String): String {
            val authority = "${origin.formattedHost}${origin.port?.let { ":$it" }.orEmpty()}"
            return build(origin, authority, unsupportedScheme)
        }
    }

    private enum class InvalidUrlKind {
        USERINFO,
        OVERSIZED_USERINFO,
        UNSUPPORTED_SCHEME,
        MISSING_HOST,
        MALFORMED_BRACKET,
        OVERSIZED_MALFORMED_BRACKET,
        OPAQUE_NULL,
        BLANK,
        ;

        fun format(origin: OriginParts, unsupportedScheme: String): String {
            val authority = "${origin.formattedHost}${origin.port?.let { ":$it" }.orEmpty()}"
            return when (this) {
                USERINFO -> "${origin.scheme}://buyer:secret@$authority/cart"
                OVERSIZED_USERINFO -> "${origin.scheme}://buyer:${"s".repeat(OVERSIZED_MIN_CHARS)}@$authority/cart"
                UNSUPPORTED_SCHEME -> "$unsupportedScheme://$authority/cart"
                MISSING_HOST -> "${origin.scheme}:///cart"
                MALFORMED_BRACKET -> "${origin.scheme}://[invalid/cart"
                OVERSIZED_MALFORMED_BRACKET -> "${origin.scheme}://[${"a".repeat(OVERSIZED_MIN_CHARS)}/cart"
                OPAQUE_NULL -> "null"
                BLANK -> "   "
            }
        }
    }

    private data class WildcardCase(
        val baseDomain: String,
        val subLabel: String,
        val nestedPrefix: String,
        val scheme: String,
        val port: Int?,
        val trailingSlash: Boolean,
        val otherScheme: String,
        val otherPort: Int?,
    )

    private data class AllowlistConfig(
        val mode: AllowlistMode,
        val configured: List<OriginParts>,
        val wildcardBase: String?,
        val wildcardSubPrefix: String,
    )

    private data class AllowlistCase(
        val mode: AllowlistMode,
        val configured: List<OriginParts>,
        val wildcardBase: String?,
        val wildcardSubPrefix: String,
        val checkout: OriginParts?,
        val shopOrigin: OriginParts,
        val untrusted: OriginParts,
    )
}
