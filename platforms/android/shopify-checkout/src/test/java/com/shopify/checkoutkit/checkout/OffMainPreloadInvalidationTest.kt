package com.shopify.checkoutkit.checkout
import android.os.Handler
import android.os.Looper
import android.widget.RelativeLayout
import androidx.activity.ComponentActivity
import androidx.core.view.children
import com.shopify.checkoutkit.internal.telemetry.CheckoutTelemetry
import com.shopify.checkoutkit.internal.web.CheckoutWebView
import org.assertj.core.api.Assertions.assertThat
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowDialog
import org.robolectric.shadows.ShadowLooper
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * `configure` and `clearPreload` accept any thread. Off the main thread they post the eviction to
 * the main looper. These tests hold that post in the paused main looper while the main thread acts,
 * so they idle the looper only after the race.
 */
@RunWith(RobolectricTestRunner::class)
class OffMainPreloadInvalidationTest {

    private lateinit var activity: ComponentActivity
    private lateinit var initialConfiguration: Configuration
    private lateinit var webMessageTransport: FakeWebMessageTransport
    private val url = "https://checkout.shopify.com/cart/first"
    private val nextUrl = "https://checkout.shopify.com/cart/next"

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
        CheckoutWebView.clearCache()
        ShadowLooper.shadowMainLooper().idle()
        ShopifyCheckout.configure { it.preloading = initialConfiguration.preloading }
        CheckoutTelemetry.overrideRecorderForTesting(null)
    }

    @Test
    fun `configure on a background thread still invalidates the preload it replaces`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val preloadedView = CheckoutWebView.cachedPreloadViewForTesting()!!

        onBackgroundThread { ShopifyCheckout.configure {} }
        ShadowLooper.shadowMainLooper().idle()

        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(shadowOf(preloadedView).wasDestroyCalled()).isTrue()
        assertThat(preload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
    }

    @Test
    fun `configure on a background thread keeps a preload made before its eviction runs`() {
        CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()

        onBackgroundThread { ShopifyCheckout.configure {} }
        val nextPreload = CheckoutService.preload(nextUrl, activity, webMessageTransport)!!
        val nextView = CheckoutWebView.cachedPreloadViewForTesting()!!
        ShadowLooper.shadowMainLooper().idle()

        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isSameAs(nextView)
        assertThat(shadowOf(nextView).wasDestroyCalled()).isFalse()
        assertThat(nextPreload.state).isEqualTo(PreloadState.Loading)
    }

    @Test
    fun `clearPreload on a background thread keeps a preload made before its eviction runs`() {
        CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()

        onBackgroundThread { ShopifyCheckout.clearPreload() }
        val nextPreload = CheckoutService.preload(nextUrl, activity, webMessageTransport)!!
        val nextView = CheckoutWebView.cachedPreloadViewForTesting()!!
        ShadowLooper.shadowMainLooper().idle()

        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isSameAs(nextView)
        assertThat(shadowOf(nextView).wasDestroyCalled()).isFalse()
        assertThat(nextPreload.state).isEqualTo(PreloadState.Loading)
    }

    @Test
    fun `checkout opened before a background clearPreload eviction runs does not reuse the cleared preload`() {
        assertCheckoutSkipsClearedPreload(drainBeforeCheckout = false) { ShopifyCheckout.clearPreload() }
    }

    @Test
    fun `checkout opened before a background configure eviction runs does not reuse the cleared preload`() {
        assertCheckoutSkipsClearedPreload(drainBeforeCheckout = false) { ShopifyCheckout.configure {} }
    }

    @Test
    fun `checkout opened after a background clearPreload eviction runs does not reuse the cleared preload`() {
        assertCheckoutSkipsClearedPreload(drainBeforeCheckout = true) { ShopifyCheckout.clearPreload() }
    }

    @Test
    fun `checkout opened after a background configure eviction runs does not reuse the cleared preload`() {
        assertCheckoutSkipsClearedPreload(drainBeforeCheckout = true) { ShopifyCheckout.configure {} }
    }

    @Test
    fun `checkout reuses a preload of the same URL made after a background clearPreload`() {
        CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()

        onBackgroundThread { ShopifyCheckout.clearPreload() }
        val newerPreload = CheckoutService.preload(url, activity, webMessageTransport)!!
        val newerView = CheckoutWebView.cachedPreloadViewForTesting()!!
        val checkout = shopifyCheckout()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(checkout.currentWebView()).isSameAs(newerView)
        assertThat(shadowOf(newerView).wasDestroyCalled()).isFalse()
        assertThat(newerPreload.state).isEqualTo(PreloadState.Loading)

        checkout.destroy()
    }

    @Test
    fun `ec ready queued before a background clearPreload eviction runs reports no Ready`() {
        assertQueuedReadyReportsNoReady { ShopifyCheckout.clearPreload() }
    }

    @Test
    fun `ec ready queued before a background configure eviction runs reports no Ready`() {
        assertQueuedReadyReportsNoReady { ShopifyCheckout.configure {} }
    }

    @Test
    fun `checkout opened on a queued Ready reuses a preload that nothing cleared`() {
        val opened = preloadThatOpensCheckoutOnReady()
        val preloadedView = CheckoutWebView.cachedPreloadViewForTesting()!!

        onBackgroundThread { preloadedView.onEmbeddedCheckoutReady() }
        ShadowLooper.shadowMainLooper().idle()

        assertThat(opened.states).containsExactly(PreloadState.Loading, PreloadState.Ready)
        assertThat(opened.checkouts.single().currentWebView()).isSameAs(preloadedView)

        opened.checkouts.forEach { it.destroy() }
    }

    @Test
    fun `presented preload reports a queued Ready before a background clearPreload eviction runs`() {
        val states = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, webMessageTransport) { states += it }!!
        ShadowLooper.shadowMainLooper().idle()
        val preloadedView = CheckoutWebView.cachedPreloadViewForTesting()!!
        val checkout = shopifyCheckout()

        onBackgroundThread { preloadedView.onEmbeddedCheckoutReady() }
        onBackgroundThread { ShopifyCheckout.clearPreload() }
        ShadowLooper.shadowMainLooper().idle()

        assertThat(checkout.currentWebView()).isSameAs(preloadedView)
        assertThat(states).containsExactly(PreloadState.Loading, PreloadState.Ready)

        checkout.destroy()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(states).containsExactly(
            PreloadState.Loading,
            PreloadState.Ready,
            PreloadState.Idle(PreloadState.IdleReason.Invalidated),
        )
    }

    @Test
    fun `checkout opened before a background configure disables preloading reports the preload invalidated`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()

        onBackgroundThread { ShopifyCheckout.configure { it.preloading = Preloading(enabled = false) } }
        val checkout = shopifyCheckout()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(preload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))

        checkout.destroy()
    }

    @Test
    fun `checkout opened before a background configure disables preloading leaves the preload to no later checkout`() {
        CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val preloadedView = CheckoutWebView.cachedPreloadViewForTesting()!!

        onBackgroundThread { ShopifyCheckout.configure { it.preloading = Preloading(enabled = false) } }
        shopifyCheckout().destroy()
        onBackgroundThread { ShopifyCheckout.configure { it.preloading = Preloading(enabled = true) } }
        val reopened = shopifyCheckout()

        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(shadowOf(preloadedView).wasDestroyCalled()).isTrue()
        assertThat(preloadedView.isPresented).isFalse()
        assertThat(preloadedView.parent).isNull()

        reopened.destroy()
        ShadowLooper.shadowMainLooper().idle()
    }

    @Test
    fun `a preload removed when checkout opens with preloading off reports no later Ready`() {
        val states = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, webMessageTransport) { states += it }!!
        ShadowLooper.shadowMainLooper().idle()
        val preloadedView = CheckoutWebView.cachedPreloadViewForTesting()!!

        onBackgroundThread { ShopifyCheckout.configure { it.preloading = Preloading(enabled = false) } }
        val checkout = shopifyCheckout()
        preloadedView.onEmbeddedCheckoutReady()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(states).containsExactly(
            PreloadState.Loading,
            PreloadState.Idle(PreloadState.IdleReason.Invalidated),
        )

        checkout.destroy()
    }

    @Test
    fun `a listener that presents on Idle gets the checkout opened after a background configure disables preloading`() {
        var presentedFromListener: CheckoutHandle? = null
        val preload = CheckoutService.preload(url, activity, webMessageTransport) { state ->
            if (state == PreloadState.Idle(PreloadState.IdleReason.Invalidated)) {
                presentedFromListener = presentCheckout()
            }
        }!!
        ShadowLooper.shadowMainLooper().idle()

        onBackgroundThread { ShopifyCheckout.configure { it.preloading = Preloading(enabled = false) } }
        val presented = presentCheckout()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(ShadowDialog.getShownDialogs().filter { it.isShowing }).hasSize(1)
        assertThat(presentedFromListener).isNotNull.isSameAs(presented)
        assertThat(preload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))

        presented?.dismiss()
        ShadowLooper.idleMainLooper(1, TimeUnit.SECONDS)
    }

    @Test
    fun `a handle that a newer preload replaced gets no queued Idle`() {
        val firstStates = preloadThatPresentsOnIdle()
        var next: CheckoutPreload? = null

        replaceAfterCheckoutWithPreloadingOff {
            next = CheckoutService.preload(nextUrl, activity, webMessageTransport)
        }

        assertThat(firstStates).containsExactly(PreloadState.Loading)
        assertThat(ShadowDialog.getShownDialogs().filter { it.isShowing }).isEmpty()
        assertThat(next!!.state).isEqualTo(PreloadState.Loading)
        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isTrue()
    }

    @Test
    fun `a handle that a newer preload replaced gets no queued Idle when the newer preload ends first`() {
        val firstStates = preloadThatPresentsOnIdle()
        var next: CheckoutPreload? = null

        replaceAfterCheckoutWithPreloadingOff {
            next = CheckoutService.preload(nextUrl, activity, webMessageTransport)
            ShopifyCheckout.clearPreload()
        }

        assertThat(firstStates).containsExactly(PreloadState.Loading)
        assertThat(ShadowDialog.getShownDialogs().filter { it.isShowing }).isEmpty()
        assertThat(next!!.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
    }

    /** Preloads [url] with a listener that presents it on Idle, as the README suggests. Returns the states it gets. */
    private fun preloadThatPresentsOnIdle(): List<PreloadState> {
        val states = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, webMessageTransport) { state ->
            states += state
            if (state == PreloadState.Idle(PreloadState.IdleReason.Invalidated)) presentCheckout()
        }!!
        ShadowLooper.shadowMainLooper().idle()
        return states
    }

    /**
     * Disables preloading on a background thread and queues a main-thread block that enables it again
     * and runs [replace]. Before the queue drains, opens and destroys an app-hosted checkout.
     */
    private fun replaceAfterCheckoutWithPreloadingOff(replace: () -> Unit) {
        onBackgroundThread { ShopifyCheckout.configure { it.preloading = Preloading(enabled = false) } }
        Handler(Looper.getMainLooper()).post {
            ShopifyCheckout.configure { it.preloading = Preloading(enabled = true) }
            replace()
        }
        shopifyCheckout().destroy()
        ShadowLooper.shadowMainLooper().idle()
    }

    /**
     * Preloads [url], runs [invalidate] on a real background thread, and then opens checkout for [url] in
     * the same activity. With [drainBeforeCheckout], the main looper runs the posted eviction first;
     * otherwise the eviction stays queued until checkout has its WebView.
     */
    private fun assertCheckoutSkipsClearedPreload(drainBeforeCheckout: Boolean, invalidate: () -> Unit) {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val clearedView = CheckoutWebView.cachedPreloadViewForTesting()!!

        onBackgroundThread(invalidate)
        if (drainBeforeCheckout) ShadowLooper.shadowMainLooper().idle()
        val checkout = shopifyCheckout()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(checkout.currentWebView()).isNotSameAs(clearedView)
        assertThat(clearedView.isPresented).isFalse()
        assertThat(clearedView.parent).isNull()
        assertThat(shadowOf(clearedView).wasDestroyCalled()).isTrue()
        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(preload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))

        checkout.destroy()
    }

    /**
     * Queues `ec.ready` for the preload from a real background thread, runs [invalidate] on another one,
     * and then drains the main looper, so `ec.ready` runs before the posted eviction.
     */
    private fun assertQueuedReadyReportsNoReady(invalidate: () -> Unit) {
        val opened = preloadThatOpensCheckoutOnReady()
        val clearedView = CheckoutWebView.cachedPreloadViewForTesting()!!

        onBackgroundThread { clearedView.onEmbeddedCheckoutReady() }
        onBackgroundThread(invalidate)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(opened.states).containsExactly(
            PreloadState.Loading,
            PreloadState.Idle(PreloadState.IdleReason.Invalidated),
        )
        assertThat(opened.checkouts).isEmpty()
        assertThat(shadowOf(clearedView).wasDestroyCalled()).isTrue()
        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()

        opened.checkouts.forEach { it.destroy() }
    }

    private class OpenedOnReady(val states: List<PreloadState>, val checkouts: List<ShopifyCheckout>)

    /**
     * Preloads [url] with a listener that opens checkout for [url] in the same activity on `Ready`, as an
     * app that waits for `Ready` does. Returns the states that the listener gets and the checkouts it opens.
     */
    private fun preloadThatOpensCheckoutOnReady(): OpenedOnReady {
        val states = mutableListOf<PreloadState>()
        val checkouts = mutableListOf<ShopifyCheckout>()
        CheckoutService.preload(url, activity, webMessageTransport) { state ->
            states += state
            if (state == PreloadState.Ready) checkouts += shopifyCheckout()
        }!!
        ShadowLooper.shadowMainLooper().idle()
        return OpenedOnReady(states, checkouts)
    }

    /** Runs [action] on a real background thread and waits for it, so its main-thread post stays queued. */
    private fun onBackgroundThread(action: () -> Unit) {
        val executor = Executors.newSingleThreadExecutor()
        try {
            executor.submit(Callable { action() }).get(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        } finally {
            executor.shutdown()
        }
    }

    private fun presentCheckout(): CheckoutHandle? = CheckoutService.present(
        url,
        activity,
        noopDefaultCheckoutListener(),
        webMessageTransport = webMessageTransport,
    )

    private fun shopifyCheckout(): ShopifyCheckout = ShopifyCheckout(
        checkoutUrl = url,
        context = activity,
        webMessageTransport = webMessageTransport,
        hostConfiguration = CheckoutHostConfiguration(
            listener = noopDefaultCheckoutListener(),
            protocolClient = null,
            onDismissRequest = {},
            onFailure = {},
            reportInitializationFailure = false,
        ),
    )

    private fun ShopifyCheckout.currentWebView(): CheckoutWebView =
        findViewById<RelativeLayout>(R.id.checkout_container)
            .children
            .first { it is CheckoutWebView } as CheckoutWebView

    private companion object {
        private const val TIMEOUT_SECONDS = 5L
    }
}
