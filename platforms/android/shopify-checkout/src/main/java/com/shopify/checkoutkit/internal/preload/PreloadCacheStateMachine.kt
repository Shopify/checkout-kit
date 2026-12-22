package com.shopify.checkoutkit.internal.preload

import com.shopify.checkoutkit.checkout.PreloadState

/**
 * Pure state machine for Android's single-slot [PreloadCache].
 *
 * Uses platform-neutral state and event names aligned with Swift's `PreloadCacheStateMachine` so
 * both platforms can walk one shared `PreloadCacheCore` TLA+ model. Every decision lives inside
 * [step] with no Android, clock, `Handler`, `Looper`, or WebView calls.
 */
internal object PreloadCacheStateMachine {

    internal const val DEFAULT_TTL_MILLIS: Long = 5 * 60 * 1000L

    internal val INVALIDATED_STATE: PreloadState = PreloadState.Idle(PreloadState.IdleReason.Invalidated)
    internal val EXPIRED_STATE: PreloadState = PreloadState.Idle(PreloadState.IdleReason.Expired)

    @JvmInline
    internal value class ViewId(val value: Int)

    @JvmInline
    internal value class OwnerId(val value: Int)

    @JvmInline
    internal value class ObserverId(val value: Int)

    @JvmInline
    internal value class NoticeId(val value: Int)

    /** Pure key: [decoratedUrl] matches exact cache reuse; [checkoutUrl] matches same-checkout completion. */
    internal data class CacheKey(val decoratedUrl: String, val checkoutUrl: String) {
        fun isSameCheckout(otherCheckoutUrl: String?): Boolean =
            otherCheckoutUrl != null && checkoutUrl == otherCheckoutUrl
    }

    internal data class ViewFlags(
        val isPresented: Boolean = false,
        val hasBeenPresented: Boolean = false,
        val hasCompleted: Boolean = false,
        val hasFailed: Boolean = false,
        val invalidated: Boolean = false,
        val isPreloadRequest: Boolean = true,
    ) {
        val hasCompletedOrFailed: Boolean get() = hasCompleted || hasFailed
        val hasPendingBackgroundEviction: Boolean get() = invalidated || (hasFailed && isPreloadRequest)

        fun normalized(): ViewFlags = copy(hasBeenPresented = hasBeenPresented || isPresented)
    }

    internal data class Entry(
        val key: CacheKey,
        val viewId: ViewId,
        val ownerId: OwnerId,
        val createdAtMillis: Long,
        val flags: ViewFlags,
    )

    /** Terminal state held for a view removed while presented; delivered when dismissed. */
    internal data class HeldState(
        val viewId: ViewId,
        val checkoutUrl: String,
        val state: PreloadState,
        val flags: ViewFlags,
    )

    /** Terminal state notification queued for a later main-thread message via `notifyLater`. */
    internal data class PendingNotice(val noticeId: NoticeId, val observerId: ObserverId, val state: PreloadState)

