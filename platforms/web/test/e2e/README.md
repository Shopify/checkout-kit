# Web browser tests

Playwright loads the built npm and CDN distributions in Chromium and exercises
the real custom element, popup, native module retries, and cross-origin `postMessage` exchange. Routed
HTTPS checkout fixtures supply synthetic protocol messages; telemetry is disabled
and unexpected external requests are blocked and fail the test. No storefront,
tokens, or `.env` values are needed to run the suite.

## Run

From the repository root:

```sh
pnpm --dir platforms/web install --frozen-lockfile
pnpm --dir platforms/web/test/e2e exec playwright install --with-deps chromium
pnpm --dir platforms/web build
pnpm --dir platforms/web/test/e2e typecheck
pnpm --dir platforms/web/test/e2e test
pnpm --dir platforms/web/test/e2e test --headed
pnpm --dir platforms/web/test/e2e test --ui
pnpm --dir platforms/web/test/e2e report
```

The package is a member of the web pnpm workspace and uses
`platforms/web/pnpm-lock.yaml`. For a web-only setup, install dependencies with
`pnpm --dir platforms/web install --frozen-lockfile`, then run `pnpm --dir platforms/web/test/e2e exec playwright install --with-deps chromium`.
That command also provides targeted browser setup or recovery, including system
dependencies on Linux. After Playwright updates, rerun
`pnpm --dir platforms/web/test/e2e exec playwright install --with-deps chromium` to install the matching browsers. Existing browser installs
are reused when they match the installed Playwright version.
Once the package is built, `pnpm --dir platforms/web/test/e2e test` runs without rebuilding.
Run the browser suite alongside Web lint, unit tests and package verification; `(cd platforms/web && pnpm lint:js:fix && pnpm format)` formats its code.

The fixture server binds to `127.0.0.1:4321`. Set `WEB_E2E_PORT` to use another port.
Each run starts its own server and each test gets an isolated browser context.
Failures retain traces and screenshots in `test-results/`; the HTML report is in
`playwright-report/`. Web CI uploads both as the `web-playwright` artifact.

## Scope and layout

The presentation specs cover component registration, checkout URL negotiation,
invalid URLs, popup presentation, and host/overlay closing. The protocol specs
cover the `ec.ready` handshake, public `start`/`update`/`complete` events and
snapshots (including delivery changes from `ec.fulfillment.change`), window delegation (including `mailto:`/`tel:` links and rejected schemes),
and terminal errors. The lifecycle spec covers closing `<shopify-checkout>` with Escape or by
closing the checkout window, opening it again after a close, calling `open()` while checkout is
open, retrying a blocked popup from the overlay, opening checkout after an invalid URL or a
terminal error, and the events the page gets after checkout opens again. The Universal Checkout protocol
spec checks that Kit answers every batched `ec.ready` request and covers per-shop
`start`/`update`/`complete` entries, an ejected shop's `error` alongside a sibling's
completion, and host-owned closing. The Universal Checkout presentation spec covers
checkout URL negotiation and invalid URLs, retrying a blocked popup from the overlay,
opening checkout with the default `auto` target, closing when the buyer closes the popup
or presses Escape, and reopening checkout after the buyer closes it during Shop sign-in.
All of these specs test the built SDK's browser integration; they do not place a real
order or exercise checkout-web.
The CDN retry spec returns one temporary HTTP 503 per requested module URL,
including any shared dependency, and loads every component again on the same
page. This catches dependency failures that remain cached even when a component
entry is retried with a fresh query string.

- `server.mjs` serves the host pages and built npm/CDN JavaScript.
- `fixtures/` contains the host pages and synthetic checkouts.
- `support/fixtures.ts` provides the host page objects and installs the network guard.
- `support/checkout-host-page.ts` owns host controls and typed public event/state reads.
- `support/shopify-checkout-popup.ts` drives the synthetic checkout's protocol actions.
- `support/universal-checkout-host-page.ts` and `support/shopify-universal-checkout-popup.ts`
  do the same for `<shopify-universal-checkout>`.
- `support/embedded-checkout-stub.ts` routes checkout requests to a blank popup, the
  synthetic protocol fixture, or the batched Universal Checkout fixture, selected with
  `test.use({ checkoutStub: "blank" })` or `"universal"`. It serves the same checkout from a
  second origin, `partner.example.test`, for the allowed-origins spec.
- `support/checkout-fixture.ts` contains synthetic URLs and expected public checkout data.
- `support/universal-checkout-fixture.ts` contains the Universal Checkout URL, shops, and
  expected public checkout data.
- `tests/synthetic/presentation.spec.ts` uses blank popups to isolate presentation behavior.
- `tests/synthetic/overlay-refocus.spec.ts` checks that clicks on the overlay, but not on its
  buttons or on content a page slots in, ask the checkout window to come back to the front.
- `tests/synthetic/overlay-phone.spec.ts` emulates 390 and 432 px phones, on pages that fit the
  screen or are wider than it, with and without CSS zoom, also a zoom in a closed shadow root that
  the page slots the element into, and in a browser without `Element.currentCSSZoom`, as Safari is.
  It checks that the blocked overlay
  covers the screen the buyer scrolled to without moving it, also after the buyer zooms in and
  moves the screen,
  with Open checkout and Close on it and working by touch. It also checks that the overlay of an
  element that the page moves into a frame covers the frame.
- `tests/synthetic/protocol.spec.ts` exercises cross-origin protocol exchanges and public events.
- `tests/synthetic/lifecycle.spec.ts` covers how `<shopify-checkout>` closes, reopens, retries
  a blocked popup and opens again after a failure, and the events the page gets after a reopen.
- `tests/synthetic/appearance.spec.ts` checks that each `appearance` reaches the popup URL.
- `tests/synthetic/allowed-origins.spec.ts` moves checkout to a second origin and checks
  that `allowed-origins` decides whether its messages reach the host page.
- `tests/synthetic/target.spec.ts` checks where each `target` opens checkout.
- `tests/synthetic/log-level.spec.ts` checks that messages below the `log-level` are not written.
- `tests/synthetic/universal-checkout-protocol.spec.ts` exercises the batched Universal Checkout
  protocol and its public events.
- `tests/synthetic/universal-checkout-presentation.spec.ts` covers how Universal Checkout
  opens, retries, and closes checkout.
- `tests/synthetic/cdn-retry.spec.ts` exercises transient module failures through the built CDN loader.
