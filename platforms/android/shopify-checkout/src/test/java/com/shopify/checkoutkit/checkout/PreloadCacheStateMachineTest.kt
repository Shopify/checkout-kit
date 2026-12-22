package com.shopify.checkoutkit.checkout

import com.shopify.checkoutkit.internal.preload.PRELOAD_CACHE_HIT_LOG_MESSAGE
import com.shopify.checkoutkit.internal.preload.PRELOAD_STATE_HELD_LOG_MESSAGE
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.CacheKey
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.Effect
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.Entry
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.Event
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.HeldState
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.NoticeId
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.ObserverId
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.OwnerId
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.PendingNotice
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.State
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.ViewFlags
import com.shopify.checkoutkit.internal.preload.PreloadCacheStateMachine.ViewId
import org.assertj.core.api.Assertions.assertThat
import org.junit.Test

/** Plain JVM unit tests of [PreloadCacheStateMachine.step] with no Robolectric or Android runtime. */
class PreloadCacheStateMachineTest {

    private val url1 = CacheKey("https://checkout.shopify.com/cart/1?t=light", "https://checkout.shopify.com/cart/1")
    private val url1Dark = CacheKey("https://checkout.shopify.com/cart/1?t=dark", "https://checkout.shopify.com/cart/1")
    private val url2 = CacheKey("https://checkout.shopify.com/cart/2?t=light", "https://checkout.shopify.com/cart/2")
    private val v1 = ViewId(1)
    private val v2 = ViewId(2)
    private val o1 = OwnerId(1)
    private val o2 = OwnerId(2)
    private val h1 = ObserverId(1)
    private val h2 = ObserverId(2)
    private val ttl = 1_000L
    private val inv = PreloadState.Idle(PreloadState.IdleReason.Invalidated)
    private val exp = PreloadState.Idle(PreloadState.IdleReason.Expired)
    private val navFailed = PreloadState.Failed(PreloadState.FailureReason.NavigationFailed, "Navigation failed.")

    @Test
    fun `every event is total, pure, and preserves ordering invariants in every representative state`() {
        for ((stateName, state) in representativeStates()) {
            for ((eventName, event) in representativeEvents()) {
                val first = step(state, event)
                val second = step(state, event)
                assertThat(first.state).describedAs("$stateName + $eventName state determinism").isEqualTo(second.state)
                assertThat(effectParts(first.effects))
                    .describedAs("$stateName + $eventName effect determinism")
                    .isEqualTo(effectParts(second.effects))
                val notifyIdx = first.effects.mapIndexedNotNull { i, e -> i.takeIf { e is Effect.NotifyObserver } }
                assertThat(notifyIdx.size).describedAs("$stateName + $eventName single notify").isLessThanOrEqualTo(1)
                if (notifyIdx.isNotEmpty()) {
                    val trailingEffects = first.effects.drop(notifyIdx.single() + 1)
                    assertThat(trailingEffects).describedAs("$stateName + $eventName trailing effects after notify")
                        .allMatch { it is Effect.AddLifecycleObserver }
                }
                if (first.state.entry == null) {
                    assertThat(first.state.expiryTimerViewId).describedAs("$stateName + $eventName no expiry").isNull()
                }
            }
        }
    }

    @Test
    fun `setObserver clears heldState and cancels posted notice`() {
        val state = State(
            cacheState = inv,
            observerId = h1,
            heldState = HeldState(v1, url1.checkoutUrl, inv, ViewFlags(isPresented = true, hasBeenPresented = true)),
            pendingNotice = PendingNotice(NoticeId(7), h1, inv),
        )
        val result = step(state, Event.SetObserver(h2))
        assertThat(result.state.observerId).isEqualTo(h2)
        assertThat(result.state.heldState).isNull()
        assertThat(result.state.pendingNotice).isNull()
        assertThat(effectParts(result.effects)).containsExactly(Effect.CancelPostedNotice(NoticeId(7)).parts())
    }