    internal data class State(
        val entry: Entry? = null,
        val cacheState: PreloadState = PreloadState.Idle(),
        val observerId: ObserverId? = null,
        val heldState: HeldState? = null,
        val expiryTimerViewId: ViewId? = null,
        val pendingNotice: PendingNotice? = null,
        val nextNoticeId: Int = 1,
    ) {
        fun remainingTtlMillis(entry: Entry, nowMillis: Long, ttlMillis: Long): Long =
            (ttlMillis - (nowMillis - entry.createdAtMillis)).coerceAtLeast(0L)

        fun isFresh(entry: Entry, nowMillis: Long, ttlMillis: Long): Boolean =
            nowMillis - entry.createdAtMillis < ttlMillis

        fun isValid(entry: Entry, key: CacheKey, nowMillis: Long, ttlMillis: Long): Boolean =
            entry.key.decoratedUrl == key.decoratedUrl && isFresh(entry, nowMillis, ttlMillis)

        fun isReusable(
            entry: Entry,
            key: CacheKey,
            presenterId: OwnerId?,
            nowMillis: Long,
            ttlMillis: Long,
        ): Boolean = !entry.flags.invalidated &&
            !entry.flags.hasCompletedOrFailed &&
            isValid(entry, key, nowMillis, ttlMillis) &&
            entry.ownerId == presenterId

        fun isExpiredUnpresented(entry: Entry, nowMillis: Long, ttlMillis: Long): Boolean =
            !entry.flags.isPresented && !isFresh(entry, nowMillis, ttlMillis)

        fun isReadyBlocked(viewId: ViewId, targetState: PreloadState): Boolean {
            if (targetState != PreloadState.Ready) return false
            return when {
                heldState?.viewId == viewId -> heldState.flags.hasCompletedOrFailed
                entry?.viewId == viewId -> entry.flags.hasCompletedOrFailed
                else -> false
            }
        }

        fun isHeldPresentedReady(viewId: ViewId, targetState: PreloadState): Boolean {
            val held = heldState ?: return false
            return targetState == PreloadState.Ready &&
                held.viewId == viewId &&
                held.flags.isPresented &&
                held.state is PreloadState.Idle
        }

        fun withSyncedViewFlags(viewId: ViewId, isPresented: Boolean, hasBeenPresented: Boolean): State {
            val hasBeen = hasBeenPresented || isPresented
            val nextEntry = entry?.let {
                if (it.viewId == viewId) {
                    it.copy(flags = it.flags.copy(isPresented = isPresented, hasBeenPresented = hasBeen))
                } else {
                    it
                }
            }
            val nextHeld = heldState?.let {
                if (it.viewId == viewId) {
                    it.copy(flags = it.flags.copy(isPresented = isPresented, hasBeenPresented = hasBeen))
                } else {
                    it
                }
            }
            return copy(entry = nextEntry, heldState = nextHeld)
        }
    }

    internal class StepResult(val state: State, val effects: List<Effect>)

    internal sealed interface Event {
        class SetObserver(val observerId: ObserverId?) : Event
        class Store(
            val key: CacheKey,
            val viewId: ViewId,
            val ownerId: OwnerId,
            val nowMillis: Long,
            val ownerDestroyed: Boolean,
            val flags: ViewFlags,
        ) : Event
        class TakeView(
            val key: CacheKey,
            val presenterId: OwnerId?,
            val nowMillis: Long,
            val preloadingEnabled: Boolean,
            val evictOnMiss: Boolean,
        ) : Event
        class PresentationDidEnd(val viewId: ViewId, val nowMillis: Long) : Event
        class Transition(val viewId: ViewId, val targetState: PreloadState, val nowMillis: Long) : Event
        class Evict(
            val targetState: PreloadState,
            val targetViewId: ViewId?,
            val notifyLater: Boolean,
        ) : Event
        class ExpireIfNeeded(val viewId: ViewId, val nowMillis: Long) : Event
        class Invalidate(val destroyIfHidden: Boolean) : Event
        object MarkInvalidated : Event
        class Discard(val viewId: ViewId) : Event
        class ProtocolReady(val viewId: ViewId, val nowMillis: Long) : Event
        class ProtocolCompleted(
            val viewId: ViewId,
            val checkoutUrl: String?,
            val hasBeenPresented: Boolean,
        ) : Event
        class ProtocolEvictForCompletion(
            val viewId: ViewId,
            val checkoutUrl: String?,
            val hasBeenPresented: Boolean,
        ) : Event
        class ProtocolFailed(val viewId: ViewId) : Event
        class ExpiryFired(val viewId: ViewId, val nowMillis: Long) : Event
        class OwnerStarted(val ownerId: OwnerId, val nowMillis: Long) : Event
        class OwnerDestroyed(val ownerId: OwnerId) : Event
        class SyncViewFlags(
            val viewId: ViewId,
            val isPresented: Boolean,
            val hasBeenPresented: Boolean,
        ) : Event
        class DeliverPostedNotice(val noticeId: NoticeId) : Event
    }

