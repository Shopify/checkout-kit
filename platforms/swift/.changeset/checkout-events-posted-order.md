---
"@shopify/checkout-kit-swift": patch
---

Deliver checkout start, update, and complete events to `CheckoutDelegate` in the order checkout sends them, so `checkoutDidUpdate` no longer reports an older checkout after a newer one.
