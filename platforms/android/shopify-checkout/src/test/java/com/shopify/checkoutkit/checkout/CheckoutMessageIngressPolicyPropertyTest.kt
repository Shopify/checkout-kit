package com.shopify.checkoutkit.checkout

import com.shopify.checkoutkit.internal.protocol.CheckoutMessageIngressPolicy
import com.shopify.checkoutkit.internal.protocol.CheckoutMessageRejection
import com.shopify.checkoutkit.internal.protocol.IncomingCheckoutMessage
import io.kotest.common.ExperimentalKotest
import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.bind
import io.kotest.property.arbitrary.choice
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.enum
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.map
import io.kotest.property.arbitrary.orNull
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import org.assertj.core.api.Assertions.assertThat
import org.junit.Test

@OptIn(ExperimentalKotest::class)
class CheckoutMessageIngressPolicyPropertyTest {

    private val openMode: Arb<AllowlistMode> = Arb.element(
        listOf(AllowlistMode.EMPTY, AllowlistMode.WILDCARD_ONLY, AllowlistMode.WILDCARD_WITH_ORIGINS),
    )

    private val anyMessageOrigin: Arb<String> = Arb.choice(
        OriginArbitraries.origin.map { it.serialized },
        OriginArbitraries.untrustedOrigin.map { it.serialized },
        OriginArbitraries.origin.map { it.withPort(0).serialized },
        OriginArbitraries.malformedOrigin,
    )

    private val enabledCase: Arb<IngressEnabledCase> = Arb.bind(
        Arb.bind(
            Arb.list(OriginArbitraries.origin, 1..3),
            OriginArbitraries.dnsHost.orNull(nullProbability = 0.5),
            OriginArbitraries.subdomainPrefix,
        ) { configured, wildcardBase, wildcardSubPrefix ->
            Triple(configured, wildcardBase, wildcardSubPrefix)
        },
        OriginArbitraries.origin.orNull(nullProbability = 0.35),
        OriginArbitraries.shopOrigin,
        OriginArbitraries.untrustedOrigin,
        OriginArbitraries.malformedOrigin,
    ) { (configured, wildcardBase, wildcardSubPrefix), checkout, shopOrigin, untrusted, malformedOrigin ->
        IngressEnabledCase(
            configured = configured,
            wildcardBase = wildcardBase,
            wildcardSubPrefix = wildcardSubPrefix,
            checkout = checkout,
            shopOrigin = shopOrigin,
            untrusted = untrusted,
            malformedOrigin = malformedOrigin,
        )
    }

    @Test
    fun `child frames are always rejected with CHILD_FRAME regardless of allowlist or origin`() = runTest {
        checkAll(
            config(2001L),
            Arb.enum<AllowlistMode>(),
            Arb.list(OriginArbitraries.origin, 1..3),
            OriginArbitraries.origin.orNull(nullProbability = 0.35),
            anyMessageOrigin,
        ) { mode, configured, checkout, messageOrigin ->
            val policy = CheckoutMessageIngressPolicy(mode.configuredSet(configured), checkout?.serialized)
            val decision = policy.evaluate(IncomingCheckoutMessage(origin = messageOrigin, isMainFrame = false))
            assertThat(decision).isEqualTo(rejected(messageOrigin, CheckoutMessageRejection.Reason.CHILD_FRAME))
        }
    }

    @Test
    fun `open default and wildcard accept every main-frame message including port zero and malformed origins`() = runTest {
        checkAll(
            config(2002L),
            openMode,
            Arb.list(OriginArbitraries.origin, 1..3),
            OriginArbitraries.origin.orNull(nullProbability = 0.35),
            anyMessageOrigin,
        ) { mode, configured, checkout, messageOrigin ->
            val policy = CheckoutMessageIngressPolicy(mode.configuredSet(configured), checkout?.serialized)
            assertThat(policy.evaluate(IncomingCheckoutMessage(origin = messageOrigin, isMainFrame = true)))
                .describedAs("open mode %s should accept main-frame origin %s", mode, messageOrigin)
                .isEqualTo(CheckoutMessageIngressPolicy.Decision.Accepted)
        }
    }

