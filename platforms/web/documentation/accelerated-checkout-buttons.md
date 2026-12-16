# Accelerated checkout buttons in Checkout Kit Web

`<shopify-accelerated-checkout-buttons>` shows a store's wallet buttons, such as Shop Pay,
Apple Pay, Google Pay and PayPal, on a custom storefront. A buyer taps a wallet and pays without
going through the cart and checkout pages. The element works in two modes:

- **Buy now**, on a product page: you set the selected variant. When the buyer picks a wallet,
  the element calls your `onCartRequest` function to create a cart for the product variant, and
  the selling plan if there is one.
- **Cart**, on a cart page or in a cart drawer: you set the existing cart's ID.

The element needs a storefront with the Storefront API: a public access token, and products
and carts from the Storefront API.

## Load the element

The element is currently distributed only through Checkout Kit's CDN, not in the
`@shopify/checkout-kit` npm package. Load it with the CDN loader:

```html
<script type="module">
  import {loadComponents} from 'https://cdn.shopify.com/checkout-kit/v4/checkout-kit.js';
  await loadComponents(['shopify-accelerated-checkout-buttons']);
</script>
```

## Add buttons to a product page

Set the store context, your access token and the selected variant. Set `onCartRequest` from
JavaScript: it has no attribute.

```html
<shopify-accelerated-checkout-buttons
  id="product-wallet-buttons"
  store-domain="example.myshopify.com"
  storefront-access-token="your-public-storefront-access-token"
  country="CA"
  language="en"
  variant-id="gid://shopify/ProductVariant/1"
  wallet-count="1"
></shopify-accelerated-checkout-buttons>

<script type="module">
  import {createCart} from './cart-api.js';

  const buttons = document.querySelector('#product-wallet-buttons');

  // Called after the buyer picks a wallet. Creates a cart for this purchase only.
  buttons.onCartRequest = async ({country, variantId, sellingPlanId, signal}) => {
    const cart = await createCart({country, variantId, sellingPlanId, quantity: 1}, {signal});
    if (!cart) throw new Error('No cart was created.');
    return {cartId: cart.id};
  };
</script>
```

`createCart()` stands for your own cart code, for example the Storefront API's `cartCreate`
mutation. Follow these rules:

- Create the cart for the element's `country`, as `buyerIdentity.countryCode` in the
  `cartCreate` input, so the cart's currency matches the one the wallets show.
- Resolve with `{cartId}`. If the cart's item sold out, resolve anyway: the element reports
  `merchandise_unavailable`.
- Reject only when there's no cart. If you've already told the buyer why, for example that
  there's less stock than they chose, reject with an error named `AbortError`: the wallet closes,
  the element doesn't dispatch an `error` event, and the buttons stay ready for the buyer to try
  again. For a product that needs shipping, Google Pay instead shows a generic error in its sheet
  until the buyer closes it. Any other rejection ends the attempt with an `error` event.
- Pass `signal` to your requests. It aborts when the buyer cancels or the buttons stop, and the
  element then ignores your result.
- When the buyer picks another variant or selling plan, update `variantId` and `sellingPlanId`
  in place. Don't remove and recreate the element.

## Add buttons to a cart page

Set `cart-id` instead of `variant-id`. Call `cartUpdated()` after each change to that cart, such
as an added line or a new quantity:

```html
<shopify-accelerated-checkout-buttons
  id="cart-wallet-buttons"
  store-domain="example.myshopify.com"
  storefront-access-token="your-public-storefront-access-token"
  country="CA"
  language="en"
  cart-id="gid://shopify/Cart/your-cart-id"
></shopify-accelerated-checkout-buttons>
```

```js
// Call this after each successful change to the same cart, such as an added line or a new
// quantity. For a different cart, set `cartId` instead.
function cartChanged() {
  document.querySelector('#cart-wallet-buttons').cartUpdated();
}
```

The element checks which wallets the cart can use when it sets up, and `cartUpdated()` doesn't
check again. Set `cart-id` only once the cart has items, and hide the element while the cart is
empty, as online store themes do.

## Handle results and errors

The element dispatches two events. They don't bubble, so listen on the element:

- `render`: setup settled. `event.detail.availability` is `{state: 'ready', wallets, failed}`,
  or `{state: 'unavailable', reason}`, where `reason` is `no_wallet` or `setup_error`.
- `error`: a new error, in `event.detail.error`, with a `code` and sometimes a `message` to show
  the buyer. Render the message as plain text.

```js
buttons.addEventListener('error', (event) => {
  const {code, message} = event.detail.error;
  showWalletMessage(message ?? messageForCode(code));
});
```

You can also read `availability` and `error` from the element at any time.

