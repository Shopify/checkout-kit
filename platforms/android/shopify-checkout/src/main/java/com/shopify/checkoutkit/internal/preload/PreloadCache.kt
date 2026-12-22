package com.shopify.checkoutkit.internal.preload
import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import com.shopify.checkoutkit.checkout.CheckoutPreload
import com.shopify.checkoutkit.checkout.PreloadState
import com.shopify.checkoutkit.checkout.ShopifyCheckout
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.CacheKey
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.Effect
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.Event
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.NoticeId
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.ObserverId
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.OwnerId
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.State
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.StepResult
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.ViewFlags
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.ViewId
import com.shopify.checkoutkit.internal.web.CheckoutUrlDecorator
import com.shopify.checkoutkit.internal.web.CheckoutWebView
import com.shopify.checkoutkit.internal.web.removeFromParent
import java.lang.ref.WeakReference

internal const val PRELOAD_CACHE_HIT_LOG_MESSAGE = "Returning cached preloaded WebView."
internal const val PRELOAD_STATE_HELD_LOG_MESSAGE = "Holding preload state until checkout is dismissed."
private const val PRELOAD_CACHE_LOG_TAG = "PreloadCache"

internal data class PreloadKey(val url: String) {
    /** Whether [other] keys the same checkout URL, whatever configuration decorated either URL. */
    fun isSameCheckout(other: PreloadKey?): Boolean =
        other != null && CheckoutUrlDecorator.undecorated(url) == CheckoutUrlDecorator.undecorated(other.url)

    internal fun toCacheKey(): CacheKey = CacheKey(url, CheckoutUrlDecorator.undecorated(url))

    companion object {
        fun forUrl(url: String): PreloadKey {
            return PreloadKey(CheckoutUrlDecorator.decorate(url))
        }
    }
}

/**
 * Thin Android shell over [PreloadCacheStateMachine].
 *
 * Maps Android references to pure IDs, syncs live view presentation flags, serializes
 * [PreloadCacheStateMachine.step] under a leaf lock, and performs returned effects outside it.
 */
internal class PreloadCache(
    expiryScheduler: PreloadExpiryScheduler = HandlerPreloadExpiryScheduler(),
) : DefaultLifecycleObserver {

    /** Monotonic, sleep-inclusive clock used to measure preload time-to-live. */
    internal open class Clock {
        open fun elapsedRealtime(): Long = SystemClock.elapsedRealtime()
    }

    var clock: Clock = Clock()

    private val shell = PreloadCacheShell(this, expiryScheduler) { clock }

    val state: PreloadState get() = shell.state
    val hasEntry: Boolean get() = shell.hasEntry
    internal val cachedView: CheckoutWebView? get() = shell.cachedView

    fun setObserver(observer: CheckoutPreload) {
        shell.dispatch(null, null, observer) { _, _, observerId -> Event.SetObserver(observerId) }
    }

    fun transition(view: CheckoutWebView, state: PreloadState) {
        val now = clock.elapsedRealtime()
        shell.dispatchView(view) { viewId -> Event.Transition(viewId, state, now) }
    }

    fun contains(view: CheckoutWebView): Boolean {
        val now = clock.elapsedRealtime()
        shell.dispatchView(view) { viewId -> Event.ExpireIfNeeded(viewId, now) }
        return cachedView === view
    }

    fun store(
        key: PreloadKey,
        view: CheckoutWebView,
        lifecycleOwner: LifecycleOwner,
        onDisplacedView: (CheckoutWebView) -> Unit = { it.destroyDetached() },
    ) {
        val now = clock.elapsedRealtime()
        val ownerDestroyed = lifecycleOwner.lifecycle.currentState == Lifecycle.State.DESTROYED
        val flags = ViewFlags(isPresented = view.isPresented, hasBeenPresented = view.hasBeenPresented)
        val cacheKey = key.toCacheKey()
        shell.dispatchStore(view, lifecycleOwner, onDisplacedView) { viewId, ownerId ->
            Event.Store(cacheKey, viewId, ownerId, now, ownerDestroyed, flags)
        }
    }

    fun take(key: PreloadKey, presenter: Activity?, preloadingEnabled: Boolean = true): CheckoutWebView? {
        val cacheKey = key.toCacheKey()
        val (firstResult, firstServed) = shell.dispatchTake(cacheKey, presenter, preloadingEnabled, evictOnMiss = true)
        return when {
            firstServed != null || !preloadingEnabled || firstResult.state.entry != null -> firstServed
            hasEntry -> shell.dispatchTake(cacheKey, presenter, preloadingEnabled = true, evictOnMiss = false).second
            else -> null
        }
    }

    fun retainAfterPresentation(view: CheckoutWebView): Boolean {
        view.markDismissed()
        val now = clock.elapsedRealtime()
        var dispatchedViewId: ViewId? = null
        val result = shell.dispatchView(view) { viewId ->
            dispatchedViewId = viewId
            Event.PresentationDidEnd(viewId, now)
        }
        return dispatchedViewId != null && result.state.entry?.viewId == dispatchedViewId
    }

    /** Marks [view], any matching cached view, and any matching held state completed. Any thread may call this. */
    fun checkoutDidComplete(view: CheckoutWebView) {
        val checkoutUrl = view.checkoutKey?.toCacheKey()?.checkoutUrl
        val hasBeenPresented = view.hasBeenPresented
        shell.dispatchView(view) { viewId -> Event.ProtocolCompleted(viewId, checkoutUrl, hasBeenPresented) }
    }

    /** Marks [view] completed and evicts it or any same-checkout replacement preload. Main thread. */
    fun evictForCompletion(view: CheckoutWebView) {
        val checkoutUrl = view.checkoutKey?.toCacheKey()?.checkoutUrl
        val hasBeenPresented = view.hasBeenPresented
        shell.dispatchView(view) { viewId -> Event.ProtocolEvictForCompletion(viewId, checkoutUrl, hasBeenPresented) }
    }

    /** Marks [view] failed and replaces any state held for it with [PreloadState.IdleReason.Invalidated]. Any thread may call this. */
    fun viewDidFail(view: CheckoutWebView) {
        shell.dispatchView(view) { viewId -> Event.ProtocolFailed(viewId) }
    }

    fun discard(view: CheckoutWebView) {
        view.markDismissed()
        shell.dispatchView(view) { viewId -> Event.Discard(viewId) }
    }

    /** Marks the cached preload invalidated and returns its view. Any thread can call this. */
    fun markInvalidated(): CheckoutWebView? = shell.markInvalidated()

    fun invalidate(destroyIfHidden: Boolean = true) {
        shell.dispatchEvent(Event.Invalidate(destroyIfHidden))
    }

    fun evict(state: PreloadState, view: CheckoutWebView? = null, notifyLater: Boolean = false) {
        shell.dispatch(view, null, null) { viewId, _, _ -> Event.Evict(state, viewId, notifyLater) }
    }

    override fun onStart(owner: LifecycleOwner) {
        val now = clock.elapsedRealtime()
        shell.dispatchOwner(owner) { ownerId -> Event.OwnerStarted(ownerId, now) }
    }

    override fun onDestroy(owner: LifecycleOwner) {
        shell.dispatchOwner(owner) { ownerId -> Event.OwnerDestroyed(ownerId) }
    }
}

