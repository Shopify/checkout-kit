package com.shopify.checkoutkit.androiddemo.e2e

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.shopify.checkoutkit.androiddemo.accessibility.AccessibilityIdentifiers
import kotlinx.coroutines.flow.StateFlow

/**
 * Maps how many times the control link called the kit's `present` to an identifier.
 *
 * A flow that opens checkout while it is open checks this count, so that a control link the app
 * did not receive cannot pass for one that the kit ignored.
 */
object CheckoutPresentCallMarker {
    fun testId(presentCalls: Int): String = "${AccessibilityIdentifiers.CHECKOUT_PRESENT_CALLS_PREFIX}$presentCalls"
}

/** Publishes the present call count on every screen, so a flow can read it after checkout closes. */
@Composable
fun CheckoutPresentCallMarkerView(presentCalls: StateFlow<Int> = E2EPresentedCheckout.presentCalls.value) {
    val count by presentCalls.collectAsState()

    Box(modifier = Modifier.size(1.dp).testTag(CheckoutPresentCallMarker.testId(count)))
}
