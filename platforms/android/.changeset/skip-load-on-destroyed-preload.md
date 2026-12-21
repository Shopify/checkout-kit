---
"@shopify/checkout-kit-android": patch
---

Do not load a checkout in a preloaded WebView that the kit already destroyed. This happens when a second `preload` or a `clearPreload` call runs in the same main-thread task as the first `preload`. WebView then logged a warning that a method was called on a destroyed WebView.