    @Test
    fun `enabled origin validation enforces port zero and allowlist rules without throwing`() = runTest {
        checkAll(
            config(2003L),
            enabledCase,
        ) { case ->
            val configuredSet = buildSet {
                case.configured.mapTo(this) { it.serialized }
                case.wildcardBase?.let { add("https://*.$it") }
            }
            val policy = CheckoutMessageIngressPolicy(configuredSet, case.checkout?.serialized)

            for (trusted in case.configured) {
                assertThat(policy.evaluate(IncomingCheckoutMessage(trusted.serialized, isMainFrame = true)))
                    .describedAs("configured origin %s should be accepted", trusted.serialized)
                    .isEqualTo(CheckoutMessageIngressPolicy.Decision.Accepted)
                val portZero = trusted.withPort(0).serialized
                assertThat(policy.evaluate(IncomingCheckoutMessage(portZero, isMainFrame = true)))
                    .describedAs("explicit port zero %s must be rejected with UNSUPPORTED_PORT", portZero)
                    .isEqualTo(rejected(portZero, CheckoutMessageRejection.Reason.UNSUPPORTED_PORT))
            }
            case.wildcardBase?.let { base ->
                val sub = "https://${case.wildcardSubPrefix}.$base"
                assertThat(policy.evaluate(IncomingCheckoutMessage(sub, isMainFrame = true)))
                    .describedAs("wildcard subdomain %s should be accepted", sub)
                    .isEqualTo(CheckoutMessageIngressPolicy.Decision.Accepted)
            }
            case.checkout?.let { checkout ->
                assertThat(policy.evaluate(IncomingCheckoutMessage(checkout.serialized, isMainFrame = true)))
                    .describedAs("checkout origin %s should be accepted", checkout.serialized)
                    .isEqualTo(CheckoutMessageIngressPolicy.Decision.Accepted)
            }
            assertThat(policy.evaluate(IncomingCheckoutMessage(case.shopOrigin.serialized, isMainFrame = true)))
                .describedAs("Shopify origin %s should be accepted", case.shopOrigin.serialized)
                .isEqualTo(CheckoutMessageIngressPolicy.Decision.Accepted)
            assertThat(policy.evaluate(IncomingCheckoutMessage(case.untrusted.serialized, isMainFrame = true)))
                .describedAs("untrusted origin %s must be rejected", case.untrusted.serialized)
                .isEqualTo(rejected(case.untrusted.serialized, CheckoutMessageRejection.Reason.ORIGIN_NOT_ALLOWED))
            assertThat(policy.evaluate(IncomingCheckoutMessage(case.malformedOrigin, isMainFrame = true)))
                .describedAs("malformed origin %s must be rejected without throwing", case.malformedOrigin)
                .isEqualTo(rejected(case.malformedOrigin, CheckoutMessageRejection.Reason.ORIGIN_NOT_ALLOWED))
        }
    }

    private fun config(seed: Long): PropTestConfig =
        PropTestConfig(seed = seed, iterations = PROPERTY_TEST_ITERATIONS)

    private fun rejected(
        origin: String,
        reason: CheckoutMessageRejection.Reason,
    ): CheckoutMessageIngressPolicy.Decision.Rejected =
        CheckoutMessageIngressPolicy.Decision.Rejected(CheckoutMessageRejection(origin, reason))

    private data class IngressEnabledCase(
        val configured: List<OriginParts>,
        val wildcardBase: String?,
        val wildcardSubPrefix: String,
        val checkout: OriginParts?,
        val shopOrigin: OriginParts,
        val untrusted: OriginParts,
        val malformedOrigin: String,
    )
}
