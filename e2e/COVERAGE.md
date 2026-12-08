# End-to-end coverage map

This map lists what Checkout Kit itself does that end-to-end tests should check,
and which test checks it today on each platform. It is the plan for new tests and
the measure of progress, so update it in the same change that adds, removes or
retargets a test.

The behaviours come from the public API of each SDK (`platforms/*/api/`) and from
the Embedded Checkout Protocol messages the kit handles. Checkout's own form
behaviour (contact, delivery and payment fields), Apple Pay, Shop Pay and the
accelerated checkout buttons are out of scope.

## How to read it

- Columns: **Swift iOS**, **Kotlin Android**, **React Native iOS** (RN iOS),
  **React Native Android** (RN Android) and **Web** (the `<shopify-checkout>`
  element).
- A cell names the test that checks the behaviour on that platform, as a path
  from this directory. `gap` means the behaviour applies and no test checks it.
  `n/a` means the behaviour does not exist on that platform, with the reason.
- A Maestro test counts on a platform only when `config/matrix.yml` runs it
  there. The `preload` tag runs on Swift iOS and Kotlin Android only.
- A test counts only for what it really checks. The tests that place a real
  order count for the kit's completion and dismissal events, which the samples
  turn into an empty cart, and for nothing about checkout's forms.

Short names used in the cells:

| Name | Test |
|---|---|
| present-and-close | `tests/shared/checkout-present-and-close.yaml` |
| guest-order | `tests/shared/checkout-guest.yaml` |
| hardcoded-order | `tests/shared/checkout-hardcoded-buyer-identity.yaml` |
| preload-ready | `tests/shared/native-preload-ready.yaml` |
| preload-completion | `tests/shared/native-preload-completion.yaml` |
| stand-in-handshake | `tests/shared/stand-in-handshake.yaml` |
| web-presentation | `../platforms/web/test/e2e/tests/synthetic/presentation.spec.ts` |
| web-protocol | `../platforms/web/test/e2e/tests/synthetic/protocol.spec.ts` |
| web-cdn-retry | `../platforms/web/test/e2e/tests/synthetic/cdn-retry.spec.ts` |
| web-lifecycle | `../platforms/web/test/e2e/tests/synthetic/lifecycle.spec.ts` |
| web-appearance | `../platforms/web/test/e2e/tests/synthetic/appearance.spec.ts` |
| web-allowed-origins | `../platforms/web/test/e2e/tests/synthetic/allowed-origins.spec.ts` |
| web-target | `../platforms/web/test/e2e/tests/synthetic/target.spec.ts` |
| web-log-level | `../platforms/web/test/e2e/tests/synthetic/log-level.spec.ts` |

## Presenting and closing

| Behaviour | Swift iOS | Kotlin Android | RN iOS | RN Android | Web |
|---|---|---|---|---|---|
| Open checkout from the app | present-and-close, stand-in-handshake | present-and-close, stand-in-handshake | present-and-close | present-and-close | web-presentation |
| The kit answers checkout's ready handshake (`ec.ready`) | stand-in-handshake | stand-in-handshake | gap | gap | web-protocol |
| Close with the kit's close button | present-and-close, stand-in-handshake | present-and-close, stand-in-handshake | present-and-close | present-and-close | web-presentation |
| Close with the platform's own gesture: swipe down (iOS), back button (Android), Escape or closing the window (Web) | gap | gap | gap | gap | web-lifecycle |
| Close from app code | n/a: no kit API; the app dismisses its own presentation | gap | gap | gap | web-presentation |
| Open again after closing | preload-ready | preload-ready | gap | gap | web-lifecycle |
| Open while checkout is already open | gap | gap | gap | gap | web-lifecycle |

## Events the kit passes to the app

| Behaviour | Swift iOS | Kotlin Android | RN iOS | RN Android | Web |
|---|---|---|---|---|---|
| Start (`ec.start`) | gap | gap | gap | gap | web-protocol |
| Complete (`ec.complete`) | guest-order, hardcoded-order | guest-order, hardcoded-order | guest-order, hardcoded-order | guest-order, hardcoded-order | web-protocol |
| Error (`ec.error`) reaches the app's failure handler | gap | gap | gap | gap | web-protocol |
| Dismissal reaches the app | guest-order, hardcoded-order | gap | guest-order, hardcoded-order | guest-order, hardcoded-order | web-presentation |
| Line items change (`ec.line_items.change`) | gap | gap | gap | gap | web-protocol |
| Buyer change (`ec.buyer.change`) | n/a: the kit does not handle this message | n/a: the kit does not handle this message | n/a: the kit does not handle this message | n/a: the kit does not handle this message | n/a: the kit does not handle this message |
| Totals change (`ec.totals.change`) | gap | gap | gap | gap | web-protocol |
| Payment change (`ec.payment.change`) | n/a: the kit does not handle this message | n/a: the kit does not handle this message | n/a: the kit does not handle this message | n/a: the kit does not handle this message | n/a: the kit does not handle this message |
| Delivery change (`ec.fulfillment.change`) | gap | gap | gap | gap | web-protocol |
| Messages change (`ec.messages.change`) | gap | gap | gap | gap | web-protocol |

