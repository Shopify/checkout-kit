package com.shopify.checkoutkit.checkout
import androidx.activity.ComponentActivity
import androidx.lifecycle.LifecycleRegistry
import com.shopify.checkoutkit.internal.preload.PreloadCache
import com.shopify.checkoutkit.internal.presentation.CheckoutBottomSheet
import com.shopify.checkoutkit.internal.presentation.CheckoutBottomSheetLayout
import com.shopify.checkoutkit.internal.telemetry.CheckoutTelemetry
import com.shopify.checkoutkit.internal.web.CheckoutWebView
import org.assertj.core.api.Assertions.assertThat
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.shadows.ShadowDialog
import org.robolectric.shadows.ShadowLooper
import java.util.concurrent.TimeUnit

/**
 * `present` takes the cached preload while it builds the sheet. When the preload does not fit, the
 * cache removes it and tells its listener at once. The README tells apps to present on `Idle`, so
 * the listener can call `present` again before the first call returns.
 */
@RunWith(RobolectricTestRunner::class)
class PresentFromPreloadListenerTest {

    private lateinit var activity: ComponentActivity
    private lateinit var initialConfiguration: Configuration
    private lateinit var webMessageTransport: FakeWebMessageTransport
    private val url = "https://checkout.shopify.com/cart/first"
    private val otherUrl = "https://checkout.shopify.com/cart/other"

    @Before
    fun setUp() {
        CheckoutTelemetry.overrideRecorderForTesting(NoOpTestCheckoutTelemetryRecorder)
        initialConfiguration = ShopifyCheckout.getConfiguration()
        webMessageTransport = FakeWebMessageTransport()
        CheckoutWebView.clearCache()
        ShadowLooper.shadowMainLooper().idle()
        ShopifyCheckout.configure { it.preloading = Preloading(enabled = true) }
        activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
    }

    @After
    fun tearDown() {
        showingSheets().forEach { (it as CheckoutBottomSheet).dismiss(animate = false) }
        ShadowLooper.shadowMainLooper().idle()
        CheckoutWebView.clearCache()
        ShadowLooper.shadowMainLooper().idle()
        CheckoutWebView.cacheClock = PreloadCache.Clock()
        ShopifyCheckout.configure { it.preloading = initialConfiguration.preloading }
        CheckoutTelemetry.overrideRecorderForTesting(null)
    }

    @Test
    fun `a listener that presents on Idle gets the checkout that a present for another URL opens`() {
        val listenerPresentations = preloadThatPresentsOnIdle(url, activity)

        val presented = present(otherUrl, activity)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(showingSheets()).hasSize(1)
        assertThat(presented).isNotNull
        assertThat(listenerPresentations).containsExactly(presented)
    }

    @Test
    fun `a listener that presents on Idle gets the checkout that a present from another activity opens`() {
        val otherActivity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        val listenerPresentations = preloadThatPresentsOnIdle(url, activity, presentIn = otherActivity)

        val presented = present(url, otherActivity)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(showingSheets()).hasSize(1)
        assertThat(presented).isNotNull
        assertThat(listenerPresentations).containsExactly(presented)
    }

    @Test
    fun `a listener that presents on an expired Idle gets the checkout that present opens`() {
        var now = 1_000L
        CheckoutWebView.cacheClock = object : PreloadCache.Clock() {
            override fun elapsedRealtime(): Long = now
        }
        val listenerPresentations = preloadThatPresentsOnIdle(
            url,
            activity,
            reason = PreloadState.IdleReason.Expired,
        )
        now += PRELOAD_TTL_MS

        val presented = present(url, activity)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(showingSheets()).hasSize(1)
        assertThat(presented).isNotNull
        assertThat(listenerPresentations).containsExactly(presented)
    }

