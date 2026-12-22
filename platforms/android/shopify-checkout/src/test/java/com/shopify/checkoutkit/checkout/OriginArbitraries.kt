package com.shopify.checkoutkit.checkout

import io.kotest.common.ExperimentalKotest
import io.kotest.property.Arb
import io.kotest.property.arbitrary.Codepoint
import io.kotest.property.arbitrary.alphanumeric
import io.kotest.property.arbitrary.bind
import io.kotest.property.arbitrary.choice
import io.kotest.property.arbitrary.choose
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.map
import io.kotest.property.arbitrary.orNull
import io.kotest.property.arbitrary.string
import io.kotest.property.arbitrary.stringPattern

internal const val PROPERTY_TEST_ITERATIONS = 200
internal const val DEFAULT_HTTP_PORT = 80
internal const val DEFAULT_HTTPS_PORT = 443
internal const val MAX_TCP_PORT = 65_535
internal const val OVERSIZED_MIN_CHARS = 2_048
internal const val OVERSIZED_MAX_CHARS = 8_192

private const val DEEP_SUBDOMAIN_MIN_LABELS = 8
private const val DEEP_SUBDOMAIN_MAX_LABELS = 40
private const val OVERSIZED_HOST_MIN_LABELS = 52
private const val OVERSIZED_HOST_MAX_LABELS = 130
private const val LONG_DNS_LABEL_MIN_CHARS = 40
private const val LONG_DNS_LABEL_MAX_CHARS = 63
private const val OVERSIZED_PATH_MIN_SEGMENTS = 220
private const val OVERSIZED_PATH_MAX_SEGMENTS = 400
private const val OVERSIZED_QUERY_MIN_PAIRS = 140
private const val OVERSIZED_QUERY_MAX_PAIRS = 260
private const val OVERSIZED_WILDCARD_MIN_REPEATS = 500
private const val OVERSIZED_WILDCARD_MAX_REPEATS = 1_500

private val ORIGIN_SCHEMES = listOf("https", "http", "HTTPS", "Http")
private val ORIGIN_TLDS = listOf("example", "test", "org", "net", "EXAMPLE")
private val SHOP_DOMAINS = listOf("shop.app", "shop.com", "SHOP.APP", "SHOP.COM")
private val COMMON_PORTS = listOf(DEFAULT_HTTP_PORT, DEFAULT_HTTPS_PORT, 8080, 8443)
private val UNSUPPORTED_SCHEMES = listOf("wss", "ftp", "javascript", "mailto", "file")

internal data class OriginParts(val scheme: String, val host: String, val port: Int?) {
    val normalizedScheme: String get() = scheme.lowercase()
    val normalizedHost: String get() = host.lowercase()
    val effectivePort: Int get() = port ?: defaultPort(normalizedScheme)
    val normalizedPort: Int? get() = port?.takeUnless { it == defaultPort(normalizedScheme) }
    val formattedHost: String get() = if (host.contains(':')) "[$host]" else host
    val formattedNormalizedHost: String
        get() = if (normalizedHost.contains(':')) "[$normalizedHost]" else normalizedHost
    val serialized: String get() = "$scheme://$formattedHost${port?.let { ":$it" }.orEmpty()}"
    val canonical: String get() = "$normalizedScheme://$formattedNormalizedHost${normalizedPort?.let { ":$it" }.orEmpty()}"

    fun withExplicitDefaultPort(): String =
        if (port == null) "$serialized:${defaultPort(normalizedScheme)}" else serialized

    fun withPort(newPort: Int?): OriginParts = copy(port = newPort)

    companion object {
        fun defaultPort(scheme: String): Int =
            if (scheme.equals("https", ignoreCase = true)) DEFAULT_HTTPS_PORT else DEFAULT_HTTP_PORT
    }
}

internal enum class AllowlistMode {
    EMPTY,
    WILDCARD_ONLY,
    WILDCARD_WITH_ORIGINS,
    STRICT,
    ;

    fun configuredSet(origins: List<OriginParts>): Set<String> = when (this) {
        EMPTY -> emptySet()
        WILDCARD_ONLY -> setOf("*")
        WILDCARD_WITH_ORIGINS -> origins.mapTo(linkedSetOf()) { it.serialized }.apply { add("*") }
        STRICT -> origins.mapTo(linkedSetOf()) { it.serialized }
    }

    val isOpen: Boolean get() = this != STRICT
}

