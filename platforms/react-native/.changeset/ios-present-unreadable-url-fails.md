---
"@shopify/checkout-kit-react-native": patch
---

On iOS, `ShopifyCheckout.present()` with a checkout URL that iOS cannot parse, such as an empty string, now calls `onFail` with `sdk_error` and then `onDismiss`, as on Android. Before, it called only `onDismiss`.
