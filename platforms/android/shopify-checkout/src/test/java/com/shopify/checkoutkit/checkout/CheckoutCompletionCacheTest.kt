package com.shopify.checkoutkit.checkout
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import android.widget.RelativeLayout
import androidx.activity.ComponentActivity
import androidx.core.view.children
import com.shopify.checkoutkit.internal.protocol.CheckoutProtocol
import com.shopify.checkoutkit.internal.protocol.EmbeddedCheckoutProtocolBridge
import com.shopify.checkoutkit.internal.telemetry.CheckoutTelemetry
import com.shopify.checkoutkit.internal.web.CheckoutWebView
import com.shopify.checkoutkit.internal.web.CheckoutWebViewListener
import com.shopify.checkoutkit.internal.web.WebMessageTransport
import org.assertj.core.api.Assertions.assertThat
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import java.util.concurrent.Executor
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
class CheckoutCompletionCacheTest {
    private lateinit var activity: ComponentActivity
    private lateinit var initialConfiguration: Configuration
    private val views = mutableListOf<CheckoutWebView>()
    private val checkouts = mutableListOf<ShopifyCheckout>()
    private val checkoutUrl = "https://example.com/cart/checkout-example"
    private val nextCheckoutUrl = "https://example.com/cart/next-checkout-example"

    @Before
    fun setUp() {
        CheckoutTelemetry.overrideRecorderForTesting(NoOpTestCheckoutTelemetryRecorder)
        initialConfiguration = ShopifyCheckout.getConfiguration()
        CheckoutWebView.clearCache()
        shadowOf(Looper.getMainLooper()).idle()
        ShopifyCheckout.configure { it.preloading = Preloading(enabled = true) }
        activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
    }

    @After
    fun tearDown() {
        checkouts.forEach(ShopifyCheckout::destroy)
        CheckoutWebView.clearCache()
        views.distinct().forEach { view ->
            if (!shadowOf(view).wasDestroyCalled()) {
                view.markDismissed()
                view.destroy()
            }
        }
        shadowOf(Looper.getMainLooper()).idle()
        ShopifyCheckout.configure {
            it.preloading = initialConfiguration.preloading
            it.appearance = initialConfiguration.appearance
        }
        CheckoutTelemetry.overrideRecorderForTesting(null)
    }

    @Test
    fun `completion preserves a different checkout preloaded by the lifecycle callback`() {
        val completed = presentCheckout()
        var nextPreload: CheckoutWebView? = null
        val bridge = bridge(completed) { nextPreload = preload(nextCheckoutUrl) }

        bridge.receiveMessage(completionMessage)
        shadowOf(Looper.getMainLooper()).idle()

        assertThat(nextPreload).isNotNull()
        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isSameAs(nextPreload)
        assertThat(shadowOf(requireNotNull(nextPreload)).wasDestroyCalled()).isFalse()
    }

    @Test
    fun `completion evicts a same-checkout replacement preloaded by the lifecycle callback`() {
        val completed = presentCheckout()
        var replacement: CheckoutWebView? = null
        val bridge = bridge(completed) { replacement = preload(checkoutUrl) }

        bridge.receiveMessage(completionMessage)
        shadowOf(Looper.getMainLooper()).idle()

        assertThat(replacement).isNotNull()
        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isNull()
        assertThat(shadowOf(requireNotNull(replacement)).wasDestroyCalled()).isTrue()
        assertThat(shadowOf(completed).wasDestroyCalled()).isFalse()
    }

    @Test
    fun `completion clears a cached presented checkout without destroying its presentation`() {
        val cached = preload(checkoutUrl)
        val completed = presentCheckout()
        assertThat(completed).isSameAs(cached)

        bridge(completed).receiveMessage(completionMessage)
        shadowOf(Looper.getMainLooper()).idle()

        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isNull()
        assertThat(shadowOf(completed).wasDestroyCalled()).isFalse()
    }

    @Test
    fun `completion evicts same-checkout replacement when callback tears down the presentation first`() {
        val completed = presentCheckout()
        var replacement: CheckoutWebView? = null
        val bridge = bridge(completed) {
            CheckoutWebView.discardAfterPresentation(completed)
            completed.destroy()
            replacement = preload(checkoutUrl)
        }

        bridge.receiveMessage(completionMessage)
        shadowOf(Looper.getMainLooper()).idle()

        assertThat(replacement).isNotNull()
        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isNull()
        assertThat(shadowOf(requireNotNull(replacement)).wasDestroyCalled()).isTrue()
    }

