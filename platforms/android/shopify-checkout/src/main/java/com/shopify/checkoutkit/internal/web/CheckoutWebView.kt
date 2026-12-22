package com.shopify.checkoutkit.internal.web
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.graphics.Color.TRANSPARENT
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.AttributeSet
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.ConsoleMessage
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebViewClient.ERROR_CONNECT
import android.webkit.WebViewClient.ERROR_HOST_LOOKUP
import android.webkit.WebViewClient.ERROR_TIMEOUT
import androidx.activity.ComponentActivity
import androidx.annotation.MainThread
import androidx.core.net.toUri
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
import com.shopify.checkoutkit.checkout.BuildConfig
import com.shopify.checkoutkit.checkout.CheckoutErrorCode
import com.shopify.checkoutkit.checkout.CheckoutException
import com.shopify.checkoutkit.checkout.CheckoutLink
import com.shopify.checkoutkit.checkout.CheckoutLinkAction
import com.shopify.checkoutkit.checkout.CheckoutPreload
import com.shopify.checkoutkit.checkout.NoopCheckoutListener
import com.shopify.checkoutkit.checkout.PreloadState
import com.shopify.checkoutkit.checkout.PreloadStateListener
import com.shopify.checkoutkit.checkout.ShopifyCheckout
import com.shopify.checkoutkit.checkout.ShopifyCheckout.Companion.log
import com.shopify.checkoutkit.checkout.preloadSkipReason
import com.shopify.checkoutkit.checkout.withPreloadConfigurationLock
import com.shopify.checkoutkit.internal.concurrent.onMainThread
import com.shopify.checkoutkit.internal.findActivity
import com.shopify.checkoutkit.internal.preload.PreloadCache
import com.shopify.checkoutkit.internal.preload.PreloadKey
import com.shopify.checkoutkit.internal.protocol.CheckoutProtocol
import com.shopify.checkoutkit.internal.protocol.EmbeddedCheckoutProtocolBridge
import com.shopify.checkoutkit.internal.telemetry.CheckoutTelemetry
import com.shopify.checkoutkit.internal.telemetry.TelemetryErrorCategory
import com.shopify.checkoutkit.internal.telemetry.TelemetryErrorCode
import com.shopify.checkoutkit.internal.telemetry.TelemetryErrorMetric
import com.shopify.checkoutkit.internal.telemetry.TelemetryErrorReason
import com.shopify.checkoutkit.internal.telemetry.TelemetryErrorStage
import com.shopify.checkoutkit.internal.telemetry.TelemetryNavigationDurationMetric
import com.shopify.checkoutkit.internal.telemetry.TelemetryNavigationDurationResult
import com.shopify.checkoutkit.internal.telemetry.TelemetryNavigationRetryMetric
import com.shopify.checkoutkit.internal.telemetry.TelemetryNavigationRetryReason
import com.shopify.checkoutkit.internal.telemetry.TelemetryNavigationRetryResult
import com.shopify.checkoutkit.internal.telemetry.TelemetryReadyDurationMetric
import com.shopify.checkoutkit.internal.telemetry.TelemetryReadyDurationResult
import java.util.concurrent.CountDownLatch