    @Test
    fun `store handles empty, same-URL displacement, presented displacement, and destroyed owner`() {
        val empty = step(PreloadCacheStateMachine.init(), Event.SetObserver(h1)).state
        val stored = step(empty, storeEvent(url1, v1, o1, nowMillis = 100L))
        assertThat(stored.state.entry).isEqualTo(Entry(url1, v1, o1, 100L, ViewFlags()))
        assertThat(stored.state.expiryTimerViewId).isEqualTo(v1)
        assertThat(effectParts(stored.effects)).containsExactly(
            Effect.StartExpiry(v1, ttl).parts(),
            Effect.NotifyObserver(h1, PreloadState.Loading).parts(),
            Effect.AddLifecycleObserver(o1).parts(),
        )

        val withSecondObserver = step(stored.state, Event.SetObserver(h2)).state
        val displaced = step(withSecondObserver, storeEvent(url1, v2, o1, nowMillis = 200L))
        assertThat(displaced.state.entry?.viewId).isEqualTo(v2)
        assertThat(effectParts(displaced.effects)).containsExactly(
            Effect.StopExpiry.parts(),
            Effect.RemoveLifecycleObserver(o1).parts(),
            Effect.DestroyDisplacedView(v1).parts(),
            Effect.StartExpiry(v2, ttl).parts(),
            Effect.AddLifecycleObserver(o1).parts(),
        )

        val heldFlags = ViewFlags(isPresented = true, hasBeenPresented = true)
        val presented = step(stored.state, syncViewFlags(v1, isPresented = true)).state
            .copy(cacheState = PreloadState.Ready, heldState = HeldState(v1, url1.checkoutUrl, inv, heldFlags))
        val replaced = step(presented, storeEvent(url2, v2, o2, nowMillis = 200L))
        assertThat(replaced.state.heldState).isNull()
        assertThat(effectParts(replaced.effects)).doesNotContain(Effect.DestroyDisplacedView(v1).parts())
        assertThat(effectParts(replaced.effects)).contains(Effect.NotifyObserver(h1, PreloadState.Loading).parts())

        val destroyedHidden = step(empty, storeEvent(url1, v1, o1, nowMillis = 100L, ownerDestroyed = true))
        assertThat(destroyedHidden.state.entry).isNull()
        assertThat(destroyedHidden.state.cacheState).isEqualTo(inv)
        assertThat(effectParts(destroyedHidden.effects)).containsExactly(
            Effect.DestroyView(v1).parts(),
            Effect.NotifyObserver(h1, inv).parts(),
        )

        val destroyedPresented = step(
            empty,
            Event.Store(
                url1,
                v1,
                o1,
                nowMillis = 100L,
                ownerDestroyed = true,
                flags = ViewFlags(isPresented = true),
            ),
        )
        assertThat(destroyedPresented.state.heldState?.viewId).isEqualTo(v1)
        assertThat(effectParts(destroyedPresented.effects))
            .containsExactly(Effect.Log(PRELOAD_STATE_HELD_LOG_MESSAGE).parts())
    }

