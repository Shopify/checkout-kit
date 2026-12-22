package com.shopify.checkoutkit.checkout
import androidx.activity.ComponentActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import com.shopify.checkoutkit.internal.logging.LogWrapper
import com.shopify.checkoutkit.internal.presentation.CheckoutBottomSheet
import com.shopify.checkoutkit.internal.protocol.CheckoutProtocol
import com.shopify.checkoutkit.internal.telemetry.CheckoutTelemetry
import com.shopify.checkoutkit.internal.web.CheckoutWebView
import com.shopify.checkoutkit.internal.web.WebMessageListenerTransport
import com.shopify.checkoutkit.internal.web.WebMessageTransport
import com.shopify.checkoutkit.internal.web.redactedUrlForLogging

/**
 * Shared implementation and state for the checkout feature.
 */
internal object CheckoutService {

    private val configurationLock = Any()

    /**
     * The applied configuration. [configure] replaces it with a new instance and never passes it to
     * callers, so readers on any thread see a complete configuration.
     */
    @Volatile
    internal var configuration = Configuration()
        private set

    internal val log = LogWrapper()

    /**
     * A presentation that is starting or on screen, so repeat [present] calls get its handle.
     *
     * It is tracked before its sheet starts: starting the sheet can notify a preload listener, which
     * can call [present] again. A dismissal through the handle in that time runs once the sheet starts.
     */
    private class LivePresentation(private val sheet: CheckoutBottomSheet) {
        private var starting = true
        private var dismissRequested = false

        val handle = CheckoutHandle {
            if (starting) dismissRequested = true else sheet.dismiss()
        }

        fun isActive(): Boolean = starting || sheet.isShowing

        fun tracks(other: CheckoutBottomSheet): Boolean = sheet === other

        /** Ends the start. When the sheet shows, runs a dismissal that the handle received during the start. */
        fun finishStart(started: Boolean) {
            starting = false
            if (started && dismissRequested) sheet.dismiss()
        }
    }

    private val livePresentations = mutableMapOf<ComponentActivity, LivePresentation>()

    /** Returns a snapshot so callers cannot bypass the side effects applied by [configure]. */
    internal fun configurationSnapshot(): Configuration {
        return configuration.snapshot()
    }

    /**
     * Runs [setter] on a copy and applies the result only if it returns, then applies configuration
     * side effects and discards reusable preload work. If [setter] throws, nothing changes.
     */
    internal fun configure(setter: ConfigurationUpdater) {
        synchronized(configurationLock) {
            val previous = configuration
            val draft = previous.snapshot()
            setter.configure(draft)
            // Store a fresh copy, so a reference that the setter keeps cannot change the applied configuration.
            val updated = draft.snapshot()
            val invalidatedView = synchronized(preloadConfigurationLock) {
                configuration = updated
                CheckoutWebView.markCacheInvalidated()
            }

            // Keep side effects ordered with their configuration update. In particular, an earlier
            // telemetry opt-out must not shut down a recorder after a later update enables telemetry.
            if (previous.telemetry.enabled && !updated.telemetry.enabled) {
                CheckoutTelemetry.disable()
            }
            if (invalidatedView != null) {
                CheckoutWebView.evictInvalidated(invalidatedView)
            }
        }
    }

    /** Delegates eviction to [CheckoutWebView], which preserves any active buyer session. */
    internal fun clearPreload() {
        log.d("ShopifyCheckout", "Clear preload called.")
        CheckoutWebView.invalidate()
    }

    /** Preloads with the production WebView message transport. */
    internal fun preload(
        checkoutUrl: String,
        context: ComponentActivity,
        listener: PreloadStateListener? = null,
    ): CheckoutPreload? = preload(checkoutUrl, context, WebMessageListenerTransport, listener)

    /**
     * Preload entry point that allows [webMessageTransport] to be injected.
     *
     * Tests supply a deterministic transport so they do not depend on the installed WebView provider.
     */
    internal fun preload(
        checkoutUrl: String,
        context: ComponentActivity,
        webMessageTransport: WebMessageTransport,
        listener: PreloadStateListener? = null,
    ): CheckoutPreload? {
        log.d("ShopifyCheckout", "Preload called with checkoutUrl ${checkoutUrl.redactedUrlForLogging()}.")

        val skipReason = preloadSkipReason(context)
        if (skipReason != null) {
            log.d("ShopifyCheckout", skipReason)
            return null
        }

        return CheckoutWebView.preload(checkoutUrl, context, webMessageTransport, listener)
    }

    /** Builds callbacks from [configure], then presents with the production transport. */
    internal fun present(
        checkoutUrl: String,
        context: ComponentActivity,
        configure: CheckoutPresentation.() -> Unit,
    ): CheckoutHandle? {
        val presentation = CheckoutPresentation().apply(configure)
        return present(
            checkoutUrl = checkoutUrl,
            context = context,
            checkoutListener = presentation.buildListener(),
        )
    }

    /** Builds callbacks from [configure], then presents with the injected [webMessageTransport]. */
    internal fun present(
        checkoutUrl: String,
        context: ComponentActivity,
        webMessageTransport: WebMessageTransport,
        configure: CheckoutPresentation.() -> Unit,
    ): CheckoutHandle? {
        val presentation = CheckoutPresentation().apply(configure)
        return present(
            checkoutUrl = checkoutUrl,
            context = context,
            checkoutListener = presentation.buildListener(),
            webMessageTransport = webMessageTransport,
        )
    }