    @Test
    fun `completion destroys its own background preload`() {
        val completed = preload(checkoutUrl)

        CheckoutWebView.evictForCompletion(completed)

        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isNull()
        assertThat(shadowOf(completed).wasDestroyCalled()).isTrue()
    }

    @Test
    fun `old background completion cannot evict a newer different checkout`() {
        val completed = preload(checkoutUrl)
        val newer = preload(nextCheckoutUrl)

        CheckoutWebView.evictForCompletion(completed)

        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isSameAs(newer)
        assertThat(shadowOf(newer).wasDestroyCalled()).isFalse()
    }

    @Test
    fun `old background completion cannot evict a newer same-checkout preload`() {
        val completed = preload(checkoutUrl)
        val newer = preload(checkoutUrl)

        CheckoutWebView.evictForCompletion(completed)

        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isSameAs(newer)
        assertThat(shadowOf(newer).wasDestroyCalled()).isFalse()
    }

    @Test
    fun `completion matches the original checkout after web navigation`() {
        val completed = presentCheckout()
        completed.loadUrl("https://example.com/order/order-example")
        val replacement = preload(checkoutUrl)

        CheckoutWebView.evictForCompletion(completed)

        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isNull()
        assertThat(shadowOf(replacement).wasDestroyCalled()).isTrue()
    }

    @Test
    fun `protocol-thread completion evicts a same-checkout replacement while checkout stays open`() {
        val transport = ProtocolThreadTransport()
        presentPreloadedCheckout(transport)
        val completed = views.single()
        val replacement = preloadThroughService(checkoutUrl)

        transport.receiveOnProtocolThread(completionMessage)
        shadowOf(Looper.getMainLooper()).idle()

        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isNull()
        assertThat(shadowOf(replacement).wasDestroyCalled()).isTrue()
        assertThat(shadowOf(completed).wasDestroyCalled()).isFalse()
    }

    @Test
    fun `protocol-thread completion evicts a same-checkout replacement when checkout closes first`() {
        val transport = ProtocolThreadTransport()
        val checkout = presentPreloadedCheckout(transport)
        val replacement = preloadThroughService(checkoutUrl)

        // The main queue stays held, so the completion's main-thread work runs after the close.
        transport.receiveOnProtocolThread(completionMessage)
        checkout.destroy()
        shadowOf(Looper.getMainLooper()).idle()

        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isNull()
        assertThat(shadowOf(replacement).wasDestroyCalled()).isTrue()
    }

    @Test
    fun `protocol-thread completion keeps a different checkout preloaded before checkout closes`() {
        val transport = ProtocolThreadTransport()
        val checkout = presentPreloadedCheckout(transport)
        val nextPreload = preloadThroughService(nextCheckoutUrl)

        transport.receiveOnProtocolThread(completionMessage)
        checkout.destroy()
        shadowOf(Looper.getMainLooper()).idle()

        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isSameAs(nextPreload)
        assertThat(shadowOf(nextPreload).wasDestroyCalled()).isFalse()
    }

    @Test
    fun `completion evicts a same-checkout replacement preloaded after the app changes its appearance`() {
        val completed = presentCheckout()
        ShopifyCheckout.configure { it.appearance = CheckoutAppearance.App(ColorScheme.Dark()) }
        val replacement = preload(checkoutUrl)

        bridge(completed).receiveMessage(completionMessage)
        shadowOf(Looper.getMainLooper()).idle()

        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isNull()
        assertThat(shadowOf(replacement).wasDestroyCalled()).isTrue()
    }

    @Test
    fun `completion keeps a different checkout preloaded after the app changes its appearance`() {
        val completed = presentCheckout()
        ShopifyCheckout.configure { it.appearance = CheckoutAppearance.App(ColorScheme.Dark()) }
        val nextPreload = preload(nextCheckoutUrl)

        bridge(completed).receiveMessage(completionMessage)
        shadowOf(Looper.getMainLooper()).idle()

        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isSameAs(nextPreload)
        assertThat(shadowOf(nextPreload).wasDestroyCalled()).isFalse()
    }

    @Test
    fun `completion after checkout closes evicts a same-checkout replacement that the main queue runs first`() {
        val transport = ProtocolThreadTransport()
        val closed = presentAndClosePreloadedCheckout(transport)
        val replacement = queuePreload(checkoutUrl)

        // The main queue stays held, so the replacement replaces the closed view before the eviction runs.
        transport.receiveOnProtocolThread(completionMessage)
        shadowOf(Looper.getMainLooper()).idle()

        assertThat(replacement()).isNotSameAs(closed)
        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isNull()
        assertThat(shadowOf(replacement()).wasDestroyCalled()).isTrue()
    }