private class EffectRefs(
    val views: MutableMap<ViewId, CheckoutWebView>,
    val owners: MutableMap<OwnerId, LifecycleOwner>,
    val observers: MutableMap<ObserverId, CheckoutPreload>,
)

private class PreloadCacheShell(
    private val lifecycleObserver: DefaultLifecycleObserver,
    private val expiryScheduler: PreloadExpiryScheduler,
    private val clockProvider: () -> PreloadCache.Clock,
) {
    /** Leaf lock guarding [machineState] and active reference slots. Never held across effects or callbacks. */
    private val stateLock = Any()

    @Volatile
    private var machineState: State = PreloadCacheStateMachine.init()

    private var nextViewId = 1
    private var nextOwnerId = 1
    private var nextObserverId = 1
    private var entryView: CheckoutWebView? = null
    private var entryOwner: LifecycleOwner? = null
    private var heldViewRef: WeakReference<CheckoutWebView>? = null
    private var observerRef: CheckoutPreload? = null
    private var pendingNoticeObserver: CheckoutPreload? = null

    private val pendingNoticeRunnables = mutableMapOf<NoticeId, Runnable>()
    private val mainHandler by lazy { Handler(Looper.getMainLooper()) }

    val state: PreloadState get() = machineState.cacheState
    val hasEntry: Boolean get() = machineState.entry != null
    val cachedView: CheckoutWebView? get() = synchronized(stateLock) { entryView }

    fun markInvalidated(): CheckoutWebView? = synchronized(stateLock) {
        val targetView = entryView ?: return null
        machineState = PreloadCacheStateMachine.step(machineState, Event.MarkInvalidated).state
        targetView
    }

    fun dispatchTake(
        cacheKey: CacheKey,
        presenter: Activity?,
        preloadingEnabled: Boolean,
        evictOnMiss: Boolean,
    ): Pair<StepResult, CheckoutWebView?> {
        val now = clockProvider().elapsedRealtime()
        val (result, effectRefs) = stepLocked(null, presenter as? LifecycleOwner, null) { _, ownerId, _ ->
            Event.TakeView(cacheKey, ownerId, now, preloadingEnabled, evictOnMiss)
        }
        var servedView: CheckoutWebView? = null
        result.effects.forEach { effect ->
            val served = perform(effect, effectRefs, null, result.state)
            if (served != null) servedView = served
        }
        return result to servedView
    }

    fun dispatchStore(
        view: CheckoutWebView,
        owner: LifecycleOwner,
        onDisplacedView: (CheckoutWebView) -> Unit,
        buildEvent: (ViewId, OwnerId) -> Event,
    ): StepResult {
        val (result, effectRefs) = stepLocked(view, owner, null) { viewId, ownerId, _ ->
            buildEvent(requireNotNull(viewId), requireNotNull(ownerId))
        }
        result.effects.forEach { perform(it, effectRefs, onDisplacedView, result.state) }
        return result
    }

    fun dispatchView(view: CheckoutWebView, buildEvent: (ViewId) -> Event): StepResult =
        dispatch(view, null, null) { viewId, _, _ -> buildEvent(requireNotNull(viewId)) }

    fun dispatchOwner(owner: LifecycleOwner, buildEvent: (OwnerId) -> Event): StepResult =
        dispatch(null, owner, null) { _, ownerId, _ -> buildEvent(requireNotNull(ownerId)) }

    fun dispatchEvent(event: Event): StepResult = dispatch(null, null, null) { _, _, _ -> event }

    fun dispatch(
        view: CheckoutWebView?,
        owner: LifecycleOwner?,
        observer: CheckoutPreload?,
        buildEvent: (ViewId?, OwnerId?, ObserverId?) -> Event,
    ): StepResult {
        val (result, effectRefs) = stepLocked(view, owner, observer, buildEvent)
        result.effects.forEach { perform(it, effectRefs, null, result.state) }
        return result
    }

    private fun stepLocked(
        view: CheckoutWebView?,
        owner: LifecycleOwner?,
        observer: CheckoutPreload?,
        buildEvent: (ViewId?, OwnerId?, ObserverId?) -> Event,
    ): Pair<StepResult, EffectRefs> = synchronized(stateLock) {
        val synced = syncExternalViewFlags(machineState)
        val snapshot = snapshotRefs(synced)
        val viewId = view?.let { v ->
            val id = when {
                synced.entry != null && entryView === v -> synced.entry.viewId
                synced.heldState != null && heldViewRef?.get() === v -> synced.heldState.viewId
                else -> ViewId(nextViewId++)
            }
            snapshot.views[id] = v
            id
        }
        val ownerId = owner?.let { o ->
            val id = if (synced.entry != null && entryOwner === o) synced.entry.ownerId else OwnerId(nextOwnerId++)
            snapshot.owners[id] = o
            id
        }
        val observerId = observer?.let { o -> ObserverId(nextObserverId++).also { snapshot.observers[it] = o } }
        val stepResult = PreloadCacheStateMachine.step(synced, buildEvent(viewId, ownerId, observerId))
        machineState = stepResult.state
        syncRefs(synced, stepResult.state, snapshot)
        stepResult to snapshot
    }

    private fun snapshotRefs(state: State): EffectRefs {
        val views = mutableMapOf<ViewId, CheckoutWebView>()
        state.entry?.let { e -> entryView?.let { views[e.viewId] = it } }
        state.heldState?.let { h -> heldViewRef?.get()?.let { views[h.viewId] = it } }
        val owners = mutableMapOf<OwnerId, LifecycleOwner>()
        state.entry?.let { e -> entryOwner?.let { owners[e.ownerId] = it } }
        val observers = mutableMapOf<ObserverId, CheckoutPreload>()
        state.observerId?.let { id -> observerRef?.let { observers[id] = it } }
        state.pendingNotice?.let { n -> pendingNoticeObserver?.let { observers[n.observerId] = it } }
        return EffectRefs(views, owners, observers)
    }

    private fun perform(
        effect: Effect,
        refs: EffectRefs,
        onDisplacedView: ((CheckoutWebView) -> Unit)?,
        stepState: State,
    ): CheckoutWebView? {
        when (effect) {
            is Effect.StartExpiry, Effect.StopExpiry -> performTimer(effect)
            is Effect.DestroyView,
            is Effect.DestroyDisplacedView,
            is Effect.MarkViewCompleted,
            is Effect.MarkViewFailed,
            -> performView(effect, refs, onDisplacedView)
            is Effect.ServeView -> return refs.views[effect.viewId]?.also { it.markPreloadConsumed() }
            is Effect.NotifyObserver -> refs.observers[effect.observerId]?.receive(effect.state)
            is Effect.PostObserverNotice -> postObserverNotice(effect.noticeId)
            is Effect.CancelPostedNotice -> {
                val runnable = synchronized(stateLock) { pendingNoticeRunnables.remove(effect.noticeId) }
                if (runnable != null) mainHandler.removeCallbacks(runnable)
            }
            is Effect.AddLifecycleObserver -> {
                val stillCurrent = synchronized(stateLock) {
                    machineState.entry?.ownerId == effect.ownerId &&
                        machineState.entry?.viewId == stepState.entry?.viewId
                }
                if (stillCurrent) refs.owners[effect.ownerId]?.lifecycle?.addObserver(lifecycleObserver)
            }
            is Effect.RemoveLifecycleObserver ->
                refs.owners[effect.ownerId]?.lifecycle?.removeObserver(lifecycleObserver)
            is Effect.Log -> ShopifyCheckout.log.d(PRELOAD_CACHE_LOG_TAG, effect.message)
        }
        return null
    }

    private fun performTimer(effect: Effect) {
        when (effect) {
            is Effect.StartExpiry -> {
                val stillArmed = synchronized(stateLock) { machineState.expiryTimerViewId == effect.viewId }
                if (stillArmed) {
                    expiryScheduler.schedule(effect.delayMillis) {
                        val now = clockProvider().elapsedRealtime()
                        dispatchEvent(Event.ExpiryFired(effect.viewId, now))
                    }
                }
            }
            Effect.StopExpiry -> expiryScheduler.cancel()
            else -> Unit
        }
    }

    private fun performView(
        effect: Effect,
        refs: EffectRefs,
        onDisplacedView: ((CheckoutWebView) -> Unit)?,
    ) {
        when (effect) {
            is Effect.DestroyView -> refs.views[effect.viewId]?.destroyDetached()
            is Effect.DestroyDisplacedView -> refs.views[effect.viewId]?.let {
                onDisplacedView?.invoke(it) ?: it.destroyDetached()
            }
            is Effect.MarkViewCompleted -> refs.views[effect.viewId]?.markCompleted()
            is Effect.MarkViewFailed -> refs.views[effect.viewId]?.markFailed()
            else -> Unit
        }
    }

    private fun postObserverNotice(noticeId: NoticeId) {
        val runnable = Runnable {
            synchronized(stateLock) { pendingNoticeRunnables.remove(noticeId) }
            dispatchEvent(Event.DeliverPostedNotice(noticeId))
        }
        val shouldPost = synchronized(stateLock) {
            if (machineState.pendingNotice?.noticeId == noticeId) {
                pendingNoticeRunnables[noticeId] = runnable
                true
            } else {
                false
            }
        }
        if (shouldPost) mainHandler.post(runnable)
    }

    private fun syncExternalViewFlags(current: State): State {
        var synced = current
        synced.entry?.let { entry ->
            entryView?.let { view ->
                synced = PreloadCacheStateMachine.step(
                    synced,
                    Event.SyncViewFlags(entry.viewId, view.isPresented, view.hasBeenPresented),
                ).state
            }
        }
        synced.heldState?.let { held ->
            heldViewRef?.get()?.let { view ->
                synced = PreloadCacheStateMachine.step(
                    synced,
                    Event.SyncViewFlags(held.viewId, view.isPresented, view.hasBeenPresented),
                ).state
            }
        }
        return synced
    }

    private fun syncRefs(previous: State, next: State, refs: EffectRefs) {
        entryView = next.entry?.viewId?.let(refs.views::get)
        entryOwner = next.entry?.ownerId?.let(refs.owners::get)
        heldViewRef = when {
            next.heldState == null -> null
            next.heldState.viewId == previous.heldState?.viewId -> heldViewRef
            else -> refs.views[next.heldState.viewId]?.let(::WeakReference)
        }
        observerRef = next.observerId?.let(refs.observers::get)
        pendingNoticeObserver = next.pendingNotice?.observerId?.let(refs.observers::get)
    }
}

/** Schedules expiry for the current cached preload. */
internal interface PreloadExpiryScheduler {
    /** Schedules [action] after [delayMillis], replacing any existing scheduled expiry. */
    fun schedule(delayMillis: Long, action: () -> Unit)

    /** Cancels the scheduled expiry, if any. */
    fun cancel()
}

private class HandlerPreloadExpiryScheduler : PreloadExpiryScheduler {
    private val handler by lazy { Handler(Looper.getMainLooper()) }
    private var runnable: Runnable? = null

    override fun schedule(delayMillis: Long, action: () -> Unit) {
        cancel()
        val scheduledRunnable = Runnable {
            runnable = null
            action()
        }
        runnable = scheduledRunnable
        handler.postDelayed(scheduledRunnable, delayMillis)
    }

    override fun cancel() {
        runnable?.let { handler.removeCallbacks(it) }
        runnable = null
    }
}

private fun CheckoutWebView.destroyDetached() {
    removeFromParent()
    destroy()
}
