---
"@shopify/checkout-kit-android": patch
---

Discard a preload of the completed checkout also when the app changed its appearance after it opened checkout, and also when checkout closed and the app preloaded it again before the kit handled the completion. A buyer could otherwise open the completed checkout again from that preload.
