---
"@shopify/checkout-kit": patch
---

Clear `<shopify-checkout>`'s cached `checkout` snapshot and source-specific `error` immediately when `src` changes or is removed, before `close` listeners run.