    @Test
    fun `a listener that dismisses the checkout it gets on Idle closes it once it opens`() {
        val registry = activity.lifecycle as LifecycleRegistry
        val observerCountBeforePreload = registry.observerCount
        CheckoutService.preload(url, activity, webMessageTransport) { state ->
            if (state == PreloadState.Idle(PreloadState.IdleReason.Invalidated)) {
                present(url, activity)?.dismiss()
            }
        }!!
        ShadowLooper.shadowMainLooper().idle()

        val presented = present(otherUrl, activity)
        layoutLatestSheet()
        ShadowLooper.idleMainLooper(1, TimeUnit.SECONDS)

        assertThat(presented).isNotNull
        assertThat(showingSheets()).isEmpty()
        assertThat(registry.observerCount).isEqualTo(observerCountBeforePreload)
        assertThat(present(otherUrl, activity)).isNotNull.isNotSameAs(presented)
        assertThat(showingSheets()).hasSize(1)
    }

    @Test
    fun `a failure listener that presents another checkout during a failed start opens it`() {
        var fallback: CheckoutHandle? = null
        val listener = object : DefaultCheckoutListener() {
            override fun onCheckoutFailed(event: CheckoutFailureEvent) {
                fallback = present(url, activity)
            }

            override fun onCheckoutDismissed() = Unit
        }

        val failed = CheckoutService.present(
            "http://checkout.shopify.com/cart/insecure",
            activity,
            listener,
            webMessageTransport = webMessageTransport,
        )
        ShadowLooper.shadowMainLooper().idle()

        assertThat(failed).isNull()
        assertThat(fallback).isNotNull
        assertThat(showingSheets()).hasSize(1)
        assertThat(present(otherUrl, activity)).isSameAs(fallback)
    }

    @Test
    fun `a preload listener that throws during present does not block a later present`() {
        val listenerError = IllegalStateException("listener failed")
        CheckoutService.preload(url, activity, webMessageTransport) { state ->
            if (state == PreloadState.Idle(PreloadState.IdleReason.Invalidated)) throw listenerError
        }!!
        ShadowLooper.shadowMainLooper().idle()

        val thrown = runCatching { present(otherUrl, activity) }.exceptionOrNull()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(thrown).isSameAs(listenerError)
        assertThat(showingSheets()).isEmpty()
        assertThat(present(otherUrl, activity)).isNotNull
        assertThat(showingSheets()).hasSize(1)
    }

    /**
     * Preloads [preloadUrl] in [preloadActivity] with a listener that presents [preloadUrl] in
     * [presentIn] on `Idle(reason)`, as the README suggests. Returns the handles that the listener gets.
     */
    private fun preloadThatPresentsOnIdle(
        preloadUrl: String,
        preloadActivity: ComponentActivity,
        presentIn: ComponentActivity = preloadActivity,
        reason: PreloadState.IdleReason = PreloadState.IdleReason.Invalidated,
    ): List<CheckoutHandle?> {
        val presentations = mutableListOf<CheckoutHandle?>()
        CheckoutService.preload(preloadUrl, preloadActivity, webMessageTransport) { state ->
            if (state == PreloadState.Idle(reason)) {
                presentations += present(preloadUrl, presentIn)
            }
        }!!
        ShadowLooper.shadowMainLooper().idle()
        return presentations
    }

    private fun present(checkoutUrl: String, context: ComponentActivity): CheckoutHandle? = CheckoutService.present(
        checkoutUrl,
        context,
        noopDefaultCheckoutListener(),
        webMessageTransport = webMessageTransport,
    )

    private fun showingSheets() = ShadowDialog.getShownDialogs().filter { it.isShowing }

    private fun layoutLatestSheet() {
        val sheet = ShadowDialog.getLatestDialog() as CheckoutBottomSheet
        sheet.findViewById<CheckoutBottomSheetLayout>(R.id.checkout_sheet)!!
            .layout(0, 0, TEST_SHEET_SIZE, TEST_SHEET_SIZE)
    }

    private companion object {
        private const val PRELOAD_TTL_MS = 5 * 60 * 1000L
        private const val TEST_SHEET_SIZE = 1000
    }
}
