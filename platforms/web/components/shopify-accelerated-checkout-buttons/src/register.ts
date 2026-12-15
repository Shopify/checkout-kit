// Entry point for `@shopify/checkout-kit/shopify-accelerated-checkout-buttons`: importing it
// registers `<shopify-accelerated-checkout-buttons>`. The package root exports the class
// without registering it.
import { ShopifyAcceleratedCheckoutButtons } from "./shopify-accelerated-checkout-buttons";

// A page may load Checkout Kit more than once (an npm bundle plus the CDN loader,
// or two copies of a bundle). Leave an existing element in place rather than
// failing the import. Server rendering has no registry, so importing does nothing there.
if (
  globalThis.customElements &&
  customElements.get("shopify-accelerated-checkout-buttons") === undefined
) {
  ShopifyAcceleratedCheckoutButtons.register();
}
