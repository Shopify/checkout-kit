package com.shopify.checkoutkit.androiddemo.e2e

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

interface E2ECommandTarget {
    suspend fun selectBuyerIdentityMode(mode: E2EBuyerIdentityMode)

    suspend fun resetCart()

    suspend fun variantId(atProductIndex: Int): String

    suspend fun addCartLine(variantId: String, quantity: Int)

    suspend fun showCart()

    suspend fun configureCheckout(settings: E2ECheckoutSettings)

    suspend fun presentCheckout(url: String)

    suspend fun preloadCheckout(url: String)

    suspend fun clearPreload()

    suspend fun setPreloadingEnabled(enabled: Boolean)

    suspend fun closeCheckout()

    suspend fun report(failure: String)
}

class E2EController(private val target: E2ECommandTarget) {

    companion object {
        // Each incoming deep link creates a new E2EController, so the lock has to live here
        // rather than on the instance to serialize across every link the app receives.
        private val mutex = Mutex()
    }

    suspend fun handle(url: String): Boolean {
        val link = try {
            E2EControlLink.parse(url)
        } catch (error: IllegalArgumentException) {
            target.report(message(error))
            return true
        }

        if (link == null) {
            return false
        }

        mutex.withLock { perform(link) }

        return true
    }

    private suspend fun perform(link: E2EControlLink) {
        try {
            when (link) {
                is E2EControlLink.Reset -> target.resetCart()
                is E2EControlLink.Cart -> seedCart(link)
                is E2EControlLink.SignIn -> throw UnsupportedOperationException("signIn is not implemented yet")
                is E2EControlLink.StandIn -> presentStandIn(link)
                is E2EControlLink.PreloadStandIn -> target.preloadCheckout(link.standIn.url)
                is E2EControlLink.ClearPreload -> target.clearPreload()
                is E2EControlLink.Preloading -> target.setPreloadingEnabled(link.enabled)
                is E2EControlLink.Close -> target.closeCheckout()
            }
        } catch (error: Exception) {
            target.report(message(error))
        }
    }

    private suspend fun presentStandIn(command: E2EControlLink.StandIn) {
        // Configuring the kit clears its preloaded checkout, so a link without settings leaves the
        // configuration alone.
        if (!command.settings.isEmpty()) {
            target.configureCheckout(command.settings)
        }

        target.presentCheckout(command.url)
    }

    private suspend fun seedCart(command: E2EControlLink.Cart) {
        command.buyerIdentityMode?.let { target.selectBuyerIdentityMode(it) }

        target.resetCart()

        val variantId = command.variantId ?: target.variantId(command.productIndex ?: 0)

        target.addCartLine(variantId, command.quantity)
        target.showCart()
    }

    private fun message(error: Throwable) = error.message ?: error.toString()
}
