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
  from this directory. A name that ends in `-unit` is a kit unit test. It runs in
  the kit's unit test jobs, not on a device, and a cell names it where the kit's own
  code decides the behaviour and the unit test gives that code the same inputs.
  `gap` means the behaviour applies and no test checks it. `n/a` means the
  behaviour does not exist on that platform, or that an end-to-end test cannot
  check it there, with the reason.
- The native matrix excludes `stand-in` on all four targets. Of the Maestro tests
  listed below, only `present-and-close`, `guest-order`, `hardcoded-order`,
  `preload-ready` and `preload-completion` count toward automated coverage.
  The other Maestro entries describe disabled flows. Web coverage is unchanged.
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
| events-complete | `tests/shared/events-start-and-complete.yaml` |
| events-error | `tests/shared/events-error.yaml` |
| events-changes | `tests/shared/events-changes.yaml` |
| events-reopen-complete | `tests/shared/events-reopen-complete.yaml` |
| events-reopen-error | `tests/shared/events-reopen-error.yaml` |
| events-reopen-complete-and-fail | `tests/react-native/events-reopen-complete-and-fail.yaml` |
| close-gesture | `tests/shared/stand-in-close-with-gesture.yaml` |
| reopen | `tests/shared/stand-in-reopen.yaml` |
| open-while-open | `tests/shared/stand-in-open-while-open.yaml` |
| close-from-app-code | `tests/kotlin/stand-in-close-from-app-code.yaml` |
| rn-close-from-app-code | `tests/react-native/stand-in-close-from-app-code.yaml` |
| failures-http-error | `tests/shared/failures-http-error.yaml` |
| failures-network | `tests/shared/failures-network.yaml` |
| failures-web-content | `tests/shared/failures-web-content.yaml` |
| colour-scheme | `tests/swift/settings-colour-scheme.yaml` |
| allowed-origins | `tests/kotlin/settings-allowed-origins.yaml` |
| swift-events-unit | `../platforms/swift/Tests/ShopifyCheckoutTests/CheckoutWebViewControllerTests.swift` |
| swift-preload-unit | `../platforms/swift/Tests/ShopifyCheckoutTests/PreloadObservabilityTests.swift` |
| swift-url-decorator-unit | `../platforms/swift/Tests/ShopifyCheckoutTests/CheckoutURLDecoratorTests.swift` |
| swift-user-agent-unit | `../platforms/swift/Tests/ShopifyCheckoutTests/UserAgentTests.swift` |
| swift-web-view-unit | `../platforms/swift/Tests/ShopifyCheckoutTests/CheckoutWebViewTests.swift` |
| swift-view-controller-unit | `../platforms/swift/Tests/ShopifyCheckoutTests/CheckoutViewControllerTests.swift` |
| swift-origin-validator-unit | `../platforms/swift/Tests/ShopifyCheckoutTests/MessageOriginValidatorTests.swift` |
| swift-ingress-policy-unit | `../platforms/swift/Tests/ShopifyCheckoutTests/CheckoutMessageIngressPolicyTests.swift` |
| swift-logger-unit | `../platforms/swift/Tests/ShopifyCheckoutTests/LoggerTests.swift` |
| kotlin-events-unit | `../platforms/android/shopify-checkout/src/test/java/com/shopify/checkoutkit/checkout/CheckoutEventsIntegrationTest.kt` |
| kotlin-preload-unit | `../platforms/android/shopify-checkout/src/test/java/com/shopify/checkoutkit/checkout/PreloadObservabilityTest.kt` |
| kotlin-lifecycle-unit | `../platforms/android/shopify-checkout/src/test/java/com/shopify/checkoutkit/checkout/ShopifyCheckoutLifecycleTest.kt` |
| kotlin-url-decorator-unit | `../platforms/android/shopify-checkout/src/test/java/com/shopify/checkoutkit/checkout/CheckoutUrlDecoratorTest.kt` |
| kotlin-web-view-unit | `../platforms/android/shopify-checkout/src/test/java/com/shopify/checkoutkit/checkout/CheckoutWebViewTest.kt` |
| kotlin-bottom-sheet-unit | `../platforms/android/shopify-checkout/src/test/java/com/shopify/checkoutkit/checkout/CheckoutBottomSheetTest.kt` |
| kotlin-origin-allowlist-unit | `../platforms/android/shopify-checkout/src/test/java/com/shopify/checkoutkit/checkout/OriginAllowlistTest.kt` |
| kotlin-ingress-policy-unit | `../platforms/android/shopify-checkout/src/test/java/com/shopify/checkoutkit/checkout/CheckoutMessageIngressPolicyTest.kt` |
| kotlin-log-wrapper-unit | `../platforms/android/shopify-checkout/src/test/java/com/shopify/checkoutkit/checkout/LogWrapperTest.kt` |
| rn-checkout-unit | `../platforms/react-native/tests/index.test.ts` |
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
| Open checkout from the app | present-and-close | present-and-close | present-and-close | present-and-close | web-presentation |
| The kit answers checkout's ready handshake (`ec.ready`) | reopen | reopen | reopen | reopen | web-protocol |
| Close with the kit's close button | present-and-close | present-and-close | present-and-close | present-and-close | web-presentation |
| Close with the platform's own gesture: swipe down (iOS), back button (Android), Escape or closing the window (Web) | close-gesture | close-gesture | close-gesture | close-gesture | web-lifecycle |
| Close from app code | n/a: no kit API; the app dismisses its own presentation | close-from-app-code | rn-close-from-app-code | rn-close-from-app-code | web-presentation |
| Open again after closing | preload-ready, reopen | preload-ready, reopen | preload-ready, reopen, rn-close-from-app-code | preload-ready, reopen, rn-close-from-app-code | web-lifecycle |
| Open while checkout is already open | open-while-open | open-while-open | open-while-open | open-while-open | web-lifecycle |

