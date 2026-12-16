---
"@shopify/checkout-kit-swift": patch
---

Discard a preload of the completed checkout also when that checkout has its own appearance, when the accelerated checkout buttons opened it, or when the app changed its appearance after it opened checkout. A buyer could otherwise open the completed checkout again from that preload.
