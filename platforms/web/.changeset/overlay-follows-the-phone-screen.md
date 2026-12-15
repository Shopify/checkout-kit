---
"@shopify/checkout-kit": patch
---

The overlay now covers the part of the page that the buyer sees. On a phone, a page wider than the screen made the overlay as large as that page, so its message, Open checkout and Close could be off screen, and opening the overlay could move the page under the buyer. The overlay now takes the screen's size and position, and follows the screen as the buyer zooms or scrolls.
