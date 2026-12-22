package com.shopify.checkoutkit.checkout

import android.net.Uri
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
import com.shopify.checkoutkit.internal.web.WebMessageTransport
import org.assertj.core.api.Assertions.assertThat
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.kotlin.mock
import org.mockito.kotlin.whenever
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
class PresentedHeldPreloadReadyTest {

    private lateinit var activity: ComponentActivity
    private lateinit var initialConfiguration: Configuration
    private val checkouts = mutableListOf<ShopifyCheckout>()
    private val url = "https://checkout.shopify.com/cart/first"
    private val otherUrl = "https://checkout.shopify.com/cart/second"

    @Before
    fun setUp() {
        CheckoutTelemetry.overrideRecorderForTesting(NoOpTestCheckoutTelemetryRecorder)
        initialConfiguration = ShopifyCheckout.getConfiguration()
        CheckoutWebView.clearCache()
        ShadowLooper.shadowMainLooper().idle()
        ShopifyCheckout.configure { it.preloading = Preloading(enabled = true) }
        activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
    }

    @After
    fun tearDown() {
        checkouts.forEach(ShopifyCheckout::destroy)
        checkouts.clear()
        CheckoutWebView.clearCache()
        ShadowLooper.shadowMainLooper().idle()
        CheckoutWebView.cacheClock = PreloadCache.Clock()
        ShopifyCheckout.configure {
            it.preloading = initialConfiguration.preloading
            it.appearance = initialConfiguration.appearance
        }
        CheckoutTelemetry.overrideRecorderForTesting(null)
    }

    @Test
    fun `presented loading preload held by clearPreload reports Ready and Idle on dismissal`() {
        assertHeldPreloadReportsReady { ShopifyCheckout.clearPreload() }
    }

    @Test
    fun `presented loading preload held by configure reports Ready and Idle on dismissal`() {
        assertHeldPreloadReportsReady { ShopifyCheckout.configure {} }
    }

    @Test
    fun `presented loading preload held by another checkout reports Ready only for the presented view`() {
        val secondTransport = ProtocolThreadTransport()
        assertHeldPreloadReportsReady(
            hold = { createCheckout(otherUrl, secondTransport) },
            beforeReady = { states ->
                secondTransport.receiveOnProtocolThread(EC_READY_MESSAGE)
                assertThat(states).containsExactly(PreloadState.Loading)
            },
        )
    }

    @Test
    fun `presented loading preload held past its ttl reports Ready and Expired on dismissal`() {
        var now = 1_000L
        CheckoutWebView.cacheClock = object : PreloadCache.Clock() {
            override fun elapsedRealtime(): Long = now
        }
        assertHeldPreloadReportsReady(
            expectedIdleReason = PreloadState.IdleReason.Expired,
            hold = {
                now += PRELOAD_TTL_MS
                createCheckout(url, ProtocolThreadTransport())
            },
        )
    }

    @Test
    fun `completed presented preload ignores late Ready before dismissal`() {
        assertLateReadyIgnored { (_, transport, _) ->
            transport.queueOnProtocolThread(EC_COMPLETE_MESSAGE, EC_READY_NOTIFICATION)
        }
        assertLateReadyIgnored { (_, transport, _) ->
            ShopifyCheckout.clearPreload()
            ShadowLooper.shadowMainLooper().idle()
            transport.queueOnProtocolThread(EC_COMPLETE_MESSAGE, EC_READY_NOTIFICATION)
        }
    }

    @Test
    fun `held presented preload ignores late Ready after a second checkout completes the same cart`() {
        var now = 1_000L
        CheckoutWebView.cacheClock = object : PreloadCache.Clock() {
            override fun elapsedRealtime(): Long = now
        }
        assertLateReadyIgnored { (_, firstTransport, _) ->
            now += PRELOAD_TTL_MS
            val secondTransport = ProtocolThreadTransport()
            createCheckout(url, secondTransport)
            ShadowLooper.shadowMainLooper().idle()
            assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
            secondTransport.queueOnProtocolThread(EC_COMPLETE_MESSAGE)
            firstTransport.queueOnProtocolThread(EC_READY_NOTIFICATION)
        }
        CheckoutWebView.cacheClock = PreloadCache.Clock()

        assertLateReadyIgnored { (_, firstTransport, _) ->
            ShopifyCheckout.configure { it.appearance = CheckoutAppearance.App(ColorScheme.Dark()) }
            ShadowLooper.shadowMainLooper().idle()
            assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
            val secondTransport = ProtocolThreadTransport()
            createCheckout(url, secondTransport)
            ShadowLooper.shadowMainLooper().idle()
            firstTransport.queueOnProtocolThread(EC_READY_NOTIFICATION)
            secondTransport.queueOnProtocolThread(EC_COMPLETE_MESSAGE)
        }
    }