@Suppress("TooManyFunctions")
internal class CheckoutWebView private constructor(
    context: Context,
    attributeSet: AttributeSet?,
    webMessageTransport: WebMessageTransport,
) : WebView(context, attributeSet) {

    constructor(context: Context, attributeSet: AttributeSet? = null) :
        this(context, attributeSet, WebMessageListenerTransport)

    internal constructor(context: Context, webMessageTransport: WebMessageTransport) :
        this(context, null, webMessageTransport)

    internal val telemetry get() = CheckoutTelemetry.recorder(context)

    internal var listener = CheckoutWebViewListener(NoopCheckoutListener())
        private set
    private val embeddedCheckoutProtocol = EmbeddedCheckoutProtocolBridge(this, webMessageTransport)
    private var loadComplete = false

    @Volatile
    internal var isPresented = false
        private set

    /** Set by the first [markPresented] and never cleared, so it outlasts the presentation. */
    @Volatile
    internal var hasBeenPresented = false
        private set

    /** Set when `ec.complete` arrives, before app callbacks or main-thread eviction run. */
    @Volatile
    internal var hasCompleted = false
        private set

    /** Set when a checkout failure arrives, before main-thread eviction runs. */
    @Volatile
    internal var hasFailed = false
        private set

    @Volatile
    internal var isPreloadRequest = false
        private set

    /** Set by [destroy]. Android forbids calls on a destroyed WebView, so [loadCheckout]'s posted load checks it. */
    private var isDestroyed = false

    private var checkoutRequest: CheckoutRequest? = null

    @Volatile
    internal var checkoutKey: PreloadKey? = null
        private set
    private var didRetryCheckoutRequest = false

    /**
     * Ensures one terminal failure is handled per checkout session, regardless of whether it
     * originated from `ec.error` or renderer termination.
     */
    internal var hasHandledTerminalFailure = false

    private var checkoutRequestRetryReason: TelemetryNavigationRetryReason? = null
    private var navigationTiming: NavigationTiming? = null

    /** Separate from [navigationTiming], which page finish consumes before `ec.ready` arrives. Main thread only. */
    private var readyTiming: NavigationTiming? = null
    private val touchHandler = CheckoutWebViewTouchHandler()

    /** Origin of the loaded checkout URL, trusted as a safe default for incoming-message validation. */
    internal var checkoutOrigin: String? = null
        private set

    init {
        configureWebView(::listener)
        webViewClient = CheckoutWebViewClient()
        try {
            embeddedCheckoutProtocol.attach()
        } catch (error: UnsupportedWebViewException) {
            destroy()
            throw error
        }
        settings.userAgentString = "${settings.userAgentString} ${checkoutUserAgentSuffix()}"
    }

    fun hasFinishedLoading() = loadComplete

    fun setListener(listener: CheckoutWebViewListener) {
        log.d(LOG_TAG, "Setting listener $listener.")
        this.listener = listener
        embeddedCheckoutProtocol.setPresentationListener(listener)
    }

    fun setClient(client: CheckoutProtocol.Client?) {
        log.d(LOG_TAG, "Setting protocol client $client.")
        embeddedCheckoutProtocol.setClient(client)
    }

    internal fun endPresentationEvents() {
        embeddedCheckoutProtocol.invalidateEventAdapter()
    }

    /**
     * Removes the protocol bridge registered in `init`. The bridge stays registered while the view
     * moves between windows: removing and re-adding a WebMessageListener on a loaded page leaves
     * the page posting to the removed listener, so a reused checkout stops delivering messages and
     * WebView can crash natively.
     */
    override fun destroy() {
        isDestroyed = true
        // Evicting or expiring a preload that was never presented is not a buyer leaving.
        if (!isPreloadRequest) recordReadyDuration(TelemetryReadyDurationResult.NotReady)
        endPresentationEvents()
        embeddedCheckoutProtocol.detach()
        super.destroy()
    }

    fun markPresented() {
        isPresented = true
        hasBeenPresented = true
    }

    internal fun markDismissed() {
        isPresented = false
    }

    internal fun markCompleted() { hasCompleted = true }
    internal fun markFailed() { hasFailed = true }

    /** Keeps gestures that begin in checkout content within the WebView. */
    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        touchHandler.handle(this, event)
        return super.onTouchEvent(event)
    }

    fun loadCheckout(url: String, isPreload: Boolean = false) {
        if (!OriginAllowlist.isHttpsUrl(url)) {
            throw insecureCheckoutUrlException(url)
        }
        log.d(
            LOG_TAG,
            "Loading checkout with url ${url.redactedUrlForLogging()}. IsPreload: $isPreload."
        )
        loadComplete = false
        isPreloadRequest = isPreload
        hasCompleted = false
        hasFailed = false
        checkoutKey = PreloadKey.forUrl(url)
        checkoutOrigin = OriginAllowlist.originFromUrl(url)
        Handler(Looper.getMainLooper()).post {
            // The cache can destroy this view before the load runs, such as when a second preload in
            // the same main-thread task replaces it.
            if (isDestroyed) {
                log.d(LOG_TAG, "Skipping checkout load for a destroyed WebView.")
                return@post
            }
            hasHandledTerminalFailure = false
            val request = CheckoutRequest(
                url = CheckoutUrlDecorator.decorate(url),
                headers = if (isPreload) {
                    mapOf(SHOPIFY_PURPOSE_HEADER to PREFETCH_PURPOSE)
                } else {
                    emptyMap()
                },
            )
            checkoutRequest = request
            didRetryCheckoutRequest = false
            checkoutRequestRetryReason = null
            val startedAtMillis = SystemClock.elapsedRealtime()
            navigationTiming = NavigationTiming(startedAtMillis, preloaded = isPreload)
            readyTiming = NavigationTiming(startedAtMillis, preloaded = isPreload)
            loadCheckoutRequest(request)
        }
    }

    private fun loadCheckoutRequest(request: CheckoutRequest) {
        loadUrl(request.url, request.headers)
    }

    private fun shouldRetryCheckoutRequest(
        request: WebResourceRequest?,
        error: WebResourceError?,
    ): Boolean {
        return request?.isForMainFrame == true &&
            !didRetryCheckoutRequest &&
            checkoutRequest != null &&
            error?.errorCode in RETRYABLE_CHECKOUT_ERROR_CODES
    }

    private fun resetCheckoutRequestRetryState() {
        checkoutRequest = null
        didRetryCheckoutRequest = false
        checkoutRequestRetryReason = null
    }

    private data class CheckoutRequest(
        val url: String,
        val headers: Map<String, String>,
    )

    private data class NavigationTiming(
        val startedAtMillis: Long,
        val preloaded: Boolean,
    )

    internal fun recordTerminalProtocolFailureTelemetry(reason: TelemetryErrorReason) {
        telemetry.recordError(
            TelemetryErrorMetric(
                category = TelemetryErrorCategory.Protocol,
                stage = TelemetryErrorStage.Message,
                code = TelemetryErrorCode.TerminalError,
                reason = reason,
                retryable = false,
                isRetry = didRetryCheckoutRequest,
            ),
        )
        recordNavigationDuration(TelemetryNavigationDurationResult.Failure)
        recordReadyDuration(TelemetryReadyDurationResult.NotReady)
    }

    /** Called from the protocol message thread when `ec.ready` arrives. */
    internal fun onEmbeddedCheckoutReady() {
        val receivedAtMillis = SystemClock.elapsedRealtime()
        onMainThread {
            recordReadyDuration(TelemetryReadyDurationResult.Ready, receivedAtMillis)
            // A preload is ready when checkout itself is, whether or not it has been presented.
            // A page that is not checkout, such as a bot challenge, never sends ec.ready.
            preloadCache.transition(this, PreloadState.Ready)
        }
    }

    /** Records once per load, at the same failure sites as navigation duration. */
    private fun recordReadyDuration(
        result: TelemetryReadyDurationResult,
        nowMillis: Long = SystemClock.elapsedRealtime(),
    ) {
        val timing = readyTiming ?: return
        readyTiming = null
        telemetry.recordReadyDuration(
            TelemetryReadyDurationMetric(
                milliseconds = (nowMillis - timing.startedAtMillis).toDouble(),
                result = result,
                preloaded = timing.preloaded,
            ),
        )
    }

    private fun recordNavigationDuration(result: TelemetryNavigationDurationResult) {
        val timing = navigationTiming ?: return
        navigationTiming = null
        telemetry.recordNavigationDuration(
            TelemetryNavigationDurationMetric(
                milliseconds = (SystemClock.elapsedRealtime() - timing.startedAtMillis).toDouble(),
                result = result,
                preloaded = timing.preloaded,
            ),
        )
    }

    internal fun markPreloadConsumed() {
        isPreloadRequest = false
    }

    /**
     * Evicts this view if it is the cached preload, reporting why to the preload listener.
     *
     * A preload that was never presented failed to preload, so it reports [PreloadState.Failed].
     * Once presentation has used it, the failure belongs to that checkout session, and the
     * preload only became unavailable, so it reports [PreloadState.IdleReason.Invalidated].
     */
    private fun evictCachedViewForFailure(reason: PreloadState.FailureReason, message: String) {
        preloadCache.viewDidFail(this)
        preloadCache.evict(
            if (isPreloadRequest) {
                PreloadState.Failed(reason, message)
            } else {
                PreloadState.Idle(PreloadState.IdleReason.Invalidated)
            },
            view = this,
        )
    }

    inner class CheckoutWebViewClient : WebViewClient() {

        init {
            if (BuildConfig.DEBUG) {
                log.d(LOG_TAG, "Setting web contents debugging enabled.")
                setWebContentsDebuggingEnabled(true)
            }
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            val shouldDeliverLifecycleFailure = !hasHandledTerminalFailure
            hasHandledTerminalFailure = true
            endPresentationEvents()
            val wasBackgroundedUnconsumedPreload = evictForTerminalFailure(
                this@CheckoutWebView,
                PreloadState.FailureReason.WebContentUnavailable,
                "Web content process terminated.",
            )
            if (wasBackgroundedUnconsumedPreload || !shouldDeliverLifecycleFailure) return true

            telemetry.recordError(
                TelemetryErrorMetric(
                    category = TelemetryErrorCategory.RenderProcess,
                    stage = TelemetryErrorStage.Presentation,
                    code = TelemetryErrorCode.Unknown,
                    retryable = false,
                    isRetry = didRetryCheckoutRequest,
                ),
            )
            recordNavigationDuration(TelemetryNavigationDurationResult.Failure)
            recordReadyDuration(TelemetryReadyDurationResult.NotReady)

            // didCrash is API 26; framework delivery of this callback also begins on API 26.
            val didCrash = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) detail.didCrash() else null
            log.e(
                LOG_TAG,
                "Render process gone (didCrash=$didCrash), calling onCheckoutViewFailedWithError",
            )
            listener.onCheckoutViewFailedWithError(
                CheckoutException.webContentProcessTerminated("Web content process terminated.")
            )
            return true
        }

        override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
            super.onPageStarted(view, url, favicon)
            log.d(LOG_TAG, "onPageStarted called ${url?.redactedUrlForLogging()}.")
            listener.onCheckoutViewLoadStarted()
        }

        override fun onPageFinished(view: WebView, url: String) {
            super.onPageFinished(view, url)
            log.d(LOG_TAG, "onPageFinished called ${url.redactedUrlForLogging()}.")
            loadComplete = true
            listener.onCheckoutViewLoadComplete()
            recordNavigationDuration(TelemetryNavigationDurationResult.Success)
            resetCheckoutRequestRetryState()
        }

        override fun onReceivedError(
            view: WebView?,
            request: WebResourceRequest?,
            error: WebResourceError?
        ) {
            if (shouldRetryCheckoutRequest(request, error)) {
                val checkoutRequest = requireNotNull(checkoutRequest)
                didRetryCheckoutRequest = true
                checkoutRequestRetryReason = CheckoutTelemetry.retryReason(error?.errorCode)
                telemetry.recordNavigationRetry(
                    TelemetryNavigationRetryMetric(
                        reason = requireNotNull(checkoutRequestRetryReason),
                        result = TelemetryNavigationRetryResult.Started,
                    ),
                )
                log.w(
                    LOG_TAG,
                    "Retrying checkout navigation. Error code: ${error?.errorCode}, " +
                        "URL: ${request?.url?.redactedForLogging()}"
                )
                loadCheckoutRequest(checkoutRequest)
                return
            }

            val isMainFrame = request?.isForMainFrame == true
            if (isMainFrame) {
                if (didRetryCheckoutRequest) {
                    telemetry.recordNavigationRetry(
                        TelemetryNavigationRetryMetric(
                            reason = checkoutRequestRetryReason ?: TelemetryNavigationRetryReason.Unknown,
                            result = TelemetryNavigationRetryResult.Failed,
                        ),
                    )
                }
                evictCachedViewForFailure(
                    PreloadState.FailureReason.NavigationFailed,
                    "Navigation failed (error code: ${error?.errorCode ?: 0}).",
                )
            }
            super.onReceivedError(view, request, error)
            error?.let {
                handleClientError(request, it)
            }
            if (isMainFrame) {
                telemetry.recordError(
                    TelemetryErrorMetric(
                        category = TelemetryErrorCategory.Navigation,
                        stage = TelemetryErrorStage.Load,
                        code = CheckoutTelemetry.errorCode(error?.errorCode),
                        retryable = error?.errorCode in RETRYABLE_CHECKOUT_ERROR_CODES,
                        isRetry = didRetryCheckoutRequest,
                    ),
                )
                recordNavigationDuration(TelemetryNavigationDurationResult.Failure)
                recordReadyDuration(TelemetryReadyDurationResult.NotReady)
                resetCheckoutRequestRetryState()
            }
        }

        override fun onReceivedHttpError(
            view: WebView?,
            request: WebResourceRequest?,
            errorResponse: WebResourceResponse?
        ) {
            val isMainFrame = request?.isForMainFrame == true
            val statusCode = errorResponse?.statusCode ?: 0
            val failureReason = PreloadState.FailureReason.HttpError(statusCode)
            val failureMessage = "HTTP response returned status code $statusCode."

            if (errorResponse.isCloudflareManagedChallenge()) {
                if (isMainFrame && preloadCache.contains(this@CheckoutWebView) && !isPresented) {
                    log.d(LOG_TAG, "Discarding cached Cloudflare managed challenge response.")
                    stopLoading()
                    evictForTerminalFailure(
                        this@CheckoutWebView,
                        failureReason,
                        failureMessage,
                    )
                } else {
                    log.d(LOG_TAG, "Allowing Cloudflare managed challenge response to render.")
                }
            } else {
                if (isMainFrame) {
                    telemetry.recordError(
                        TelemetryErrorMetric(
                            category = TelemetryErrorCategory.Http,
                            stage = TelemetryErrorStage.Load,
                            code = when (statusCode) {
                                in 400..499 -> TelemetryErrorCode.Client
                                in 500..599 -> TelemetryErrorCode.Server
                                else -> TelemetryErrorCode.Unknown
                            },
                            retryable = statusCode >= 500,
                            isRetry = didRetryCheckoutRequest,
                        ),
                    )
                    recordNavigationDuration(TelemetryNavigationDurationResult.Failure)
                    recordReadyDuration(TelemetryReadyDurationResult.NotReady)
                    evictCachedViewForFailure(failureReason, failureMessage)
                }
                errorResponse?.let {
                    handleHttpError(
                        request,
                        it.statusCode,
                        it.reasonPhrase.ifBlank { "HTTP ${it.statusCode} Error" },
                    )
                }
            }
            super.onReceivedHttpError(view, request, errorResponse)
            if (isMainFrame) {
                resetCheckoutRequestRetryState()
            }
        }

        private fun WebResourceResponse?.isCloudflareManagedChallenge(): Boolean {
            val mitigation = this
                ?.responseHeaders
                ?.entries
                ?.firstOrNull { (name) -> name.equals("cf-mitigated", ignoreCase = true) }
                ?.value
                ?.trim()

            return mitigation.equals("challenge", ignoreCase = true)
        }

        override fun shouldOverrideUrlLoading(
            view: WebView?,
            request: WebResourceRequest?
        ): Boolean = handleNavigation(request?.url, request?.isForMainFrame == true)

        @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
        override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean =
            handleNavigation(url?.toUri(), isMainFrame = true)

        private fun handleNavigation(uri: Uri?, isMainFrame: Boolean): Boolean {
            return when {
                uri == null -> false
                uri.isContactLink() || uri.isDeepLink() -> handleExternalLink(uri)
                isMainFrame && uri.scheme != Scheme.HTTPS -> {
                    val error = insecureCheckoutUrlException(uri.toString())
                    evictCachedViewForFailure(
                        PreloadState.FailureReason.NavigationFailed,
                        "Checkout URL must use HTTPS.",
                    )
                    resetCheckoutRequestRetryState()
                    listener.onCheckoutViewFailedWithError(error)
                    true
                }
                else -> false
            }
        }

        private fun handleExternalLink(uri: Uri): Boolean {
            // A kept or background checkout keeps running JavaScript, so a navigation started
            // before dismissal can land while hidden. Nothing outside the WebView acts on it.
            if (!isPresented) {
                log.d(LOG_TAG, "Raw navigation link blocked: checkout is not presented")
                return true
            }
            log.d(LOG_TAG, "Raw navigation link intercepted: ${uri.redactedForLogging()}")
            when (listener.onCheckoutLinkClicked(CheckoutLink(uri))) {
                CheckoutLinkAction.Default -> {
                    log.d(LOG_TAG, "Raw navigation link delegated to SDK default handler")
                    when (val result = ExternalUriLauncher.launchExternalApp(context, uri)) {
                        is ExternalUriLauncher.Result.Launched ->
                            log.d(LOG_TAG, "Raw navigation link opened with SDK default handler")
                        is ExternalUriLauncher.Result.Rejected ->
                            log.d(
                                LOG_TAG,
                                "Raw navigation link rejected by SDK default handler: ${result.reason}"
                            )
                    }
                }
                CheckoutLinkAction.Handled ->
                    log.d(LOG_TAG, "Raw navigation link handled by host")
                CheckoutLinkAction.Cancel ->
                    log.d(LOG_TAG, "Raw navigation link canceled by host")
            }
            return true
        }

        private fun handleClientError(
            request: WebResourceRequest?,
            error: WebResourceError,
        ) {
            if (request?.isForMainFrame != true) return

            val errorDescription = error.description.toString()
            log.d(
                LOG_TAG,
                "Handling client error for main frame. URL: ${request.url.redactedForLogging()}, " +
                    "errorCode: ${error.errorCode}, errorDescription: $errorDescription"
            )
            val failure = if (error.errorCode in RETRYABLE_CHECKOUT_ERROR_CODES) {
                CheckoutException.network(errorDescription)
            } else {
                CheckoutException.unknown(errorDescription)
            }
            listener.onCheckoutViewFailedWithError(failure)
        }

        private fun handleHttpError(
            request: WebResourceRequest?,
            statusCode: Int,
            errorDescription: String,
        ) {
            if (request?.isForMainFrame != true) return

            log.d(
                LOG_TAG,
                "Handling HTTP error for main frame. URL: ${request.url.redactedForLogging()}, " +
                    "statusCode: $statusCode, errorDescription: $errorDescription"
            )
            listener.onCheckoutViewFailedWithError(
                CheckoutException.http(statusCode, errorDescription),
            )
        }
    }

    internal fun handleBackPressed(): Boolean {
        if (canGoBack() && !isOnConfirmationPage()) {
            log.d(LOG_TAG, "Back navigation handled by WebView history.")
            goBack()
            return true
        }
        return false
    }

    internal fun isOnConfirmationPage(): Boolean = url?.let(Uri::parse).isConfirmationPage()

    companion object {
        private const val SHOPIFY_PURPOSE_HEADER = "Shopify-Purpose"
        private const val PREFETCH_PURPOSE = "prefetch"
        private val RETRYABLE_CHECKOUT_ERROR_CODES = setOf(
            ERROR_TIMEOUT,
            ERROR_CONNECT,
            ERROR_HOST_LOOKUP,
        )
        private val preloadCache = PreloadCache()

        internal fun evictForTerminalFailure(
            view: CheckoutWebView,
            backgroundedPreloadReason: PreloadState.FailureReason,
            backgroundedPreloadMessage: String,
        ): Boolean {
            preloadCache.viewDidFail(view)
            // The view's own state decides whether a buyer opened it, not the cache: the cache stops
            // holding a preload past its time-to-live before the delayed expiry runs, for example
            // while the device sleeps, and no buyer opened that preload either.
            val wasBackgroundedUnconsumedPreload = view.isPreloadRequest && !view.isPresented
            // `contains` discards a preload past its time-to-live as expired. Only a live entry
            // reports this failure.
            if (preloadCache.contains(view)) {
                preloadCache.evict(
                    if (wasBackgroundedUnconsumedPreload) {
                        PreloadState.Failed(backgroundedPreloadReason, backgroundedPreloadMessage)
                    } else {
                        PreloadState.Idle(PreloadState.IdleReason.Invalidated)
                    },
                    view = view,
                )
            }
            return wasBackgroundedUnconsumedPreload
        }

        internal var cacheClock: PreloadCache.Clock
            get() = preloadCache.clock
            set(value) {
                preloadCache.clock = value
            }

        fun preload(
            url: String,
            activity: ComponentActivity,
            webMessageTransport: WebMessageTransport = WebMessageListenerTransport,
            listener: PreloadStateListener? = null,
        ): CheckoutPreload? {
            if (preloadSkipReason(activity) != null) return null
            return try {
                runOnUiThreadBlocking(activity) {
                    preloadOnMainThread(url, activity, webMessageTransport, listener)
                }
            } catch (_: UnsupportedWebViewException) {
                null
            }
        }

        @MainThread
        private fun preloadOnMainThread(
            url: String,
            activity: ComponentActivity,
            webMessageTransport: WebMessageTransport,
            listener: PreloadStateListener?,
        ): CheckoutPreload? {
            // Another thread can disable preloading, or the activity can finish or be destroyed,
            // while this call waits for the main thread.
            val skipReason = preloadSkipReason(activity, checkLifecycle = true)
            return when {
                skipReason != null -> {
                    log.d(LOG_TAG, skipReason)
                    null
                }
                !OriginAllowlist.isHttpsUrl(url) -> failInsecurePreload(listener)
                else -> storePreloadedWebView(url, activity, webMessageTransport, listener)
            }
        }

        @MainThread
        private fun failInsecurePreload(listener: PreloadStateListener?): CheckoutPreload {
            val handle = CheckoutPreload(preloadCache)
            // This failure belongs to the new request, so report it now rather than
            // holding it for a checkout that is still presented.
            preloadCache.invalidate()
            preloadCache.evict(
                PreloadState.Failed(
                    PreloadState.FailureReason.NavigationFailed,
                    "Checkout URL must use HTTPS.",
                ),
            )
            handle.listener = listener
            return handle
        }

        @MainThread
        private fun storePreloadedWebView(
            url: String,
            activity: ComponentActivity,
            webMessageTransport: WebMessageTransport,
            listener: PreloadStateListener?,
        ): CheckoutPreload? {
            val view = CheckoutWebView(activity, webMessageTransport)
            // Another thread can disable preloading while WebView initializes.
            val initialSkipReason = preloadSkipReason(activity, checkLifecycle = true)
            if (initialSkipReason != null) {
                log.d(LOG_TAG, initialSkipReason)
                view.destroy()
                return null
            }
            view.apply {
                loadCheckout(url, isPreload = true)
                log.d(LOG_TAG, "Pausing preloaded WebView.")
                onPause()
            }
            // Coordinate the final eligibility check and cache write with CheckoutService.configure()
            // so a concurrent configuration change either prevents storing this view or sees it.
            var skipReason: String? = null
            var displacedView: CheckoutWebView? = null
            val handle = withPreloadConfigurationLock {
                skipReason = preloadSkipReason(activity, checkLifecycle = true)
                if (skipReason != null) {
                    null
                } else {
                    CheckoutPreload(preloadCache).also {
                        preloadCache.store(PreloadKey.forUrl(url), view, activity) { displacedView = it }
                    }
                }
            }
            displacedView?.apply {
                removeFromParent()
                destroy()
            }
            return if (handle == null) {
                log.d(LOG_TAG, requireNotNull(skipReason))
                view.destroy()
                null
            } else {
                handle.listener = listener
                handle
            }
        }

        @MainThread
        internal fun checkoutViewFor(
            url: String,
            context: Context,
            webMessageTransport: WebMessageTransport = WebMessageListenerTransport,
        ): CheckoutWebView {
            check(Looper.myLooper() == Looper.getMainLooper()) {
                "Checkout views must be created on the main thread."
            }
            if (!OriginAllowlist.isHttpsUrl(url)) {
                throw insecureCheckoutUrlException(url)
            }
            val cachedView = preloadCache.take(
                key = PreloadKey.forUrl(url),
                presenter = context.findActivity(),
                preloadingEnabled = ShopifyCheckout.configuration.preloading.enabled,
            )

            return cachedView ?: run {
                CheckoutWebView(context, webMessageTransport).apply {
                    loadCheckout(url)
                }
            }
        }

        /**
         * Evicts the preload that is cached when this is called. A call from another thread marks that
         * preload at once, so that no checkout takes it, and posts the eviction to the main thread. The
         * eviction removes only the view it captured: a preload that the main thread stores before the
         * post runs is newer than this call and stays cached.
         */
        fun invalidate() {
            val view = markCacheInvalidated() ?: return
            evictInvalidated(view)
        }

        internal fun markCacheInvalidated(): CheckoutWebView? = preloadCache.markInvalidated()

        internal fun evictInvalidated(view: CheckoutWebView) {
            runOnMainThread {
                preloadCache.evict(PreloadState.Idle(PreloadState.IdleReason.Invalidated), view = view)
            }
        }

        /** Marks [view] completed before app callbacks or main-thread eviction run. */
        internal fun markCompleted(view: CheckoutWebView) = preloadCache.checkoutDidComplete(view)

        /** Marks [view] failed before main-thread eviction runs. */
        internal fun markFailed(view: CheckoutWebView) = preloadCache.viewDidFail(view)

        /**
         * Clears the completed checkout and any replacement preload of a checkout that a buyer saw. The
         * presentation can end and a replacement can replace the closed view before this runs, so it
         * reads `hasBeenPresented` and not `isPresented`. The app can change its appearance before it
         * preloads the replacement, so the decoration of the two URLs can differ.
         */
        internal fun evictForCompletion(view: CheckoutWebView) {
            if (Looper.myLooper() != Looper.getMainLooper()) preloadCache.checkoutDidComplete(view)
            runOnMainThread {
                preloadCache.evictForCompletion(view)
            }
        }

        fun clearCache() {
            if (!preloadCache.hasEntry) return
            invalidate()
        }

        internal fun retainAfterPresentation(view: CheckoutWebView): Boolean =
            preloadCache.retainAfterPresentation(view)

        internal fun discardAfterPresentation(view: CheckoutWebView) {
            preloadCache.discard(view)
        }

        private fun runOnMainThread(action: () -> Unit) {
            if (Looper.myLooper() == Looper.getMainLooper()) {
                action()
            } else {
                Handler(Looper.getMainLooper()).post(action)
            }
        }

        internal fun cachedPreloadViewForTesting(): CheckoutWebView? = preloadCache.cachedView

        internal fun hasCacheEntryForTesting(): Boolean = preloadCache.hasEntry
    }
}