    @Test
    fun `completion after checkout closes keeps a different checkout that the main queue runs first`() {
        val transport = ProtocolThreadTransport()
        presentAndClosePreloadedCheckout(transport)
        val nextPreload = queuePreload(nextCheckoutUrl)

        transport.receiveOnProtocolThread(completionMessage)
        shadowOf(Looper.getMainLooper()).idle()

        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isSameAs(nextPreload())
        assertThat(shadowOf(nextPreload()).wasDestroyCalled()).isFalse()
    }

    @Test
    fun `dismissing and presenting again after protocol-thread completion does not reuse the completed view while main queue is held`() {
        val transport = ProtocolThreadTransport()
        val (completedView, states) = preloadObserved(transport)
        val firstCheckout = ShopifyCheckout.create(checkoutUrl, activity, transport) {}.also(checkouts::add)
        shadowOf(Looper.getMainLooper()).idle()
        transport.receiveOnProtocolThread(completionMessage)
        firstCheckout.destroy()
        assertCompletedViewNotReused(completedView, states)
    }

    @Test
    fun `dismissing and presenting again inside onCheckoutCompleted does not reuse the completed view`() {
        val transport = ProtocolThreadTransport()
        val (completedView, states) = preloadObserved(transport)
        lateinit var first: ShopifyCheckout
        var reopened: ShopifyCheckout? = null
        first = ShopifyCheckout.create(checkoutUrl, activity, transport) {
            onComplete {
                first.destroy()
                reopened = ShopifyCheckout.create(checkoutUrl, activity, FakeWebMessageTransport()) {}.also(checkouts::add)
            }
        }.also(checkouts::add)
        shadowOf(Looper.getMainLooper()).idle()
        transport.receiveOnProtocolThread(completionMessage)
        shadowOf(Looper.getMainLooper()).idle()
        assertCompletedViewNotReused(completedView, states, requireNotNull(reopened))
    }

    @Test
    fun `presenting a background preload after protocol-thread completion does not reuse it while main queue is held`() {
        val transport = ProtocolThreadTransport()
        val (completedView, states) = preloadObserved(transport)
        transport.receiveOnProtocolThread(completionMessage)
        assertCompletedViewNotReused(completedView, states)
    }

    @Test
    fun `presenting after protocol-thread completion does not reuse a same-checkout replacement while main queue is held`() {
        val transport = ProtocolThreadTransport()
        val firstCheckout = presentPreloadedCheckout(transport)
        val (replacement, replacementStates) = preloadObserved(FakeWebMessageTransport())
        transport.receiveOnProtocolThread(completionMessage)
        firstCheckout.destroy()
        assertCompletedViewNotReused(replacement, replacementStates)
    }

    private fun preloadObserved(transport: WebMessageTransport): Pair<CheckoutWebView, List<PreloadState>> {
        val states = mutableListOf<PreloadState>()
        CheckoutService.preload(checkoutUrl, activity, transport) { states += it }
        shadowOf(Looper.getMainLooper()).idle()
        return requireNotNull(CheckoutWebView.cachedPreloadViewForTesting()).also(views::add) to states
    }

    private fun assertCompletedViewNotReused(completed: CheckoutWebView, states: List<PreloadState>, reopened: ShopifyCheckout? = null) {
        val opened = reopened ?: ShopifyCheckout.create(checkoutUrl, activity, FakeWebMessageTransport()) {}
        checkouts.add(opened)
        assertThat(opened.currentWebView()).isNotSameAs(completed)
        assertThat(shadowOf(completed).wasDestroyCalled()).isTrue()
        assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isNull()
        assertThat(states).containsExactly(PreloadState.Loading, PreloadState.Idle(PreloadState.IdleReason.Invalidated))
        shadowOf(Looper.getMainLooper()).idle()
    }

    /** Preloads [checkoutUrl] and shows it in app-hosted checkout, as a merchant does through the public API. */
    private fun presentPreloadedCheckout(transport: WebMessageTransport): ShopifyCheckout {
        val preloaded = preloadThroughService(checkoutUrl, transport)
        val checkout = ShopifyCheckout.create(checkoutUrl, activity, transport) {}.also(checkouts::add)
        shadowOf(Looper.getMainLooper()).idle()
        assertThat(preloaded.isPresented).isTrue()
        return checkout
    }

