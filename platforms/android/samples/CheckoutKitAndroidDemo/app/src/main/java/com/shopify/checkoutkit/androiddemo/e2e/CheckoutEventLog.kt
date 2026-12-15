package com.shopify.checkoutkit.androiddemo.e2e

import com.shopify.checkoutkit.checkout.Checkout
import com.shopify.checkoutkit.checkout.CheckoutPresentation
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Maps a checkout event the app received to an identifier.
 *
 * The identifier names the event, one key field from it, and how many times the app received that
 * event with that key, as `checkout-event-<event>:<key>:<count>`. The count lets a flow check that
 * an event the kit passed once reached the app once.
 */
object CheckoutEventMarker {
    const val PREFIX = "checkout-event-"

    fun testId(event: String, key: String?, count: Int): String =
        "$PREFIX${listOfNotNull(event, key).joinToString(":")}:$count"
}

/**
 * Records the checkout events the kit passed to the app, for the E2E tests to read.
 *
 * The kit passes the line items, totals, delivery and messages changes to the app as one update
 * callback. The log counts each callback as `update`, and also names it by what changed since the
 * last checkout state it saw.
 */
class CheckoutEventLog {
    companion object {
        val shared = CheckoutEventLog()

        private val FACETS = listOf("line-items", "totals", "delivery", "messages")

        /** The key field of each part of checkout that an update can change. */
        fun facets(checkout: Checkout): Map<String, String> {
            val quantity = checkout.lineItems.sumOf { it.quantity }
            val total = checkout.totals.firstOrNull { it.type == "total" }?.amount
            val destinations = checkout.fulfillment?.methods.orEmpty().mapNotNull { it.selectedDestinationID }
            val messages = checkout.messages.orEmpty().mapNotNull { it.code }

            return mapOf(
                "line-items" to quantity.toString(),
                "totals" to (total?.toString() ?: "none"),
                "delivery" to destinations.ifEmpty { listOf("none") }.joinToString("+"),
                "messages" to messages.ifEmpty { listOf("none") }.joinToString("+"),
            )
        }
    }

    private data class Received(val event: String, val key: String?)

    private val lock = Any()
    private val counts = linkedMapOf<Received, Int>()
    private var latest: Map<String, String> = emptyMap()

    private val _markers = MutableStateFlow<List<String>>(emptyList())

    /** The identifiers to show, in the order their events first arrived. */
    val markers: StateFlow<List<String>> = _markers.asStateFlow()

    fun recordStart(id: String, facets: Map<String, String>) = synchronized(lock) {
        latest = facets
        record("start", id)
    }

    fun recordUpdate(facets: Map<String, String>) = synchronized(lock) {
        // Count the callback itself, so a change that never arrived or arrived twice shows even
        // when the facets that follow it look the same.
        record("update", null)
        FACETS.forEach { event ->
            val key = facets[event] ?: return@forEach
            if (latest[event] != key) record(event, key)
        }
        latest = facets
    }

    fun recordCompletion(orderId: String?, facets: Map<String, String>) = synchronized(lock) {
        latest = facets
        record("complete", orderId ?: "none")
    }

    fun recordFailure(code: String) = synchronized(lock) { record("fail", code) }

    private fun record(event: String, key: String?) {
        val received = Received(event, key)
        counts[received] = (counts[received] ?: 0) + 1
        _markers.value = counts.map { (received, count) ->
            CheckoutEventMarker.testId(received.event, received.key, count)
        }
    }
}

/** Passes the events of a checkout that the E2E controller presents to [CheckoutEventLog]. */
fun CheckoutPresentation.recordEvents(log: CheckoutEventLog = CheckoutEventLog.shared) {
    onStart { log.recordStart(it.checkout.id, CheckoutEventLog.facets(it.checkout)) }
    onUpdate { log.recordUpdate(CheckoutEventLog.facets(it.checkout)) }
    onComplete { log.recordCompletion(it.checkout.order?.id, CheckoutEventLog.facets(it.checkout)) }
    onFail { log.recordFailure(it.error.code.name.lowercase()) }
}