internal data class UrlSuffix(val path: String, val query: String, val fragment: String) {
    fun attachTo(origin: OriginParts): String = "${origin.serialized}$path$query$fragment"
}

@OptIn(ExperimentalKotest::class)
internal object OriginArbitraries {
    val scheme: Arb<String> = Arb.element(ORIGIN_SCHEMES)
    val unsupportedScheme: Arb<String> = Arb.element(UNSUPPORTED_SCHEMES)
    val dnsLabel: Arb<String> = Arb.stringPattern("[a-zA-Z0-9]([a-zA-Z0-9-]{0,10}[a-zA-Z0-9])?")
    private val longDnsLabel: Arb<String> = Arb.string(
        LONG_DNS_LABEL_MIN_CHARS..LONG_DNS_LABEL_MAX_CHARS,
        Codepoint.alphanumeric(),
    )
    private val deepSubdomainPrefix: Arb<String> = Arb.list(
        dnsLabel,
        DEEP_SUBDOMAIN_MIN_LABELS..DEEP_SUBDOMAIN_MAX_LABELS,
    ).map { it.joinToString(".") }
    private val oversizedAlnum: Arb<String> = Arb.string(
        OVERSIZED_MIN_CHARS..OVERSIZED_MAX_CHARS,
        Codepoint.alphanumeric(),
    )
    private val oversizedSubdomainPrefix: Arb<String> = Arb.choice(
        Arb.list(longDnsLabel, OVERSIZED_HOST_MIN_LABELS..OVERSIZED_HOST_MAX_LABELS).map { it.joinToString(".") },
        oversizedAlnum,
    )
    val subdomainPrefix: Arb<String> = Arb.choose(
        5 to dnsLabel,
        3 to deepSubdomainPrefix,
        2 to oversizedSubdomainPrefix,
    )
    private val shortDnsHost: Arb<String> = Arb.bind(
        Arb.list(dnsLabel, 1..2),
        Arb.element(ORIGIN_TLDS),
    ) { labels, tld ->
        (labels + tld).joinToString(".")
    }
    private val deepDnsHost: Arb<String> = Arb.bind(
        deepSubdomainPrefix,
        Arb.element(ORIGIN_TLDS),
    ) { prefix, tld ->
        "$prefix.$tld"
    }
    private val oversizedDnsHost: Arb<String> = Arb.bind(
        oversizedSubdomainPrefix,
        Arb.element(ORIGIN_TLDS),
    ) { prefix, tld ->
        "$prefix.$tld"
    }
    val dnsHost: Arb<String> = Arb.choose(
        6 to shortDnsHost,
        2 to deepDnsHost,
        2 to oversizedDnsHost,
    )
    private val ipv6Host: Arb<String> = Arb.choice(
        Arb.element(listOf("::1", "2001:db8::1", "FE80::A", "::")),
        Arb.list(Arb.int(0..0xffff), 8..8).map { groups -> groups.joinToString(":") { it.toString(16) } },
    )
    private val host: Arb<String> = Arb.choice(dnsHost, dnsHost, ipv6Host)
    val port: Arb<Int?> = Arb.choice(
        Arb.element(COMMON_PORTS),
        Arb.int(1..MAX_TCP_PORT),
    ).orNull(nullProbability = 0.4)

    val origin: Arb<OriginParts> = Arb.bind(scheme, host, port, ::OriginParts)

    val untrustedOrigin: Arb<OriginParts> = Arb.bind(
        scheme,
        subdomainPrefix.map { "$it.untrusted.invalid" },
        port,
        ::OriginParts,
    )

    val shopOrigin: Arb<OriginParts> = Arb.bind(
        subdomainPrefix.orNull(nullProbability = 0.3),
        Arb.element(SHOP_DOMAINS),
        Arb.element(listOf(null, DEFAULT_HTTPS_PORT)),
    ) { sub, domain, shopPort ->
        val fullHost = if (sub == null) domain else "$sub.$domain"
        OriginParts(scheme = "https", host = fullHost, port = shopPort)
    }