    @Test
    fun `takeView handles hit, already-presented skip, misses, held state, background skip, disabled, and reuse`() {
        val fresh = storedState()
        val hit = step(fresh, takeViewEvent(url1, o1, nowMillis = 500L))
        assertThat(hit.state.entry?.flags?.isPreloadRequest).isFalse()
        assertThat(hit.state.expiryTimerViewId).isNull()
        assertThat(effectParts(hit.effects)).containsExactly(
            Effect.StopExpiry.parts(),
            Effect.Log(PRELOAD_CACHE_HIT_LOG_MESSAGE).parts(),
            Effect.ServeView(v1).parts(),
        )

        val presented = step(fresh, syncViewFlags(v1, isPresented = true)).state
        val doubleTake = step(presented, takeViewEvent(url1, o2, nowMillis = 500L))
        assertThat(doubleTake.state.entry?.viewId).isEqualTo(v1)
        assertThat(effectParts(doubleTake.effects)).containsExactly(
            Effect.StopExpiry.parts(),
            Effect.Log("Preloaded WebView is already presented; creating a new WebView.").parts(),
        )

        assertThat(step(fresh, takeViewEvent(url1, o1, nowMillis = 100L + ttl)).state.cacheState).isEqualTo(exp)
        assertThat(step(fresh, takeViewEvent(url2, o1, nowMillis = 100L + ttl)).state.cacheState).isEqualTo(inv)
        assertThat(step(fresh, takeViewEvent(url1, o2, nowMillis = 500L)).state.cacheState).isEqualTo(inv)

        val heldMiss = step(presented, takeViewEvent(url1, o1, nowMillis = 100L + ttl))
        assertThat(heldMiss.state.heldState?.state).isEqualTo(exp)
        assertThat(heldMiss.state.cacheState).isEqualTo(PreloadState.Loading)
        assertThat(effectParts(heldMiss.effects)).doesNotContain(Effect.DestroyView(v1).parts())

        val markedInv = step(fresh, Event.MarkInvalidated).state
        assertThat(step(markedInv, takeViewEvent(url1, o1, nowMillis = 200L)).state).isEqualTo(markedInv)
        val failedBg = step(fresh, Event.ProtocolFailed(v1)).state
        assertThat(step(failedBg, takeViewEvent(url1, o1, nowMillis = 200L)).state).isEqualTo(failedBg)

        val disabled = step(fresh, takeViewEvent(url1, o1, nowMillis = 200L, preloadingEnabled = false))
        val notice = requireNotNull(disabled.state.pendingNotice)
        assertThat(effectParts(disabled.effects)).contains(Effect.PostObserverNotice(notice.noticeId, h1, inv).parts())
        assertThat(effectParts(step(disabled.state, Event.DeliverPostedNotice(notice.noticeId)).effects))
            .containsExactly(Effect.NotifyObserver(h1, inv).parts())
        val replaced = step(disabled.state, Event.SetObserver(h2)).state
        assertThat(step(replaced, Event.DeliverPostedNotice(notice.noticeId)).effects).isEmpty()

        val repl = storedState(viewId = v2, key = url2)
        assertThat(step(repl, takeViewEvent(url1, o1, nowMillis = 200L, evictOnMiss = false)).state).isEqualTo(repl)
        assertThat(effectParts(step(repl, takeViewEvent(url2, o1, nowMillis = 200L, evictOnMiss = false)).effects))
            .contains(Effect.ServeView(v2).parts())
    }

    @Test
    fun `ready transition handles fresh, repeat, late expiry, invalidation, and held states`() {
        val fresh = storedState()
        val ready = step(fresh, Event.ProtocolReady(v1, nowMillis = 200L))
        assertThat(ready.state.cacheState).isEqualTo(PreloadState.Ready)
        assertThat(effectParts(ready.effects)).containsExactly(Effect.NotifyObserver(h1, PreloadState.Ready).parts())
        assertThat(step(ready.state, Event.ProtocolReady(v1, nowMillis = 250L)).effects).isEmpty()

        val lateExpired = step(fresh, Event.ProtocolReady(v1, nowMillis = 100L + ttl))
        assertThat(lateExpired.state.entry).isNull()
        assertThat(lateExpired.state.cacheState).isEqualTo(exp)

        val presented = step(fresh, syncViewFlags(v1, isPresented = true)).state
        assertThat(effectParts(step(presented, Event.ProtocolReady(v1, nowMillis = 100L + ttl)).effects))
            .containsExactly(Effect.NotifyObserver(h1, PreloadState.Ready).parts())

        val markedInv = step(fresh, Event.MarkInvalidated).state
        assertThat(step(markedInv, Event.ProtocolReady(v1, nowMillis = 200L)).effects).isEmpty()
        val markedPresented = step(markedInv, syncViewFlags(v1, isPresented = true)).state
        assertThat(effectParts(step(markedPresented, Event.ProtocolReady(v1, nowMillis = 200L)).effects))
            .containsExactly(Effect.NotifyObserver(h1, PreloadState.Ready).parts())

        val heldLive = step(presented, evictEvent(inv)).state
        assertThat(effectParts(step(heldLive, Event.ProtocolReady(v1, nowMillis = 200L)).effects))
            .containsExactly(Effect.NotifyObserver(h1, PreloadState.Ready).parts())
        val heldDone = step(heldLive, Event.ProtocolCompleted(v1, url1.checkoutUrl, true)).state
        assertThat(step(heldDone, Event.ProtocolReady(v1, nowMillis = 200L)).effects).isEmpty()
        val heldFail = step(heldLive, Event.ProtocolFailed(v1)).state
        assertThat(step(heldFail, Event.ProtocolReady(v1, nowMillis = 200L)).effects).isEmpty()
    }

