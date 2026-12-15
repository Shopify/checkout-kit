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
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * Maps how many times the kit reported a dismissal to an identifier.
 *
 * A count, rather than a flag, lets a flow tell one dismissal callback apart from two, and the
 * first presentation's dismissal apart from a later one's.
 */
object CheckoutDismissalMarker {
    fun testId(dismissals: Int): String = "${AccessibilityIdentifiers.CHECKOUT_DISMISSED_PREFIX}$dismissals"
}

/** Counts what a flow reads through a marker, such as the dismissal callbacks the kit sends. */
class E2ECount {
    private val _value = MutableStateFlow(0)
    val value: StateFlow<Int> = _value.asStateFlow()

    fun record() {
        _value.update { it + 1 }
    }
}

/**
 * The checkouts the control link presented: their handles, for closing them from app code, the
 * calls the control link made to the kit's `present`, and the dismissals the kit reported.
 *
 * Every control link builds a new target, so this state outlives each of them. The counts hold no
 * activity; the handles keep to the activity that presented them.
 */
object E2EPresentedCheckout {
    val handles = E2ECheckoutHandles()

    val presentCalls = E2ECount()

    val dismissals = E2ECount()
}

/** Publishes the dismissal count on every screen, so a flow can read it after checkout closes. */
@Composable
fun CheckoutDismissalMarkerView(dismissals: StateFlow<Int> = E2EPresentedCheckout.dismissals.value) {
    val count by dismissals.collectAsState()

    Box(modifier = Modifier.size(1.dp).testTag(CheckoutDismissalMarker.testId(count)))
}
