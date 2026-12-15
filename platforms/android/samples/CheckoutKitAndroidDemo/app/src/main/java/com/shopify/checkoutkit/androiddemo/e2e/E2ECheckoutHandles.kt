package com.shopify.checkoutkit.androiddemo.e2e

import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import com.shopify.checkoutkit.checkout.CheckoutHandle

/**
 * The handles of the checkouts that the control link presented, one for each activity.
 *
 * A handle holds its checkout sheet, and the sheet holds its activity. So an activity keeps its
 * handle only while its checkout is open: the dismissal callback, a close from app code and the
 * destruction of the activity each release it. Use it on the main thread only.
 */
class E2ECheckoutHandles {
    private val held = mutableMapOf<LifecycleOwner, Held>()

    /** Keeps [handle] for [activity] until [release], or until the activity is destroyed. */
    fun hold(activity: LifecycleOwner, handle: CheckoutHandle) {
        release(activity)

        // A destroyed lifecycle sends no more events, so nothing would release the handle.
        if (activity.lifecycle.currentState == Lifecycle.State.DESTROYED) return

        val entry = Held(handle)
        held[activity] = entry
        activity.lifecycle.addObserver(entry)
    }

    /** Takes the handle of [activity] away, so that nothing here keeps its checkout any longer. */
    fun release(activity: LifecycleOwner): CheckoutHandle? {
        val entry = held.remove(activity) ?: return null

        activity.lifecycle.removeObserver(entry)

        return entry.handle
    }

    private inner class Held(val handle: CheckoutHandle) : DefaultLifecycleObserver {
        override fun onDestroy(owner: LifecycleOwner) {
            release(owner)
        }
    }
}
