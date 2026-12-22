# Checkout Kit for Web changelog

## 4.1.0

### Minor Changes

- The CDN loader can load `<shopify-accelerated-checkout-buttons>`, which shows a store's wallet buttons, such as Shop Pay, Apple Pay, Google Pay and PayPal, on a product page or a cart page: `loadComponents(['shopify-accelerated-checkout-buttons'])`. It ships on the CDN only and isn't in the npm package yet. See `documentation/accelerated-checkout-buttons.md`.
- The `error` event reports `embedded_checkout_unavailable` in `event.detail.error.code` when embedded checkout is temporarily unavailable. Storefronts can offer a direct link to the cart’s checkout URL.

### Patch Changes

- Apply properties that a page sets on `<shopify-checkout>`, `<shopify-universal-checkout>` or `<shop-pay>` before the element is defined, such as from a framework that renders before Checkout Kit loads, or on an element in a `<template>`. Before, such a value hid the element's own property, and the element ignored it.
- Clear `<shopify-checkout>`'s cached `checkout` snapshot and source-specific `error` immediately when `src` changes or is removed, before `close` listeners run.
- Keep checkout open when a storefront opens it again from a terminal error listener.
- The overlay now covers the part of the page that the buyer sees. On a phone, a page wider than the screen made the overlay as large as that page, so its message, Open checkout and Close could be off screen, and opening the overlay could move the page under the buyer. The overlay now takes the screen's size and position, and follows the screen as the buyer zooms or scrolls.
- Omit embedded source text from published source maps so build-gated experiments
  are absent from production artifacts. Source paths and mappings remain available.
- Clicking the overlay now brings the checkout window back to the front. Its built-in buttons act as before, and clicks or drags that start on content you slot into the overlay are left to that content.
- Report a bounded `reason` on terminal checkout errors while preserving the `terminal_error` code. Include the build type with diagnostic metrics.
- Log a warning at `log-level="warn"` or more verbose when the overlay comes down because the page's listeners change the checkout or hide the element every time the overlay shows or comes down. The overlay now stops after 5 rounds instead of 10. As before, it comes down and the checkout stays open.
- Restore keyboard focus when a checkout popup closes, focus the Shop Pay button when `<shop-pay>.focus()` is called while idle, and add accessible dialog and button attributes to the checkout overlay.
- Open `mailto:` and `tel:` links from checkout without spawning a blank tab in Safari.
- The overlay no longer opens when the page hides an element that the checkout element is in with `display: none`, as when the page hides the element itself, or when the element is in content that the browser does not show, such as a closed `<details>` or an element with `hidden="until-found"` or `content-visibility: hidden`. When the page hides that element, or the `overlay` part, while the overlay shows, the overlay comes down. The checkout stays open with no overlay, and the page stays usable. Before, the overlay could not be seen, but the page could not be used until the checkout closed.
- Open `<shopify-universal-checkout>`'s popup at 480 × 820, sized to universal checkout's single-column layout, instead of 600 × 600. The popup fits the screen it opens on: at most the screen's available width and 90% of its available height, and it is centred on that screen. `--shopify-checkout-dialog-width` and `--shopify-checkout-dialog-height` still override the size, within the same limits. `<shopify-checkout>`'s popup is unchanged.
- Prevent Shop Pay and Universal Checkout from reporting the previous cart when checkout reopens in the same window while the Embedded Protocol is loading.

## 4.0.1

### Patch Changes

- Expose optional `actions` and `policies` types on checkout snapshots, matching the mobile SDKs and UCP schema.
- Remove the URL path warning from `<shopify-universal-checkout>` and `<shop-pay>` so continuation URLs such as `/checkouts/r/…` can be opened without a misleading warning.
- Open `mailto:` and `tel:` links from checkout in the buyer's mail or phone app. Previously, Checkout Kit ignored them and only opened `https:` links.
- Send fewer diagnostic metrics requests while the metrics endpoint fails. When the page hides more than once while Checkout Kit waits to retry an export, only the first hide sends a request. Before, every hide sent one.
- Send an element's buffered diagnostic metrics as soon as the element disconnects, without waiting for an export already in progress. If the page closed before that export finished, the buffered measurements were lost. After an element disconnects, its metrics client also sends nothing more, so `telemetry="false"` set after a disconnect now stops every later export.

## 4.0.0

Initial stable release.

## Earlier releases

Earlier release notes are on [GitHub Releases](https://github.com/Shopify/checkout-kit/releases).
