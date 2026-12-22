package com.shopify.checkoutkit.checkout
import android.net.Uri
import android.os.Looper
import android.view.ContextThemeWrapper
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.activity.ComponentActivity
import com.shopify.checkoutkit.internal.preload.PreloadCache
import com.shopify.checkoutkit.internal.protocol.CheckoutProtocol
import com.shopify.checkoutkit.internal.telemetry.CheckoutTelemetry
import com.shopify.checkoutkit.internal.web.CheckoutWebView
import com.shopify.checkoutkit.internal.web.CheckoutWebViewListener
import com.shopify.checkoutkit.internal.web.WebMessageListenerTransport
import com.shopify.checkoutkit.internal.web.WebMessageTransport
import org.assertj.core.api.Assertions.assertThat
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.kotlin.clearInvocations
import org.mockito.kotlin.mock
import org.mockito.kotlin.verifyNoInteractions
import org.mockito.kotlin.whenever
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper
import java.lang.ref.WeakReference
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Suppress("LargeClass")
class PreloadObservabilityTest {

    private lateinit var activity: ComponentActivity
    private lateinit var initialConfiguration: Configuration
    private lateinit var webMessageTransport: FakeWebMessageTransport
    private val url = "https://checkout.shopify.com/cart/123"

    @Before
    fun setUp() {
        CheckoutTelemetry.overrideRecorderForTesting(NoOpTestCheckoutTelemetryRecorder)
        initialConfiguration = ShopifyCheckout.getConfiguration()
        webMessageTransport = FakeWebMessageTransport()
        CheckoutWebView.clearCache()
        ShadowLooper.shadowMainLooper().idle()
        ShopifyCheckout.configure { it.preloading = Preloading(enabled = true) }
        activity = Robolectric.buildActivity(ComponentActivity::class.java).get()
    }

    @After
    fun tearDown() {
        CheckoutTelemetry.overrideRecorderForTesting(null)
        CheckoutWebView.clearCache()
        ShadowLooper.shadowMainLooper().idle()
        CheckoutWebView.cacheClock = PreloadCache.Clock()
        ShopifyCheckout.configure {
            it.appearance = initialConfiguration.appearance
            it.sheet = initialConfiguration.sheet
            it.preloading = initialConfiguration.preloading
            it.platform = initialConfiguration.platform
            it.logLevel = initialConfiguration.logLevel
        }
    }

    @Test
    fun `preload returns handle in loading state`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()

