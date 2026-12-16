---
"@shopify/checkout-kit-android": patch
---

A checkout no longer reuses a preload that `ShopifyCheckout.clearPreload` or `ShopifyCheckout.configure` cleared on a background thread. Before, a checkout for the same URL that opened on the main thread before the eviction reached it could show the cleared preload. Such a preload also no longer reports `Ready` before it reports `Idle`, unless it is presented.
