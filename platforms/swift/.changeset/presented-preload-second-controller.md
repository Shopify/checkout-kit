---
"@shopify/checkout-kit-swift": patch
---

Give a second checkout controller its own web view when another controller already presents the preloaded checkout. The second controller used to share the presented view, and the first controller's cleanup left it with an empty page and no callbacks.