    @Test
    fun `expireIfNeeded, presentationDidEnd, and discard handle expiry, held state, and completion`() {
        val fresh = storedState()
        assertThat(step(fresh, Event.ExpireIfNeeded(v1, 100L + ttl - 1)).effects).isEmpty()
        val presented = step(fresh, syncViewFlags(v1, isPresented = true)).state
        assertThat(step(presented, Event.ExpireIfNeeded(v1, 100L + ttl)).effects).isEmpty()
        assertThat(step(fresh, Event.ExpireIfNeeded(v1, 100L + ttl)).state.cacheState).isEqualTo(exp)

        val consumed = step(step(fresh, takeViewEvent(url1, o1, 300L)).state, syncViewFlags(v1, true)).state
        val retained = step(consumed, Event.PresentationDidEnd(v1, nowMillis = 400L))
        assertThat(retained.state.entry?.flags?.isPresented).isFalse()
        assertThat(effectParts(retained.effects)).containsExactly(
            Effect.StartExpiry(v1, 700L).parts(),
        )

        val expiredDismiss = step(consumed, Event.PresentationDidEnd(v1, nowMillis = 100L + ttl))
        assertThat(expiredDismiss.state.cacheState).isEqualTo(exp)
        assertThat(effectParts(expiredDismiss.effects)).doesNotContain(Effect.DestroyView(v1).parts())

        val heldExp = step(consumed, evictEvent(exp)).state
        val doneBySecond = step(heldExp, Event.ProtocolCompleted(v2, url1Dark.checkoutUrl, true)).state
        val heldDismiss = step(doneBySecond, Event.PresentationDidEnd(v1, nowMillis = 1_200L))
        assertThat(heldDismiss.state.heldState).isNull()
        assertThat(heldDismiss.state.cacheState).isEqualTo(inv)
        assertThat(effectParts(heldDismiss.effects)).containsExactly(
            Effect.NotifyObserver(h1, inv).parts(),
        )

        val discarded = step(fresh, Event.Discard(v1))
        assertThat(discarded.state.entry).isNull()
        assertThat(discarded.state.cacheState).isEqualTo(PreloadState.Loading)
        assertThat(effectParts(discarded.effects)).containsExactly(
            Effect.StopExpiry.parts(),
            Effect.RemoveLifecycleObserver(o1).parts(),
        )
    }

    @Test
    fun `completion eviction, targeted eviction, expiry timer, and lifecycle events enforce guards and TTL`() {
        val repl = storedState(viewId = v2, key = url1Dark)
        val evicted = step(repl, Event.ProtocolEvictForCompletion(v1, url1.checkoutUrl, true))
        assertThat(evicted.state.entry).isNull()
        assertThat(effectParts(evicted.effects)).contains(
            Effect.MarkViewCompleted(v1).parts(),
            Effect.MarkViewCompleted(v2).parts(),
            Effect.DestroyView(v2).parts(),
        )
        val bgDone = step(repl, Event.ProtocolEvictForCompletion(v1, url1.checkoutUrl, false))
        assertThat(bgDone.state.entry?.viewId).isEqualTo(v2)
        val otherDone = step(repl, Event.ProtocolEvictForCompletion(v1, url2.checkoutUrl, true))
        assertThat(otherDone.state.entry?.viewId).isEqualTo(v2)

        assertThat(step(repl, evictEvent(inv, targetViewId = v1)).state).isEqualTo(repl)
        val emptyFailed = State(cacheState = navFailed)
        assertThat(step(emptyFailed, evictEvent(inv)).state).isEqualTo(emptyFailed)
        val emptyObs = step(PreloadCacheStateMachine.init(), Event.SetObserver(h1)).state
        assertThat(effectParts(step(emptyObs, evictEvent(navFailed)).effects))
            .containsExactly(Effect.NotifyObserver(h1, navFailed).parts())

        val fresh = storedState()
        assertThat(effectParts(step(fresh, Event.ExpiryFired(v1, 100L + ttl - 1)).effects))
            .containsExactly(Effect.StartExpiry(v1, 1L).parts())
        assertThat(step(fresh, Event.ExpiryFired(v1, 100L + ttl)).state.cacheState).isEqualTo(exp)
        assertThat(step(fresh, Event.ExpiryFired(v2, 100L + ttl)).state).isEqualTo(fresh)

        val presented = step(fresh, syncViewFlags(v1, isPresented = true)).state
        assertThat(step(presented, Event.OwnerStarted(o1, 100L + ttl)).effects).isEmpty()
        assertThat(step(fresh, Event.OwnerStarted(o1, 100L + ttl)).state.cacheState)
            .isEqualTo(exp)
        assertThat(step(fresh, Event.OwnerDestroyed(o2)).effects).isEmpty()
        assertThat(step(fresh, Event.OwnerDestroyed(o1)).state.cacheState).isEqualTo(inv)
    }