    internal sealed interface Effect {
        class StartExpiry(val viewId: ViewId, val delayMillis: Long) : Effect
        object StopExpiry : Effect
        class DestroyView(val viewId: ViewId) : Effect
        class DestroyDisplacedView(val viewId: ViewId) : Effect
        class MarkViewCompleted(val viewId: ViewId) : Effect
        class MarkViewFailed(val viewId: ViewId) : Effect
        class ServeView(val viewId: ViewId) : Effect
        class NotifyObserver(val observerId: ObserverId, val state: PreloadState) : Effect
        class PostObserverNotice(
            val noticeId: NoticeId,
            val observerId: ObserverId,
            val state: PreloadState,
        ) : Effect
        class CancelPostedNotice(val noticeId: NoticeId) : Effect
        class AddLifecycleObserver(val ownerId: OwnerId) : Effect
        class RemoveLifecycleObserver(val ownerId: OwnerId) : Effect
        class Log(val message: String) : Effect
    }

    internal fun init(): State = State()

    internal fun step(state: State, event: Event, ttlMillis: Long = DEFAULT_TTL_MILLIS): StepResult {
        val reducer = Reducer(state, ttlMillis)
        reducer.apply(event)
        return StepResult(reducer.state, reducer.effects)
    }

    private fun isTerminalState(state: PreloadState): Boolean =
        state is PreloadState.Idle || state is PreloadState.Failed

    private class Reducer(var state: State, private val ttlMillis: Long) {
        val effects: MutableList<Effect> = mutableListOf()

        fun apply(event: Event) {
            when (event) {
                is Event.SetObserver -> {
                    state.pendingNotice?.let { effects += Effect.CancelPostedNotice(it.noticeId) }
                    state = state.copy(observerId = event.observerId, heldState = null, pendingNotice = null)
                }
                is Event.Store -> store(event)
                is Event.TakeView -> takeView(event)
                is Event.PresentationDidEnd -> presentationDidEnd(event.viewId, event.nowMillis)
                is Event.Transition -> transitionForView(event.viewId, event.targetState, event.nowMillis)
                is Event.Evict,
                is Event.ExpireIfNeeded,
                is Event.Invalidate,
                Event.MarkInvalidated,
                is Event.Discard,
                -> applyEviction(event)
                is Event.ProtocolReady,
                is Event.ProtocolCompleted,
                is Event.ProtocolEvictForCompletion,
                is Event.ProtocolFailed,
                -> applyProtocol(event)
                is Event.ExpiryFired,
                is Event.OwnerStarted,
                is Event.OwnerDestroyed,
                -> applyRuntimeEvent(event)
                is Event.SyncViewFlags -> state = state.withSyncedViewFlags(
                    event.viewId,
                    event.isPresented,
                    event.hasBeenPresented,
                )
                is Event.DeliverPostedNotice ->
                    state.pendingNotice?.takeIf { it.noticeId == event.noticeId }?.let { notice ->
                        state = state.copy(pendingNotice = null)
                        effects += Effect.NotifyObserver(notice.observerId, notice.state)
                    }
            }
        }

        private fun applyRuntimeEvent(event: Event) {
            when (event) {
                is Event.ExpiryFired -> {
                    if (state.expiryTimerViewId == event.viewId) state = state.copy(expiryTimerViewId = null)
                    val cached = state.entry
                    if (cached != null && cached.viewId == event.viewId) reconcileTtl(cached, event.nowMillis)
                }
                is Event.OwnerStarted -> {
                    val cached = state.entry
                    if (cached != null && cached.ownerId == event.ownerId && !cached.flags.isPresented) {
                        reconcileTtl(cached, event.nowMillis)
                    }
                }
                is Event.OwnerDestroyed -> {
                    if (state.entry?.ownerId == event.ownerId) {
                        evict(
                            INVALIDATED_STATE,
                            targetViewId = null,
                            notifyLater = false,
                            logMessage = "Discarding preloaded WebView for destroyed lifecycle owner.",
                        )
                    }
                }
                else -> Unit
            }
        }

