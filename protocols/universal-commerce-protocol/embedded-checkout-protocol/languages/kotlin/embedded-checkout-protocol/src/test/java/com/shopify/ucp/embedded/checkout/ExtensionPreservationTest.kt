package com.shopify.ucp.embedded.checkout

import io.kotest.common.ExperimentalKotest
import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.bind
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.choice
import io.kotest.property.arbitrary.constant
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.map
import io.kotest.property.arbitrary.string
import io.kotest.property.arbitrary.stringPattern
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.assertj.core.api.Assertions.assertThat
import org.junit.Test

@OptIn(ExperimentalKotest::class)
class ExtensionPreservationTest {

    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun `preserves unknown extension keys on Checkout`() {
        val wire = """
            {
              "id": "checkout-123",
              "currency": "USD",
              "line_items": [],
              "links": [],
              "status": "incomplete",
              "totals": [],
              "ucp": {"payment_handlers": {}, "version": "${EmbeddedCheckoutProtocol.SPEC_VERSION}"},
              "signals": {"dev.ucp.buyer_ip": "203.0.113.7", "com.example.device_id": "abc-123"},
              "com.example.foo": "bar"
            }
        """.trimIndent()

        val checkout = json.decodeFromString(Checkout.serializer(), wire)
        val reEncoded = json.parseToJsonElement(json.encodeToString(Checkout.serializer(), checkout)).jsonObject

        assertThat(reEncoded["com.example.foo"]?.jsonPrimitive?.content).isEqualTo("bar")

        val signals = reEncoded["signals"]?.jsonObject
        assertThat(signals?.get("dev.ucp.buyer_ip")?.jsonPrimitive?.content).isEqualTo("203.0.113.7")
        assertThat(signals?.get("com.example.device_id")?.jsonPrimitive?.content).isEqualTo("abc-123")

        val copied = checkout.toBuilder().id("checkout-copy").build()
        val copyEncoded = json.parseToJsonElement(json.encodeToString(Checkout.serializer(), copied)).jsonObject
        assertThat(copyEncoded).isEqualTo(reEncoded + ("id" to JsonPrimitive("checkout-copy")))
        assertThat(checkout.id).isEqualTo("checkout-123")

        val colliding = Checkout(
            currency = checkout.currency,
            id = checkout.id,
            lineItems = checkout.lineItems,
            links = checkout.links,
            status = checkout.status,
            totals = checkout.totals,
            ucp = checkout.ucp,
            additionalProperties = checkout.additionalProperties + ("id" to JsonPrimitive("extension-id")),
        )
        val collisionEncoded = json.parseToJsonElement(json.encodeToString(Checkout.serializer(), colliding)).jsonObject
        assertThat(collisionEncoded["id"]?.jsonPrimitive?.content).isEqualTo("checkout-123")
    }

    @Test
    fun `arbitrary unknown extensions round-trip losslessly through Checkout without altering known fields`() = runTest {
        checkAll(PropTestConfig(seed = 1337, iterations = 100), extensionsArb(1..4)) { extensions ->
            val wire = buildJsonObject {
                put("id", JsonPrimitive("checkout-prop"))
                put("currency", JsonPrimitive("USD"))
                put("line_items", JsonArray(emptyList()))
                put("links", JsonArray(emptyList()))
                put("status", JsonPrimitive("incomplete"))
                put("totals", JsonArray(emptyList()))
                put("ucp", ucpObject())
                extensions.forEach { (k, v) -> put(k, v) }
            }.toString()

            val decoded = json.decodeFromString(Checkout.serializer(), wire)

            // Compare the whole map: a known field that leaks into additionalProperties also fails.
            assertThat(decoded.additionalProperties).describedAs("Decoded additionalProperties").isEqualTo(extensions)

            val reEncoded = json.parseToJsonElement(json.encodeToString(Checkout.serializer(), decoded)).jsonObject
            for ((key, value) in extensions) {
                assertThat(reEncoded[key]).describedAs("Re-encoded element for %s", key).isEqualTo(value)
            }

            assertThat(decoded.id).isEqualTo("checkout-prop")
            assertThat(decoded.currency).isEqualTo("USD")
            assertThat(decoded.status).isEqualTo(CheckoutStatus.Incomplete)

            val copied = decoded.toBuilder().id("checkout-mutated").build()
            assertThat(copied.additionalProperties).isEqualTo(decoded.additionalProperties)
            assertThat(copied.id).isEqualTo("checkout-mutated")
        }
    }