    @Test
    fun `held presented preload still reports Ready after a second checkout completes a different cart`() {
        val secondTransport = ProtocolThreadTransport()
        assertHeldPreloadReportsReady(
            hold = { createCheckout(otherUrl, secondTransport) },
            beforeReady = { states ->
                secondTransport.receiveOnProtocolThread(EC_COMPLETE_MESSAGE)
                assertThat(states).containsExactly(PreloadState.Loading)
            },
        )
    }

    @Test
    fun `presented preload that failed with ec error ignores late Ready before dismissal`() {
        assertLateReadyIgnored { (_, transport, _) ->
            transport.queueOnProtocolThread(EC_ERROR_MESSAGE, EC_READY_NOTIFICATION)
        }
        assertLateReadyIgnored { (_, transport, _) ->
            ShopifyCheckout.clearPreload()
            ShadowLooper.shadowMainLooper().idle()
            transport.queueOnProtocolThread(EC_ERROR_MESSAGE, EC_READY_NOTIFICATION)
        }
    }

    @Config(sdk = [26])
    @Test
    fun `presented preload that failed with render process gone ignores late Ready before dismissal`() {
        assertLateReadyIgnored { (checkout, transport, _) ->
            val view = checkout.currentWebView()
            val detail = mock<RenderProcessGoneDetail> { whenever(it.didCrash()).thenReturn(false) }
            shadowOf(view).webViewClient.onRenderProcessGone(view, detail)
            ShadowLooper.shadowMainLooper().idle()
            transport.receiveOnProtocolThread(EC_READY_MESSAGE)
        }
    }

    @Test
    fun `presented preload that failed with navigation or HTTP error ignores late Ready before dismissal`() {
        val request = mock<WebResourceRequest> {
            whenever(it.isForMainFrame).thenReturn(true)
            whenever(it.url).thenReturn(Uri.parse(url))
        }
        assertLateReadyIgnored { (checkout, transport, _) ->
            val view = checkout.currentWebView()
            val error = mock<WebResourceError> {
                whenever(it.errorCode).thenReturn(-1)
                whenever(it.description).thenReturn("net error")
            }
            shadowOf(view).webViewClient.onReceivedError(view, request, error)
            ShadowLooper.shadowMainLooper().idle()
            transport.receiveOnProtocolThread(EC_READY_MESSAGE)
        }
        assertLateReadyIgnored { (checkout, transport, _) ->
            val view = checkout.currentWebView()
            val response = mock<WebResourceResponse> {
                whenever(it.statusCode).thenReturn(500)
                whenever(it.reasonPhrase).thenReturn("Internal Server Error")
            }
            ShopifyCheckout.clearPreload()
            ShadowLooper.shadowMainLooper().idle()
            shadowOf(view).webViewClient.onReceivedHttpError(view, request, response)
            ShadowLooper.shadowMainLooper().idle()
            transport.receiveOnProtocolThread(EC_READY_MESSAGE)
        }
    }

    @Test
    fun `dismissed or superseded held preload ignores late Ready`() {
        val (dismissedCheckout, dismissedTransport, dismissedStates) = presentLoadingPreload()
        ShopifyCheckout.clearPreload()
        ShadowLooper.shadowMainLooper().idle()
        // Queue ec.ready without draining the main looper so dismissal runs before Ready reaches the cache.
        dismissedTransport.queueOnProtocolThread(EC_READY_NOTIFICATION)
        dismissedCheckout.destroy()
        ShadowLooper.shadowMainLooper().idle()
        assertThat(dismissedStates).containsExactly(
            PreloadState.Loading,
            PreloadState.Idle(PreloadState.IdleReason.Invalidated),
        )

        val (firstCheckout, firstTransport, firstStates) = presentLoadingPreload()
        ShopifyCheckout.clearPreload()
        ShadowLooper.shadowMainLooper().idle()
        val secondStates = mutableListOf<PreloadState>()
        CheckoutService.preload(otherUrl, activity, ProtocolThreadTransport()) { secondStates += it }
        ShadowLooper.shadowMainLooper().idle()
        firstTransport.receiveOnProtocolThread(EC_READY_MESSAGE)
        firstCheckout.destroy()
        ShadowLooper.shadowMainLooper().idle()
        assertThat(firstStates).containsExactly(PreloadState.Loading)
        assertThat(secondStates).containsExactly(PreloadState.Loading)
    }

    private data class PresentedPreload(
        val checkout: ShopifyCheckout,
        val transport: ProtocolThreadTransport,
        val states: MutableList<PreloadState>,
    )

    private fun assertHeldPreloadReportsReady(
        expectedIdleReason: PreloadState.IdleReason = PreloadState.IdleReason.Invalidated,
        beforeReady: (List<PreloadState>) -> Unit = {},
        hold: () -> Unit,
    ) {
        val (checkout, transport, states) = presentLoadingPreload()
        hold()
        ShadowLooper.shadowMainLooper().idle()
        assertThat(CheckoutWebView.hasCacheEntryForTesting()).isFalse()
        assertThat(states).containsExactly(PreloadState.Loading)
        beforeReady(states)

        transport.receiveOnProtocolThread(EC_READY_MESSAGE)
        assertThat(states).containsExactly(PreloadState.Loading, PreloadState.Ready)

        checkout.destroy()
        ShadowLooper.shadowMainLooper().idle()
        assertThat(states).containsExactly(
            PreloadState.Loading,
            PreloadState.Ready,
            PreloadState.Idle(expectedIdleReason),
        )
    }