    private fun step(state: State, event: Event) = PreloadCacheStateMachine.step(state, event, ttl)

    private fun storeEvent(
        key: CacheKey,
        viewId: ViewId,
        ownerId: OwnerId,
        nowMillis: Long,
        ownerDestroyed: Boolean = false,
    ) = Event.Store(key, viewId, ownerId, nowMillis, ownerDestroyed, ViewFlags())

    private fun takeViewEvent(
        key: CacheKey,
        presenterId: OwnerId?,
        nowMillis: Long,
        preloadingEnabled: Boolean = true,
        evictOnMiss: Boolean = true,
    ) = Event.TakeView(key, presenterId, nowMillis, preloadingEnabled, evictOnMiss)

    private fun evictEvent(
        targetState: PreloadState,
        targetViewId: ViewId? = null,
        notifyLater: Boolean = false,
    ) = Event.Evict(targetState, targetViewId, notifyLater)

    private fun syncViewFlags(
        viewId: ViewId,
        isPresented: Boolean,
        hasBeenPresented: Boolean = isPresented,
    ) = Event.SyncViewFlags(viewId, isPresented, hasBeenPresented)

    private fun storedState(viewId: ViewId = v1, key: CacheKey = url1, ownerId: OwnerId = o1): State {
        val withObs = step(PreloadCacheStateMachine.init(), Event.SetObserver(h1)).state
        return step(withObs, storeEvent(key, viewId, ownerId, nowMillis = 100L)).state
    }

    private fun entryState(
        flags: ViewFlags = ViewFlags(),
        cacheState: PreloadState = PreloadState.Loading,
        expiryTimerViewId: ViewId? = v1,
    ) = State(Entry(url1, v1, o1, 100L, flags), cacheState, h1, null, expiryTimerViewId)

    private fun heldState(state: PreloadState, completed: Boolean = false, failed: Boolean = false) = State(
        cacheState = PreloadState.Loading,
        observerId = h1,
        heldState = HeldState(
            v1,
            url1.checkoutUrl,
            state,
            ViewFlags(isPresented = true, hasBeenPresented = true, hasCompleted = completed, hasFailed = failed),
        ),
    )

    private fun effectParts(effects: List<Effect>): List<List<Any?>> = effects.map { it.parts() }

    private fun Effect.parts(): List<Any?> = when (this) {
        is Effect.StartExpiry -> listOf("StartExpiry", viewId, delayMillis)
        Effect.StopExpiry -> listOf("StopExpiry")
        is Effect.DestroyView -> listOf("DestroyView", viewId)
        is Effect.DestroyDisplacedView -> listOf("DestroyDisplacedView", viewId)
        is Effect.MarkViewCompleted -> listOf("MarkViewCompleted", viewId)
        is Effect.MarkViewFailed -> listOf("MarkViewFailed", viewId)
        is Effect.ServeView -> listOf("ServeView", viewId)
        is Effect.NotifyObserver -> listOf("NotifyObserver", observerId, state)
        is Effect.PostObserverNotice -> listOf("PostObserverNotice", noticeId, observerId, state)
        is Effect.CancelPostedNotice -> listOf("CancelPostedNotice", noticeId)
        is Effect.AddLifecycleObserver -> listOf("AddLifecycleObserver", ownerId)
        is Effect.RemoveLifecycleObserver -> listOf("RemoveLifecycleObserver", ownerId)
        is Effect.Log -> listOf("Log", message)
    }