    @Test
    fun `known properties take precedence when arbitrary extensions collide with known property names`() = runTest {
        // continue_url and buyer stay unset: the encoder must also drop extensions with their names.
        val knownKeys = listOf("id", "currency", "status", "totals", "line_items", "links", "continue_url", "buyer")
        val baseWire = """
            {
              "id": "checkout-prop",
              "currency": "USD",
              "line_items": [],
              "links": [],
              "status": "incomplete",
              "totals": [],
              "ucp": {"payment_handlers": {}, "version": "${EmbeddedCheckoutProtocol.SPEC_VERSION}"}
            }
        """.trimIndent()
        val baseCheckout = json.decodeFromString(Checkout.serializer(), baseWire)

        checkAll(
            PropTestConfig(seed = 42, iterations = 50),
            Arb.element(knownKeys),
            jsonArb(),
            keyArb,
            jsonArb(),
        ) { collidingKey, collidingValue, nonCollidingKey, nonCollidingValue ->
            val checkout = Checkout(
                currency = baseCheckout.currency,
                id = baseCheckout.id,
                lineItems = baseCheckout.lineItems,
                links = baseCheckout.links,
                status = baseCheckout.status,
                totals = baseCheckout.totals,
                ucp = baseCheckout.ucp,
                additionalProperties = mapOf(
                    collidingKey to collidingValue,
                    nonCollidingKey to nonCollidingValue,
                ),
            )

            val encoded = json.parseToJsonElement(json.encodeToString(Checkout.serializer(), checkout)).jsonObject

            when (collidingKey) {
                "id" -> assertThat(encoded["id"]?.jsonPrimitive?.content).isEqualTo("checkout-prop")
                "currency" -> assertThat(encoded["currency"]?.jsonPrimitive?.content).isEqualTo("USD")
                "status" -> assertThat(encoded["status"]?.jsonPrimitive?.content).isEqualTo("incomplete")
                "totals" -> assertThat(encoded["totals"]?.jsonArray).isEmpty()
                "line_items" -> assertThat(encoded["line_items"]?.jsonArray).isEmpty()
                "links" -> assertThat(encoded["links"]?.jsonArray).isEmpty()
                "continue_url", "buyer" -> assertThat(encoded).doesNotContainKey(collidingKey)
                else -> error("Unhandled colliding key: $collidingKey")
            }

            assertThat(encoded[nonCollidingKey]).isEqualTo(nonCollidingValue)
        }
    }

    @Test
    fun `nested models preserve arbitrary extensions independently without leaking to parent Checkout`() = runTest {
        checkAll(
            PropTestConfig(seed = 9999, iterations = 50),
            extensionsArb(1..2),
            extensionsArb(1..2),
            extensionsArb(1..2),
            extensionsArb(1..2),
        ) { rootExtensions, buyerExtensions, contextExtensions, optionExtensions ->
            val buyerObj = buildJsonObject {
                put("email", JsonPrimitive("buyer@example.com"))
                put("first_name", JsonPrimitive("Buyer"))
                buyerExtensions.forEach { (k, v) -> put(k, v) }
            }

            val contextObj = buildJsonObject {
                put("currency", JsonPrimitive("USD"))
                put("language", JsonPrimitive("en-US"))
                contextExtensions.forEach { (k, v) -> put(k, v) }
            }

            val optionObj = buildJsonObject {
                put("id", JsonPrimitive("opt-prop"))
                put("title", JsonPrimitive("Standard Shipping"))
                put("totals", JsonArray(emptyList()))
                optionExtensions.forEach { (k, v) -> put(k, v) }
            }

            val wire = buildJsonObject {
                put("id", JsonPrimitive("checkout-prop"))
                put("currency", JsonPrimitive("USD"))
                put("line_items", JsonArray(emptyList()))
                put("links", JsonArray(emptyList()))
                put("status", JsonPrimitive("incomplete"))
                put("totals", JsonArray(emptyList()))
                put("ucp", ucpObject())
                put("buyer", buyerObj)
                put("context", contextObj)
                put("fulfillment", buildSampleFulfillment(optionObj))
                rootExtensions.forEach { (k, v) -> put(k, v) }
            }.toString()

            val decoded = json.decodeFromString(Checkout.serializer(), wire)

            assertThat(decoded.additionalProperties).isEqualTo(rootExtensions)

            val decodedBuyer = decoded.buyer!!
            assertThat(decodedBuyer.additionalProperties).isEqualTo(buyerExtensions)

            val decodedContext = decoded.context!!
            assertThat(decodedContext.additionalProperties).isEqualTo(contextExtensions)

            val decodedOption = decoded.fulfillment?.methods?.firstOrNull()?.groups?.firstOrNull()?.options?.firstOrNull()!!
            assertThat(decodedOption.additionalProperties).isEqualTo(optionExtensions)

            val reEncoded = json.parseToJsonElement(json.encodeToString(Checkout.serializer(), decoded)).jsonObject
            assertNestedReEncoded(reEncoded, buyerExtensions, contextExtensions, optionExtensions, rootExtensions)

            val mutatedBuyer = decodedBuyer.toBuilder().firstName("Updated").build()
            assertThat(mutatedBuyer.additionalProperties).isEqualTo(buyerExtensions)

            val mutatedContext = decodedContext.toBuilder().postalCode("90210").build()
            assertThat(mutatedContext.additionalProperties).isEqualTo(contextExtensions)
        }
    }

