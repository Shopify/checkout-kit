---
"@shopify/checkout-kit-android": patch
---

Stop recording checkout error metrics when the WebView render process ends or a terminal `ec.error` arrives for a preloaded checkout that the buyer never opened, also after the preload's lifetime ends.
