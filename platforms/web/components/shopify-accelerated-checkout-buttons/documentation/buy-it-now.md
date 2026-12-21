# Buy it now

In Buy now, when none of your store's wallets can show for the buyer,
`<shopify-accelerated-checkout-buttons>` shows a "Buy it now" button instead, as Shopify's Online
Store does on a product page. The element calls your `onCartRequest` with `wallet: "buy_it_now"`,
then opens checkout with the purchase. The "More payment options" link doesn't show with it.

While it shows, the element's `render` event and `availability` report `wallets: ["buy_it_now"]`.
Cart mode never shows it.

## Style it

The button is part of your page, not hidden inside the element, so your page's CSS reaches it. By
default it's blue with white text, darker on hover, and dimmed while disabled. It takes its font
family from your page's button styles, and its height, corner radius and box shadow from the
properties every wallet button uses, such as `--shopify-accelerated-checkout-button-border-radius`.

Restyle it with the same class Online Store themes use, `.shopify-payment-button__button--unbranded`,
including its `:hover`, `:focus-visible` and disabled states:

```css
shopify-accelerated-checkout-buttons .shopify-payment-button__button--unbranded {
  background-color: #ffffff;
  color: #111111;
  border: 1px solid #111111;
}

shopify-accelerated-checkout-buttons .shopify-payment-button__button--unbranded:hover {
  background-color: #111111;
  color: #ffffff;
}
```

The element's default look is as specific as this selector, and your rules win over it when they're
equally specific. Page-wide resets, such as Tailwind's preflight, don't remove the button's default
look. Style only this class: the rest of the markup around the wallet buttons can change.

- If you set a background color, set a `:hover` one too. Otherwise the button doesn't change color
  on hover.
- The element sets the button's width and height so it lines up with the other wallet buttons. Set
  its height with `--shopify-accelerated-checkout-button-block-size`.
- Choose colors with enough contrast for the button's text. The default colors meet WCAG AA.

Your page's CSS doesn't reach the other wallet buttons, which keep their brands' look.
