package com.shopify.checkoutkit.checkout
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import com.shopify.checkoutkit.internal.telemetry.CheckoutTelemetry
import com.shopify.checkoutkit.internal.web.CheckoutWebView
import com.shopify.checkoutkit.internal.web.WebMessageTransport
import org.assertj.core.api.Assertions.assertThat
import org.awaitility.Awaitility.await
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.annotation.RealObject
import org.robolectric.annotation.Resetter
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowWebView
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit

/**
 * `preload` accepts any thread and posts its WebView work to the main thread through
 * `runOnUiThreadBlocking`. These tests hold that queued work in the paused main looper while
 * another thread disables preloading or the activity finishes or is destroyed, so they idle the
 * looper only after the race.
 */
@RunWith(RobolectricTestRunner::class)
@Config(shadows = [OffMainPreloadTest.PausingShadowWebView::class])
class OffMainPreloadTest {

    private lateinit var activityController: ActivityController<ComponentActivity>
    private lateinit var activity: ComponentActivity
    private lateinit var initialConfiguration: Configuration
    private lateinit var webMessageTransport: FakeWebMessageTransport
    private val url = "https://checkout.shopify.com/cart/first"
    private val nextUrl = "https://checkout.shopify.com/cart/next"
    private val insecureUrl = "http://checkout.shopify.com/cart/insecure"

    @Before
    fun setUp() {
        CheckoutTelemetry.overrideRecorderForTesting(NoOpTestCheckoutTelemetryRecorder)
        initialConfiguration = ShopifyCheckout.getConfiguration()
        webMessageTransport = FakeWebMessageTransport()
        CheckoutWebView.clearCache()
        ShadowLooper.shadowMainLooper().idle()
        ShopifyCheckout.configure { it.preloading = Preloading(enabled = true) }
        activityController = Robolectric.buildActivity(ComponentActivity::class.java).setup()
        activity = activityController.get()
        ShadowLooper.shadowMainLooper().idle()
    }

    @After
    fun tearDown() {
        PausingShadowWebView.resetPauseHook()
        CheckoutWebView.clearCache()
        ShadowLooper.shadowMainLooper().idle()
        ShopifyCheckout.configure { it.preloading = initialConfiguration.preloading }
        CheckoutTelemetry.overrideRecorderForTesting(null)
    }

    @Test
    fun `off-main preload returns null and caches nothing when another thread disables preloading while queued`() {
        val states = mutableListOf<PreloadState>()
        val preload = runOffMainPreloadRace(
            preload = { CheckoutService.preload(url, activity, webMessageTransport) { states += it } },
            whileQueued = ::disablePreloadingInBackground,
        )

        assertNoViewCached(preload, states)
    }

