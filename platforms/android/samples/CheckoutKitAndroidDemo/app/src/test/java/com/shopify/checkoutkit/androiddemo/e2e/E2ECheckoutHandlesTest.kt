package com.shopify.checkoutkit.androiddemo.e2e

import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import com.shopify.checkoutkit.checkout.CheckoutHandle
import org.assertj.core.api.Assertions.assertThat
import org.junit.Test

class E2ECheckoutHandlesTest {
    private class TestActivity(state: Lifecycle.State = Lifecycle.State.RESUMED) : LifecycleOwner {
        private val registry = LifecycleRegistry.createUnsafe(this).apply { currentState = state }

        override val lifecycle: Lifecycle get() = registry

        val observers: Int get() = registry.observerCount

        fun destroy() {
            registry.currentState = Lifecycle.State.DESTROYED
        }
    }

    private val handles = E2ECheckoutHandles()

    @Test
    fun `release hands back the held handle once`() {
        val activity = TestActivity()
        val handle = CheckoutHandle {}

        handles.hold(activity, handle)

        assertThat(handles.release(activity)).isSameAs(handle)
        assertThat(handles.release(activity)).isNull()
        assertThat(activity.observers).isZero()
    }

    @Test
    fun `destroying the activity releases its handle`() {
        val activity = TestActivity()

        handles.hold(activity, CheckoutHandle {})
        activity.destroy()

        assertThat(handles.release(activity)).isNull()
        assertThat(activity.observers).isZero()
    }

    @Test
    fun `holds nothing for a destroyed activity`() {
        val activity = TestActivity()
        activity.destroy()

        handles.hold(activity, CheckoutHandle {})

        assertThat(handles.release(activity)).isNull()
        assertThat(activity.observers).isZero()
    }

    @Test
    fun `holding again keeps only the newest handle`() {
        val activity = TestActivity()
        val newest = CheckoutHandle {}

        handles.hold(activity, CheckoutHandle {})
        handles.hold(activity, newest)

        assertThat(activity.observers).isEqualTo(1)
        assertThat(handles.release(activity)).isSameAs(newest)
    }

    @Test
    fun `each activity keeps its own handle`() {
        val first = TestActivity()
        val second = TestActivity()
        val secondHandle = CheckoutHandle {}

        handles.hold(first, CheckoutHandle {})
        handles.hold(second, secondHandle)
        first.destroy()

        assertThat(handles.release(first)).isNull()
        assertThat(handles.release(second)).isSameAs(secondHandle)
    }
}