## Events the kit passes to the app

| Behaviour | Swift iOS | Kotlin Android | RN iOS | RN Android | Web |
|---|---|---|---|---|---|
| Start (`ec.start`) | events-complete | events-complete | events-complete | events-complete | web-protocol |
| Complete (`ec.complete`) | events-complete, guest-order, hardcoded-order | events-complete, guest-order, hardcoded-order | events-complete, guest-order, hardcoded-order | events-complete, guest-order, hardcoded-order | web-protocol |
| Error (`ec.error`) reaches the app's failure handler | events-error | events-error | events-reopen-complete-and-fail | events-reopen-complete-and-fail | web-protocol |
| Dismissal reaches the app | guest-order, hardcoded-order, close-gesture, reopen | close-gesture, reopen | guest-order, hardcoded-order, close-gesture, reopen | guest-order, hardcoded-order, close-gesture, reopen | web-presentation |
| Start and the update callback reach the app once each, also after checkout is closed and opened again | swift-events-unit | kotlin-events-unit | gap | gap | web-lifecycle |
| Completion and failure reach the app once each, also after checkout is closed and opened again | events-reopen-complete, events-reopen-error | events-reopen-complete, events-reopen-error | events-reopen-complete-and-fail | events-reopen-complete-and-fail | web-lifecycle |
| Line items change (`ec.line_items.change`) | events-changes | events-changes | events-changes | events-changes | web-protocol |
| Buyer change (`ec.buyer.change`) | n/a: the kit does not handle this message | n/a: the kit does not handle this message | n/a: the kit does not handle this message | n/a: the kit does not handle this message | n/a: the kit does not handle this message |
| Totals change (`ec.totals.change`) | events-changes | events-changes | events-changes | events-changes | web-protocol |
| Payment change (`ec.payment.change`) | n/a: the kit does not handle this message | n/a: the kit does not handle this message | n/a: the kit does not handle this message | n/a: the kit does not handle this message | n/a: the kit does not handle this message |
| Delivery change (`ec.fulfillment.change`) | events-changes | events-changes | events-changes | events-changes | web-protocol |
| Messages change (`ec.messages.change`) | events-changes | events-changes | events-changes | events-changes | web-protocol |

