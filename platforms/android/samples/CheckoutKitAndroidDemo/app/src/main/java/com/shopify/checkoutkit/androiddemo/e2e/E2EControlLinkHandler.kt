package com.shopify.checkoutkit.androiddemo.e2e

import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch

object E2EControlLinkHandler {
    fun handle(activity: ComponentActivity, intent: Intent) {
        val url = intent.data?.toString() ?: return

        activity.lifecycleScope.launch {
            E2EController(E2ESampleAppTarget(activity)).handle(url)
        }
    }
}
