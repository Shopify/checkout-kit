package com.shopify.checkoutkit.androiddemo.e2e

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

/**
 * Shows each [CheckoutEventLog] identifier as a 1 dp node above the app's screens, so a flow finds
 * it on whichever screen the app shows once checkout closes. It draws nothing.
 */
@Composable
fun CheckoutEventMarkers(log: CheckoutEventLog = CheckoutEventLog.shared) {
    val markers by log.markers.collectAsState()

    Row(
        // The app's Surface stretches its children; keep this row to the size of its nodes.
        modifier = Modifier
            .wrapContentSize(Alignment.TopStart)
            .statusBarsPadding(),
        horizontalArrangement = Arrangement.spacedBy(1.dp),
    ) {
        markers.forEach { marker ->
            Box(
                modifier = Modifier
                    .size(1.dp)
                    .testTag(marker)
            )
        }
    }
}