        private fun store(event: Event.Store) {
            val displacedViewId = state.entry?.takeIf { !it.flags.isPresented }?.viewId
            invalidateEntry(destroyIfHidden = false)
            if (displacedViewId != null) effects += Effect.DestroyDisplacedView(displacedViewId)
            state = state.copy(heldState = null)
            val newEntry = Entry(event.key, event.viewId, event.ownerId, event.nowMillis, event.flags.normalized())
            when {
                event.ownerDestroyed && newEntry.flags.isPresented -> {
                    effects += Effect.Log(PRELOAD_STATE_HELD_LOG_MESSAGE)
                    state = state.copy(
                        heldState = HeldState(newEntry.viewId, newEntry.key.checkoutUrl, INVALIDATED_STATE, newEntry.flags),
                    )
                }
                event.ownerDestroyed -> {
                    effects += Effect.DestroyView(newEntry.viewId)
                    transitionState(INVALIDATED_STATE, notifyLater = false)
                }
                else -> {
                    state = state.copy(entry = newEntry, expiryTimerViewId = newEntry.viewId)
                    effects += Effect.StartExpiry(newEntry.viewId, ttlMillis)
                    transitionState(PreloadState.Loading, notifyLater = false)
                    effects += Effect.AddLifecycleObserver(newEntry.ownerId)
                }
            }
        }

        private fun takeView(event: Event.TakeView) {
            val cached = state.entry
            when {
                !event.preloadingEnabled -> evict(
                    INVALIDATED_STATE,
                    targetViewId = null,
                    notifyLater = true,
                    logMessage = null,
                )
                cached == null -> Unit
                !event.evictOnMiss -> {
                    if (state.isReusable(cached, event.key, event.presenterId, event.nowMillis, ttlMillis)) {
                        serveHit(cached)
                    }
                }
                cached.flags.hasPendingBackgroundEviction ->
                    effects += Effect.Log("Skipping preloaded WebView invalidated on another thread.")
                else -> takeFromEntry(cached, event)
            }
        }

        private fun takeFromEntry(cached: Entry, event: Event.TakeView) {
            when {
                cached.flags.hasCompletedOrFailed -> evict(
                    INVALIDATED_STATE,
                    targetViewId = null,
                    notifyLater = false,
                    logMessage = "Discarding completed or failed preloaded WebView.",
                )
                !state.isValid(cached, event.key, event.nowMillis, ttlMillis) -> {
                    val reason = if (cached.key.decoratedUrl == event.key.decoratedUrl) {
                        PreloadState.IdleReason.Expired
                    } else {
                        PreloadState.IdleReason.Invalidated
                    }
                    evict(
                        PreloadState.Idle(reason),
                        targetViewId = null,
                        notifyLater = false,
                        logMessage = "Discarding stale or mismatched preloaded WebView.",
                    )
                }
                cached.ownerId != event.presenterId && !cached.flags.isPresented -> evict(
                    INVALIDATED_STATE,
                    targetViewId = null,
                    notifyLater = false,
                    logMessage = "Discarding preloaded WebView created by a different activity.",
                )
                else -> serveHit(cached)
            }
        }

        private fun serveHit(cached: Entry) {
            if (state.expiryTimerViewId != null) {
                state = state.copy(expiryTimerViewId = null)
                effects += Effect.StopExpiry
            }
            if (cached.flags.isPresented) {
                effects += Effect.Log("Preloaded WebView is already presented; creating a new WebView.")
            } else {
                effects += Effect.Log(PRELOAD_CACHE_HIT_LOG_MESSAGE)
                state = state.copy(entry = cached.copy(flags = cached.flags.copy(isPreloadRequest = false)))
                effects += Effect.ServeView(cached.viewId)
            }
        }

        private fun presentationDidEnd(viewId: ViewId, nowMillis: Long) {
            val held = state.heldState
            if (held != null && held.viewId == viewId) {
                state = state.copy(heldState = null)
                val delivered = if (held.flags.hasCompletedOrFailed) INVALIDATED_STATE else held.state
                transitionState(delivered, notifyLater = false)
                return
            }
            val cached = state.entry?.takeIf { it.viewId == viewId } ?: return
            val dismissed = cached.copy(flags = cached.flags.copy(isPresented = false))
            state = state.copy(entry = dismissed)
            when {
                dismissed.flags.hasCompletedOrFailed -> {
                    effects += Effect.Log("Discarding completed or failed preloaded WebView after dismissal.")
                    invalidateEntry(destroyIfHidden = false)
                    transitionState(INVALIDATED_STATE, notifyLater = false)
                }
                !state.isFresh(dismissed, nowMillis, ttlMillis) -> {
                    effects += Effect.Log("Discarding expired preloaded WebView after dismissal.")
                    invalidateEntry(destroyIfHidden = false)
                    transitionState(EXPIRED_STATE, notifyLater = false)
                }
                else -> {
                    val remaining = state.remainingTtlMillis(dismissed, nowMillis, ttlMillis)
                    state = state.copy(expiryTimerViewId = dismissed.viewId)
                    effects += Effect.StartExpiry(dismissed.viewId, remaining)
                }
            }
        }