| Code | Meaning |
| --- | --- |
| `merchandise_unavailable` | An item is no longer available, such as out of stock. |
| `cart_validation_rejected` | The cart failed validation, such as a store rule. May include `message`. |
| `configuration_invalid` | An input is missing or invalid. With `log-level="warn"`, the console names it. |
| `wallet_provider_unavailable` | The wallet provider failed to load or launch. |
| `sdk_error` | The buttons failed in the browser: they couldn't set up, a cart update failed, or `onCartRequest` rejected (other than with an `AbortError`) or resolved without a valid `cartId`. |
| `unknown` | The wallet buttons reported an error that isn't recognized. |

New codes can be added, so handle unknown codes too.

## Configuration

Set what you know when the page renders as attributes. Set functions and tokens from
JavaScript, as properties or through `configure()`.

| Attribute | Property | Description |
| --- | --- | --- |
| `store-domain` | `storeDomain` | The store's `myshopify.com` domain. Required. |
| `country` | `country` | The buyer's country, such as `CA`. Required. |
| `language` | `language` | The buyer's language, such as `en` or `pt-BR`. Required. |
| `storefront-access-token` | `storefrontAccessToken` | The storefront's public Storefront API access token. Required. |
| `cart-id` | `cartId` | Cart mode: the existing cart's ID. |
| `variant-id` | `variantId` | Buy now: the selected variant's ID. |
| `selling-plan-id` | `sellingPlanId` | Buy now: the selected selling plan's ID, if any. |
| - | `onCartRequest` | Buy now: your function that creates a cart and resolves with `{cartId}`. |
| - | `customerAccessToken` | A signed-in buyer's Customer Account API token. Write-only. |
| `wallet-count` | `walletCount` | The most wallets to show. Leave it out to show every eligible wallet. |
| `layout` | `layout` | `horizontal` (the default) or `vertical`. |
| `disabled` | `disabled` | Shows the buttons but stops buyers using them. |
| `hide-more-payment-options` | `hideMorePaymentOptions` | Buy now: hides the "More payment options" link. |
| `log-level` | `logLevel` | Console logging: `debug`, `warn`, `error` (the default) or `none`. |
| `telemetry` | `telemetry` | Set to `false` to turn off the element's anonymous diagnostic metrics. |

Set `cart-id` or `variant-id`, never both. `configure()` takes several properties at once:

```js
await customElements.whenDefined('shopify-accelerated-checkout-buttons');
buttons.configure({variantId: 'gid://shopify/ProductVariant/2', sellingPlanId: undefined});
```

## Styling

The buttons render in your page, so size and space them with CSS custom properties on the
element:

```css
shopify-accelerated-checkout-buttons {
  --shopify-accelerated-checkout-button-block-size: 48px;
  --shopify-accelerated-checkout-button-border-radius: 8px;
  --shopify-accelerated-checkout-row-gap: 12px;
}
```

| Custom property | Default |
| --- | --- |
| `--shopify-accelerated-checkout-button-block-size` | `42px` horizontal, `54px` vertical (clamped to 25–55px) |
| `--shopify-accelerated-checkout-button-inline-size` | Horizontal height; takes precedence over `button-block-size` there |
| `--shopify-accelerated-checkout-button-border-radius` | `4px`. A length, such as `8px`, or `9999px` for pills |
| `--shopify-accelerated-checkout-button-box-shadow` | None |
| `--shopify-accelerated-checkout-row-gap` | `8px` |
| `--shopify-accelerated-checkout-inline-alignment` | `center`, for a lone last button in a wrapped row |
| `--shopify-accelerated-checkout-skeleton-background-color` | `#dedede` |
| `--shopify-accelerated-checkout-skeleton-animation-duration` | `4s` |
| `--shopify-accelerated-checkout-skeleton-animation-timing-function` | `ease` |
| `--shopify-accelerated-checkout-skeleton-animation-opacity-start` | `1` |
| `--shopify-accelerated-checkout-skeleton-animation-opacity-end` | `0.5` |

The Buy it now button and the "More payment options" link render in your page, outside the
element's shadow root, so your page's CSS reaches them. Restyle them with the classes their pages
list: see [Buy it now](../components/shopify-accelerated-checkout-buttons/documentation/buy-it-now.md) and
[More payment options](../components/shopify-accelerated-checkout-buttons/documentation/more-payment-options.md).

## Further reading

- [Buyer consent notices](../components/shopify-accelerated-checkout-buttons/documentation/buyer-consent.md): the notice for subscriptions and
  other selling plans, and its `buyer-consent` and `buyer-consent-link` parts.
- [More payment options](../components/shopify-accelerated-checkout-buttons/documentation/more-payment-options.md): the Buy now link, and how to
  hide or restyle it.
- [Buy it now](../components/shopify-accelerated-checkout-buttons/documentation/buy-it-now.md): the button Buy now shows when no wallet can, and
  how to restyle it.
- [Content Security Policy](../components/shopify-accelerated-checkout-buttons/documentation/content-security-policy.md): the hosts the buttons
  need.
- [Telemetry](../components/shopify-accelerated-checkout-buttons/documentation/telemetry.md): what the element measures, and how to turn it off.
