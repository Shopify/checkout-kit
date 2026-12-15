package com.shopify.checkoutkit.androiddemo.e2e

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.shopify.checkoutkit.androiddemo.accessibility.AccessibilityIdentifiers
import com.shopify.checkoutkit.checkout.PreloadState
import com.shopify.checkoutkit.checkout.ShopifyCheckout
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Maps the state of the stand-in preload, with its reason, to an identifier.
 *
 * `none` means the kit returned no preload handle, as it does with preloading turned off.
 */
object StandInPreloadMarker {
    fun testId(state: PreloadState?): String = "${AccessibilityIdentifiers.PRELOAD_STATUS_PREFIX}${value(state)}"

    /**
     * A count lets a flow wait until the app handled a second preload link, before it reads the
     * state that preload reports.
     */
    fun testId(requests: Int): String = "${AccessibilityIdentifiers.PRELOAD_REQUESTED_PREFIX}$requests"

    fun value(state: PreloadState?): String = when (state) {
        null -> "none"
        is PreloadState.Idle -> state.reason?.let { "idle-${it.rawValue}" } ?: "idle"
        is PreloadState.Loading -> "loading"
        is PreloadState.Ready -> "ready"
        is PreloadState.Failed -> when (val reason = state.reason) {
            is PreloadState.FailureReason.HttpError -> "failed-http-${reason.statusCode}"
            is PreloadState.FailureReason.NavigationFailed -> "failed-navigation"
            is PreloadState.FailureReason.WebContentUnavailable -> "failed-web-content"
            is PreloadState.FailureReason.ProtocolError -> "failed-protocol"
        }
    }
}

/**
 * Preloads the checkouts the control link names, and keeps the handle the kit returns.
 *
 * Every control link builds a new target, so this state outlives each of them.
 */
object StandInPreload {
    private val _requests = MutableStateFlow(0)

    /**
     * How many preloads the control link asked for. The markers stay hidden until the first, so
     * they add nothing to the tests that preload a real checkout from the cart.
     */
    val requests: StateFlow<Int> = _requests.asStateFlow()

    private val _state = MutableStateFlow<PreloadState?>(null)
    val state: StateFlow<PreloadState?> = _state.asStateFlow()

    // The cart's own cache-hit log counts only hits on the cart's preload, so this one reads the
    // stand-in preload's state.
    private val cacheHitLog = PreloadCacheHitLog(isPreloadReady = { _state.value is PreloadState.Ready })
    val cacheHits: StateFlow<Int> = cacheHitLog.hits

    fun preload(url: String, activity: ComponentActivity) {
        if (_requests.value == 0) cacheHitLog.start(CoroutineScope(SupervisorJob()))

        _state.value = null
        val request = _requests.value + 1
        _requests.value = request
        // The kit's cache keeps the handle and notifies its listener. When it returns no handle,
        // it keeps notifying the earlier one, so a listener records only while its request is the
        // latest.
        ShopifyCheckout.preload(url, activity) { state ->
            if (_requests.value == request) _state.value = state
        }
    }
}

/**
 * Shows the stand-in preload's requests and state, and the kit's cache hits on it, on every
 * screen, so a flow can read them after checkout closes.
 */
@Composable
fun StandInPreloadMarkerView() {
    val requests by StandInPreload.requests.collectAsState()
    val state by StandInPreload.state.collectAsState()
    val cacheHits by StandInPreload.cacheHits.collectAsState()

    if (requests == 0) return

    Row(
        // The app's Surface stretches its children, and the status bar hides what is drawn under
        // it. The top end keeps clear of the markers other E2E tests put above the screens.
        modifier = Modifier
            .wrapContentSize(Alignment.TopEnd)
            .statusBarsPadding(),
        horizontalArrangement = Arrangement.spacedBy(1.dp),
    ) {
        Box(modifier = Modifier.size(1.dp).testTag(StandInPreloadMarker.testId(requests)))
        Box(modifier = Modifier.size(1.dp).testTag(StandInPreloadMarker.testId(state)))
        Box(modifier = Modifier.size(1.dp).testTag(PreloadCacheHitMarker.testId(cacheHits)))
    }
}