        private fun transitionForView(viewId: ViewId, targetState: PreloadState, nowMillis: Long) {
            val cached = state.entry
            when {
                state.isReadyBlocked(viewId, targetState) -> Unit
                state.isHeldPresentedReady(viewId, targetState) ->
                    transitionState(PreloadState.Ready, notifyLater = false)
                cached == null || cached.viewId != viewId -> Unit
                state.isExpiredUnpresented(cached, nowMillis, ttlMillis) -> {
                    val reason = if (cached.flags.hasCompleted) {
                        PreloadState.IdleReason.Invalidated
                    } else {
                        PreloadState.IdleReason.Expired
                    }
                    evict(
                        PreloadState.Idle(reason),
                        targetViewId = null,
                        notifyLater = false,
                        logMessage = "Discarding expired preloaded WebView.",
                    )
                }
                targetState == PreloadState.Ready && cached.flags.invalidated && !cached.flags.isPresented -> Unit
                else -> transitionState(targetState, notifyLater = false)
            }
        }

        private fun applyEviction(event: Event) {
            when (event) {
                is Event.Evict -> evict(event.targetState, event.targetViewId, event.notifyLater, logMessage = null)
                is Event.ExpireIfNeeded -> {
                    val cached = state.entry?.takeIf { it.viewId == event.viewId }
                    if (cached != null && state.isExpiredUnpresented(cached, event.nowMillis, ttlMillis)) {
                        val reason = if (cached.flags.hasCompleted) {
                            PreloadState.IdleReason.Invalidated
                        } else {
                            PreloadState.IdleReason.Expired
                        }
                        evict(
                            PreloadState.Idle(reason),
                            targetViewId = null,
                            notifyLater = false,
                            logMessage = "Discarding expired preloaded WebView.",
                        )
                    }
                }
                is Event.Invalidate -> invalidateEntry(event.destroyIfHidden)
                Event.MarkInvalidated -> state.entry?.takeIf { !it.flags.invalidated }?.let {
                    state = state.copy(entry = it.copy(flags = it.flags.copy(invalidated = true)))
                }
                is Event.Discard -> {
                    if (state.entry?.viewId == event.viewId) invalidateEntry(destroyIfHidden = false)
                }
                else -> Unit
            }
        }

        private fun applyProtocol(event: Event) {
            when (event) {
                is Event.ProtocolReady -> transitionForView(event.viewId, PreloadState.Ready, event.nowMillis)
                is Event.ProtocolCompleted -> markCompleted(event.viewId, event.checkoutUrl, event.hasBeenPresented)
                is Event.ProtocolEvictForCompletion -> {
                    markCompleted(event.viewId, event.checkoutUrl, event.hasBeenPresented)
                    val cached = state.entry ?: return
                    val matches = cached.viewId == event.viewId ||
                        (event.hasBeenPresented && cached.key.isSameCheckout(event.checkoutUrl))
                    if (matches) {
                        evict(
                            INVALIDATED_STATE,
                            targetViewId = cached.viewId,
                            notifyLater = false,
                            logMessage = null,
                        )
                    }
                }
                is Event.ProtocolFailed -> {
                    val nextEntry = state.entry?.let {
                        if (it.viewId == event.viewId) it.copy(flags = it.flags.copy(hasFailed = true)) else it
                    }
                    val nextHeld = state.heldState?.let {
                        if (it.viewId == event.viewId) {
                            it.copy(state = INVALIDATED_STATE, flags = it.flags.copy(hasFailed = true))
                        } else {
                            it
                        }
                    }
                    state = state.copy(entry = nextEntry, heldState = nextHeld)
                    effects += Effect.MarkViewFailed(event.viewId)
                }
                else -> Unit
            }
        }

