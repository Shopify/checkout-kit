---
"@shopify/checkout-kit": patch
---

Log a warning at `log-level="warn"` or more verbose when the overlay comes down because the page's listeners change the checkout or hide the element every time the overlay shows or comes down. The overlay now stops after 5 rounds instead of 10. As before, it comes down and the checkout stays open.
