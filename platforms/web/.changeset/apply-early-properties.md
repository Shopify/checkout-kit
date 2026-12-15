---
"@shopify/checkout-kit": patch
---

Apply properties that a page sets on `<shopify-checkout>`, `<shopify-universal-checkout>` or `<shop-pay>` before the element is defined, such as from a framework that renders before Checkout Kit loads, or on an element in a `<template>`. Before, such a value hid the element's own property, and the element ignored it.