    private fun buildSampleFulfillment(optionObj: JsonObject): JsonObject = buildJsonObject {
        val groupObj = buildJsonObject {
            put("id", JsonPrimitive("grp-1"))
            put("line_item_ids", JsonArray(emptyList()))
            put("options", JsonArray(listOf(optionObj)))
        }
        val methodObj = buildJsonObject {
            put("id", JsonPrimitive("meth-1"))
            put("type", JsonPrimitive("shipping"))
            put("line_item_ids", JsonArray(emptyList()))
            put("groups", JsonArray(listOf(groupObj)))
        }
        put("methods", JsonArray(listOf(methodObj)))
    }

    private fun assertNestedReEncoded(
        reEncoded: JsonObject,
        buyerExtensions: Map<String, JsonElement>,
        contextExtensions: Map<String, JsonElement>,
        optionExtensions: Map<String, JsonElement>,
        rootExtensions: Map<String, JsonElement>,
    ) {
        val reBuyer = reEncoded["buyer"]?.jsonObject!!
        val reContext = reEncoded["context"]?.jsonObject!!
        val reOption = reEncoded["fulfillment"]?.jsonObject
            ?.get("methods")?.jsonArray?.firstOrNull()?.jsonObject
            ?.get("groups")?.jsonArray?.firstOrNull()?.jsonObject
            ?.get("options")?.jsonArray?.firstOrNull()?.jsonObject!!

        buyerExtensions.forEach { (k, v) -> assertThat(reBuyer[k]).isEqualTo(v) }
        contextExtensions.forEach { (k, v) -> assertThat(reContext[k]).isEqualTo(v) }
        optionExtensions.forEach { (k, v) -> assertThat(reOption[k]).isEqualTo(v) }
        rootExtensions.forEach { (k, v) -> assertThat(reEncoded[k]).isEqualTo(v) }
    }

    private fun ucpObject() = buildJsonObject {
        put("payment_handlers", buildJsonObject {})
        put("version", JsonPrimitive(EmbeddedCheckoutProtocol.SPEC_VERSION))
    }

    private val keyArb: Arb<String> = Arb.stringPattern(
        "(com\\.example\\.|org\\.merchant\\.|io\\.shop\\.signals\\.|ext_)[a-z0-9_-]{4,13}",
    )

    private fun extensionsArb(size: IntRange): Arb<Map<String, JsonElement>> =
        Arb.list(Arb.bind(keyArb, jsonArb()) { key, value -> key to value }, size).map { it.toMap() }

    private fun jsonArb(depth: Int = 0): Arb<JsonElement> {
        val leaf: Arb<JsonElement> = Arb.choice(
            Arb.boolean().map { JsonPrimitive(it) },
            Arb.int(0..100_000).map { JsonPrimitive(it) },
            Arb.string(1..12).map { JsonPrimitive(it) },
            Arb.constant<JsonElement>(JsonNull),
        )
        if (depth >= 2) return leaf
        return Arb.choice(
            leaf,
            Arb.list(jsonArb(depth + 1), 0..3).map { JsonArray(it) },
            Arb.list(Arb.bind(Arb.stringPattern("[a-z_]{1,8}"), jsonArb(depth + 1)) { k, v -> k to v }, 1..3)
                .map { JsonObject(it.toMap()) },
        )
    }
}
