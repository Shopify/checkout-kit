---
"@shopify/checkout-kit-android": patch
---

`ShopifyCheckout.present` no longer opens a second checkout sheet when a preload listener calls it again on `Idle`. When `present` discards a preload for another checkout URL or another activity, or an expired preload, the listener's call now gets the handle of the checkout that is opening.