## Preload

| Behaviour | Swift iOS | Kotlin Android | RN iOS | RN Android | Web |
|---|---|---|---|---|---|
| Preload reports ready | preload-ready | preload-ready | gap | gap | n/a: no preload API |
| Presenting reuses the ready preload | preload-ready | preload-ready | gap | gap | n/a: no preload API |
| An expired preload is not reused | gap | gap | gap | gap | n/a: no preload API |
| A preload for a changed cart replaces the old one | gap | gap | gap | gap | n/a: no preload API |
| A completed checkout is discarded once dismissed | preload-completion | preload-completion | gap | gap | n/a: no preload API |
| The app clears the preload (`clearPreload`) | gap | gap | gap | gap | n/a: no preload API |
| With preloading turned off, presenting still loads checkout | gap | gap | gap | gap | n/a: no preload API |
| A failed preload reports failed, and presenting still loads checkout | gap | gap | gap | gap | n/a: no preload API |

## Links and requests

| Behaviour | Swift iOS | Kotlin Android | RN iOS | RN Android | Web |
|---|---|---|---|---|---|
| Window open request (`ec.window.open_request`) with a web link opens it outside checkout | gap | gap | gap | gap | web-protocol |
| A `mailto:` link goes to the mail app | gap | gap | gap | gap | web-protocol |
| A `tel:` link goes to the phone app | gap | gap | gap | gap | web-protocol |
| Blocked schemes (`http:`, `javascript:`, `data:`, unknown) are refused | gap | gap | gap | gap | web-protocol |
| The app's link handler receives the link, and its answer (handled, cancel, default) is followed | gap | gap | gap: the handler receives the link and returns no answer | gap: the handler receives the link and returns no answer | n/a: no link handler |
| A page navigation to a non-web link, such as a deep link back from an offsite payment page, leaves checkout | gap | gap | gap | gap | n/a: checkout runs in a browser window, which handles its own navigation |
| The buyer signs in during checkout and returns to checkout | gap | gap | gap | gap | n/a: sign-in happens inside the checkout window without the kit |
| Address delegation (`ec.fulfillment.address_change_request`) | n/a: the kit does not offer this delegation | n/a: the kit does not offer this delegation | n/a: the kit does not offer this delegation | n/a: the kit does not offer this delegation | n/a: the kit does not offer this delegation |
| Payment delegations (`ec.payment.instruments_change_request`, `ec.payment.credential_request`) | n/a: the kit does not offer these delegations | n/a: the kit does not offer these delegations | n/a: the kit does not offer these delegations | n/a: the kit does not offer these delegations | n/a: the kit does not offer these delegations |
| A location permission request from checkout reaches the app | n/a: WebKit asks the buyer itself | gap | n/a: WebKit asks the buyer itself | gap | n/a: the browser asks the buyer itself |

## Settings a merchant sets

| Behaviour | Swift iOS | Kotlin Android | RN iOS | RN Android | Web |
|---|---|---|---|---|---|
| Colour scheme (light, dark, automatic, storefront) reaches checkout and the kit's own chrome | gap | gap | gap | gap | web-appearance |
| Sheet title | gap | gap | gap | gap | n/a: no title |
| Protocol version and supported delegations reach checkout (`ec_version`, `ec_delegate`) | gap | gap | gap | gap | web-presentation |
| Kit version and platform reach checkout | gap | gap | gap | gap | web-presentation |
| Messages from origins outside the allowed origins are dropped | gap | gap | gap | gap | web-allowed-origins |
| Telemetry turned off sends nothing | gap | gap | gap | gap | web-presentation, web-protocol |
| Checkout target (`popup`, `auto`, `_blank`) | n/a: no target | n/a: no target | n/a: no target | n/a: no target | web-target |
| Logging: messages at or above the log level are written | gap | gap | gap | gap | web-presentation, web-log-level |
| Logging: messages below the log level, or all at `none`, are not written | gap | gap | gap | gap | web-log-level |

## Failures

| Behaviour | Swift iOS | Kotlin Android | RN iOS | RN Android | Web |
|---|---|---|---|---|---|
| A bad checkout URL (empty, not HTTPS, malformed) is refused | gap | gap | gap | gap | web-presentation |
| A page that fails to load (HTTP error) reports a failure | gap | gap | gap | gap | n/a: the kit cannot see the load status of the checkout window |
| A lost network connection reports a failure | gap | gap | gap | gap | n/a: the kit cannot see the load status of the checkout window |
| A checkout error (`ec.error`) closes checkout | gap | gap | gap | gap | web-protocol |
| The web content process ends, and the kit reports a failure | gap | gap | gap | gap | n/a: no web content process |
| The device cannot host checkout (no native dialog in the browser, no supported WebView) | n/a: WebKit is always available | gap | n/a: WebKit is always available | gap | web-presentation |
| A blocked popup reports `blocked` and can be retried | n/a: no popup | n/a: no popup | n/a: no popup | n/a: no popup | web-lifecycle |
| The kit's own script recovers from a failed download | n/a: the SDK ships inside the app | n/a: the SDK ships inside the app | n/a: the SDK ships inside the app | n/a: the SDK ships inside the app | web-cdn-retry |
| Checkout opens normally after a bad checkout URL | gap | gap | gap | gap | web-lifecycle |
| Checkout opens normally after a load failure or once the network is back | gap | gap | gap | gap | n/a: the kit cannot see the load status of the checkout window |
| Checkout opens normally after a checkout error | gap | gap | gap | gap | web-lifecycle |

