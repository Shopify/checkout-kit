package com.shopify.checkoutkit.androiddemo.e2e

import androidx.activity.ComponentActivity
import com.shopify.checkoutkit.androiddemo.cart.CartViewModel
import com.shopify.checkoutkit.androiddemo.common.ID
import com.shopify.checkoutkit.androiddemo.common.navigation.Screen
import com.shopify.checkoutkit.androiddemo.products.product.data.ProductRepository
import com.shopify.checkoutkit.androiddemo.settings.PreferencesManager
import com.shopify.checkoutkit.checkout.CheckoutAppearance
import com.shopify.checkoutkit.checkout.ColorScheme
import com.shopify.checkoutkit.checkout.Preloading
import com.shopify.checkoutkit.checkout.ShopifyCheckout
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.suspendCancellableCoroutine
import org.koin.core.component.KoinComponent
import org.koin.core.component.inject
import timber.log.Timber
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

class E2ESampleAppTarget(private val activity: ComponentActivity) : E2ECommandTarget, KoinComponent {
    private val cartViewModel: CartViewModel by inject()
    private val preferencesManager: PreferencesManager by inject()
    private val productRepository: ProductRepository by inject()

    override suspend fun selectBuyerIdentityMode(mode: E2EBuyerIdentityMode) {
        val enabled = mode == E2EBuyerIdentityMode.HARDCODED

        preferencesManager.setBuyerIdentityDemoEnabled(enabled)
        preferencesManager.userPreferencesFlow.first { it.buyerIdentityDemoEnabled == enabled }
    }

    override suspend fun resetCart() {
        cartViewModel.clearCart()
    }

    override suspend fun variantId(atProductIndex: Int): String {
        val products = productRepository
            .getProducts(numProducts = atProductIndex + 1, numVariants = 1, cursor = null)
            .products

        val variantId = products.getOrNull(atProductIndex)?.variants?.firstOrNull()?.id

        return checkNotNull(variantId?.id) { "No product at index $atProductIndex" }
    }

    override suspend fun addCartLine(variantId: String, quantity: Int) {
        suspendCancellableCoroutine { continuation ->
            cartViewModel.addToCart(ID(variantId), quantity) { result ->
                result
                    .onSuccess { continuation.resume(Unit) }
                    .onFailure { continuation.resumeWithException(it) }
            }
        }
    }

    override suspend fun showCart() {
        E2ENavigation.go(Screen.Cart)
    }

    override suspend fun configureCheckout(settings: E2ECheckoutSettings) {
        ShopifyCheckout.configure { configuration ->
            settings.appearance?.let { configuration.appearance = it.checkoutAppearance() }
            settings.title?.let { configuration.title = it }
            settings.allowedOrigins?.let { configuration.allowedMessageOrigins = it }
        }
    }

    override suspend fun presentCheckout(url: String) {
        E2EPresentedCheckout.presentCalls.record()

        // When a checkout is already presented, the kit hands back its handle and keeps its callbacks.
        val handle = ShopifyCheckout.present(checkoutUrl = url, context = activity) {
            recordEvents()
            onDismiss {
                E2EPresentedCheckout.handles.release(activity)
                E2EPresentedCheckout.dismissals.record()
            }
        }

        handle?.let { E2EPresentedCheckout.handles.hold(activity, it) }
    }

    override suspend fun closeCheckout() {
        // The kit sends no dismissal callback when the app closes checkout, so release the handle here.
        val handle = checkNotNull(E2EPresentedCheckout.handles.release(activity)) { "No checkout is open" }

        handle.dismiss()
    }

    override suspend fun preloadCheckout(url: String) {
        StandInPreload.preload(url, activity)
    }

    override suspend fun clearPreload() {
        ShopifyCheckout.clearPreload()
    }

    /** Changes the sample's own preloading setting, as its settings screen does. */
    override suspend fun setPreloadingEnabled(enabled: Boolean) {
        preferencesManager.setCheckoutPreloadingEnabled(enabled)
        ShopifyCheckout.configure {
            it.preloading = Preloading { this.enabled = enabled }
        }
    }

    override suspend fun report(failure: String) {
        Timber.e("[E2E] $failure")
    }
}

private fun E2EAppearance.checkoutAppearance(): CheckoutAppearance = when (this) {
    E2EAppearance.LIGHT -> CheckoutAppearance.App(ColorScheme.Light())
    E2EAppearance.DARK -> CheckoutAppearance.App(ColorScheme.Dark())
    E2EAppearance.AUTOMATIC -> CheckoutAppearance.App(ColorScheme.Automatic())
    E2EAppearance.STOREFRONT -> CheckoutAppearance.Storefront()
}
