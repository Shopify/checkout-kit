# Buyer consent notice

When a buyer is about to pay for a subscription or a deferred purchase, they must see its terms
before they pay. `<shopify-accelerated-checkout-buttons>` shows that notice under the wallet buttons
for you, as Shopify's Online Store does:

> This item is a deferred, subscription, or recurring purchase. By continuing, I agree to the
> [cancellation policy] and authorize you to charge my payment method at the prices, frequency and
> dates listed on this page until my order is fulfilled or I cancel, if permitted.

## When it shows

- **Buy now:** while `sellingPlanId` is set.
- **Cart:** while the cart has an item with a selling plan. Call `cartUpdated()` after changing the
  cart, as you already do for the wallet buttons, and the notice follows.

It appears as soon as the element knows the purchase has a selling plan, before any wallet button
can be used, and goes when no selling plan applies. The text is translated into the buyer's
language. The cancellation policy link shows your store's subscription policy in a dialog over the
page, so buyers keep their place. It loads the policy with your storefront access token, from your
store's domain, which your Content Security Policy already allows for the wallet buttons.

While a cart update is being read (after you call `cartUpdated()`), the notice keeps its current
state. If the cart can't be read, the notice shows until a later `cartUpdated()` succeeds, in case
the cart gained a subscription. If you call `cartUpdated()` while the buttons are still loading,
the notice shows straight away, for the same reason, until the update is read.

If the notice can't be shown, buyers can't pay for a selling-plan purchase with a wallet: the
element shows no wallet buttons when the selling plan is there from the start, and disables them
when one is added later, until it's removed. A purchase without a selling plan is unaffected.

## Managed Markets

If you sell internationally with [Managed Markets](https://help.shopify.com/manual/international/managed-markets/overview),
Global-e is the merchant of record for buyers in the markets it manages. Those buyers must see a
notice that they're buying from Global-e, with links to its terms and conditions and privacy
policy, as on your Online Store and at checkout. You can't hide or reword it.

For those buyers, the element shows that notice under the wallet buttons for every purchase, in
place of the subscription notice. Shopify returns it already translated, with your store's name,
for the buyer's country that you set on the element. Other buyers don't see it.

Its links show Global-e's pages in a dialog over the page, loaded from Global-e's site in a frame.
If your storefront has a Content Security Policy, allow these hosts in `frame-src`, or the dialog
can't show the pages:

| Host | What it serves |
| --- | --- |
| `https://content.global-e.com` | The links, which redirect to the pages below |
| `https://s3.global-e.com` | The terms and conditions |
| `https://connect.global-e.com` | The privacy policy |

A wildcard source such as `https://*.global-e.com` also allows them. Global-e decides where its
links redirect, so check the dialog after a policy change.

If the notice can't be shown, buyers in those markets can't pay with a wallet: the element shows no
wallet buttons for them.

## Style it

The notice uses your page's font and color, at a smaller size. Restyle it with two CSS parts:

```css
shopify-accelerated-checkout-buttons::part(buyer-consent) {
  color: #4a4a4a;
  text-align: center;
}

shopify-accelerated-checkout-buttons::part(buyer-consent-link) {
  color: inherit;
  text-decoration-thickness: 1px;
}
```

Keep the notice visible and readable: don't hide it, shrink it out of view, or give it a color
that blends into the background.