    private val uriToken: Arb<String> = Arb.stringPattern("[a-zA-Z0-9._~-]{1,8}")
    private val shortPath: Arb<String> = Arb.list(uriToken, 0..3).map { segments ->
        if (segments.isEmpty()) "" else "/" + segments.joinToString("/")
    }
    private val shortQueryPair: Arb<String> = Arb.bind(uriToken, uriToken) { k, v -> "$k=$v" }
    private val shortQuery: Arb<String> = Arb.list(shortQueryPair, 0..2).map { pairs ->
        if (pairs.isEmpty()) "" else "?" + pairs.joinToString("&")
    }
    private val shortFragment: Arb<String> = uriToken.orNull(nullProbability = 0.5).map { frag ->
        if (frag == null) "" else "#$frag"
    }
    private val oversizedPath: Arb<String> = Arb.choice(
        oversizedAlnum.map { "/$it" },
        Arb.bind(
            Arb.int(OVERSIZED_PATH_MIN_SEGMENTS..OVERSIZED_PATH_MAX_SEGMENTS),
            uriToken,
        ) { count, token ->
            val segment = token.padEnd(10, 'p')
            "/" + List(count) { "$segment$it" }.joinToString("/")
        },
    )
    private val oversizedQuery: Arb<String> = Arb.choice(
        oversizedAlnum.map { "?payload=$it" },
        Arb.bind(
            Arb.int(OVERSIZED_QUERY_MIN_PAIRS..OVERSIZED_QUERY_MAX_PAIRS),
            uriToken,
        ) { count, token ->
            val value = token.padEnd(10, 'q')
            "?" + List(count) { "k$it=$value" }.joinToString("&")
        },
    )
    private val oversizedFragment: Arb<String> = oversizedAlnum.map { "#$it" }

    val urlSuffix: Arb<UrlSuffix> = Arb.choose(
        5 to Arb.bind(shortPath, shortQuery, shortFragment, ::UrlSuffix),
        2 to Arb.bind(oversizedPath, shortQuery, shortFragment, ::UrlSuffix),
        2 to Arb.bind(shortPath, oversizedQuery, shortFragment, ::UrlSuffix),
        1 to Arb.bind(oversizedPath, oversizedQuery, oversizedFragment, ::UrlSuffix),
    )

    private val oversizedMalformedOrigin: Arb<String> = Arb.choice(
        oversizedAlnum.map { "https://bad host/$it" },
        oversizedAlnum.map { "https://$it bad.example" },
        oversizedAlnum.map { "https://[$it" },
        oversizedAlnum.map { "https://trusted.example:%$it" },
        Arb.int(OVERSIZED_MIN_CHARS..OVERSIZED_MAX_CHARS).map { len -> "https://trusted.example:9${"9".repeat(len)}" },
        oversizedAlnum.map { "https://$it@trusted.example" },
        oversizedAlnum.map { "https://trusted.example/$it" },
        oversizedAlnum.map { "https://trusted.example/?q=$it" },
        oversizedAlnum.map { "not\r\na\u0000url $it \u2603" },
        Arb.int(OVERSIZED_WILDCARD_MIN_REPEATS..OVERSIZED_WILDCARD_MAX_REPEATS).map { n ->
            "https://${"*.".repeat(n)}example"
        },
    )

    val malformedOrigin: Arb<String> = Arb.choose(
        3 to Arb.element(listOf("not a url", "https://[invalid", "https://trusted.example:%", "null", "https://", "")),
        1 to Arb.string(0..24).map { "https://bad host/$it" },
        1 to Arb.string(0..24).map { "https://[$it" },
        5 to oversizedMalformedOrigin,
    )

    private val oversizedHostilePattern: Arb<String> = Arb.choice(
        Arb.bind(
            Arb.int(OVERSIZED_WILDCARD_MIN_REPEATS..OVERSIZED_WILDCARD_MAX_REPEATS),
            oversizedAlnum,
        ) { n, suffix ->
            "https://*.${"a.".repeat(n)}example/$suffix"
        },
        Arb.int(OVERSIZED_MIN_CHARS..OVERSIZED_MAX_CHARS).map { len ->
            "https://*.${"a".repeat(len)}.example:9${"9".repeat(len)}"
        },
        oversizedAlnum.map { "  \thttps://user:$it@shop.app/$it?q=$it#$it\r\n " },
        oversizedAlnum.map { "javascript:$it" },
        Arb.bind(deepSubdomainPrefix, oversizedAlnum) { prefix, payload ->
            "https://$prefix.shop.app/$payload?q=$payload#$payload"
        },
    )

    val hostileText: Arb<String> = Arb.choose(
        3 to Arb.string(0..64),
        2 to Arb.string(OVERSIZED_MIN_CHARS..OVERSIZED_MAX_CHARS),
        3 to malformedOrigin,
        2 to oversizedHostilePattern,
    )
}
