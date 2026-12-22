package com.shopify.checkoutkit.checkout

import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleObserver
import androidx.lifecycle.LifecycleOwner
import com.shopify.checkoutkit.internal.preload.PreloadCache
import com.shopify.checkoutkit.internal.preload.PreloadExpiryScheduler
import com.shopify.checkoutkit.internal.preload.PreloadKey
import com.shopify.checkoutkit.internal.web.CheckoutWebView
import org.assertj.core.api.Assertions.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.kotlin.doAnswer
import org.mockito.kotlin.inOrder
import org.mockito.kotlin.mock
import org.mockito.kotlin.whenever
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.atomic.AtomicBoolean

/** Shell-boundary concurrency and effect-ordering regression tests for [PreloadCache]. */
@RunWith(RobolectricTestRunner::class)
class PreloadCacheShellTest {

    @Test
    fun `store delivers Loading before synchronous onStart eviction after protocol completion`() {
        val scheduler = RecordingExpiryScheduler()
        val cache = PreloadCache(scheduler)
        val key = PreloadKey("https://checkout.shopify.com/cart/1?theme=light")
        val presentedView = fakeWebView(key, presented = true, hasBeenPresented = true)
        val replacementView = fakeWebView(key, presented = false, hasBeenPresented = false)
        val initialOwner = fakeLifecycleOwner(Lifecycle.State.STARTED)

        cache.store(key, presentedView, initialOwner)
        cache.transition(presentedView, PreloadState.Ready)

        val states = mutableListOf<PreloadState>()
        val preload = CheckoutPreload(cache)
        val startedOwner = fakeLifecycleOwner(Lifecycle.State.STARTED) { owner, observer ->
            cache.checkoutDidComplete(presentedView)
            (observer as DefaultLifecycleObserver).onStart(owner)
        }

        cache.store(key, replacementView, startedOwner)
        preload.listener = PreloadStateListener(states::add)

        val invalidated = PreloadState.Idle(PreloadState.IdleReason.Invalidated)
        assertThat(cache.hasEntry).isFalse()
        assertThat(scheduler.isScheduled).isFalse()
        assertThat(cache.state).isEqualTo(invalidated)
        assertThat(preload.state).isEqualTo(invalidated)
        assertThat(states).containsExactly(invalidated)
    }

    @Test
    fun `retainAfterPresentation marks view dismissed before dispatch so concurrent eviction does not park heldState`() {
        val scheduler = RecordingExpiryScheduler()
        val cache = PreloadCache(scheduler)
        val key = PreloadKey("https://checkout.shopify.com/cart/2")
        val presented = AtomicBoolean(false)
        val view = fakeWebView(key, presented = presented, hasBeenPresented = true)
        val owner = fakeLifecycleOwner(Lifecycle.State.CREATED)

        cache.store(key, view, owner)
        presented.set(true)

        val observed = mutableListOf<PreloadState>()
        CheckoutPreload(cache).listener = PreloadStateListener(observed::add)

        var sawPresentedDuringClockRead: Boolean? = null
        cache.clock = object : PreloadCache.Clock() {
            override fun elapsedRealtime(): Long {
                sawPresentedDuringClockRead = view.isPresented
                cache.evict(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
                return 200L
            }
        }

        val retained = cache.retainAfterPresentation(view)

        assertThat(sawPresentedDuringClockRead).isFalse()
        assertThat(retained).isFalse()
        assertThat(cache.hasEntry).isFalse()
        assertThat(cache.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
        assertThat(observed).endsWith(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
    }

    @Test
    fun `discard marks view dismissed before cancelling expiry`() {
        val scheduler = mock<PreloadExpiryScheduler>()
        val cache = PreloadCache(scheduler)
        val key = PreloadKey("https://checkout.shopify.com/cart/3")
        val view = fakeWebView(key, presented = true, hasBeenPresented = true)
        val owner = fakeLifecycleOwner(Lifecycle.State.CREATED)

        cache.store(key, view, owner)
        cache.discard(view)

        val order = inOrder(view, scheduler)
        order.verify(view).markDismissed()
        order.verify(scheduler).cancel()
        assertThat(cache.hasEntry).isFalse()
    }

    @Test
    fun `store skips lifecycle observer registration when reentrant Loading listener clears cache`() {
        val scheduler = RecordingExpiryScheduler()
        val cache = PreloadCache(scheduler)
        val key = PreloadKey("https://checkout.shopify.com/cart/4")
        val view = fakeWebView(key, presented = false, hasBeenPresented = false)
        var observerAdded = false
        val owner = fakeLifecycleOwner(Lifecycle.State.CREATED) { _, _ ->
            observerAdded = true
        }

        CheckoutPreload(cache).listener = PreloadStateListener { state ->
            if (state == PreloadState.Loading) {
                cache.evict(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
            }
        }

        cache.store(key, view, owner)

        assertThat(observerAdded).isFalse()
        assertThat(scheduler.isScheduled).isFalse()
        assertThat(cache.hasEntry).isFalse()
        assertThat(cache.state).isEqualTo(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
    }

    private fun fakeWebView(
        key: PreloadKey,
        presented: Boolean,
        hasBeenPresented: Boolean,
    ): CheckoutWebView = fakeWebView(key, AtomicBoolean(presented), hasBeenPresented)

    private fun fakeWebView(
        key: PreloadKey,
        presented: AtomicBoolean,
        hasBeenPresented: Boolean,
    ): CheckoutWebView = mock<CheckoutWebView>().also { view ->
        whenever(view.checkoutKey).thenReturn(key)
        whenever(view.isPresented).thenAnswer { presented.get() }
        whenever(view.hasBeenPresented).thenReturn(hasBeenPresented)
        doAnswer { presented.set(false) }.whenever(view).markDismissed()
    }

    private fun fakeLifecycleOwner(
        state: Lifecycle.State,
        onAddObserver: (LifecycleOwner, LifecycleObserver) -> Unit = { _, _ -> },
    ): LifecycleOwner = object : LifecycleOwner {
        private val owner = this
        override val lifecycle: Lifecycle = object : Lifecycle() {
            override val currentState: State = state
            override fun addObserver(observer: LifecycleObserver) = onAddObserver(owner, observer)
            override fun removeObserver(observer: LifecycleObserver) = Unit
        }
    }

    private class RecordingExpiryScheduler : PreloadExpiryScheduler {
        private var action: (() -> Unit)? = null
        val isScheduled: Boolean get() = action != null

        override fun schedule(delayMillis: Long, action: () -> Unit) {
            this.action = action
        }

        override fun cancel() {
            action = null
        }
    }
}
