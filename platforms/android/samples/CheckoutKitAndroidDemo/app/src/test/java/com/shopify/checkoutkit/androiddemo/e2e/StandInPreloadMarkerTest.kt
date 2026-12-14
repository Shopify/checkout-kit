package com.shopify.checkoutkit.androiddemo.e2e

import com.shopify.checkoutkit.checkout.PreloadState
import org.assertj.core.api.Assertions.assertThat
import org.junit.Test

class StandInPreloadMarkerTest {
    @Test
    fun `no handle reads none`() {
        assertThat(StandInPreloadMarker.testId(null as PreloadState?)).isEqualTo("preload-status-none")
    }

    @Test
    fun `requests marker counts preloads`() {
        assertThat(StandInPreloadMarker.testId(2)).isEqualTo("preload-requested-2")
    }

    @Test
    fun `idle states carry their reason`() {
        assertThat(StandInPreloadMarker.testId(PreloadState.Idle())).isEqualTo("preload-status-idle")
        assertThat(StandInPreloadMarker.testId(PreloadState.Idle(PreloadState.IdleReason.Expired)))
            .isEqualTo("preload-status-idle-expired")
        assertThat(StandInPreloadMarker.testId(PreloadState.Idle(PreloadState.IdleReason.Invalidated)))
            .isEqualTo("preload-status-idle-invalidated")
    }

    @Test
    fun `loading and ready`() {
        assertThat(StandInPreloadMarker.testId(PreloadState.Loading)).isEqualTo("preload-status-loading")
        assertThat(StandInPreloadMarker.testId(PreloadState.Ready)).isEqualTo("preload-status-ready")
    }

    @Test
    fun `failures carry their reason`() {
        val failures = mapOf(
            PreloadState.FailureReason.HttpError(404) to "preload-status-failed-http-404",
            PreloadState.FailureReason.NavigationFailed to "preload-status-failed-navigation",
            PreloadState.FailureReason.WebContentUnavailable to "preload-status-failed-web-content",
            PreloadState.FailureReason.ProtocolError to "preload-status-failed-protocol",
        )

        for ((reason, testId) in failures) {
            assertThat(StandInPreloadMarker.testId(PreloadState.Failed(reason, "any"))).isEqualTo(testId)
        }
    }
}