        assertThat(preload.state).isEqualTo(PreloadState.Loading)
    }

    @Test
    fun `preload returns null when preloading disabled`() {
        ShopifyCheckout.configure { it.preloading = Preloading(enabled = false) }

        val preload = CheckoutService.preload(url, activity, webMessageTransport)

        assertThat(preload).isNull()
    }

    @Test
    fun `preload returns null when context finishing`() {
        activity.finish()

        val preload = CheckoutService.preload(url, activity, webMessageTransport)

        assertThat(preload).isNull()
    }

    @Test
    fun `preload returns null when WebView is unsupported`() {
        webMessageTransport.supported = false

        val preload = CheckoutService.preload(url, activity, webMessageTransport)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(preload).isNull()
        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
    }

    @Test
    fun `clearPreload transitions to idle`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()

        ShopifyCheckout.clearPreload()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(preload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
    }

    @Test
    fun `disabling preloading transitions existing handle to idle`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()

        ShopifyCheckout.configure { it.preloading = Preloading(enabled = false) }
        ShadowLooper.shadowMainLooper().idle()

        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(preload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
    }

    @Test
    fun `onStateChange receives transitions`() {
        val states = mutableListOf<PreloadState>()

        CheckoutService.preload(url, activity, webMessageTransport) { states.add(it) }
        ShadowLooper.shadowMainLooper().idle()
        ShopifyCheckout.clearPreload()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(states).containsExactly(PreloadState.Loading, PreloadState.Idle(PreloadState.IdleReason.Invalidated))
    }

    @Test
    fun `listener attached after preload immediately receives current state`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.cachedPreloadViewForTesting()!!
        view.onEmbeddedCheckoutReady()
        ShadowLooper.shadowMainLooper().idle()
        val states = mutableListOf<PreloadState>()

        preload.listener = PreloadStateListener { states.add(it) }

        assertThat(states).containsExactly(PreloadState.Ready)
    }

    @Test
    fun `listener replay is delivered on main thread`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        var callbackLooper: Looper? = null

        Thread {
            preload.listener = PreloadStateListener { callbackLooper = Looper.myLooper() }
        }.apply {
            start()
            join()
        }
        ShadowLooper.shadowMainLooper().idle()

        assertThat(callbackLooper).isSameAs(Looper.getMainLooper())
    }

    @Test
    fun `cache retains callback-only preload handle`() {
        val states = mutableListOf<PreloadState>()
        val handleReference = callbackOnlyPreload(states)

        forceGarbageCollection()

        assertThat(handleReference.get()).isNotNull()
        val view = CheckoutWebView.cachedPreloadViewForTesting()!!
        view.onEmbeddedCheckoutReady()
        ShadowLooper.shadowMainLooper().idle()
        assertThat(states).containsExactly(PreloadState.Loading, PreloadState.Ready)
    }

    @Test
    fun `new observer replaces previous`() {
        val firstStates = mutableListOf<PreloadState>()
        val secondStates = mutableListOf<PreloadState>()

        CheckoutService.preload(url, activity, webMessageTransport) { firstStates.add(it) }
        ShadowLooper.shadowMainLooper().idle()
        CheckoutService.preload(url, activity, webMessageTransport) { secondStates.add(it) }
        ShadowLooper.shadowMainLooper().idle()
        ShopifyCheckout.clearPreload()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(firstStates).containsExactly(PreloadState.Loading)
        assertThat(secondStates).containsExactly(
            PreloadState.Loading,
            PreloadState.Idle(PreloadState.IdleReason.Invalidated),
        )
    }

    @Test
    fun `consumed preload keeps observing the presented checkout`() {
        val states = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, webMessageTransport) { states.add(it) }
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.cachedPreloadViewForTesting()!!
        view.onEmbeddedCheckoutReady()
        ShadowLooper.shadowMainLooper().idle()

        CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport)
        ShopifyCheckout.clearPreload()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(states).containsExactly(
            PreloadState.Loading,
            PreloadState.Ready,
            PreloadState.Idle(PreloadState.IdleReason.Invalidated),
        )
    }

    @Test
    fun `preload presented while loading reports ready when checkout sends ec ready`() {
        val states = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, webMessageTransport) { states.add(it) }
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport)
        view.markPresented()

        view.onEmbeddedCheckoutReady()
        view.onEmbeddedCheckoutReady()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(states).containsExactly(PreloadState.Loading, PreloadState.Ready)
    }

    @Test
    fun `presented preload does not report ready when a page without checkout finishes`() {
        val states = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, webMessageTransport) { states.add(it) }
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport)
        view.markPresented()
        val request = mock<WebResourceRequest> {
            whenever(it.isForMainFrame).thenReturn(true)
            whenever(it.url).thenReturn(Uri.parse(url))
        }
        val response = mock<WebResourceResponse> {
            whenever(it.statusCode).thenReturn(403)
            whenever(it.reasonPhrase).thenReturn("Forbidden")
            whenever(it.responseHeaders).thenReturn(mapOf("cf-mitigated" to "challenge"))
        }

        shadowOf(view).webViewClient.onReceivedHttpError(view, request, response)
        shadowOf(view).webViewClient.onPageFinished(view, url)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isTrue()
        assertThat(states).containsExactly(PreloadState.Loading)
    }

    @Test
    fun `checkout kept past its ttl reports expired when dismissed`() {
        var now = 1_000L
        CheckoutWebView.cacheClock = object : PreloadCache.Clock() {
            override fun elapsedRealtime(): Long = now
        }
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.cachedPreloadViewForTesting()!!
        shadowOf(view).webViewClient.onPageFinished(view, url)
        CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport).markPresented()

        now += 5 * 60 * 1000L

        assertThat(CheckoutWebView.retainAfterPresentation(view)).isFalse()
        assertThat(preload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Expired))
    }

    @Test
    fun `checkout view reuses a preload when its context wraps the preloading activity`() {
        CheckoutService.preload(url, activity, webMessageTransport)
        ShadowLooper.shadowMainLooper().idle()
        val cachedView = CheckoutWebView.cachedPreloadViewForTesting()!!
        val wrappedContext = ContextThemeWrapper(activity, android.R.style.Theme_DeviceDefault)

        val view = CheckoutWebView.checkoutViewFor(url, wrappedContext, webMessageTransport)

        assertThat(view).isSameAs(cachedView)
    }

    @Test
    fun `checkout view for a different activity gets a new view and invalidates the preload`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val cachedView = CheckoutWebView.cachedPreloadViewForTesting()!!
        val otherActivity = Robolectric.buildActivity(ComponentActivity::class.java).get()

        val view = CheckoutWebView.checkoutViewFor(url, otherActivity, webMessageTransport)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(view).isNotSameAs(cachedView)
        assertThat(shadowOf(cachedView).wasDestroyCalled()).isTrue()
        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(preload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
    }

    @Test
    fun `page finished alone does not report ready`() {
        val states = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, webMessageTransport) { states.add(it) }
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.cachedPreloadViewForTesting()!!

        shadowOf(view).webViewClient.onPageFinished(view, url)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(states).containsExactly(PreloadState.Loading)
    }

    @Test
    fun `ec ready before presentation is kept when the page finishes after presentation`() {
        val states = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, webMessageTransport) { states.add(it) }
        ShadowLooper.shadowMainLooper().idle()
        val cachedView = CheckoutWebView.cachedPreloadViewForTesting()!!

        cachedView.onEmbeddedCheckoutReady()
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport)
        view.markPresented()
        shadowOf(view).webViewClient.onPageFinished(view, url)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(view).isSameAs(cachedView)
        assertThat(states).containsExactly(PreloadState.Loading, PreloadState.Ready)
    }

    @Test
    fun `ec ready transitions cached preload to ready`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()

        val view = CheckoutWebView.cachedPreloadViewForTesting()!!
        view.onEmbeddedCheckoutReady()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(preload.state).isEqualTo(PreloadState.Ready)
    }

    @Test
    fun `ec ready after the lifetime ends reports expired instead of ready`() {
        var now = 1_000L
        CheckoutWebView.cacheClock = object : PreloadCache.Clock() {
            override fun elapsedRealtime(): Long = now
        }
        val transport = ProtocolThreadTransport()
        val states = mutableListOf<PreloadState>()
        val preload = CheckoutService.preload(url, activity, transport) { states.add(it) }!!
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.cachedPreloadViewForTesting()!!

        // The device slept: the clock passed the lifetime, but the delayed expiry did not run.
        now += 5 * 60 * 1000L
        transport.receiveReadyOnProtocolThread(view)

        assertThat(states).doesNotContain(PreloadState.Ready)
        assertThat(preload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Expired))
        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(shadowOf(view).wasDestroyCalled()).isTrue()
        // The reply that the bridge owed is dropped: a destroyed WebView runs no script.
        assertThat(shadowOf(view).lastEvaluatedJavascript).isNull()
    }

    @Test
    fun `ec ready for a presented preload past its lifetime reports ready`() {
        var now = 1_000L
        CheckoutWebView.cacheClock = object : PreloadCache.Clock() {
            override fun elapsedRealtime(): Long = now
        }
        val transport = ProtocolThreadTransport()
        val states = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, transport) { states.add(it) }
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.checkoutViewFor(url, activity, transport)
        view.markPresented()

        // The lifetime is paused while checkout is presented.
        now += 5 * 60 * 1000L
        transport.receiveReadyOnProtocolThread(view)

        assertThat(states).containsExactly(PreloadState.Loading, PreloadState.Ready)
        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isSameAs(view)
        assertThat(shadowOf(view).lastEvaluatedJavascript).contains(EC_READY_ID)
    }

    @Test
    fun `repeat ec ready does not re-notify ready`() {
        val states = mutableListOf<PreloadState>()

        CheckoutService.preload(url, activity, webMessageTransport) { states.add(it) }
        ShadowLooper.shadowMainLooper().idle()

        val view = CheckoutWebView.cachedPreloadViewForTesting()!!
        view.onEmbeddedCheckoutReady()
        view.onEmbeddedCheckoutReady()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(states).containsExactly(PreloadState.Loading, PreloadState.Ready)
    }

    @Test
    fun `ttl expiry on take transitions to expired`() {
        var now = 1_000L
        CheckoutWebView.cacheClock = object : PreloadCache.Clock() {
            override fun elapsedRealtime(): Long = now
        }
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()

        now += 5 * 60 * 1000L
        CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(preload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Expired))
    }

    @Test
    fun `changing carts reuses only the replacement preload`() {
        val firstUrl = "$url?cart=first"
        val secondUrl = "$url?cart=second"
        CheckoutService.preload(firstUrl, activity, webMessageTransport)
        ShadowLooper.shadowMainLooper().idle()
        val first = CheckoutWebView.cachedPreloadViewForTesting()!!
        first.onEmbeddedCheckoutReady()

        CheckoutService.preload(secondUrl, activity, webMessageTransport)
        ShadowLooper.shadowMainLooper().idle()
        val second = CheckoutWebView.cachedPreloadViewForTesting()!!
        second.onEmbeddedCheckoutReady()
        ShadowLooper.shadowMainLooper().idle()

        assertThat(shadowOf(first).wasDestroyCalled()).isTrue()
        assertThat(CheckoutWebView.checkoutViewFor(secondUrl, activity, webMessageTransport)).isSameAs(second)
        assertThat(shadowOf(second).lastLoadedUrl).contains("cart=second")

        val fresh = CheckoutWebView.checkoutViewFor(firstUrl, activity, webMessageTransport)
        ShadowLooper.shadowMainLooper().idle()
        assertThat(fresh).isNotSameAs(first).isNotSameAs(second)
        assertThat(shadowOf(fresh).lastLoadedUrl).contains("cart=first")
    }

    @Test
    fun `take with different key transitions displaced preload to idle`() {
        val otherUrl = "https://checkout.shopify.com/cart/999"
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()

        CheckoutWebView.checkoutViewFor(otherUrl, activity, webMessageTransport)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(preload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
    }

    @Test
    fun `stale take clears cache before notifying so reentrant preload survives`() {
        var now = 1_000L
        CheckoutWebView.cacheClock = object : PreloadCache.Clock() {
            override fun elapsedRealtime(): Long = now
        }
        CheckoutService.preload(url, activity, webMessageTransport) { state ->
            if (state == PreloadState.Idle(PreloadState.IdleReason.Expired)) {
                CheckoutService.preload(url, activity, webMessageTransport)
            }
        }
        ShadowLooper.shadowMainLooper().idle()

        now += 5 * 60 * 1000L
        CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isTrue()
    }

    @Config(sdk = [26])
    @Test
    fun `renderer termination after preload ttl transitions to expired`() {
        var now = 1_000L
        CheckoutWebView.cacheClock = object : PreloadCache.Clock() {
            override fun elapsedRealtime(): Long = now
        }
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.cachedPreloadViewForTesting()!!
        now += 5 * 60 * 1000L
        val detail = mock<RenderProcessGoneDetail> {
            whenever(it.didCrash()).thenReturn(false)
        }

        shadowOf(view).webViewClient.onRenderProcessGone(view, detail)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(preload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Expired))
    }

    @Config(sdk = [26])
    @Test
    fun `renderer termination empties backgrounded preload cache and transitions to failed`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.cachedPreloadViewForTesting()!!
        val detail = mock<RenderProcessGoneDetail> {
            whenever(it.didCrash()).thenReturn(false)
        }

        shadowOf(view).webViewClient.onRenderProcessGone(view, detail)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(preload.state).isEqualTo(
            PreloadState.Failed(
                PreloadState.FailureReason.WebContentUnavailable,
                "Web content process terminated.",
            ),
        )
    }

    @Config(sdk = [26])
    @Test
    fun `renderer termination of retained post-presentation checkout invalidates consumed preload handle`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport)
        view.markPresented()
        assertThat(CheckoutWebView.retainAfterPresentation(view)).isTrue()
        assertThat(view.isPreloadRequest).isFalse()
        val detail = mock<RenderProcessGoneDetail> {
            whenever(it.didCrash()).thenReturn(false)
        }

        shadowOf(view).webViewClient.onRenderProcessGone(view, detail)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(preload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
    }

    @Config(sdk = [26])
    @Test
    fun `renderer termination of a presented checkout past its ttl invalidates rather than expires the preload`() {
        var now = 1_000L
        CheckoutWebView.cacheClock = object : PreloadCache.Clock() {
            override fun elapsedRealtime(): Long = now
        }
        val states = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, webMessageTransport) { states.add(it) }
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport)
        view.markPresented()
        now += 10 * 60 * 1000L
        val detail = mock<RenderProcessGoneDetail> {
            whenever(it.didCrash()).thenReturn(false)
        }

        shadowOf(view).webViewClient.onRenderProcessGone(view, detail)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(states).containsExactly(PreloadState.Loading)
        assertThat(CheckoutWebView.retainAfterPresentation(view)).isFalse()
        assertThat(states).containsExactly(
            PreloadState.Loading,
            PreloadState.Idle(PreloadState.IdleReason.Invalidated),
        )
    }

    @Test
    fun `http error fails the preload and presenting the same URL loads a fresh checkout`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.cachedPreloadViewForTesting()!!

        val request = mock<WebResourceRequest> {
            whenever(it.isForMainFrame).thenReturn(true)
            whenever(it.url).thenReturn(Uri.parse(url))
        }
        val response = mock<WebResourceResponse> {
            whenever(it.statusCode).thenReturn(500)
            whenever(it.reasonPhrase).thenReturn("Internal Server Error")
            whenever(it.responseHeaders).thenReturn(mapOf("cf-mitigated" to "block"))
        }
        shadowOf(view).webViewClient.onReceivedHttpError(view, request, response)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(preload.state)
            .isEqualTo(
                PreloadState.Failed(
                    PreloadState.FailureReason.HttpError(500),
                    "HTTP response returned status code 500.",
                ),
            )

        val fresh = CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport)
        ShadowLooper.shadowMainLooper().idle()
        assertThat(fresh).isNotSameAs(view)
        assertThat(fresh.isPreloadRequest).isFalse()
        assertThat(shadowOf(fresh).lastLoadedUrl).startsWith(url)
    }

    @Test
    fun `cloudflare managed challenge discards backgrounded preload without checkout failure`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.cachedPreloadViewForTesting()!!
        val listener = mock<CheckoutWebViewListener>()
        view.setListener(listener)
        clearInvocations(listener)
        val request = mock<WebResourceRequest> {
            whenever(it.isForMainFrame).thenReturn(true)
            whenever(it.url).thenReturn(Uri.parse(url))
        }
        val response = mock<WebResourceResponse> {
            whenever(it.statusCode).thenReturn(403)
            whenever(it.reasonPhrase).thenReturn("Forbidden")
            whenever(it.responseHeaders).thenReturn(mapOf("CF-MITIGATED" to "  ChAlLeNgE\t"))
        }

        shadowOf(view).webViewClient.onReceivedHttpError(view, request, response)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(preload.state)
            .isEqualTo(
                PreloadState.Failed(
                    PreloadState.FailureReason.HttpError(403),
                    "HTTP response returned status code 403.",
                ),
            )
        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isNull()
        verifyNoInteractions(listener)
    }

    @Test
    fun `cloudflare managed challenge renders for presented preload`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport)
        view.markPresented()
        val listener = mock<CheckoutWebViewListener>()
        view.setListener(listener)
        clearInvocations(listener)
        val request = mock<WebResourceRequest> {
            whenever(it.isForMainFrame).thenReturn(true)
            whenever(it.url).thenReturn(Uri.parse(url))
        }
        val response = mock<WebResourceResponse> {
            whenever(it.statusCode).thenReturn(403)
            whenever(it.reasonPhrase).thenReturn("Forbidden")
            whenever(it.responseHeaders).thenReturn(mapOf("cf-mitigated" to "challenge"))
        }

        shadowOf(view).webViewClient.onReceivedHttpError(view, request, response)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(preload.state).isEqualTo(PreloadState.Loading)
        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isSameAs(view)
        verifyNoInteractions(listener)
    }

    @Test
    fun `cloudflare subframe challenge does not discard backgrounded preload`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.cachedPreloadViewForTesting()!!
        val listener = mock<CheckoutWebViewListener>()
        view.setListener(listener)
        clearInvocations(listener)
        val request = mock<WebResourceRequest> {
            whenever(it.isForMainFrame).thenReturn(false)
            whenever(it.url).thenReturn(Uri.parse(url))
        }
        val response = mock<WebResourceResponse> {
            whenever(it.statusCode).thenReturn(403)
            whenever(it.reasonPhrase).thenReturn("Forbidden")
            whenever(it.responseHeaders).thenReturn(mapOf("cf-mitigated" to "challenge"))
        }

        shadowOf(view).webViewClient.onReceivedHttpError(view, request, response)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(preload.state).isEqualTo(PreloadState.Loading)
        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isSameAs(view)
        verifyNoInteractions(listener)
    }

    @Test
    fun `http failure callback can start a replacement preload`() {
        val replacementStates = mutableListOf<PreloadState>()
        var replacement: CheckoutPreload? = null
        val preload = CheckoutService.preload(url, activity, webMessageTransport) { state ->
            if (state is PreloadState.Failed) {
                replacement = CheckoutService.preload(url, activity, webMessageTransport) {
                    replacementStates.add(it)
                }
            }
        }!!
        ShadowLooper.shadowMainLooper().idle()
        val failedView = CheckoutWebView.cachedPreloadViewForTesting()!!
        val request = mock<WebResourceRequest> {
            whenever(it.isForMainFrame).thenReturn(true)
            whenever(it.url).thenReturn(Uri.parse(url))
        }
        val response = mock<WebResourceResponse> {
            whenever(it.statusCode).thenReturn(500)
            whenever(it.reasonPhrase).thenReturn("Internal Server Error")
        }

        shadowOf(failedView).webViewClient.onReceivedHttpError(failedView, request, response)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(preload.state)
            .isEqualTo(
                PreloadState.Failed(
                    PreloadState.FailureReason.HttpError(500),
                    "HTTP response returned status code 500.",
                ),
            )
        assertThat(replacement).isNotNull()
        val replayedStates = mutableListOf<PreloadState>()
        preload.listener = PreloadStateListener { replayedStates.add(it) }
        assertThat(replayedStates).containsExactly(preload.state)

        val replacementView = CheckoutWebView.cachedPreloadViewForTesting()
        assertThat(replacementView).isNotNull().isNotSameAs(failedView)
        replacementView!!.onEmbeddedCheckoutReady()
        ShadowLooper.shadowMainLooper().idle()
        assertThat(replacementStates).containsExactly(PreloadState.Loading, PreloadState.Ready)
    }

    @Test
    fun `navigation error transitions cached preload to failed`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.cachedPreloadViewForTesting()!!

        val request = mock<WebResourceRequest> {
            whenever(it.isForMainFrame).thenReturn(true)
            whenever(it.url).thenReturn(Uri.parse(url))
        }
        val error = mock<WebResourceError> {
            whenever(it.errorCode).thenReturn(-1)
            whenever(it.description).thenReturn("net error")
        }
        shadowOf(view).webViewClient.onReceivedError(view, request, error)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(preload.state)
            .isEqualTo(
                PreloadState.Failed(
                    PreloadState.FailureReason.NavigationFailed,
                    "Navigation failed (error code: -1).",
                ),
            )
    }

    @Test
    fun `navigation error after presentation reports invalidated at dismissal instead of failing it`() {
        val preload = CheckoutService.preload(url, activity, webMessageTransport)!!
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport)
        view.markPresented()

        val request = mock<WebResourceRequest> {
            whenever(it.isForMainFrame).thenReturn(true)
            whenever(it.url).thenReturn(Uri.parse(url))
        }
        val error = mock<WebResourceError> {
            whenever(it.errorCode).thenReturn(-1)
            whenever(it.description).thenReturn("net error")
        }
        shadowOf(view).webViewClient.onReceivedError(view, request, error)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(preload.state).isEqualTo(PreloadState.Loading)
        assertThat(CheckoutWebView.retainAfterPresentation(view)).isFalse()
        assertThat(preload.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
    }

    @Test
    fun `completion while presented reports invalidated at dismissal`() {
        val states = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, webMessageTransport) { states.add(it) }
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport)
        view.markPresented()
        view.onEmbeddedCheckoutReady()
        ShadowLooper.shadowMainLooper().idle()

        CheckoutWebView.evictForCompletion(view)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(states).containsExactly(PreloadState.Loading, PreloadState.Ready)
        assertThat(CheckoutWebView.retainAfterPresentation(view)).isFalse()
        assertThat(states).containsExactly(
            PreloadState.Loading,
            PreloadState.Ready,
            PreloadState.Idle(PreloadState.IdleReason.Invalidated),
        )
    }

    @Test
    fun `preloading again while presented drops the state held for the previous checkout`() {
        val firstStates = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, webMessageTransport) { firstStates.add(it) }
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport)
        view.markPresented()
        CheckoutWebView.evictForCompletion(view)
        ShadowLooper.shadowMainLooper().idle()

        val secondStates = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, webMessageTransport) { secondStates.add(it) }
        ShadowLooper.shadowMainLooper().idle()
        assertThat(CheckoutWebView.retainAfterPresentation(view)).isFalse()

        assertThat(firstStates).containsExactly(PreloadState.Loading)
        assertThat(secondStates).containsExactly(PreloadState.Loading)
        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isTrue()
    }

    @Test
    fun `invalid preload while another is presented reports its failure immediately`() {
        val firstStates = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, webMessageTransport) { firstStates.add(it) }
        ShadowLooper.shadowMainLooper().idle()
        val view = CheckoutWebView.checkoutViewFor(url, activity, webMessageTransport)
        view.markPresented()

        val secondStates = mutableListOf<PreloadState>()
        CheckoutService.preload("http://shopify.com/checkouts/cn/123", activity, webMessageTransport) {
            secondStates.add(it)
        }
        ShadowLooper.shadowMainLooper().idle()

        assertThat(secondStates).singleElement().isInstanceOf(PreloadState.Failed::class.java)
        assertThat(CheckoutWebView.retainAfterPresentation(view)).isFalse()
        assertThat(firstStates).containsExactly(PreloadState.Loading)
        assertThat(secondStates).hasSize(1)
    }

    @Test
    fun `navigation failure callback can start a replacement preload`() {
        val replacementStates = mutableListOf<PreloadState>()
        var replacement: CheckoutPreload? = null
        val preload = CheckoutService.preload(url, activity, webMessageTransport) { state ->
            if (state is PreloadState.Failed) {
                replacement = CheckoutService.preload(url, activity, webMessageTransport) {
                    replacementStates.add(it)
                }
            }
        }!!
        ShadowLooper.shadowMainLooper().idle()
        val failedView = CheckoutWebView.cachedPreloadViewForTesting()!!
        val request = mock<WebResourceRequest> {
            whenever(it.isForMainFrame).thenReturn(true)
            whenever(it.url).thenReturn(Uri.parse(url))
        }
        val error = mock<WebResourceError> {
            whenever(it.errorCode).thenReturn(-1)
            whenever(it.description).thenReturn("net error")
        }

        shadowOf(failedView).webViewClient.onReceivedError(failedView, request, error)
        ShadowLooper.shadowMainLooper().idle()

        assertThat(preload.state)
            .isEqualTo(
                PreloadState.Failed(
                    PreloadState.FailureReason.NavigationFailed,
                    "Navigation failed (error code: -1).",
                ),
            )
        assertThat(replacement).isNotNull()
        val replacementView = CheckoutWebView.cachedPreloadViewForTesting()
        assertThat(replacementView).isNotNull().isNotSameAs(failedView)
        replacementView!!.onEmbeddedCheckoutReady()
        ShadowLooper.shadowMainLooper().idle()
        assertThat(replacementStates).containsExactly(PreloadState.Loading, PreloadState.Ready)
    }

    @Test
    fun `second checkout for same URL past ttl holds expired until presented preload is dismissed`() =
        assertHeldStateOnDismissal(PreloadState.IdleReason.Expired) { _, _ -> }

    @Test
    fun `completion of a presented preload with an expired held state reports invalidated at dismissal`() =
        assertProtocolHeldState(PreloadState.IdleReason.Invalidated, EC_COMPLETE_MESSAGE)

    @Test
    fun `completion in a second checkout for the same URL updates an expired held state to invalidated`() =
        assertProtocolHeldState(PreloadState.IdleReason.Invalidated, EC_COMPLETE_MESSAGE, onSecond = true)

    @Config(sdk = [26])
    @Test
    fun `renderer termination of a presented preload with an expired held state reports invalidated at dismissal`() =
        assertHeldStateOnDismissal(PreloadState.IdleReason.Invalidated) { first, _ -> terminateRenderer(first) }

    @Test
    fun `terminal ec error of a presented preload with an expired held state reports invalidated while main queue is held`() =
        assertProtocolHeldState(PreloadState.IdleReason.Invalidated, EC_ERROR_MESSAGE)

    @Test
    fun `terminal ec error of a presented preload with an expired held state reports invalidated after main queue drains`() =
        assertProtocolHeldState(PreloadState.IdleReason.Invalidated, EC_ERROR_MESSAGE, drainMain = true)

    @Test
    fun `terminal ec error of a presented preload still in cache discards it as invalidated while main queue is held`() {
        val transport = CheckoutCompletionCacheTest.ProtocolThreadTransport(sourceOrigin = CHECKOUT_ORIGIN)
        val states = preloadObserved(transport)
        val first = ShopifyCheckout.create(url, activity, transport) {}
        val failedView = first.currentWebView()
        ShadowLooper.shadowMainLooper().idle()
        transport.receiveOnProtocolThread(EC_ERROR_MESSAGE)
        first.destroy()
        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(shadowOf(failedView).wasDestroyCalled()).isTrue()
        assertThat(states).containsExactly(PreloadState.Loading, PreloadState.Idle(PreloadState.IdleReason.Invalidated))
        ShadowLooper.shadowMainLooper().idle()
        assertThat(states).hasSize(2)
    }

    @Test
    fun `background preload with queued terminal ec error is skipped on take and still reports failed`() {
        val transport = CheckoutCompletionCacheTest.ProtocolThreadTransport(sourceOrigin = CHECKOUT_ORIGIN)
        val states = preloadObserved(transport)
        val failedView = CheckoutWebView.cachedPreloadViewForTesting()!!
        transport.receiveOnProtocolThread(EC_ERROR_MESSAGE)
        val opened = ShopifyCheckout.create(url, activity, FakeWebMessageTransport()) {}
        ShadowLooper.shadowMainLooper().idle()
        assertThat(opened.currentWebView()).isNotSameAs(failedView)
        assertThat(shadowOf(failedView).wasDestroyCalled()).isTrue()
        assertThat(states).containsExactly(
            PreloadState.Loading,
            PreloadState.Failed(PreloadState.FailureReason.ProtocolError, "Checkout sent a terminal protocol error."),
        )
        opened.destroy()
    }

    @Test
    fun `navigation error of a presented preload with an expired held state reports invalidated at dismissal`() =
        assertHeldStateOnDismissal(PreloadState.IdleReason.Invalidated) { first, _ ->
            val view = first.currentWebView()
            val req = mock<WebResourceRequest> {
                whenever(it.isForMainFrame).thenReturn(true)
                whenever(it.url).thenReturn(Uri.parse(url))
            }
            val err = mock<WebResourceError> { whenever(it.description).thenReturn("net error") }
            shadowOf(view).webViewClient.onReceivedError(view, req, err)
            ShadowLooper.shadowMainLooper().idle()
        }

    @Config(sdk = [26])
    @Test
    fun `failure of a second checkout does not overwrite another view's expired held state`() =
        assertHeldStateOnDismissal(PreloadState.IdleReason.Expired) { _, second -> terminateRenderer(second) }

    @Test
    fun `terminal ec error of a second checkout does not overwrite another view's expired held state`() =
        assertProtocolHeldState(PreloadState.IdleReason.Expired, EC_ERROR_MESSAGE, onSecond = true)

    private fun terminateRenderer(checkout: ShopifyCheckout) {
        checkout.currentWebView().let { shadowOf(it).webViewClient.onRenderProcessGone(it, mock()) }
        ShadowLooper.shadowMainLooper().idle()
    }

    private fun preloadObserved(transport: WebMessageTransport): List<PreloadState> = mutableListOf<PreloadState>().also { states ->
        CheckoutService.preload(url, activity, transport) { states += it }
        ShadowLooper.shadowMainLooper().idle()
    }

    private fun assertProtocolHeldState(
        expected: PreloadState.IdleReason,
        message: String,
        onSecond: Boolean = false,
        drainMain: Boolean = false,
    ) {
        val transport = CheckoutCompletionCacheTest.ProtocolThreadTransport(sourceOrigin = CHECKOUT_ORIGIN)
        val (first, second) = if (onSecond) webMessageTransport to transport else transport to FakeWebMessageTransport()
        assertHeldStateOnDismissal(expected, first, second) { _, _ ->
            transport.receiveOnProtocolThread(message)
            if (drainMain) ShadowLooper.shadowMainLooper().idle()
        }
    }

    private fun assertHeldStateOnDismissal(
        expected: PreloadState.IdleReason,
        firstTransport: WebMessageTransport = webMessageTransport,
        secondTransport: WebMessageTransport = FakeWebMessageTransport(),
        action: (first: ShopifyCheckout, second: ShopifyCheckout) -> Unit,
    ) {
        var now = 1_000L
        CheckoutWebView.cacheClock = object : PreloadCache.Clock() {
            override fun elapsedRealtime(): Long = now
        }
        val states = preloadObserved(firstTransport)
        val first = ShopifyCheckout.create(url, activity, firstTransport) {}
        ShadowLooper.shadowMainLooper().idle()
        now += 5 * 60 * 1000L
        val second = ShopifyCheckout.create(url, activity, secondTransport) {}
        ShadowLooper.shadowMainLooper().idle()
        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        action(first, second)
        assertThat(states).containsExactly(PreloadState.Loading)
        first.destroy()
        second.destroy()
        assertThat(states).containsExactly(PreloadState.Loading, PreloadState.Idle(expected))
        ShadowLooper.shadowMainLooper().idle()
        assertThat(states).hasSize(2)
    }

    private fun callbackOnlyPreload(states: MutableList<PreloadState>): WeakReference<CheckoutPreload> {
        val preload = CheckoutService.preload(url, activity, webMessageTransport) { states.add(it) }!!
        ShadowLooper.shadowMainLooper().idle()
        return WeakReference(preload)
    }

    private fun forceGarbageCollection() {
        repeat(10) {
            System.gc()
            System.runFinalization()
            Thread.yield()
        }
    }

    /**
     * Delivers `ec.ready` to the production protocol thread, then `ec.messages.change` as a marker.
     * Robolectric has no WebMessageListener, so the fake registers the listener, and the production
     * transport removes it and sends the replies. The protocol thread handles messages in order, so
     * the reply to `ec.ready` reaches the main thread before the marker's handler. Only main-thread
     * work that is due runs: the main looper's clock does not move, so a delayed preload expiry does
     * not run.
     */
    private class ProtocolThreadTransport(
        private val transport: FakeWebMessageTransport = FakeWebMessageTransport(),
    ) : WebMessageTransport by transport {
        override fun detach(webView: WebView, jsObjectName: String) {
            transport.detach(webView, jsObjectName)
            WebMessageListenerTransport.detach(webView, jsObjectName)
        }

        override fun send(webView: WebView, targetObjectName: String, message: String) {
            WebMessageListenerTransport.send(webView, targetObjectName, message)
        }

        fun receiveReadyOnProtocolThread(view: CheckoutWebView) {
            var markerHandled = false
            view.setClient(CheckoutProtocol.Client().on(CheckoutProtocol.messagesChange) { markerHandled = true })
            transport.dispatchMessage(EC_READY_MESSAGE)
            transport.dispatchMessage(MARKER_MESSAGE)
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(PROTOCOL_THREAD_TIMEOUT_SECONDS)
            while (!markerHandled && System.nanoTime() < deadline) {
                ShadowLooper.shadowMainLooper().idle()
                Thread.sleep(PROTOCOL_THREAD_POLL_MILLIS)
            }
            assertThat(markerHandled).describedAs("protocol thread marker").isTrue()
        }
    }

    private companion object {
        const val CHECKOUT_ORIGIN = "https://checkout.shopify.com"
        const val EC_READY_ID = "ready-1"
        const val EC_READY_MESSAGE = """{"jsonrpc":"2.0","method":"ec.ready","id":"$EC_READY_ID","params":{"delegate":[]}}"""
        const val EC_COMPLETE_MESSAGE = """{"jsonrpc":"2.0","method":"ec.complete","params":{"checkout":{""" +
            """"id":"chk1","currency":"USD","status":"completed","line_items":[],"links":[],"totals":[],""" +
            """"ucp":{"payment_handlers":{},"version":"${CheckoutProtocol.SPEC_VERSION}"}}}}"""
        const val EC_ERROR_MESSAGE = """{"jsonrpc":"2.0","method":"ec.error","params":{"error":{""" +
            """"ucp":{"version":"${CheckoutProtocol.SPEC_VERSION}","status":"error"},""" +
            """"messages":[{"type":"error","code":"cart_completed","content":"Session failed","severity":"unrecoverable"}]}}}"""
        const val MARKER_MESSAGE = """{"jsonrpc":"2.0","method":"ec.messages.change","params":{"checkout":""" +
            """{"id":"chk1","currency":"USD","status":"incomplete","line_items":[],"totals":[],"links":[],""" +
            """"ucp":{"payment_handlers":{},"version":"1.0"}}}}"""
        const val PROTOCOL_THREAD_TIMEOUT_SECONDS = 5L
        const val PROTOCOL_THREAD_POLL_MILLIS = 10L
    }
}
