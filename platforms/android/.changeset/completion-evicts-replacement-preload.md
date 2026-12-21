---
"@shopify/checkout-kit-android": patch
---

Discard a replacement preload of the same checkout when that checkout completes, also when checkout closes before the kit handles the completion. A buyer could otherwise open the completed checkout again from that preload.
