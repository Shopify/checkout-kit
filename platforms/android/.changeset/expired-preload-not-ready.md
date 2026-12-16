---
"@shopify/checkout-kit-android": patch
---

A preload that outlived its lifetime reports `Idle` with the `Expired` reason when checkout sends `ec.ready`, not `Ready`. Before, an app that presented checkout on `Ready` got a new load, because the expired preload could not be reused. A protocol reply that is ready after its checkout WebView was destroyed is now dropped, so the destroyed WebView runs no script.