private const val LOG_TAG = "CheckoutWebView"

private fun insecureCheckoutUrlException(url: String): CheckoutException = CheckoutException(
    code = CheckoutErrorCode.SDK_ERROR,
    message = "Checkout requires an HTTPS URL: ${url.redactedUrlForLogging()}",
)

private fun <T> runOnUiThreadBlocking(activity: ComponentActivity, action: () -> T): T {
    if (Looper.myLooper() == Looper.getMainLooper()) {
        return action()
    }

    var result: Result<T>? = null
    val countDownLatch = CountDownLatch(1)
    activity.runOnUiThread {
        result = runCatching { action() }
        countDownLatch.countDown()
    }
    countDownLatch.await()
    return requireNotNull(result).getOrThrow()
}

internal class CheckoutWebViewTouchHandler {
    fun handle(webView: WebView, event: MotionEvent) {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> webView.requestDisallowInterceptTouchEvent(true)
            MotionEvent.ACTION_UP,
            MotionEvent.ACTION_CANCEL -> webView.requestDisallowInterceptTouchEvent(false)
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
private fun WebView.configureWebView(listener: () -> CheckoutWebViewListener) {
    visibility = View.VISIBLE
    settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        allowContentAccess = true
        // Honor the page's viewport meta tag, as Chrome does. Without these, offsite payment
        // pages that declare a fixed width or scale by devicePixelRatio render too large.
        useWideViewPort = true
        loadWithOverviewMode = true
    }
    if (WebViewFeature.isFeatureSupported(WebViewFeature.PAYMENT_REQUEST)) {
        WebSettingsCompat.setPaymentRequestEnabled(settings, true)
    }

    webChromeClient = object : WebChromeClient() {
        override fun onConsoleMessage(message: ConsoleMessage): Boolean {
            if (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
                logConsoleMessage(message)
            }
            // Consume filtered messages too so WebView cannot mirror the raw text to logcat.
            return true
        }

        override fun onProgressChanged(view: WebView?, newProgress: Int) {
            super.onProgressChanged(view, newProgress)
            log.d(LOG_TAG, "On progress change called. New progress $newProgress.")
            listener().updateProgressBar(newProgress)
        }

        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
            log.d(LOG_TAG, "onGeolocationPermissionsShowPrompt called, origin $origin, invoking listener callback.")
            listener().onGeolocationPermissionsShowPrompt(origin, callback)
        }

        override fun onGeolocationPermissionsHidePrompt() {
            log.d(LOG_TAG, "onGeolocationPermissionsHidePrompt called, invoking listener callback.")
            listener().onGeolocationPermissionsHidePrompt()
        }

        override fun onPermissionRequest(request: PermissionRequest) {
            log.d(LOG_TAG, "onPermissionRequest called $request, invoking listener callback.")
            listener().onPermissionRequest(request)
        }

        override fun onShowFileChooser(
            webView: WebView,
            filePathCallback: ValueCallback<Array<Uri>>,
            fileChooserParams: FileChooserParams,
        ): Boolean {
            log.d(LOG_TAG, "onShowFileChooser called, invoking listener callback.")
            return listener().onShowFileChooser(webView, filePathCallback, fileChooserParams)
        }
    }
    isHorizontalScrollBarEnabled = false
    setBackgroundColor(TRANSPARENT)
    layoutParams = LayoutParams(MATCH_PARENT, MATCH_PARENT)
    id = View.generateViewId()
}

