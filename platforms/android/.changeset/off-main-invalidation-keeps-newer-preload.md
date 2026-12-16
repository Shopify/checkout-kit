---
"@shopify/checkout-kit-android": patch
---

`ShopifyCheckout.configure` and `ShopifyCheckout.clearPreload` on a background thread no longer remove a preload that the app starts after the call. When a background `configure` disables preloading and checkout opens before the change reaches the main thread, the preload's handle now reports `Idle(Invalidated)`.