        private fun markCompleted(viewId: ViewId, checkoutUrl: String?, hasBeenPresented: Boolean) {
            val completedViews = linkedSetOf(viewId)
            val nextEntry = state.entry?.let { entry ->
                if (entry.viewId == viewId || (hasBeenPresented && entry.key.isSameCheckout(checkoutUrl))) {
                    completedViews += entry.viewId
                    entry.copy(flags = entry.flags.copy(hasCompleted = true))
                } else {
                    entry
                }
            }
            val nextHeld = state.heldState?.let { held ->
                val sameCheckout = hasBeenPresented && checkoutUrl != null && held.checkoutUrl == checkoutUrl
                if (held.viewId == viewId || sameCheckout) {
                    completedViews += held.viewId
                    held.copy(state = INVALIDATED_STATE, flags = held.flags.copy(hasCompleted = true))
                } else {
                    held
                }
            }
            state = state.copy(entry = nextEntry, heldState = nextHeld)
            completedViews.forEach { effects += Effect.MarkViewCompleted(it) }
        }

        private fun reconcileTtl(cached: Entry, nowMillis: Long) {
            when {
                cached.flags.hasCompleted ->
                    evict(INVALIDATED_STATE, targetViewId = cached.viewId, notifyLater = false, logMessage = null)
                state.isFresh(cached, nowMillis, ttlMillis) -> {
                    state = state.copy(expiryTimerViewId = cached.viewId)
                    val remaining = state.remainingTtlMillis(cached, nowMillis, ttlMillis)
                    effects += Effect.StartExpiry(cached.viewId, remaining)
                }
                else -> evict(EXPIRED_STATE, targetViewId = cached.viewId, notifyLater = false, logMessage = null)
            }
        }

        private fun evict(
            targetState: PreloadState,
            targetViewId: ViewId?,
            notifyLater: Boolean,
            logMessage: String?,
        ) {
            if (targetViewId != null && state.entry?.viewId != targetViewId) return
            if (state.entry == null && targetState is PreloadState.Idle) return
            if (logMessage != null) effects += Effect.Log(logMessage)
            val presentedEntry = state.entry?.takeIf { it.flags.isPresented }
            invalidateEntry(destroyIfHidden = true)
            if (presentedEntry != null && isTerminalState(targetState)) {
                effects += Effect.Log(PRELOAD_STATE_HELD_LOG_MESSAGE)
                state = state.copy(
                    heldState = HeldState(
                        presentedEntry.viewId,
                        presentedEntry.key.checkoutUrl,
                        targetState,
                        presentedEntry.flags,
                    ),
                )
            } else {
                transitionState(targetState, notifyLater)
            }
        }

        private fun invalidateEntry(destroyIfHidden: Boolean) {
            if (state.expiryTimerViewId != null) {
                state = state.copy(expiryTimerViewId = null)
                effects += Effect.StopExpiry
            }
            val cached = state.entry ?: return
            state = state.copy(entry = null)
            effects += Effect.RemoveLifecycleObserver(cached.ownerId)
            if (destroyIfHidden && !cached.flags.isPresented) {
                effects += Effect.DestroyView(cached.viewId)
            }
        }

        private fun transitionState(targetState: PreloadState, notifyLater: Boolean) {
            val terminal = isTerminalState(targetState)
            if (state.cacheState == targetState) {
                if (terminal) state = state.copy(observerId = null)
                return
            }
            val notifiedObserver = state.observerId
            val nextObserver = if (terminal) null else notifiedObserver
            state = state.copy(cacheState = targetState, observerId = nextObserver)
            if (notifyLater && terminal) {
                if (notifiedObserver == null) return
                state.pendingNotice?.let { effects += Effect.CancelPostedNotice(it.noticeId) }
                val noticeId = NoticeId(state.nextNoticeId)
                state = state.copy(
                    pendingNotice = PendingNotice(noticeId, notifiedObserver, targetState),
                    nextNoticeId = state.nextNoticeId + 1,
                )
                effects += Effect.PostObserverNotice(noticeId, notifiedObserver, targetState)
            } else if (notifiedObserver != null) {
                effects += Effect.NotifyObserver(notifiedObserver, targetState)
            }
        }
    }
}