    /** Presents with the production WebView message transport. */
    internal fun <T : DefaultCheckoutListener> present(
        checkoutUrl: String,
        context: ComponentActivity,
        checkoutListener: T,
    ): CheckoutHandle? {
        return present(
            checkoutUrl = checkoutUrl,
            context = context,
            checkoutListener = checkoutListener,
            webMessageTransport = WebMessageListenerTransport,
        )
    }

    /**
     * Core presentation path shared by the public entry points and transport-injected tests.
     *
     * Owns activity validation, bottom-sheet creation, lifecycle cleanup, and unsupported-WebView
     * error reporting. [webMessageTransport] is forwarded to the checkout protocol bridge.
     */
    internal fun <T : DefaultCheckoutListener> present(
        checkoutUrl: String,
        context: ComponentActivity,
        checkoutListener: T,
        protocolClient: CheckoutProtocol.Client? = null,
        webMessageTransport: WebMessageTransport,
    ): CheckoutHandle? {
        log.d("ShopifyCheckout", "Present called with checkoutUrl ${checkoutUrl.redactedUrlForLogging()}.")
        if (context.isDestroyed || context.isFinishing) {
            log.d("ShopifyCheckout", "Context is destroyed or finishing, returning null.")
            return null
        }

        val alreadyPresented = livePresentations[context]?.takeIf { it.isActive() }
        if (alreadyPresented != null) {
            log.w("ShopifyCheckout", "A checkout is already presented, ignoring this presentation.")
        }
        return alreadyPresented?.handle ?: startPresentation(
            checkoutUrl = checkoutUrl,
            context = context,
            checkoutListener = checkoutListener,
            protocolClient = protocolClient,
            webMessageTransport = webMessageTransport,
        )
    }

    /**
     * Builds, tracks, and starts a new bottom-sheet presentation.
     *
     * Called only once the activity is usable and no checkout is starting or on screen for it.
     */
    private fun <T : DefaultCheckoutListener> startPresentation(
        checkoutUrl: String,
        context: ComponentActivity,
        checkoutListener: T,
        protocolClient: CheckoutProtocol.Client?,
        webMessageTransport: WebMessageTransport,
    ): CheckoutHandle? {
        log.d("ShopifyCheckout", "Constructing bottom sheet")
        val checkout = CheckoutBottomSheet(
            checkoutUrl = checkoutUrl,
            checkoutListener = checkoutListener,
            activity = context,
            protocolClient = protocolClient,
            webMessageTransport = webMessageTransport,
        )
        val lifecycleObserver = object : DefaultLifecycleObserver {
            override fun onDestroy(owner: LifecycleOwner) {
                log.d("ShopifyCheckout", "Context is being destroyed, dismissing bottom sheet.")
                checkout.dismiss(animate = false)
                super.onDestroy(owner)
            }
        }
        context.lifecycle.addObserver(lifecycleObserver)
        val presentation = LivePresentation(sheet = checkout)
        livePresentations[context] = presentation
        val release = {
            context.lifecycle.removeObserver(lifecycleObserver)
            if (livePresentations[context]?.tracks(checkout) == true) {
                livePresentations.remove(context)
            }
        }
        checkout.onDismissFinalized = release
        // The failure listener can present another checkout, which must not get this handle.
        checkout.onStartFailed = {
            presentation.finishStart(started = false)
            release()
        }

        log.d("ShopifyCheckout", "Starting bottom sheet.")
        var checkoutStarted = false
        try {
            checkoutStarted = checkout.start()
        } finally {
            // An app callback during the start can throw. A sheet that did not start must not block a later present().
            presentation.finishStart(checkoutStarted)
            if (!checkoutStarted) {
                checkout.onDismissFinalized = null
                release()
            }
        }
        return if (checkoutStarted) presentation.handle else null
    }
}

/**
 * Serializes publishing a new [CheckoutService.configuration] and marking any cached preload
 * invalidated against checking configuration and writing a new preload into the cache.
 *
 * Never hold across user callbacks (such as [ConfigurationUpdater] or [PreloadStateListener])
 * or WebView creation and destruction.
 */
private val preloadConfigurationLock = Any()

internal fun <T> withPreloadConfigurationLock(action: () -> T): T =
    synchronized(preloadConfigurationLock, action)

/**
 * Returns why a preload request cannot start, or `null` when preloading is enabled and [context]
 * is usable. Only reads [Lifecycle.currentState] when [checkLifecycle] is true (main thread only).
 */
internal fun preloadSkipReason(
    context: ComponentActivity,
    checkLifecycle: Boolean = false,
): String? = when {
    !CheckoutService.configuration.preloading.enabled -> "Preloading disabled, ignoring preload."
    context.isDestroyed || context.isFinishing -> "Context is destroyed or finishing, ignoring preload."
    checkLifecycle && context.lifecycle.currentState == Lifecycle.State.DESTROYED ->
        "Context is destroyed or finishing, ignoring preload."
    else -> null
}
