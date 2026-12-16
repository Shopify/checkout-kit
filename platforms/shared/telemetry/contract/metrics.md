# Metrics contract

All implementations use the following OTLP resource attributes:

- `build_type`: `development`, `production`, or `unknown`. Android uses the
  host app's debuggable flag, or `unknown` if it cannot read the flags.
  Swift uses the SDK's `DEBUG` compilation condition,
  which follows the host configuration in a standard source build. React Native
  inherits its native SDK's value. On Web, the consuming bundler's `NODE_ENV`
  selects `development` (including `test`) or `production`. Other values,
  an unavailable build mode, and the standalone CDN script yield `unknown`.
  SDK versions released before this attribute was introduced omit it.
- `service.name`: `checkout-kit`
- `service.version`: the Checkout Kit release version
- `telemetry.sdk.language`: `java`, `swift`, or `webjs`
- `telemetry.sdk.name`: `checkout-kit-telemetry`
- `telemetry.sdk.version`: the Checkout Kit release version that includes the
  telemetry implementation

Every metric includes these closed identity attributes:

- `product`: `checkout_kit`, `accelerated_checkouts`, `customer_auth`,
  `shop_pay`, or `universal_checkout`
- `platform`: `android`, `swift`, `web`, `react-native-android`, or
  `react-native-swift`

React Native values include the underlying native runtime so dashboards can query
one bounded dimension without joining separate platform and integration
attributes. Metric attributes are closed, low-cardinality values. For the
metrics in this catalog, callers cannot attach arbitrary attributes. On Web, a
component can also record its own metrics through the shared client. Those
follow the same rule by convention: the component wraps them in typed functions
that take closed values.

Clients carry a default `product` and may override it per measurement, so one
client instance can serve several products. Swift uses the override because it
hosts multiple entry points; Kotlin and TypeScript host a single product each
and keep the constructor-fixed default for their own metrics. A Web component
that records its own metrics sets `product` on each one.

