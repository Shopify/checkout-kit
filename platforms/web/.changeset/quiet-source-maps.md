---
"@shopify/checkout-kit": patch
---

Omit embedded source text from published source maps so build-gated experiments
are absent from production artifacts. Source paths and mappings remain available.
