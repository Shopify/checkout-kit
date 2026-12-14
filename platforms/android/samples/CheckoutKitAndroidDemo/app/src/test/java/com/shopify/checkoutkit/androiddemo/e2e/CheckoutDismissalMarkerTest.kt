package com.shopify.checkoutkit.androiddemo.e2e

import org.assertj.core.api.Assertions.assertThat
import org.junit.Test

class CheckoutDismissalMarkerTest {
    @Test
    fun `marker matches the maestro flow assertion`() {
        assertThat(CheckoutDismissalMarker.testId(0)).isEqualTo("checkout-dismissed-0")
        assertThat(CheckoutDismissalMarker.testId(2)).isEqualTo("checkout-dismissed-2")
    }

    @Test
    fun `count starts at zero and adds one for each dismissal`() {
        val count = E2ECount()

        assertThat(count.value.value).isEqualTo(0)

        count.record()
        count.record()

        assertThat(count.value.value).isEqualTo(2)
    }
}