## Preload

| Behaviour | Swift iOS | Kotlin Android | RN iOS | RN Android | Web |
|---|---|---|---|---|---|
| Preload reports ready | preload-ready | preload-ready | preload-ready | preload-ready | n/a: no preload API |
| Presenting reuses the ready preload | preload-ready | preload-ready | preload-ready | preload-ready | n/a: no preload API |
| An expired preload is not reused | swift-preload-unit | kotlin-preload-unit | gap | gap | n/a: no preload API |
| A preload for a changed cart replaces the old one | swift-preload-unit | kotlin-preload-unit | rn-checkout-unit (late events only) | rn-checkout-unit (late events only) | n/a: no preload API |
| A completed checkout is discarded once dismissed | preload-completion | preload-completion | preload-completion | preload-completion | n/a: no preload API |
| The app clears the preload (`clearPreload`) | swift-preload-unit | kotlin-preload-unit | rn-checkout-unit (forwarding only) | rn-checkout-unit (forwarding only) | n/a: no preload API |
| With preloading turned off, presenting still loads checkout | gap | gap | gap | gap | n/a: no preload API |
| A failed preload reports failed, and presenting still loads checkout | swift-preload-unit | kotlin-preload-unit | rn-checkout-unit (presentation request only) | rn-checkout-unit (presentation request only) | n/a: no preload API |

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
| Colour scheme (light, dark, automatic, storefront) reaches checkout | colour-scheme, swift-url-decorator-unit | kotlin-url-decorator-unit | gap | gap | web-appearance |
| The sheet's own header follows the colour scheme | gap | gap | gap | gap | n/a: the overlay is the kit's only chrome and has no colour scheme of its own |
| Sheet title | swift-view-controller-unit | kotlin-bottom-sheet-unit | gap | gap | n/a: no title |
| Protocol version and supported delegations reach checkout (`ec_version`, `ec_delegate`) | swift-url-decorator-unit | kotlin-url-decorator-unit | gap | gap | web-presentation |
| Kit version and platform reach checkout | swift-user-agent-unit, swift-web-view-unit | kotlin-web-view-unit | gap | gap | web-presentation |
| Messages from origins outside the allowed origins are dropped | swift-origin-validator-unit, swift-ingress-policy-unit | allowed-origins, kotlin-origin-allowlist-unit, kotlin-ingress-policy-unit | gap | gap | web-allowed-origins |
| Telemetry turned off sends nothing | n/a: the kit sends its metrics from native code to its own endpoint, which an end-to-end test cannot see | n/a: the kit sends its metrics from native code to its own endpoint, which an end-to-end test cannot see | n/a: the kit sends its metrics from native code to its own endpoint, which an end-to-end test cannot see | n/a: the kit sends its metrics from native code to its own endpoint, which an end-to-end test cannot see | web-presentation, web-protocol |
| Checkout target (`popup`, `auto`, `_blank`) | n/a: no target | n/a: no target | n/a: no target | n/a: no target | web-target |
| Logging: messages at or above the log level are written | swift-logger-unit | kotlin-log-wrapper-unit | gap | gap | web-presentation, web-log-level |
| Logging: messages below the log level, or all at `none`, are not written | swift-logger-unit | kotlin-log-wrapper-unit | gap | gap | web-log-level |

## Failures