    private fun assertLateReadyIgnored(trigger: (PresentedPreload) -> Unit) {
        val preload = presentLoadingPreload()
        trigger(preload)
        ShadowLooper.shadowMainLooper().idle()
        assertThat(preload.states).containsExactly(PreloadState.Loading)

        preload.checkout.destroy()
        ShadowLooper.shadowMainLooper().idle()
        assertThat(preload.states).containsExactly(
            PreloadState.Loading,
            PreloadState.Idle(PreloadState.IdleReason.Invalidated),
        )
    }

    private fun presentLoadingPreload(): PresentedPreload {
        val transport = ProtocolThreadTransport()
        val states = mutableListOf<PreloadState>()
        CheckoutService.preload(url, activity, transport) { states += it }
        ShadowLooper.shadowMainLooper().idle()
        val checkout = createCheckout(url, transport)
        ShadowLooper.shadowMainLooper().idle()
        assertThat(states).containsExactly(PreloadState.Loading)
        return PresentedPreload(checkout, transport, states)
    }

    private fun createCheckout(checkoutUrl: String, transport: WebMessageTransport): ShopifyCheckout =
        ShopifyCheckout.create(checkoutUrl, activity, transport) {}.also(checkouts::add)

    private class ProtocolThreadTransport(
        private val transport: FakeWebMessageTransport = FakeWebMessageTransport(),
    ) : WebMessageTransport by transport {
        private val replies = LinkedBlockingQueue<String>()

        override fun send(webView: WebView, targetObjectName: String, message: String) {
            replies.add(message)
        }

        fun receiveOnProtocolThread(vararg messages: String) {
            messages.forEach { transport.dispatchMessage(it, sourceOrigin = CHECKOUT_ORIGIN) }
            transport.dispatchMessage(PROBE_REQUEST, sourceOrigin = CHECKOUT_ORIGIN)
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(PROTOCOL_THREAD_TIMEOUT_SECONDS)
            while (true) {
                ShadowLooper.shadowMainLooper().idle()
                val reply = replies.poll(PROTOCOL_THREAD_POLL_MILLIS, TimeUnit.MILLISECONDS)
                if (reply != null && reply.contains(PROBE_ID)) {
                    ShadowLooper.shadowMainLooper().idle()
                    return
                }
                assertThat(deadline - System.nanoTime()).describedAs("protocol thread probe reply").isPositive()
            }
        }

        fun queueOnProtocolThread(vararg messages: String) {
            messages.forEach { transport.dispatchMessage(it, sourceOrigin = CHECKOUT_ORIGIN) }
            transport.dispatchMessage(PROBE_REQUEST, sourceOrigin = CHECKOUT_ORIGIN)
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(PROTOCOL_THREAD_TIMEOUT_SECONDS)
            while (true) {
                val remaining = deadline - System.nanoTime()
                assertThat(remaining).describedAs("protocol thread probe reply").isPositive()
                val reply = replies.poll(remaining, TimeUnit.NANOSECONDS)
                if (reply != null && reply.contains(PROBE_ID)) return
            }
        }
    }

    private companion object {
        const val CHECKOUT_ORIGIN = "https://checkout.shopify.com"
        const val PRELOAD_TTL_MS = 5 * 60 * 1000L
        const val PROTOCOL_THREAD_TIMEOUT_SECONDS = 5L
        const val PROTOCOL_THREAD_POLL_MILLIS = 10L
        const val PROBE_ID = "protocol-thread-probe"
        const val PROBE_REQUEST = """{"jsonrpc":"2.0","id":"$PROBE_ID","method":"unknownMethod"}"""
        const val EC_READY_MESSAGE =
            """{"jsonrpc":"2.0","method":"ec.ready","id":"ready-1","params":{"delegate":[]}}"""
        const val EC_READY_NOTIFICATION =
            """{"jsonrpc":"2.0","method":"ec.ready","params":{"delegate":[]}}"""
        val EC_COMPLETE_MESSAGE = """
            {"jsonrpc":"2.0","method":"ec.complete","params":{"checkout":{
              "id":"checkout-example","currency":"USD","status":"completed",
              "line_items":[],"links":[],"totals":[],
              "ucp":{"payment_handlers":{},"version":"${CheckoutProtocol.SPEC_VERSION}"}
            }}}
        """.trimIndent()
        val EC_ERROR_MESSAGE = """
            {"jsonrpc":"2.0","method":"ec.error","params":{"error":{
              "ucp":{"status":"error","version":"${CheckoutProtocol.SPEC_VERSION}"},
              "messages":[{"type":"error","code":"cart_completed","content":"Complete","severity":"unrecoverable"}]
            }}}
        """.trimIndent()
    }
}