    private fun representativeStates(): List<Pair<String, State>> = listOf(
        "emptyIdle" to PreloadCacheStateMachine.init(),
        "emptyInvalidated" to State(cacheState = inv),
        "emptyFailed" to State(cacheState = navFailed),
        "emptyPendingNotice" to State(cacheState = inv, pendingNotice = PendingNotice(NoticeId(1), h1, inv), nextNoticeId = 2),
        "loading" to entryState(),
        "ready" to entryState(cacheState = PreloadState.Ready),
        "presented" to entryState(
            ViewFlags(isPresented = true, hasBeenPresented = true, isPreloadRequest = false),
            expiryTimerViewId = null,
        ),
        "invalidated" to entryState(ViewFlags(invalidated = true)),
        "completed" to entryState(ViewFlags(hasCompleted = true), cacheState = PreloadState.Ready),
        "failedBg" to entryState(ViewFlags(hasFailed = true, isPreloadRequest = true)),
        "failedPresented" to entryState(
            ViewFlags(isPresented = true, hasBeenPresented = true, hasFailed = true, isPreloadRequest = false),
            expiryTimerViewId = null,
        ),
        "heldInv" to heldState(inv),
        "heldExp" to heldState(exp),
        "heldCompleted" to heldState(inv, completed = true),
        "heldFailed" to heldState(inv, failed = true),
    )

    private fun representativeEvents(): List<Pair<String, Event>> = listOf(
        "SetObserver" to Event.SetObserver(h2),
        "Store" to storeEvent(url2, v2, o2, nowMillis = 500L),
        "StoreSameUrl" to storeEvent(url1, v2, o1, nowMillis = 500L),
        "StoreDestroyed" to storeEvent(url2, v2, o2, nowMillis = 500L, ownerDestroyed = true),
        "TakeHit" to takeViewEvent(url1, o1, nowMillis = 500L),
        "TakeExpired" to takeViewEvent(url1, o1, nowMillis = 100L + ttl),
        "TakeMismatch" to takeViewEvent(url2, o1, nowMillis = 500L),
        "TakeDisabled" to takeViewEvent(url1, o1, nowMillis = 500L, preloadingEnabled = false),
        "TakeReusableOnly" to takeViewEvent(url1, o1, nowMillis = 500L, evictOnMiss = false),
        "PresentationDidEndFresh" to Event.PresentationDidEnd(v1, nowMillis = 500L),
        "PresentationDidEndExpired" to Event.PresentationDidEnd(v1, nowMillis = 100L + ttl),
        "TransitionReady" to Event.Transition(v1, PreloadState.Ready, nowMillis = 500L),
        "EvictWith" to evictEvent(inv),
        "EvictStale" to evictEvent(inv, targetViewId = v2),
        "EvictNotifyLater" to evictEvent(inv, notifyLater = true),
        "EvictFailed" to evictEvent(navFailed),
        "ExpireIfNeeded" to Event.ExpireIfNeeded(v1, 100L + ttl),
        "Invalidate" to Event.Invalidate(destroyIfHidden = true),
        "MarkInvalidated" to Event.MarkInvalidated,
        "Discard" to Event.Discard(v1),
        "ProtocolReadyFresh" to Event.ProtocolReady(v1, nowMillis = 500L),
        "ProtocolReadyExpired" to Event.ProtocolReady(v1, nowMillis = 100L + ttl),
        "ProtocolCompleted" to Event.ProtocolCompleted(v2, url1Dark.checkoutUrl, true),
        "ProtocolEvictForCompletion" to Event.ProtocolEvictForCompletion(v2, url1Dark.checkoutUrl, true),
        "ProtocolFailed" to Event.ProtocolFailed(v1),
        "TimerExpiryFresh" to Event.ExpiryFired(v1, nowMillis = 500L),
        "TimerExpiryExpired" to Event.ExpiryFired(v1, nowMillis = 100L + ttl),
        "LifecycleStarted" to Event.OwnerStarted(o1, 100L + ttl),
        "LifecycleDestroyed" to Event.OwnerDestroyed(o1),
        "SyncViewFlags" to syncViewFlags(v1, isPresented = true),
        "DeliverNoticeMatch" to Event.DeliverPostedNotice(NoticeId(1)),
        "DeliverNoticeStale" to Event.DeliverPostedNotice(NoticeId(99)),
    )
}
