package com.shopify.checkoutkit.androiddemo.e2e

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

interface E2ECommandTarget {
    suspend fun selectBuyerIdentityMode(mode: E2EBuyerIdentityMode)

    suspend fun resetCart()

    suspend fun variantId(atProductIndex: Int): String

    suspend fun addCartLine(variantId: String, quantity: Int)

    suspend fun showCart()

    suspend fun presentCheckout(url: String)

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
                is E2EControlLink.StandIn -> target.presentCheckout(link.url)
            }
        } catch (error: Exception) {
            target.report(message(error))
        }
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
