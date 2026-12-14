# More payment options

In Buy Now, `<shopify-accelerated-checkout-buttons>` shows a "More payment options" link under the
wallet buttons, as Shopify's Online Store does on a product page. It opens checkout with the
purchase, where buyers can pick any of your store's payment methods. The element calls your
`onCartRequest` with `wallet: "more_payment_options"` to create the cart first.

Cart mode never shows the link: your cart already has its own checkout button.

It doesn't show either when the only button is [Buy it now](buy-it-now.md), which already opens
checkout.

## Hide it

Set the `hide-more-payment-options` attribute, the `hideMorePaymentOptions` property, or pass
`hideMorePaymentOptions: true` to `configure()`:

```html
<shopify-accelerated-checkout-buttons hide-more-payment-options></shopify-accelerated-checkout-buttons>
```

## Style it

The link is part of your page, not hidden inside the element, so your page's CSS reaches it. By
default it uses your page's font and color, smaller than your text, centred and underlined, with
some space above it.

Restyle it with the same selectors Online Store themes use:

- `more-payment-options-link`: the element around the link. Its `font-size` sets the link's size.
- `.shopify-payment-button__more-options`: the link itself.

```css
shopify-accelerated-checkout-buttons more-payment-options-link {
  font-size: 0.75rem;
}

shopify-accelerated-checkout-buttons .shopify-payment-button__more-options {
  margin-top: 12px;
  color: #4a4a4a;
  text-underline-offset: 3px;
}
```

The element's default styles add no specificity beyond these selectors, and your rules win over
them when they're equally specific. Style only these two selectors: the rest of the markup around
the wallet buttons can change.

Page-wide resets, such as Tailwind's preflight, don't remove the link's default look. A rule that
targets every `a` element at higher specificity than a single class can still override it.
