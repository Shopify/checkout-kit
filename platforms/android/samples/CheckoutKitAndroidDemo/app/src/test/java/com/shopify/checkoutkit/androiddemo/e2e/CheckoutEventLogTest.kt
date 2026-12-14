package com.shopify.checkoutkit.androiddemo.e2e

import org.assertj.core.api.Assertions.assertThat
import org.junit.Test

class CheckoutEventLogTest {
    private fun facets(
        quantity: Int = 1,
        total: Int = 2000,
        delivery: String = "none",
        messages: String = "none",
    ) = mapOf(
        "line-items" to quantity.toString(),
        "totals" to total.toString(),
        "delivery" to delivery,
        "messages" to messages,
    )

    @Test
    fun `marker matches the maestro flow assertion`() {
        assertThat(CheckoutEventMarker.testId("complete", "order_test_1", 1))
            .isEqualTo("checkout-event-complete:order_test_1:1")
        assertThat(CheckoutEventMarker.testId("update", null, 2)).isEqualTo("checkout-event-update:2")
    }

    @Test
    fun `start, complete and failure each show their key field`() {
        val log = CheckoutEventLog()

        log.recordStart("checkout_test_1", facets())
        log.recordCompletion("order_test_1", facets())
        log.recordFailure("invalid_cart")

        assertThat(log.markers.value).containsExactly(
            "checkout-event-start:checkout_test_1:1",
            "checkout-event-complete:order_test_1:1",
            "checkout-event-fail:invalid_cart:1",
        )
    }

    @Test
    fun `an update is named by what changed`() {
        val log = CheckoutEventLog()

        log.recordStart("checkout_test_1", facets())
        log.recordUpdate(facets(total = 1500))
        log.recordUpdate(facets(total = 1500, delivery = "destination_1"))
        log.recordUpdate(facets(total = 1500, delivery = "destination_1", messages = "inventory_updated"))
        log.recordUpdate(facets(quantity = 2, total = 1500, delivery = "destination_1", messages = "inventory_updated"))

        assertThat(log.markers.value).containsExactly(
            "checkout-event-start:checkout_test_1:1",
            "checkout-event-update:4",
            "checkout-event-totals:1500:1",
            "checkout-event-delivery:destination_1:1",
            "checkout-event-messages:inventory_updated:1",
            "checkout-event-line-items:2:1",
        )
    }

    @Test
    fun `an update that changes nothing still counts`() {
        val log = CheckoutEventLog()

        log.recordStart("checkout_test_1", facets())
        log.recordUpdate(facets(total = 1500))
        log.recordUpdate(facets(total = 1500))

        assertThat(log.markers.value).containsExactly(
            "checkout-event-start:checkout_test_1:1",
            "checkout-event-update:2",
            "checkout-event-totals:1500:1",
        )
    }

    @Test
    fun `an event received again counts again`() {
        val log = CheckoutEventLog()

        log.recordStart("checkout_test_1", facets())
        log.recordFailure("invalid_cart")
        log.recordStart("checkout_test_1", facets())
        log.recordFailure("invalid_cart")

        assertThat(log.markers.value).containsExactly(
            "checkout-event-start:checkout_test_1:2",
            "checkout-event-fail:invalid_cart:2",
        )
    }
}