// Console text can contain multiple URLs, including relative URLs. Drop the entire query
// through the next whitespace boundary so quoting and unknown parameter names cannot expose a value.
private val CONSOLE_URL_QUERY = Regex("""\?\S+""")

private fun String.redactConsoleQueries(): String = CONSOLE_URL_QUERY.replace(this, "?[REDACTED]")

private fun logConsoleMessage(message: ConsoleMessage) {
    val text = message.message().redactConsoleQueries()
    val source = message.sourceId()?.redactConsoleQueries()
    val entry = if (source.isNullOrEmpty()) text else "$text ($source:${message.lineNumber()})"
    when (message.messageLevel()) {
        ConsoleMessage.MessageLevel.ERROR -> log.e(LOG_TAG, entry)
        ConsoleMessage.MessageLevel.WARNING -> log.w(LOG_TAG, entry)
        else -> log.d(LOG_TAG, entry)
    }
}

private fun checkoutUserAgentSuffix(): String {
    val kotlinVersion = KotlinVersion.CURRENT.let { "${it.major}.${it.minor}" }
    val platformPart = ShopifyCheckout.configuration.platform?.run {
        " $identifier${version?.let { "/$it" } ?: ""}"
    } ?: ""
    val suffix = "ShopifyCheckoutKit/${BuildConfig.SDK_VERSION} (Android; Kotlin $kotlinVersion)$platformPart"
    log.d(LOG_TAG, "Setting User-Agent suffix $suffix")
    return suffix
}

/** Removes the WebView from its parent if a parent exists. */
internal fun CheckoutWebView.removeFromParent() {
    val parent = parent
    if (parent is ViewGroup) {
        log.d(LOG_TAG, "Existing parent found for WebView, removing.")
        parent.removeView(this)
    }
}