| Behaviour | Swift iOS | Kotlin Android | RN iOS | RN Android | Web |
|---|---|---|---|---|---|
| A bad checkout URL (empty, not HTTPS, malformed) is refused | swift-events-unit | kotlin-lifecycle-unit | gap | gap | web-presentation |
| A page that fails to load (HTTP error) reports a failure | failures-http-error | failures-http-error | gap | gap | n/a: the kit cannot see the load status of the checkout window |
| A lost network connection reports a failure | failures-network | failures-network | gap | gap | n/a: the kit cannot see the load status of the checkout window |
| A checkout error (`ec.error`) closes checkout | events-error | events-error | events-reopen-complete-and-fail | events-reopen-complete-and-fail | web-protocol |
| The web content process ends, and the kit reports a failure | failures-web-content | failures-web-content | gap | gap | n/a: no web content process |
| The device cannot host checkout (no native dialog in the browser, no supported WebView) | n/a: WebKit is always available | gap: needs an emulator whose WebView lacks `WebMessageListener`, and the matrix runs only API 35 | n/a: WebKit is always available | gap | web-presentation |
| A blocked popup reports `blocked` and can be retried | n/a: no popup | n/a: no popup | n/a: no popup | n/a: no popup | web-lifecycle |
| The kit's own script recovers from a failed download | n/a: the SDK ships inside the app | n/a: the SDK ships inside the app | n/a: the SDK ships inside the app | n/a: the SDK ships inside the app | web-cdn-retry |
| Checkout opens normally after a bad checkout URL | swift-events-unit | kotlin-lifecycle-unit | gap | gap | web-lifecycle |
| Checkout opens normally after a load failure or once the network is back | failures-http-error, failures-network | failures-http-error, failures-network | gap | gap | n/a: the kit cannot see the load status of the checkout window |
| Checkout opens normally after a checkout error | events-error | events-error | gap | gap | web-lifecycle |

## What each covering test checks

- **present-and-close** seeds a cart, opens checkout, taps the kit's close button
  and waits until the close button is gone.
- The **events-** tests present the stand-in checkout through the control link and
  check the sample's `checkout-event-` markers, which the Swift, Kotlin and React Native
  samples show for each callback the kit made to the app. **events-complete** sends
  `ec.start` and `ec.complete`, closes checkout, and checks start and completion. **events-error**
  sends `ec.start` and a terminal `ec.error`, checks that checkout closed by itself
  and that the failure handler ran, and then checks that checkout opens normally.
  **events-changes** sends the line items, totals, delivery and messages changes, and
  checks that the app got four update callbacks and that each change showed its new
  value.
  **events-reopen-complete** opens checkout with `ec.start` and closes it without
  completing, then opens it again, sends `ec.start` and `ec.complete`, and closes it. It
  checks that the completion reached the app once and the start event once per
  presentation. **events-reopen-error** opens checkout with `ec.start` and closes it, then
  opens it again and sends `ec.start` and a terminal `ec.error`. It checks that checkout
  closed by itself, that the failure handler ran once, and that the start event reached the
  app once per presentation.
- **events-reopen-complete-and-fail** opens the stand-in checkout twice with `ec.start`
  and `ec.complete` and closes it each time, then opens it a third time and sends a
  terminal `ec.error`. It checks that the second completion made the count 2 and not 3,
  and that the error reached the failure handler once. It covers that row and the
  checkout error rows on React Native, whose matrix rows skip events-error,
  events-reopen-complete and events-reopen-error (`swift-kotlin-only`). No React Native
  test checks yet that checkout opens normally after a checkout error.
- **close-gesture** opens the stand-in checkout, closes it with a swipe down on iOS
  and the back button on Android, and checks that it is gone and the app heard one
  dismissal.
- **reopen** opens and closes the stand-in checkout twice, checks that the second
  checkout answers the handshake again, and counts one dismissal after each close.
- **open-while-open** asks the kit to open the stand-in checkout while it is open,
  then closes it once and checks that no checkout is left, the app still runs, the
  app called the kit's `present` twice, and the app heard one dismissal.
- **close-from-app-code** closes the stand-in checkout through the `CheckoutHandle`
  that the Kotlin kit returned, and checks that it is gone. The kit sends no
  dismissal callback when the app closes checkout, and the test checks that too.
- **rn-close-from-app-code** closes the stand-in checkout with the React Native kit's
  `dismiss()` and checks that it is gone and that the app heard no dismissal. Then it
  opens the checkout again, which the kit allows only after `dismiss()` ended the first
  checkout, closes it with the kit's close button, and checks for two present calls and
  one dismissal.