    @Test
    fun `off-main preload returns null and preserves eviction of an earlier preload when preloading is disabled`() {
        val firstStates = mutableListOf<PreloadState>()
        val firstPreload = CheckoutService.preload(url, activity, webMessageTransport) { firstStates += it }!!
        ShadowLooper.shadowMainLooper().idle()
        val firstView = CheckoutWebView.cachedPreloadViewForTesting()!!
        val secondStates = mutableListOf<PreloadState>()

        val secondPreload = runOffMainPreloadRace(
            preload = { CheckoutService.preload(nextUrl, activity, webMessageTransport) { secondStates += it } },
            whileQueued = ::disablePreloadingInBackground,
        )

        assertNoViewCached(secondPreload, secondStates, expectedAttachCount = 1)
        assertThat(shadowOf(firstView).wasDestroyCalled()).isTrue()
        assertThat(firstPreload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
        assertThat(firstStates).containsExactly(
            PreloadState.Loading,
            PreloadState.Idle(PreloadState.IdleReason.Invalidated),
        )
    }

    @Test
    fun `off-main preload returns null and caches nothing when the activity finishes while queued`() {
        val states = mutableListOf<PreloadState>()
        val preload = runOffMainPreloadRace(
            preload = { CheckoutService.preload(url, activity, webMessageTransport) { states += it } },
            whileQueued = { activity.finish() },
        )

        assertNoViewCached(preload, states)
    }

    @Test
    fun `off-main preload returns null and creates no WebView when the activity is destroyed while queued`() {
        val states = mutableListOf<PreloadState>()
        val preload = runOffMainPreloadRace(
            preload = { CheckoutService.preload(url, activity, webMessageTransport) { states += it } },
            whileQueued = { activityController.destroy() },
        )

        assertNoViewCached(preload, states)
    }

    @Test
    fun `preload during activity onDestroy returns null and creates no WebView`() {
        val states = mutableListOf<PreloadState>()
        var observedResult: CheckoutPreload? = null
        var callbackRan = false
        activity.lifecycle.addObserver(
            object : DefaultLifecycleObserver {
                override fun onDestroy(owner: LifecycleOwner) {
                    callbackRan = true
                    observedResult = CheckoutService.preload(url, activity, webMessageTransport) { states += it }
                }
            },
        )

        activityController.destroy()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(callbackRan).isTrue()
        assertNoViewCached(observedResult, states)
    }

    @Test
    fun `off-main preload for a non-HTTPS URL returns null when another thread disables preloading while queued`() {
        val states = mutableListOf<PreloadState>()
        val preload = runOffMainPreloadRace(
            preload = { ShopifyCheckout.preload(insecureUrl, activity) { states += it } },
            whileQueued = ::disablePreloadingInBackground,
        )

        assertNoViewCached(preload, states)
    }

    @Test
    fun `off-main preload for a non-HTTPS URL keeps another activity preload when its activity finishes`() {
        val otherActivity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        val otherPreload = CheckoutService.preload(url, otherActivity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val otherView = CheckoutWebView.cachedPreloadViewForTesting()!!
        val states = mutableListOf<PreloadState>()

        val preload = runOffMainPreloadRace(
            preload = { ShopifyCheckout.preload(insecureUrl, activity) { states += it } },
            whileQueued = { activity.finish() },
        )

        assertThat(preload).isNull()
        assertThat(states).isEmpty()
        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isSameAs(otherView)
        assertThat(shadowOf(otherView).wasDestroyCalled()).isFalse()
        assertThat(otherPreload.state).isEqualTo(PreloadState.Loading)
    }

    @Test
    fun `preload returns null and destroys the WebView when another thread disables preloading during creation`() {
        val states = mutableListOf<PreloadState>()
        var attachedView: WebView? = null
        val racingTransport = object : WebMessageTransport by webMessageTransport {
            override fun attach(
                webView: WebView,
                jsObjectName: String,
                allowedOriginRules: Set<String>,
                onMessage: (message: String, sourceOrigin: String, isMainFrame: Boolean) -> Unit,
            ): Boolean {
                attachedView = webView
                return webMessageTransport.attach(webView, jsObjectName, allowedOriginRules, onMessage).also {
                    disablePreloadingInBackground()
                }
            }
        }

        val preload = CheckoutService.preload(url, activity, racingTransport) { states += it }
        ShadowLooper.shadowMainLooper().idle()

        assertNoViewCached(preload, states, expectedAttachCount = 1)
        val createdView = requireNotNull(attachedView)
        assertThat(shadowOf(createdView).wasDestroyCalled()).isTrue()
        assertThat(shadowOf(createdView).lastLoadedUrl).isNull()
    }

    @Test
    fun `preload returns null and does not cache or load when preloading is disabled during onPause`() {
        val states = mutableListOf<PreloadState>()
        var pausedView: WebView? = null
        PausingShadowWebView.runOnNextPause { view ->
            pausedView = view
            disablePreloadingInBackground()
        }

        val preload = CheckoutService.preload(url, activity, webMessageTransport) { states += it }
        ShadowLooper.shadowMainLooper().idle()

        assertNoViewCached(preload, states, expectedAttachCount = 1)
        val createdView = requireNotNull(pausedView)
        assertThat(shadowOf(createdView).wasDestroyCalled()).isTrue()
        assertThat(shadowOf(createdView).lastLoadedUrl).isNull()
    }

    @Test
    fun `preload disabled during onPause preserves eviction of an earlier cached preload`() {
        val firstStates = mutableListOf<PreloadState>()
        val firstPreload = CheckoutService.preload(url, activity, webMessageTransport) { firstStates += it }!!
        ShadowLooper.shadowMainLooper().idle()
        val firstView = CheckoutWebView.cachedPreloadViewForTesting()!!
        val secondStates = mutableListOf<PreloadState>()
        var pausedView: WebView? = null
        PausingShadowWebView.runOnNextPause { view ->
            pausedView = view
            disablePreloadingInBackground()
        }

        val secondPreload = CheckoutService.preload(nextUrl, activity, webMessageTransport) { secondStates += it }
        ShadowLooper.shadowMainLooper().idle()

        assertNoViewCached(secondPreload, secondStates, expectedAttachCount = 2)
        val createdView = requireNotNull(pausedView)
        assertThat(shadowOf(createdView).wasDestroyCalled()).isTrue()
        assertThat(shadowOf(createdView).lastLoadedUrl).isNull()
        assertThat(shadowOf(firstView).wasDestroyCalled()).isTrue()
        assertThat(firstPreload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
        assertThat(firstStates).containsExactly(
            PreloadState.Loading,
            PreloadState.Idle(PreloadState.IdleReason.Invalidated),
        )
    }

    @Test
    fun `off-main preload stores a loading WebView when preloading stays enabled`() {
        val states = mutableListOf<PreloadState>()
        val preload = runOffMainPreloadRace(
            preload = { CheckoutService.preload(url, activity, webMessageTransport) { states += it } },
            whileQueued = {},
        )

        assertThat(preload).isNotNull()
        assertThat(preload!!.state).isEqualTo(PreloadState.Loading)
        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isTrue()
        assertThat(states).containsExactly(PreloadState.Loading)
    }

    private fun assertNoViewCached(
        preload: CheckoutPreload?,
        states: List<PreloadState>,
        expectedAttachCount: Int = 0,
    ) {
        assertThat(preload).isNull()
        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isNull()
        assertThat(webMessageTransport.attachCount).isEqualTo(expectedAttachCount)
        assertThat(states).isEmpty()
    }

    private fun disablePreloadingInBackground() {
        val executor = Executors.newSingleThreadExecutor()
        try {
            executor.submit(
                Callable { ShopifyCheckout.configure { it.preloading = Preloading(enabled = false) } },
            ).get(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        } finally {
            executor.shutdown()
        }
    }

    /**
     * Starts [preload] on a real background thread, waits until its main-thread work is queued on
     * the paused main looper, runs [whileQueued], and then drains the main looper.
     */
    private fun runOffMainPreloadRace(
        preload: () -> CheckoutPreload?,
        whileQueued: () -> Unit,
    ): CheckoutPreload? {
        assertThat(ShadowLooper.shadowMainLooper().isIdle).isTrue()
        val executor = Executors.newSingleThreadExecutor()
        try {
            val future: Future<CheckoutPreload?> = executor.submit(Callable { preload() })
            await().pollInSameThread().atMost(TIMEOUT_SECONDS, TimeUnit.SECONDS).until {
                !ShadowLooper.shadowMainLooper().isIdle || future.isDone
            }
            assertThat(future.isDone).isFalse()

            whileQueued()

            ShadowLooper.shadowMainLooper().idle()
            return future.get(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        } finally {
            executor.shutdownNow()
            executor.awaitTermination(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        }
    }

    @Implements(WebView::class)
    class PausingShadowWebView : ShadowWebView() {
        @RealObject
        private lateinit var webView: WebView

        @Implementation
        override fun onPause() {
            super.onPause()
            val action = onNextPause ?: return
            onNextPause = null
            action(webView)
        }

        companion object {
            private var onNextPause: ((WebView) -> Unit)? = null

            fun runOnNextPause(action: (WebView) -> Unit) {
                onNextPause = action
            }

            @Resetter
            @JvmStatic
            fun resetPauseHook() {
                onNextPause = null
            }
        }
    }

    private companion object {
        private const val TIMEOUT_SECONDS = 5L
    }
}
