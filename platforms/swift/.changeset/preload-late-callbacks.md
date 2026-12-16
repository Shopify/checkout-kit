---
"@shopify/checkout-kit-swift": patch
---

Keep a new preload when the keep-alive check or the expiry of an earlier preload finishes late. The kit could report the new preload as failed or expired and discard it, or report a failure for a preloaded checkout that was already open.
