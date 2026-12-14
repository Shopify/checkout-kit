---
"@shopify/checkout-kit-swift": patch
---

Report the failure and close checkout when the kit refuses an insecure or malformed checkout URL. Checkout used to stay open with an empty page, and a SwiftUI `onFail` handler did not run.