    /** Presents a preload of [checkoutUrl] and closes it. The cache keeps the closed view and its message listener. */
    private fun presentAndClosePreloadedCheckout(transport: WebMessageTransport): CheckoutWebView {
        presentPreloadedCheckout(transport).destroy()
        shadowOf(Looper.getMainLooper()).idle()
        return views.single().also { assertThat(CheckoutWebView.cachedPreloadViewForTesting()).isSameAs(it) }
    }

    /** Queues a preload of [url] on the main thread and returns a reader of the view that it caches. */
    private fun queuePreload(url: String): () -> CheckoutWebView {
        var preloaded: CheckoutWebView? = null
        Handler(Looper.getMainLooper()).post {
            CheckoutService.preload(url, activity, FakeWebMessageTransport())
            preloaded = CheckoutWebView.cachedPreloadViewForTesting()?.also(views::add)
        }
        return { requireNotNull(preloaded) { "The queued preload did not run." } }
    }

    private fun preloadThroughService(
        url: String,
        transport: WebMessageTransport = FakeWebMessageTransport(),
    ): CheckoutWebView {
        CheckoutService.preload(url, activity, transport)
        shadowOf(Looper.getMainLooper()).idle()
        return requireNotNull(CheckoutWebView.cachedPreloadViewForTesting()).also(views::add)
    }

    private fun presentCheckout(): CheckoutWebView =
        CheckoutWebView.checkoutViewFor(checkoutUrl, activity, FakeWebMessageTransport()).also {
            it.markPresented()
            views.add(it)
            shadowOf(Looper.getMainLooper()).idle()
        }

    private fun preload(url: String): CheckoutWebView {
        CheckoutWebView.preload(url, activity, FakeWebMessageTransport())
        shadowOf(Looper.getMainLooper()).idle()
        return requireNotNull(CheckoutWebView.cachedPreloadViewForTesting()).also(views::add)
    }

    private fun bridge(view: CheckoutWebView, onComplete: () -> Unit = {}): EmbeddedCheckoutProtocolBridge {
        val listener = CheckoutWebViewListener(object : DefaultCheckoutListener() {
            override fun onCheckoutFailed(event: CheckoutFailureEvent) = Unit

            override fun onCheckoutDismissed() = Unit

            override fun onCheckoutCompleted(event: CheckoutCompleteEvent) {
                onComplete()
            }
        })
        view.setListener(listener)
        return EmbeddedCheckoutProtocolBridge(
            view,
            FakeWebMessageTransport(),
            protocolMessageExecutor = Executor { it.run() },
        ).also { it.setPresentationListener(listener) }
    }

    /**
     * Delivers messages to the production protocol thread and waits for it there, while the test
     * holds the main queue. That thread handles messages in order, so the reply to a probe request
     * sent after a message shows that the message was handled.
     */
    internal class ProtocolThreadTransport(
        private val transport: FakeWebMessageTransport = FakeWebMessageTransport(),
        private val sourceOrigin: String = CHECKOUT_ORIGIN,
    ) : WebMessageTransport by transport {
        private val replies = LinkedBlockingQueue<String>()

        override fun send(webView: WebView, targetObjectName: String, message: String) {
            replies.add(message)
        }

        fun receiveOnProtocolThread(message: String) {
            transport.dispatchMessage(message, sourceOrigin = sourceOrigin)
            transport.dispatchMessage(PROBE_REQUEST, sourceOrigin = sourceOrigin)
            val reply = checkNotNull(replies.poll(PROTOCOL_THREAD_TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                "The protocol thread did not reply."
            }
            assertThat(reply).contains(PROBE_ID)
        }

        private companion object {
            const val CHECKOUT_ORIGIN = "https://example.com"
            const val PROBE_ID = "protocol-thread-probe"
            const val PROBE_REQUEST = """{"jsonrpc":"2.0","id":"$PROBE_ID","method":"unknownMethod"}"""
            const val PROTOCOL_THREAD_TIMEOUT_SECONDS = 5L
        }
    }

    private val completionMessage = """
        {
          "jsonrpc": "2.0",
          "method": "ec.complete",
          "params": {"checkout": {
            "id": "checkout-example", "currency": "USD", "status": "completed",
            "line_items": [], "links": [], "totals": [],
            "ucp": {"payment_handlers": {}, "version": "${CheckoutProtocol.SPEC_VERSION}"}
          }}
        }
    """.trimIndent()
}

internal fun ShopifyCheckout.currentWebView(): CheckoutWebView =
    findViewById<RelativeLayout>(R.id.checkout_container).children.first { it is CheckoutWebView } as CheckoutWebView