- The **failures-** tests make checkout fail on purpose, wait for the sample's
  `checkout-event-fail:<code>` marker with the kit's error code, check that checkout
  closed, and then open the stand-in checkout again and check that the kit answers its
  handshake. **failures-http-error** has the stand-in answer the checkout page
  with HTTP 500 and checks `http_error`. **failures-network** has the stand-in refuse
  connections for 2 seconds while checkout is open, and the page reloads, so the load fails
  as it does with no network; it checks `network_error`. A test cannot cut the device's
  own network instead, because the stand-in reaches the simulator over the host's loopback
  interface and the emulator over `adb reverse`, which a device without network still
  reaches. **failures-web-content** has the stand-in server end the process that renders
  the page and checks `web_content_process_terminated`.
- **colour-scheme** runs on Swift iOS only. It launches the app once and presents the
  stand-in checkout four times, once with each appearance. It checks the `ec_color_scheme`
  and `ck_branding` parameters that reached the page: `light`, `dark` and `automatic` with
  `app`, and `light` with `shop` for `storefront`. The Swift kit also gives its web view the
  colour scheme, so the test checks the colour scheme that the page reports for `light`,
  `dark` and `storefront`. It does not check the colours of the sheet's own header.
- **allowed-origins** runs on Kotlin Android only. It sets an allowed origin that does not
  match and has the stand-in load again from a second origin, `127.0.0.1`. The kit does not
  answer that page's handshake. With the second origin allowed, the kit answers it.
- The settings unit tests give the kit's own code the inputs that the app and checkout give
  it, and check what checkout or the app sees:
  - **swift-url-decorator-unit** and **kotlin-url-decorator-unit**: the `ec_version`,
    `ec_delegate`, `ec_color_scheme` and `ck_branding` that the kit adds to the checkout
    URL, for each appearance. The Kotlin kit does not set its web view's colour scheme, so
    on Kotlin these parameters are all that reaches checkout.
  - **swift-user-agent-unit**, **swift-web-view-unit** and **kotlin-web-view-unit**: the kit
    version and platform in the web view's user agent.
  - **swift-view-controller-unit** and **kotlin-bottom-sheet-unit**: the configured title
    in the kit's header.
  - **swift-origin-validator-unit**, **swift-ingress-policy-unit**,
    **kotlin-origin-allowlist-unit** and **kotlin-ingress-policy-unit**: the kit drops a
    message from an origin outside the allowed origins.
  - **swift-logger-unit** and **kotlin-log-wrapper-unit**: each log level writes the
    messages at or above it, and `none` writes none.
- **guest-order** and **hardcoded-order** place a real order and then find an
  empty cart. The Swift and React Native samples empty the cart when they hear
  dismissal after completion, so on those platforms both events must arrive. The
  Kotlin sample empties the cart on completion, so on Kotlin these tests check the
  completion event only.
- **preload-ready** waits for the preload to report ready, opens and closes
  checkout twice, and checks the kit's cache hit count goes to 1 and then 2.
- **preload-completion** waits for the preload to report ready, places an order,
  and checks the preload was ready when held and idle after dismissal.
- **swift-events-unit** and **kotlin-events-unit** check that start and update
  callbacks fire once per presentation. **swift-events-unit** and **kotlin-lifecycle-unit**
  also check that the kit accepts a valid checkout after rejecting a malformed URL.
- **swift-preload-unit** and **kotlin-preload-unit** cover expiry, clearing the cache,
  replacing a cart and loading checkout again after a failed preload. **rn-checkout-unit**
  checks the JavaScript bridge. It cannot tell which request loaded the page in the WebView.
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
  checkout after a bad `src` and after a checkout error. It also closes checkout and
  opens it again, then checks the whole list of events: `start` and `update` arrive
  once for each checkout window, and `complete` or a terminal `error` arrives once
  in the second window.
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
| Cells that apply | 47 | 50 | 48 | 50 | 36 |
| Cells covered | 39 | 40 | 26 | 26 | 36 |

- Cells that apply (not `n/a`): 231
- Cells covered: 167
