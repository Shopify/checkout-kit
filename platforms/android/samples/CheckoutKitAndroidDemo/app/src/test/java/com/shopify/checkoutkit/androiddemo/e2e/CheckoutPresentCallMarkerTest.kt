package com.shopify.checkoutkit.androiddemo.e2e

import org.assertj.core.api.Assertions.assertThat
import org.junit.Test

class CheckoutPresentCallMarkerTest {
    @Test
    fun `marker matches the maestro flow assertion`() {
        assertThat(CheckoutPresentCallMarker.testId(0)).isEqualTo("checkout-present-calls-0")
        assertThat(CheckoutPresentCallMarker.testId(2)).isEqualTo("checkout-present-calls-2")
    }
}