On Web, each component creates its own client with its own product:
`<shopify-checkout>` sends `checkout_kit`, `<shopify-universal-checkout>` sends
`universal_checkout`, `<shop-pay>` sends `shop_pay`, and
`<shopify-accelerated-checkout-buttons>` sends `accelerated_checkouts` (its metrics are
[below](#accelerated-checkout-buttons-web)). Only Web sends
`shop_pay` and `universal_checkout`.

## Metrics

### `checkout_kit_error`

Monotonic delta counter for failures observed by the SDK.

Attributes:

- `category`: `http`, `navigation`, `protocol`, `render_process`, or `unknown`
- `stage`: `initialization`, `load`, `message`, or `presentation`
- `code`: a bounded platform-independent code, falling back to `unknown`
- `reason`: an optional, bounded cause that further describes the error code.
  Error paths without a defined reason mapping omit this attribute.
- `retryable`: `true` when the failure is of a transient class that could in
  principle be retried. It does not imply the SDK attempted a retry; actual
  attempts are reported by `checkout_kit_navigation_retry` and marked with
  `is_retry`.
- `is_retry`: `true` when the error occurred during a retry attempt, otherwise
  `false`

### `checkout_kit_protocol_decode_error`

Monotonic delta counter for ECP messages that cannot be decoded.

Attributes:

- `method`: a supported ECP method or `unknown`
- `failure_type`: `envelope`, `params`, `serialization`, or `unknown`

The raw message and decoder error are never recorded.

### `checkout_kit_confirmation_reached`

Monotonic delta counter recorded once when a checkout presentation ends after a
valid `ec.complete`, or while its main frame is on the order confirmation
(`thank-you`) page. `ec.complete` can arrive before the confirmation page
loads, so a presentation dismissed on completion still counts. Android and
Swift only; web cannot observe navigation inside the cross-origin checkout
frame.

Attributes:

- `completion_received`: `true` when a valid `ec.complete` was delivered to the
  integration during that presentation, otherwise `false`

Swift counts each checkout view once. Without `ec.complete`, a preloaded view
on the confirmation page stays cached and can be presented again; presenting it
again does not record another measurement.

A presentation that never ends, such as when the app is terminated, is not
recorded. `completion_received=false` does not prove the order completed, and it
is an upper bound on missing completion messages: it also counts buyers who
left the confirmation page before `ec.complete` was sent.

### `checkout_kit_navigation_retry`

Monotonic delta counter for retry decisions.

Attributes:

- `reason`: `timeout`, `connection_lost`, `cannot_connect`, `dns`, or `unknown`
- `result`: `started`, `failed`, or `not_attempted`

`started` means a retry was launched, `failed` means that launched retry later
failed, and `not_attempted` means an eligible retry could not be launched.

### `checkout_kit_navigation_duration_ms`

Delta histogram measuring the initial main-frame checkout navigation, from the
navigation start until success or terminal failure. Navigation start is when
the SDK initiates the platform navigation; engine callback granularity differs
per platform, and the window includes the single automatic retry when one
occurs. Subresource requests and subsequent WebView navigations are not
measured.

Attributes:

- `result`: `success` or `failure`
- `preloaded`: `true` or `false`

### `checkout_kit_ready_duration_ms`

Delta histogram measuring the time from the first navigation start until
checkout sends its first `ec.ready` message. The start is kept across the
automatic retry and, on Swift, a cancelled navigation that starts again.

On native, navigation duration ends when the page finishes loading, so a load
that finishes but never becomes ready is only visible here. On web, navigation
duration ends at `ec.start`, which follows `ec.ready`, and a close records
nothing; this metric records that close as `not_ready`. On web, only
`<shopify-checkout>` records it.

Attributes:

- `result`: `ready` or `not_ready`. `not_ready` is recorded once, with the
  time elapsed at that point, wherever navigation duration records
  `result=failure`, and when a presented checkout is closed before `ec.ready`.
  Evicting or expiring a preload that was never presented records nothing.
- `preloaded`: `true` or `false`. Web always reports `false`.

## Accelerated checkout buttons (Web)

These metrics are recorded by Web's `<shopify-accelerated-checkout-buttons>`, through the
shared telemetry client, which adds its `platform` label; each measurement sets its own
`product`.

The `checkout_kit_wallets_*` metrics are recorded by the Web accelerated
checkout buttons element with `product=accelerated_checkouts`. They cover Checkout Kit's
own setup and outcomes, including the wallet for errors and merchant `onCartRequest` results.
The wallet buttons' own telemetry owns per-wallet rendering and activation detail
([below](#the-wallet-buttons-telemetry)).
Each one also includes:

- `surface`: `headless`
- `mode`: `buy_now`, `cart`, or `unknown`

Wallet attributes below use `apple_pay`, `shop_pay`, `paypal`, `google_pay`,
`amazon_pay`, `buy_with_prime`, `buy_it_now` (the unbranded Buy it now
button), or `more_payment_options` (the "More payment options" link under Buy
Now's wallets), with each metric defining its fallback.
This list mirrors `WALLET_NAMES` in `platforms/web/components/shopify-accelerated-checkout-buttons/src/wallets-metrics.ts`;
add new wallets in both places.

Aborted and superseded setups are not recorded. Nothing is recorded while the
element's `telemetry` is `false`, and a setup that runs while `telemetry` changes
records no `checkout_kit_wallets_setup_duration_ms`.

The `code` lists mirror the element's public error codes and setup failure codes.
A new code must also be added to the Web telemetry tables in
`platforms/web/components/shopify-accelerated-checkout-buttons/src/wallets-metrics.ts`, or it's recorded as `unknown`.

### `checkout_kit_wallets_bootstrap_duration_ms`

Delta histogram measuring the wallet configuration request, from its start until
success or failure.

Attributes:

- `result`: `success` or `failure`

### `checkout_kit_wallets_setup_error`

Monotonic delta counter for setup failures, recorded before the cause is reduced
to a public error code.

Attributes:

- `stage` and `code`, where each code belongs to one stage:
  - `bootstrap` (the wallet configuration request): `bootstrap_request_invalid`
    or `bootstrap_transport_failed`
  - `runtime` (loading the wallet buttons' runtime): `runtime_import_failed` or
    `runtime_incompatible`
  - `integration` (initializing the loaded runtime for the element):
    `runtime_initialization_failed`
  - Any other code is recorded as `unknown` at the `integration` stage.

Callers provide only the code; the client derives its stage from this table.

### `checkout_kit_wallets_availability`

Monotonic delta counter for each settled availability the element reports to the
page, including successful ones.

Attributes:

- `state`: `ready`, `partial`, or `unavailable`. `partial` means at least one
  wallet rendered and at least one failed.
- `reason`: `none` for `ready` and `partial`; `no_wallet` or `setup_error` for
  `unavailable`. `no_wallet` is not a failure.

An invalid configuration's `unavailable` outcome is counted only if it lasts
until the page hides or the element is removed
([below](#when-an-invalid-configuration-counts)). A `wallet-count` of 0 reports
`unavailable` with `no_wallet` without starting setup, and isn't counted.

### `checkout_kit_wallets_setup_duration_ms`

Delta histogram measuring setup, from the element starting it until the element
reports a settled availability. Invalid configurations never start setup and are
not measured.

Attributes: `state` and `reason`, with the same values as
`checkout_kit_wallets_availability`.

### `checkout_kit_wallets_setup_unsettled`

Monotonic delta counter for setups that haven't settled when the page becomes
hidden, the page fires `pagehide`, or the element is removed. The element counts
each setup it starts once, the first time one of these happens, and before it
flushes its telemetry. Counting a setup when the page hides doesn't stop it.
Removing the element does, so a setup counted then is a buyer who left or a
remount, not a hang.

Attributes:

- `mode`: `buy_now` or `cart`. A setup always knows its flow.
- `elapsed`: how long the setup had run when it was counted: `under_1s`,
  `1_to_5s` (1 s or more, under 5 s), `5_to_15s` (5 s or more, under 15 s), or
  `over_15s` (15 s or more).

`elapsed` tells a setup that hangs from a buyer who leaves while the buttons
load: a buyer who leaves or switches apps soon after the page loads adds to the
short values. An alert on setups that hang reads only the long values, such as
`5_to_15s` and `over_15s`. Because each setup is counted once, a setup that hangs
after the buyer switched away early is counted with a short value, so the long
values are a lower bound on setups that hang.

A counted setup can still settle when the page becomes visible again. It then
records its availability and setup duration as usual, and that duration includes
the time the page was hidden. So read this counter next to the settled setups,
not in place of them:

- Settled setups are the count of `checkout_kit_wallets_setup_duration_ms`.
- `checkout_kit_wallets_setup_unsettled` divided by the sum of the two counts,
  for the same `mode`, is an upper bound on the share of setups that never
  settled. A setup counted here and settled later adds to both counts.

### `checkout_kit_wallets_error`

Monotonic delta counter for public errors the element reports. Interaction
errors are counted on every occurrence; setup errors once per change.
`configuration_invalid` is counted only if it lasts
([below](#when-an-invalid-configuration-counts)).

Attributes:

- `code`: `merchandise_unavailable`, `cart_validation_rejected`, `configuration_invalid`,
  `wallet_provider_unavailable`, `sdk_error`, `consent_unavailable`, or `unknown` (the public
  `unknown`, or any code the element doesn't document)
- `phase`: `initialization` or `interaction`
- `wallet`: a wallet from the list above, or `none` when the wallet is missing or unlisted
- `input`: the group of input that `configuration_invalid` names, or `none` for every other code
  ([below](#which-input-is-invalid))

`consent_unavailable` is telemetry only: the element never publishes it. It counts each time the
buyer consent fail-safe keeps wallets from a purchase that has, or may have, a selling plan
because the consent notice's copy is missing: once with `phase=initialization` when the purchase
has one at setup (the element reports `no_wallet`), and with `phase=interaction` each time it
disables the wallets later. Waiting for a cart update in flight isn't counted.

`configuration_invalid` covers every invalid input, such as both a cart and a
product variant, a variant without `onCartRequest`, a missing `country`, an
unknown `layout`, or a negative wallet count. `input` says which group of input
it found invalid ([below](#which-input-is-invalid)). It's recorded with
`phase=initialization`, `mode=unknown` and `wallet=none`: an invalid
configuration never starts setup, so no flow is known.

Earlier development builds split it in two: `purchase_configuration_invalid`,
with `input=purchase`, for the cart or Buy now input, and `configuration_invalid`
for the rest. Before that, an unknown `layout`, or store context that went
missing after setup started, counted as `purchase_configuration_invalid`, and a
bad wallet count or wallet preference was corrected silently and counted as no
error.

Checkout Kit records which wallet failed; the wallet buttons' own telemetry owns
per-wallet rendering and activation detail.
The error's display message is never recorded.

#### Which input is invalid

`input` names the group of input that `configuration_invalid` found invalid, so
a setup that fails can be traced to what the merchant must fix:

| `input`        | Inputs                                                           |
| -------------- | ---------------------------------------------------------------- |
| `cart`         | `cartId`, `variantId`, `sellingPlanId` and `onCartRequest`       |
| `context`      | `storeDomain`, `country` and `language`                          |
| `credentials`  | `storefrontAccessToken` and `customerAccessToken`                |
| `presentation` | `walletCount`, `layout`, `disabled` and `hideMorePaymentOptions` |

The store context and `storefrontAccessToken` are required, so a missing one
counts as invalid. When more than one group is invalid, the first in the table
is recorded. `input` names only the group, never an input's name or value, and
the recorder sends `none` for any other code. Releases before `input` existed
send no `input` label.

#### When an invalid configuration counts

The element reports an invalid configuration to the page at once, but counts
it only if it lasts: the first time the page hides, the page fires `pagehide`,
or the element is removed, while the input is still invalid. It then records
`checkout_kit_wallets_error` with the code and `input` it reports at that
moment, and `checkout_kit_wallets_availability` with `state=unavailable` and
`reason=setup_error` unless an earlier setup error already counted that
outcome. Each stretch of invalid input counts once, however often the page
hides, and again after the element is removed and added back. Turning
`telemetry` off drops an invalid configuration that has not counted yet.

This keeps setups that end ready out of the failures. Server-rendered markup
can set the store context, the storefront access token and `cartId`, but
`customerAccessToken` and `onCartRequest` are property-only, so the page's script
often sets them in a later task. Until it
does, the element reports `configuration_invalid`; counted at once, every such
page would add a failed
setup before its ready one. Input that becomes valid or incomplete before the
page hides counts nothing.

A buyer who leaves before the page's script sets the input still counts it as
a failure. A configuration that becomes valid after the page hid counts its
failure and then its own outcome, as an unsettled setup does. Releases before
this rule counted each invalid configuration as soon as the element reported
it.

### `checkout_kit_wallets_get_cart_result`

Monotonic delta counter for settled merchant `onCartRequest` calls in Buy now flows.
The metric keeps its `get_cart` name from when the function was called `getCart`.
Attempts whose `signal` aborted, because the buyer closed the wallet or the buttons stopped, are
not recorded: their results are discarded rather than used by the wallet flow.

Attributes:

- `outcome`:
  - `cart`: `onCartRequest` resolved with a cart ID
  - `cancelled`: `onCartRequest` rejected with an error named `AbortError`
    while the attempt was still running, so the attempt ended with no `error` event
  - `threw`: `onCartRequest` threw or rejected with any other error
  - `invalid_cart_id`: `onCartRequest` resolved without a valid `cartId`, such
    as an empty or padded string
  - `get_cart_failed`: no longer recorded. Releases before `onCartRequest`
    recorded it when `getCart` returned `{ status: "get_cart_failed" }`
- `wallet`: a wallet from the list above, or `unknown` when missing, `none`, or unlisted

### `checkout_kit_wallets_cart_update_result`

Monotonic delta counter for settled cart updates in cart flows. After the
merchant calls `cartUpdated()`, the element runs one update once the buttons
are ready. Calls that arrive while an update runs are combined into the next
update, so this counts updates, not calls. An update that settles after the
buttons are replaced or removed is not recorded.

Attributes:

- `result`: `success` or `failure`. A failure also reports the public
  `sdk_error` in the `interaction` phase, which
  `checkout_kit_wallets_error` counts with `wallet=none`, like other local
  failures.
- `reason`:
  - `none`: the update succeeded
  - `timeout`: reading the cart, or applying it to the buttons, took longer
    than 10 seconds, so the element stopped waiting
  - `error`: the update failed in any other way

### `checkout_kit_exception`

Monotonic delta counter for exceptions that Checkout Kit's own code throws and
the element catches. The count changes nothing else. The exception itself is
never recorded: no message, class or stack. Unlike the `checkout_kit_wallets_*`
names, this name is for every Web component that records it, and `product`
tells them apart. It includes `surface` and `mode`, like the metrics above.

Attributes:

- `boundary`:
  - `task`: a task that the element started threw, such as applying a
    configuration change, setting up the wallets or refreshing the cart. After
    the count, the element gives the exception to the page's `reportError`, so
    the page's `error` event still receives it. An exception from the setup or
    the cart refresh, which are asynchronous, also reaches the page as an
    `error` event, not as an `unhandledrejection` event.
  - `observer`: one of the element's own report callbacks threw inside its
    wallet integration, which drops the exception so the wallet flow goes on.

Exceptions from merchant event listeners are not counted. The
element gives them to the page. A failure that the element turns into a public
error or a setup error is counted by that metric instead.

### The wallet buttons' telemetry

The wallet buttons that the element loads send their own metrics and error
reports. The element gives them its `surface` value, `headless`, before they
start. Their metrics then carry the `surface="headless"` label, and their error
reports carry `surface` with the same value. This keeps their traffic from this
element separate from their traffic on Online Store pages.

The element also gives them the shop's ID from the wallet configuration
response (`shop-id`), before they start. Their error reports and logs then
carry it, so this element's traffic can be told apart by shop there. Their
metrics don't carry it, and this element's own metrics still carry no shop
identifiers. A store whose response has no shop ID sends none.

To join them to the metrics above, match `surface="headless"` on both sides.
Inside that traffic, the wallet buttons' `cart_page` page type matches
`mode=cart`, and their `product` page type matches `mode=buy_now`.

Wallet button releases that don't read `surface` report this element's traffic
without the label, as Online Store traffic.

## Error mappings

A lost background preload keep-alive is recorded as
`category=navigation`, `stage=load`, `code=connection_lost`,
`retryable=false`, and `is_retry=false`.

Each accepted terminal `ec.error` records one error with `category=protocol`,
`stage=message`, `code=terminal_error`, and `retryable=false`. The `reason`
comes from the first unrecoverable error message, falling back to the first
error message. Recognized values are `cart_completed`, `cart_expired`,
`invalid_cart`, `storefront_password_required`, `customer_account_required`,
and `unrecoverable_failure`. Web also recognizes `killswitch_enabled`.
Matching is case-insensitive. Missing, malformed,
and unrecognized reasons map to `unknown`. Older SDKs omit `reason`.
Filter on `code=terminal_error` to count terminal errors across SDK versions
and group by `reason` for the breakdown.

When an SDK recognizes `ec.error` but cannot decode its payload, it records
`checkout_kit_protocol_decode_error` with `method=ec.error`. The Web
`<shopify-checkout>` element drops that notification after recording the decode
error. Native SDKs and the multi-checkout Web elements also record
`code=terminal_error` with `reason=unknown` when they accept the malformed
notification as a terminal failure.

A checkout window the browser blocks on web is recorded as
`category=navigation`, `stage=presentation`, `code=blocked`,
`retryable=true`, and `is_retry=false`. A block that happens while the blocked
overlay is already showing, such as a retry from its Open checkout button, is
recorded with `is_retry=true`.

## Prohibited data

- Checkout, cart, order, shop, customer, or payment identifiers
- App bundle/package identifiers or stable device identifiers
- URLs, origins, query parameters, HTTP bodies, or headers
- Raw UCP/ECP messages or decoded payload content
- Exception text, error descriptions, or stack traces