## What each covering test checks

- **present-and-close** seeds a cart, opens checkout, taps the kit's close button
  and waits until the close button is gone.
- **stand-in-handshake** opens the stand-in checkout through the control link,
  waits for the page to show that the kit answered `ec.ready` with a success
  status, taps the kit's close button and waits until it is gone.
- **guest-order** and **hardcoded-order** place a real order and then find an
  empty cart. The Swift and React Native samples empty the cart when they hear
  dismissal after completion, so on those platforms both events must arrive. The
  Kotlin sample empties the cart on completion, so on Kotlin these tests check the
  completion event only.
- **preload-ready** waits for the preload to report ready, opens and closes
  checkout twice, and checks the kit's cache hit count goes to 1 and then 2.
- **preload-completion** waits for the preload to report ready, places an order,
  and checks the preload was ready when held and idle after dismissal.
- **web-presentation** checks opening, `close()`, the overlay close button, the
  popup URL's `ec_version`, `ec_delegate` and `ck_version` parameters, refusal of
  empty, non-HTTPS and malformed `src` values with a warning at log level `warn`,
  and the `unsupported_browser` error.
- **web-protocol** checks the `ec.ready` handshake, `start`, `complete`, the line
  items, totals, delivery (`ec.fulfillment.change`, which the element passes on as
  `update`) and messages changes, window open requests for HTTPS, `mailto:`
  and `tel:` links, refusal of other schemes, and a terminal `ec.error` that
  reports the error and closes the popup.
- **web-lifecycle** closes checkout with Escape and by closing the checkout window
  (the element notices once the host window regains focus), opens it again after a
  close, calls `open()` while checkout is open and checks the element closes the
  first window before opening one new window, with no error, makes the first popup
  return `null` and checks `blocked` and the overlay's retry button, and opens
  checkout after a bad `src` and after a checkout error.
- **web-cdn-retry** fails each module download once and checks every component
  still loads.
- **web-appearance** checks that each `appearance` value (`app:light`,
  `app:dark`, `app:automatic`, `storefront`, and the `storefront` default) sets
  the popup URL's `ec_color_scheme` and `ck_branding`, that it replaces values
  already in `src`, and that an unsupported value warns and sends neither. The
  overlay is the kit's only chrome on Web and has no colour scheme of its own, so
  the spec checks that its scrim stays the same for every appearance.
- **web-allowed-origins** moves the open checkout window to a second origin and
  checks that, with no allowed origins or ones that do not match, the kit drops
  `ec.ready`, `ec.start` and `ec.complete` with a warning and the host page gets
  no event. With that origin allowed, exactly or by a wildcard subdomain, the
  handshake and `start` arrive.
- **web-target** checks that `popup` opens a window the kit sizes, that `auto`
  (also the default), `_blank` and a window name open a tab with the matching
  window name, that `_self`, `_parent` and `_top` warn, fall back to `auto` and
  leave the host page in place, and that each completes the handshake.
- **web-log-level** checks that a warning is not written at `error`, `none` or
  the default level but is at `warn`, and that an error is not written at `none`
  but is at `error`. The kit writes no debug messages on Web, so nothing below
  `warn` can be checked.
- The Web host page sets `telemetry="false"`, and every Web spec fails on a
  request to an outside origin, so all of them check that telemetry stays off.

## Not counted

- `tests/shared/launch-smoke.yaml` checks that the sample app starts, not a kit
  behaviour.
- `hardcoded-order` also checks that a cart's buyer identity reaches checkout.
  That is a cart property, not a kit setting.
- `universal-checkout-presentation.spec.ts` and `universal-checkout-protocol.spec.ts`
  test `<shopify-universal-checkout>`, a separate element. They cover reopening
  after a close, Escape, a closed window and a blocked popup for that element,
  not for `<shopify-checkout>`. `web-lifecycle` covers them for `<shopify-checkout>`.
- `shop-pay-button.spec.ts` tests the Shop Pay button, which is out of scope.

## Counts

| | Swift iOS | Kotlin Android | RN iOS | RN Android | Web |
|---|---|---|---|---|---|
| Cells that apply | 44 | 47 | 45 | 47 | 33 |
| Cells covered | 8 | 7 | 4 | 4 | 33 |

- Cells that apply (not `n/a`): 216
- Cells covered: 56
