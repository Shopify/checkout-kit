# Shopify Checkout Kit - Web

[![GitHub license](https://img.shields.io/badge/license-MIT-lightgrey.svg?style=flat)](https://github.com/Shopify/checkout-kit/blob/main/LICENSE) [![npm](https://img.shields.io/npm/v/@shopify/checkout-kit.svg)](https://www.npmjs.com/package/@shopify/checkout-kit)

<img width="3200" height="800" alt="gradients" src="https://github.com/user-attachments/assets/72813286-1bec-493b-b08a-6cc4ba23dbda" />

**Shopify Checkout Kit** is a web component library that enables any website to
present the world's highest converting, customizable, one-page checkout. The
presented experience is a fully-featured checkout that preserves all of the
store customizations: Checkout UI extensions, Functions, branding, and more. It
also provides web idiomatic defaults such as opening checkout in a popup or
new tab, a transient overlay scrim while the popup is open, and convenient
developer APIs to embed, customize, and follow the lifecycle of the checkout
experience through typed Checkout Kit events.

Check out our blog to
[learn how and why we built the Shopify Checkout Kit](https://www.shopify.com/partners/blog/mobile-checkout-sdks-for-ios-and-android).

- [Platform Requirements](#platform-requirements)
- [Getting Started](#getting-started)
  - [Installation](#installation)
  - [CDN](#cdn)
- [Basic Usage](#basic-usage)
- [Universal Checkout](#universal-checkout)
- [Shop Pay](#shop-pay)
- [Accelerated checkout buttons](#accelerated-checkout-buttons)
- [Programmatic Usage](#programmatic-usage)
- [Manual registration and custom tag names](#manual-registration-and-custom-tag-names)
- [Usage with other frameworks](#usage-with-other-frameworks)
  - [React](#react)
- [Usage with the Shopify Storefront API](#usage-with-the-shopify-storefront-api)
- [Configuration](#configuration)
  - [`src`](#src)
  - [`target`](#target)
  - [`appearance`](#appearance)
  - [`log-level`](#log-level)
  - [`telemetry`](#telemetry)
  - [Popup dimensions](#popup-dimensions)
  - [Overlay scrim](#overlay-scrim)
- [Checkout lifecycle](#checkout-lifecycle)
- [Explore the sample app](#explore-the-sample-app)
- [Contributing](#contributing)
- [License](#license)

## Platform Requirements

- **Browsers** — Chrome, Android Chrome, Edge, Firefox, and Android Firefox
  111+, plus Safari and iOS Safari 16.4+. This policy is enforced for source
  compatibility and build output. The component relies on `<dialog>`, native
  `customElements`, and `AbortController` — all stable in every supported
  browser.
- **TypeScript** (optional) — `5.0+` for consumers using the bundled type
  definitions.
- **Bundler** (optional) — works with Vite, Rollup, esbuild, webpack, or
  no bundler at all via `<script type="module">`.

## Getting Started

Shopify Checkout Kit for the web is an open-source npm package.

Use the following steps to get started with adding it to your web application:

### Installation

Install Checkout Kit for Web `4.1.0`:

```sh
pnpm add @shopify/checkout-kit@4.1.0

# or using npm
npm install @shopify/checkout-kit@4.1.0
```

Stable releases are published under the `latest` dist-tag. Omit the version
specifier to install the latest stable release.

### CDN

If you'd rather not use a package manager, load Checkout Kit from Shopify's CDN
as an ES module and register the component you need:

```html
<script type="module">
  import {loadComponents} from 'https://cdn.shopify.com/checkout-kit/v4/checkout-kit.js';
  await loadComponents(['shopify-checkout']);
</script>
```

The URL is evergreen within a major version: compatible updates are delivered
automatically, and a breaking change ships under a new major path. The loader
also exports `version`, the Checkout Kit release it was built from.

## Basic Usage

Import the component once anywhere in your application. This entry registers
only `<shopify-checkout>` with `customElements`:

```ts
import '@shopify/checkout-kit/shopify-checkout';
```

Components use separate entry points within the same npm package. Import only
the components you need. The package root (`@shopify/checkout-kit`) exports the
classes, events, and types without registering anything; see
[manual registration](#manual-registration-and-custom-tag-names).

Each component entry supplies tag-name typings for that component only. The
package root exposes all component types, but types alone never register an
element: import its registration entry or call its class's `register()` method.

> [!IMPORTANT]
> `import '@shopify/checkout-kit'` no longer registers `<shopify-checkout>`.
> Import `@shopify/checkout-kit/shopify-checkout` instead, or call
> `ShopifyCheckout.register()`. Without either, `<shopify-checkout>` elements
> stay unregistered and checkout won't open.

Then render the element anywhere in your HTML and call `open()` to present
checkout:

```html
<shopify-checkout
  id="checkout"
  src="https://your-store.myshopify.com/checkouts/cn/abc123"
  target="popup"
></shopify-checkout>

<button id="buy-now">Buy now</button>

<script type="module">
  import '@shopify/checkout-kit/shopify-checkout';

  const checkout = document.getElementById('checkout');
  document.getElementById('buy-now').addEventListener('click', () => {
    checkout.open();
  });
</script>
```

The element has no visible layout of its own beyond a transient `<dialog>`
scrim that appears over the host page while the popup is open. It can sit
anywhere in your DOM.

See [usage with the Storefront API](#usage-with-the-shopify-storefront-api)
below for details on how to obtain a checkout URL.

## Universal Checkout

Use `<shopify-universal-checkout>` to present a Universal Checkout session spanning
multiple shops. Register it with
`import '@shopify/checkout-kit/shopify-universal-checkout'`, or import
`ShopifyUniversalCheckout` from `@shopify/checkout-kit` for manual registration.
The CDN loader accepts `loadComponents(['shopify-universal-checkout'])`.

Universal Checkout takes a session URL created by your server, not a cart
permalink, and emits batched lifecycle events. Events are its only state surface:
attach listeners before `open()` and keep any aggregate state in your host.
Standard checkout keeps its existing single-checkout event and state contract. See the
[Universal Checkout guide](documentation/universal-checkout.md) and
[sample](https://github.com/Shopify/checkout-kit/blob/main/platforms/web/sample/universal-checkout/README.md) for session setup, event handling,
and presentation controls. For an overview, see
[Universal Checkout on Shopify.dev](https://shopify.dev/docs/agents/carts-and-checkout/universal-checkout).

## Shop Pay

Use `<shop-pay>` to present a Universal session with Shop Pay. Add the `button`
attribute to show Shop Pay's button, which opens checkout when tapped, or call
`open()` from your own control. Register it with
`import '@shopify/checkout-kit/shop-pay'`, or import `ShopPay` from
`@shopify/checkout-kit` for manual registration. The CDN loader accepts
`loadComponents(['shop-pay'])`.

Like Universal Checkout, `<shop-pay>` takes a session URL created by your server
and reports each shop's checkout through batched lifecycle events, its only state
surface. See the [Shop Pay guide](documentation/shop-pay.md) and
[sample](https://github.com/Shopify/checkout-kit/blob/main/platforms/web/sample/shop-pay/README.md).

## Accelerated checkout buttons

Use `<shopify-accelerated-checkout-buttons>` to show a store's wallet buttons, such
as Shop Pay, Apple Pay, Google Pay and PayPal, on a product page or a cart page.
Shopify picks the wallets from your store's payment settings and the buyer's
device. On a product page, the element calls your `onCartRequest` function to
create a cart when the buyer picks a wallet; on a cart page, you give it the
cart's ID.

The element ships on the CDN only, so load it with
`loadComponents(['shopify-accelerated-checkout-buttons'])`. It isn't in the
`@shopify/checkout-kit` npm package yet. See the
[accelerated checkout buttons guide](documentation/accelerated-checkout-buttons.md).

## Programmatic Usage

If you'd rather not declare the element in HTML, create one from JavaScript:

```ts
import '@shopify/checkout-kit/shopify-checkout';
import type {ShopifyCheckout} from '@shopify/checkout-kit';

const checkout = document.createElement('shopify-checkout') as ShopifyCheckout;
checkout.src = 'https://your-store.myshopify.com/checkouts/cn/abc123';
checkout.target = 'popup';
document.body.append(checkout);

checkout.addEventListener('complete', (event) => {
  console.log('Order complete', event.detail.checkout.order?.id);
});

checkout.open();
// Later:
checkout.close();
```

## Manual registration and custom tag names

The package root exports the `ShopifyCheckout` class without registering it.
Call `ShopifyCheckout.register()` to register `<shopify-checkout>` yourself, for
example to control when registration happens:

```ts
import {ShopifyCheckout} from '@shopify/checkout-kit';

ShopifyCheckout.register();

const checkout = new ShopifyCheckout();
checkout.src = 'https://your-store.myshopify.com/checkouts/cn/abc123';
document.body.append(checkout);
```

Pass a tag name to register the element under a different name. `register()`
returns the registered class: each custom name gets its own subclass of
`ShopifyCheckout`, because the browser accepts each constructor only once.

```ts
import {ShopifyCheckout} from '@shopify/checkout-kit';

const AcmeCheckout = ShopifyCheckout.register('acme-checkout');

const checkout = document.querySelector('acme-checkout') as InstanceType<typeof AcmeCheckout>;
checkout.open();
```

- Calling `register()` again for a name this class already registered returns
  the existing class, so it's safe to call more than once.
- It throws if another element already uses the name, including a separate copy
  of Checkout Kit. The component entry instead leaves an existing
  `<shopify-checkout>` in place, so loading Checkout Kit twice doesn't fail.
- Importing `@shopify/checkout-kit/shopify-checkout` registers
  `<shopify-checkout>`. It also works alongside custom names: the page then has
  both tags.
- TypeScript only knows the default tag: `document.createElement('shopify-checkout')`
  returns a `ShopifyCheckout`. Custom tags return a plain `HTMLElement`, so use
  the class `register()` returns or a cast.

## Usage with other frameworks

### React

React 19+ has first-class support for custom elements — it renders
`<shopify-checkout>` and forwards props to it as properties with no extra
configuration. Reach for a `ref` for the two things that aren't expressible as
JSX props: calling imperative methods (`open()`, `close()`, `focus()`) and
subscribing to Checkout Kit events.

```tsx
import {useEffect, useRef} from 'react';
import '@shopify/checkout-kit/shopify-checkout';
import type {ShopifyCheckout} from '@shopify/checkout-kit';

export function BuyNowButton({checkoutUrl}: {checkoutUrl: string}) {
  const checkoutRef = useRef<ShopifyCheckout>(null);

  useEffect(() => {
    const checkout = checkoutRef.current;
    if (!checkout) return;

    // A single AbortController removes every listener on cleanup.
    const controller = new AbortController();
    const {signal} = controller;

    checkout.addEventListener(
      'complete',
      (event) => console.log('Order complete', event.detail.checkout.order?.id),
      {signal},
    );
    checkout.addEventListener('close', () => console.log('Dismissed'), {
      signal,
    });

    return () => controller.abort();
  }, []);

  return (
    <>
      <shopify-checkout ref={checkoutRef} src={checkoutUrl} target="popup" />
      <button onClick={() => checkoutRef.current?.open()}>Buy now</button>
    </>
  );
}
```

`event` is fully typed inside each listener. For example, order data for
`complete` is available at `event.detail.checkout.order`. The element's
overloaded `addEventListener` signatures provide these types. See
[Checkout lifecycle](#checkout-lifecycle) for the full event list.

TypeScript doesn't know about the `<shopify-checkout>` tag in JSX out of the
box. Declare it once, anywhere in your project's type definitions:

```ts
import type {DetailedHTMLProps, HTMLAttributes} from 'react';
import type {ShopifyCheckout} from '@shopify/checkout-kit';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'shopify-checkout': DetailedHTMLProps<
        HTMLAttributes<ShopifyCheckout>,
        ShopifyCheckout
      > & {
        src?: string;
        target?: string;
        appearance?: string;
        'log-level'?: 'debug' | 'warn' | 'error' | 'none';
        telemetry?: boolean | 'true' | 'false';
      };
    }
  }
}
```

> [!NOTE]
> On React 18 and earlier, declare the element on the **global** `JSX`
> namespace (`declare global { namespace JSX { ... } }`) instead of augmenting
> the `react` module.

> [!NOTE]
> Both `import '@shopify/checkout-kit/shopify-checkout'` and the package root
> touch browser-only globals when they load, so they must run on the client. In
> server-rendered frameworks (Next.js, Remix), keep the import and the component
> in a client component — e.g. add `'use client'` to the top of the file.

## Usage with the Shopify Storefront API

To present checkout you first need a checkout URL. The most common way is to
use the [Storefront GraphQL API](https://shopify.dev/docs/api/storefront) to
assemble a cart (via `cartCreate` and related mutations) and read the
[`checkoutUrl`](https://shopify.dev/docs/api/storefront/2026-07/objects/Cart#field-cart-checkouturl)
field. Alternatively, a
[cart permalink](https://help.shopify.com/en/manual/products/details/cart-permalink)
can be provided.

```ts
const response = await fetch(
  'https://your-store.myshopify.com/api/2026-07/graphql.json',
  {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Storefront-Access-Token': '<storefront access token>',
    },
    body: JSON.stringify({
      query: /* GraphQL */ `
        mutation CreateCart($lines: [CartLineInput!]) {
          cartCreate(input: {lines: $lines}) {
            cart {
              id
              checkoutUrl
            }
            userErrors {
              field
              message
            }
          }
        }
      `,
      variables: {
        lines: [{merchandiseId: 'gid://shopify/ProductVariant/...', quantity: 1}],
      },
    }),
  },
);

if (!response.ok) {
  throw new Error(`Storefront API request failed: ${response.status}`);
}

const {data, errors} = await response.json();
if (errors?.length || data.cartCreate.userErrors.length) {
  throw new Error('Could not create cart');
}

checkout.src = data.cartCreate.cart.checkoutUrl;
```

For production use, see the
[Storefront API GraphiQL Explorer](https://shopify.dev/docs/storefronts/headless/building-with-the-storefront-api/getting-started)
for schema exploration and the
[`cartCreate`](https://shopify.dev/docs/api/storefront/2026-07/mutations/cartCreate)
mutation reference for the full input shape (buyer identity, attributes,
discount codes, delivery preferences, etc.).

> [!IMPORTANT]
> `src` must be an `https:` URL. The component drops invalid or non-HTTPS
> values and refuses to open. At `log-level="warn"` or more verbose, a
> warning is logged to the console.

## Configuration

The presented checkout is customized via attributes on the
`<shopify-checkout>` element (or the equivalent properties on the
`ShopifyCheckout` instance — both are reflected).

### `src`

The URL of the checkout to load. Typically `cart.checkoutUrl` from the
Storefront API.

```html
<shopify-checkout src="https://your-store.myshopify.com/checkouts/cn/abc123"></shopify-checkout>
```

```ts
checkout.src = 'https://your-store.myshopify.com/checkouts/cn/abc123';
```

The component appends a handful of query parameters to `src` when it opens
checkout: `ec_version` (Embedded Checkout Protocol version),
`ec_delegate` (which capabilities the host delegates), and `ck_version`
(the Checkout Kit version).

### `target`

Where the checkout is presented. Defaults to `"auto"`.

| Value      | Behavior                                                            |
| ---------- | ------------------------------------------------------------------- |
| `"auto"`   | Opens checkout in a new browser tab (default).                      |
| `"popup"`  | Opens checkout in a popup window sized and centered over the page.  |
| `"_blank"` | Synonym for `"auto"` — new tab.                                     |
| _(string)_ | Any other value is treated as a named window target, the same as the [`target` parameter of `window.open()`](https://developer.mozilla.org/en-US/docs/Web/API/Window/open#target). |

```html
<shopify-checkout target="popup"></shopify-checkout>
```

> [!NOTE]
> `"_self"`, `"_parent"`, and `"_top"` are not allowed — they would navigate
> the host page away. The component falls back to `"auto"` if you set one,
> and logs a warning at `log-level="warn"` or more verbose.

> [!NOTE]
> If the browser refuses to open the window (for example, a popup blocker, or
> `open()` called outside a user gesture), the component dispatches `blocked`
> and the [overlay scrim](#overlay-scrim) says so and offers a button to try
> again. Closing it dispatches `close`. If you hide the overlay, listen for
> `blocked` to show your own message, and call `open()` again from a user
> action such as a click. A call made directly from the listener is ignored.
> The component logs a warning at `log-level="warn"` or more verbose.

### `appearance`

Sets the checkout appearance preference. Defaults to `"storefront"`.

| Value             | Behavior                                            |
| ----------------- | --------------------------------------------------- |
| _(unset)_         | Uses the storefront's configured checkout branding. |
| `"app:light"`     | Uses the app appearance with the light color scheme. |
| `"app:dark"`      | Uses the app appearance with the dark color scheme. |
| `"app:automatic"` | Uses the app appearance and lets checkout choose.   |
| `"storefront"`    | Uses the storefront's configured checkout branding. |

```html
<shopify-checkout appearance="app:dark"></shopify-checkout>
```

```ts
checkout.appearance = 'app:dark';
checkout.appearance = undefined;
```

Invalid values are ignored. At `log-level="warn"` or more verbose, the
component logs a warning for invalid values.

### `log-level`

Controls console logging verbosity. Defaults to `"error"`. The levels form a
threshold ordered from most to least verbose — selecting one emits that level
and every more-severe level:

| Value     | Emits                          |
| --------- | ------------------------------ |
| `"debug"` | debug, warnings, and errors    |
| `"warn"`  | warnings and errors            |
| `"error"` | errors only (default)          |
| `"none"`  | nothing                        |

Use `"debug"` while wiring up `src` and event handlers during integration, or
`"error"` / `"none"` to quiet the integration warnings in production.

```html
<shopify-checkout src="..." log-level="debug"></shopify-checkout>
```

```ts
checkout.logLevel = 'debug';
```

### `allowed-origins`

Adds trusted origins that may send checkout protocol messages, beyond the
checkout URL origin from `src` and Shopify-owned `shop.app` and `shop.com`
domains, which are always trusted. This includes their subdomains. Separate
multiple entries with spaces or commas. Entries may be exact origins or wildcard
subdomains:

```html
<shopify-checkout
  allowed-origins="https://payments.example.com https://*.example.net"
></shopify-checkout>
```

```ts
checkout.allowedOrigins = [
  'https://payments.example.com',
  'https://*.example.net',
];
```

Wildcard entries match subdomains only, not the apex domain. For example,
`https://*.example.net` matches `https://pay.example.net` but not
`https://example.net`. Invalid entries are ignored and log a warning at
`log-level="warn"` or more verbose.

> [!CAUTION]
> Setting `allowed-origins="*"` disables the message-origin allowlist. Use it
> only for controlled debugging, never in production.

### `telemetry`

Controls anonymous diagnostic metrics sent to Shopify. Telemetry is enabled by
default. Checkout Kit reports limited diagnostic metrics, including checkout
errors, protocol decoding failures, and checkout navigation timing (web has no
navigation retries). Diagnostics never
include checkout URLs, message payloads, buyer data, or checkout, order,
customer, or shop identifiers. Set the attribute or property to `false` to opt
out; changing it at runtime also discards buffered measurements.

`<shopify-accelerated-checkout-buttons>` reports its own setup and outcome
metrics, listed in the
[metrics contract](../shared/telemetry/contract/metrics.md#accelerated-checkout-buttons-web).
Its `telemetry` attribute turns those off, but not the metrics, logs and error
reports of the wallet buttons it loads from Shopify; see
[its telemetry page](components/shopify-accelerated-checkout-buttons/documentation/telemetry.md).

On web, navigation duration starts when Checkout Kit opens the popup and ends
when checkout sends `ec.start`, because the host page cannot reliably observe
cross-origin checkout page-finish. `ec.start` means checkout is loaded and
interactive.

```html
<shopify-checkout src="..." telemetry="false"></shopify-checkout>
```

```ts
checkout.telemetry = false;
```

### Popup dimensions

When `target="popup"`, the popup is centered over the host window. Defaults
are `600 × 600`, capped at 90% of the host window. `<shopify-universal-checkout>`
defaults to `480 × 820` instead, sized to its single-column layout, capped at
the screen's available width and 90% of its available height, and centered on
the screen. Override via CSS custom properties:

```css
shopify-checkout {
  --shopify-checkout-dialog-width: 720;
  --shopify-checkout-dialog-height: 800;
}
```

### Overlay scrim

While a popup is open the component renders a `<dialog>` scrim over the host
page, with a "Continue your purchase in the checkout window" link and a close
button. Clicking anywhere else on the scrim brings the checkout window back to
the front; clicks on content you put in its `overlay` slot are left to that
content. If the browser blocks the window, the scrim instead says "Your browser
blocked the checkout window from opening." with an "Open checkout" button that
tries again. The scrim covers the part of the page that the buyer sees. On a
phone, a page wider than the screen lets the buyer scroll the screen across a
larger area, and the scrim follows the screen as the buyer scrolls or zooms.
Hide it by either:

- Setting `display: none` on the element itself, or on an element it is in,
- Putting the element in content that the browser does not show, such as a
  closed `<details>` or an element with `hidden="until-found"` or
  `content-visibility: hidden`, or
- Targeting the `overlay` shadow part:

```css
shopify-checkout::part(overlay) {
  display: none;
}
```

If your page hides the scrim in one of these ways while it shows, the scrim
comes down and the checkout stays open without it. `visibility: hidden` on the
element or on an element it is in does not hide the scrim: browsers show a
modal dialog over the page.

Showing the scrim and taking it down move focus, which runs your page's focus
listeners. If those listeners change the checkout or hide the element, the
component shows or takes down the scrim again to match. Each of these is a
round, and the first one counts. The component stops at 5 rounds, and the fifth
round always takes the scrim down. A checkout that is still open then stays
open without the scrim. If your page does not hide the element, the component
also logs a warning at `log-level="warn"` or more verbose.

## Checkout lifecycle

The element dispatches typed `CustomEvent`s at every meaningful moment of the
checkout session. The `start`, `update`, `complete`, `close`, `blocked`, and
`error` events do not bubble; attach listeners directly to the checkout
element. Event payloads are available in `event.detail`.

| Event      | `event.detail` | When it fires |
| ---------- | -------------- | ------------- |
| `start`    | `{checkout}`   | Checkout has loaded and is interactive. |
| `update`   | `{checkout}`   | A change to line items, fulfillment, totals, or checkout messages produces a different checkout snapshot. |
| `complete` | `{checkout}`   | The buyer completed the order successfully. |
| `error`    | `{error}`      | Checkout could not open or reported a terminal error, exposed as `{code, message}`. See [Error handling](#error-handling) for recovery actions. Protocol errors close the session after this event; opening failures close a previous presentation first. |
| `close`    | `null`         | The open session ended through `close()`, overlay dismissal, detection of a popup the buyer closed, or `open()` replacing it. Fires once for each checkout, except a blocked one the buyer retries or one that emits `error` because it couldn't open. If the browser blocked the window, no `start` precedes it. |
| `blocked`  | `{code}`       | The browser blocked the checkout window, with `code` set to `"popup_blocked"`. Fires on every blocked attempt, whether or not the overlay is shown, unless the page closes or replaces that checkout as the overlay opens. |

`start`, `update`, and `complete` carry a Checkout Kit `Checkout` snapshot in
`event.detail.checkout`. It preserves checkout data, including unknown
extension fields, and omits the protocol's top-level `ucp` metadata. Known
fields use camelCase names such as `lineItems` and `fulfillment`.
Unknown extension properties remain inline and keep their original names.

All four supported change notifications feed the same `update` event. Repeated
identical snapshots are deduplicated, including when separate notifications
describe the same checkout state. Read the fields you need from the full
snapshot; there is no list of changed fields. Buyer and payment updates are
not currently supported.
Start and complete events are always delivered. Opening checkout starts a
fresh snapshot history and clears the previous checkout and error properties.

```ts
checkout.addEventListener('complete', (event) => {
  const {order} = event.detail.checkout;
  if (order) {
    analytics.track('checkout_complete', {orderId: order.id});
  }
});

checkout.addEventListener('update', (event) => {
  miniCart.updateTotals(event.detail.checkout.totals);
});

checkout.addEventListener('error', (event) => {
  const {code, message} = event.detail.error;
  console.error('Checkout error', code, message);
});

checkout.addEventListener('close', () => {
  router.back();
});
```

Protocol errors are terminal for the checkout session regardless of message
severity. The component emits `error` before closing and emitting `close`.

An empty, malformed, or non-HTTPS `src`, or a failure to open the checkout
presentation, emits `error` with code `sdk_error` instead of throwing. Opening
failures close any previous presentation before reporting the error, and
`checkout.error` exposes that failure. A browser-blocked popup continues to emit
the separate `blocked` event and keeps its retry overlay open until the buyer or
page closes or replaces it.

Before opening checkout, the component verifies that the browser supports Shadow
DOM, native dialogs, and abortable event listeners. If a required capability is
missing, it dispatches an `error` event with `event.detail.error.code ===
"unsupported_browser"` after closing any previous presentation, without opening
a new checkout window. Use this to offer a normal checkout link or another
fallback:

```ts
checkout.addEventListener('error', (event) => {
  if (event.detail.error.code === 'unsupported_browser') {
    window.location.assign(checkout.src);
  }
});
```

Because these events carry the full snapshot, one handler can combine fields.
For example, rendering an inline cart summary on `start` requires line items,
totals, and currency together:

```ts
checkout.addEventListener('start', (event) => {
  const {checkout: snapshot} = event.detail;
  loadingSpinner.hide();
  cartSummary.render({
    currency: snapshot.currency,
    items: snapshot.lineItems,
    totals: snapshot.totals,
  });
});
```

The latest snapshot is also mirrored to `element.checkout`. The latest
`{code, message}` error is mirrored to `element.error` when `error` fires.
These properties are useful for handlers that don't have a reference to the
originating event. TypeScript users get fully typed events through overloaded
`addEventListener` signatures with no additional setup.

Framework integrations can import an event map for each component from
`@shopify/checkout-kit`:

| Component | Event map |
| --- | --- |
| `<shopify-checkout>` | `ShopifyCheckoutEventMap` |
| `<shopify-universal-checkout>` | `ShopifyUniversalCheckoutEventMap` |
| `<shop-pay>` | `ShopPayEventMap` |

Use `keyof ShopifyUniversalCheckoutEventMap` for all Universal Checkout event
names, or `ShopifyUniversalCheckoutEventMap['complete']` for a particular event
type. The maps include `start`, `update`, `complete`, `error`, `close`, and
`blocked`. Every component's `close` event has `null` detail.

The package root exports 25 names: three component classes and 22 types. In
addition to the event maps above, consumers can import these types directly:

| Purpose | Exported types |
| --- | --- |
| Configuration | `ShopifyCheckoutAppearance`, `ShopifyCheckoutTarget`, `ShopifyCheckoutLogLevel` |
| Checkout snapshots | `ShopifyCheckoutSnapshot`, `ShopifyUniversalCheckoutSnapshot`, `ShopPaySnapshot` |
| Resource entries | `ShopifyUniversalCheckoutResourceEventEntry`, `ShopPayResourceEventEntry` |
| Error entries | `ShopifyUniversalCheckoutErrorEventEntry`, `ShopPayErrorEventEntry` |
| Error objects | `ShopifyCheckoutError`, `ShopifyUniversalCheckoutFailure`, `ShopPayFailure` |
| Error codes | `ShopifyCheckoutErrorCode`, `ShopifyUniversalCheckoutErrorCode`, `ShopPayErrorCode` |
| Resource statuses | `ShopifyUniversalCheckoutResourceStatus`, `ShopPayResourceStatus` |
| Rejected-message callback payload | `ShopifyCheckoutMessageRejectedDetail` |

The target and log-level types are shared by all three components. Public names
use the `Shopify` prefix, with `ShopPay` as the exception. Standard checkout
snapshots remain mutable; Universal Checkout and Shop Pay snapshots and their
nested data remain readonly. The component-specific error types preserve each
component's error codes and fields.

Use named types for data you store or pass to separate handlers. Listeners still
infer their event types automatically. Derive event wrappers, context, and
nested fields from the event maps or data types:

```ts
import type {
  ShopifyCheckoutSnapshot,
  ShopifyCheckoutMessageRejectedDetail,
  ShopifyUniversalCheckoutEventMap,
  ShopifyUniversalCheckoutResourceEventEntry,
  ShopPaySnapshot,
} from '@shopify/checkout-kit';

let latestCheckout: ShopifyCheckoutSnapshot | undefined;
const shops = new Map<string, ShopifyUniversalCheckoutResourceEventEntry>();
const rejectedMessages: ShopifyCheckoutMessageRejectedDetail[] = [];

type CompleteEvent = ShopifyUniversalCheckoutEventMap['complete'];
type CompleteDetail = CompleteEvent['detail'];
type ResourceContext = ShopifyUniversalCheckoutResourceEventEntry['context'];
type ShopPayLineItem = ShopPaySnapshot['lineItems'][number];
```

When migrating existing imports, replace `CheckoutAppearance`, `CheckoutTarget`,
and `LogLevel` with their `ShopifyCheckout`-prefixed names. Rename `Checkout` to
`ShopifyCheckoutSnapshot`, `CheckoutError` and `CheckoutErrorCode` to their
`ShopifyCheckout`-prefixed names, and `MessageRejectedDetail` to
`ShopifyCheckoutMessageRejectedDetail`. Add the `Shopify` prefix to retained
`UniversalCheckout…` types; retained `ShopPay…` names are unchanged.

Individual event classes, payload wrappers, context types, and raw nested data
types are no longer separate exports. Derive them as shown above; use `keyof`
an event map instead of the incomplete `UniversalCheckoutEventType` and
`ShopPayEventType` unions. Derive the blocked code from
`ShopifyCheckoutEventMap['blocked']['detail']['code']`. Tests that simulate an
event can dispatch a native `CustomEvent` with the corresponding detail.

## Error handling

Listen for `error` on the `<shopify-checkout>` element. Use
`event.detail.error.code` for recovery and analytics. Use
`event.detail.error.message` for diagnostic logging.

| `ShopifyCheckoutErrorCode` | Meaning | Suggested app action |
| --- | --- | --- |
| `storefront_password_required` | The storefront is password protected. | Treat this checkout URL as unavailable until storefront password protection has been disabled. |
| `customer_account_required` | Checkout requires a customer account unavailable to this session. | Prompt the customer to authenticate, then retry. |
| `cart_expired` | The cart or checkout session is no longer available. | Create a new cart and retry. |
| `cart_completed` | The cart has already completed checkout. | Clear or create a new cart. |
| `invalid_cart` | The cart cannot continue checkout. | Create a new cart and retry. |
| `embedded_checkout_unavailable` | Embedded checkout is temporarily unavailable. | Offer a direct link to the cart’s checkout URL. |
| `unsupported_browser` | The browser lacks support for Shadow DOM, native dialogs, or abortable event listeners. | Offer a direct link to the checkout URL. |
| `sdk_error` | An internal Checkout Kit error has occurred (e.g. `src` is not a valid HTTPS checkout URL). | Log diagnostic context and offer a browser fallback. |
| `unknown` | An unexpected error occurred. | Log diagnostic context and offer a browser fallback. |

## Explore the sample app

See the [`sample/`](https://github.com/Shopify/checkout-kit/tree/main/platforms/web/sample) directory for a small Vite playground that mounts
the real `<shopify-checkout>` element next to a faux storefront. Run it from
this directory with:

```sh
pnpm install
pnpm sample
```

Then open the dev server URL and paste a valid checkout URL into the `src`
field to try `open()` / `close()` / `focus()` and see the live event stream.

## Contributing

We welcome code contributions, feature requests, and reporting of issues.
Please see [guidelines and instructions](../../.github/CONTRIBUTING.md).

The approved public interface lives in [`api/`](./api): the bundled TypeScript
declarations and the package export map. From the repository root, run
`pnpm --dir platforms/web api:check` to build and compare it, or run `pnpm api:check` from this
directory. Package verification also checks the declarations after a build.
Any addition, removal, or change fails, including new type-only exports and
new import paths. Documentation is preserved; only line endings and generated
bundler markers are normalized.

The same check enforces camelCase on JavaScript properties exposed to merchants,
including nested event details and callback inputs and results. A casing error
fails verification even when the declarations match the approved baseline.

The check prints a diff and writes a proposal to `build/api/`; it never modifies
`api/`. A contract mismatch exits with a failure after writing that proposal.
For an intentional change, first run `pnpm api:check` from the SDK package
directory and fix any build errors. After explicit approval of the proposed API
changes, replace the baseline, including removed declaration files:

```sh
rsync -a --delete build/api/ api/
pnpm api:check
git add api/
git diff --cached -- api/
```

Review and commit the baseline alongside the implementation. There is no
automatic update flag. These baselines describe the emitted types; runtime
behavior remains covered by tests.

On a pull request, CI posts the API diff when the contract check fails and
updates the same comment when the mismatch is resolved. Large diffs link to the
full report artifact. The comment publisher must be present on the default
branch before it can report on workflow runs.

## Releasing

See [RELEASING.md](./RELEASING.md) for the day-to-day publish flow, tag
conventions, and one-time setup notes.

## License

Shopify's Checkout Kit is provided under an [MIT License](LICENSE).

## Source organization

Component implementations live in private workspace packages under
`components/<component-name>/`. For example, checkout lives in
`components/shopify-checkout/src/`. Keep component-specific styles, models,
events, types, and tests there. Each package declares its supported entrypoints
in `package.json`: `src/index.ts` exports its API and `src/register.ts` registers
its custom element. Other packages use those exports, not implementation paths.

The platform's `src/index.ts` is the public npm facade for
`@shopify/checkout-kit`. It exports classes, events, and types without registering
elements. A separate platform entry such as `src/shopify-checkout.ts` imports
the component's registration entry and is exposed as a public npm subpath.
Private packages are bundled into the SDK, not installed by consumers.

Checkout presentation, common models, and helpers live in `internal/core/checkout`,
exposed through `@shopify/checkout-kit-core/checkout` and its explicit subpaths.
The core package is private; consumers use its declared exports. See
[internal package boundaries](internal/README.md) for core composition and how to
move a package out of core.

Shared implementation belongs under `internal/` only when it has shared
ownership. See [Platform and component architecture](../../.github/ARCHITECTURE.md#web)
for the full component-addition checklist, including npm and CDN wiring.
