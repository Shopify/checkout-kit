# Checkout Kit End-to-End Tests

The web platform has a
[Playwright browser suite](../platforms/web/test/e2e/README.md) against the built
package with synthetic checkout fixtures. Build with `pnpm --dir platforms/web build`, then run
`pnpm --dir platforms/web/test/e2e test`; it needs no
storefront configuration. The sections below describe the native Maestro suites.

This directory contains Maestro end-to-end flows and configuration for Checkout
Kit sample apps. Two complementary setups live here:

- **Local** runs, one command per target, that build the sample app, install it on
  the booted device, and run the tests in `tests/`. Tags select which tests run.
- **Bitrise** workflows that build each selected application and run Maestro on
  a simulator or emulator on the build host. The same matrix tags select tests.

Local runs call `scripts/run_local_e2e`, which builds and installs the target
before delegating the Maestro invocation to `scripts/run_maestro`. Bitrise uses
these runners too, with two retries of failed flows, JUnit results in the **Tests**
tab, and per-attempt diagnostics. See [Bitrise setup](BITRISE.md).

For a failed run, follow the [failure triage runbook](RUNBOOK.md#failure-triage)
to inspect device and driver logs alongside the failed assertion.

The [coverage map](COVERAGE.md) lists the kit behaviours these suites and the Web
browser suite must cover on each platform, and which test covers each one today.
Update it when you add, remove or retarget a test.

## Encrypted environments

`scripts/generate_env_files` generates `.env` and `e2e/.env` from `config/secrets`
for contributors with access to the encryption keys. For unencrypted local
setup, copy `.env.example` to `.env`, fill in your storefront values and run
`scripts/setup_storefront_env` from the repository root.

Use `scripts/secrets_edit edit demo` or `scripts/secrets_edit edit e2e` for shared changes, and
`.env.local` for gitignored sample-app overrides. Run `./scripts/ejson_lint`
before committing encrypted configuration changes.

CI builds sample apps from `e2e/.env`; local Maestro runs use the configuration
already generated for the sample app.

## Run locally

Install the platform toolchains listed in the [contributing guide](../.github/CONTRIBUTING.md)
and configure the sample with `scripts/setup_storefront_env`. Put `fzf` on
`PATH` for interactive selection, and `xcbeautify` on `PATH` for Swift E2E
builds (the Swift build output is always piped through it). Install these via
your trusted platform package manager before running the native suites.

Provision the exact Maestro release named in `e2e/.maestro-version` through a
trusted, integrity-verified distribution process before running native tests.
This repository does not provide an integrity-verified public installer; a
version pin alone does not authenticate downloaded contents. Do not execute an
unchecked remote installer as a setup shortcut.

The runners use `e2e/scripts/maestro_bin`, not `maestro` from `PATH`. The complete
trusted distribution must have its executable at
`$MAESTRO_VERSIONS_ROOT/<version>/bin/maestro`, with its supporting files intact.
`MAESTRO_VERSIONS_ROOT` defaults to `$HOME/.maestro-versions`. After provisioning,
verify the resolver and reported version from the repository root:

```sh
version="$(tr -d '[:space:]' < e2e/.maestro-version)"
maestro="$(./e2e/scripts/maestro_bin)"
test "$("$maestro" --version | tr -d '[:space:]')" = "$version"
```

This check performs no download or installation. It verifies location and
reported version only, not binary provenance; it assumes trusted provisioning.

Local and Bitrise runs read `.maestro-version`. The optional BrowserStack
pipeline reads `.browserstack-maestro-version`, so its supported versions do
not limit simulator and emulator runs. Update the two pins independently.

### One command per target

Boot a simulator or emulator first, because Maestro drives the device the app runs
on. Then run the matching command from the repo root.

| Target | Command |
|---|---|
| Swift iOS | `./e2e/scripts/run_local_e2e swift-ios` |
| Kotlin Android | `./e2e/scripts/run_local_e2e kotlin-android` |
| React Native iOS | `./e2e/scripts/run_local_e2e react-native-ios` |
| React Native Android | `./e2e/scripts/run_local_e2e react-native-android` |

Each command runs the tests enabled for its application in `config/matrix.yml`.
With no selectors, an interactive terminal opens an `fzf` picker for all enabled
tests, tag groups, or exact files. A noninteractive run selects all enabled tests.
Explicit tags or positional YAML files bypass the picker:

```bash
./e2e/scripts/run_local_e2e swift-ios --tags checkout-presentation
./e2e/scripts/run_local_e2e react-native-ios tests/shared/checkout-present-and-close.yaml
./e2e/scripts/run_local_e2e kotlin-android launch-smoke
./e2e/scripts/run_local_e2e swift-ios launch-smoke --tags preload
```

Tag lists match **any** listed tag, including secondary tags such as `smoke` and
`full`, and remain limited by the application's matrix configuration. Positional
files select exact flows and may be paths, filenames, or basenames without
`.yaml`. Named files bypass the matrix include and exclude tags, which allows
new or quarantined flows to run before they join a default or tag-selected run.
They must still belong to the shared namespace or the target application's
namespace. Tags and files form a union, so the last example runs both launch and
preload coverage. `--exclude-tags` adds exclusions requested explicitly for that
invocation. Automatic and tag-selected runs exclude `flaky`, `wip` and `stand-in`.

With several simulators or emulators running, `--device ID` picks the device
that the command builds for, installs on and tests on. On iOS, `ID` is the UDID
of a booted simulator, as `xcrun simctl list devices booted` shows. On Android,
`ID` is an `adb` serial in state `device`, as `adb devices` shows, such as
`emulator-5556`. Without `--device`, the command uses the first booted iOS
simulator or the first Android device in state `device`. If the named device is
not booted or not attached, the command stops before it builds and names the ID.
`--device` does not select tests, so with no tags and no files the picker still
opens:

```bash
./e2e/scripts/run_local_e2e swift-ios --device 00000000-0000-0000-0000-000000000000 --tags preload
./e2e/scripts/run_local_e2e kotlin-android --device emulator-5556 launch-smoke
./e2e/scripts/run_local_e2e react-native-ios --device 00000000-0000-0000-0000-000000000000
./e2e/scripts/run_local_e2e react-native-android --device emulator-5556 --tags launch
```

### Tags

Every test declares tags from this taxonomy.

| Group | Tags | Rule |
|---|---|---|
| Coverage | `launch`, `cart`, `checkout-presentation`, `checkout-lifecycle`, `checkout-completion`, `buyer-identity`, `account`, `preload`, `events`, `failures`, `settings` | Exactly one per test |
| Cost tier | `smoke`, `full` | Exactly one per test |
| Stand-in | `stand-in` | On every test that opens the [stand-in checkout](#the-stand-in-checkout) |
| Swift and Kotlin only | `swift-kotlin-only` | On a shared test that the React Native rows exclude in `config/matrix.yml`, because a React Native test covers its behaviour. `COVERAGE.md` shows each cell that the React Native test leaves open |
| Quarantine | `flaky`, `wip` | Excluded by default, in `config.yaml` |

A coverage tag names the primary behavior whose regression the test detects,
not every application surface the flow happens to traverse. `checkout-presentation`
opens real checkout from the cart. `checkout-lifecycle` opens the stand-in checkout to
check how the kit opens and closes it: each way to close it, opening it again, opening
it while it is open, and the dismissal callback the app receives.

Every command calls `scripts/run_local_e2e`, which selects the device, builds
and installs the target, and then calls `scripts/run_maestro`. React Native Android
starts Metro if needed. React Native iOS uses a Release SwiftPM build with bundled
JavaScript and does not start Metro. All four need the standard storefront `.env` setup,
but the flows seed their own carts through the control link, so no manual cart
setup is required.

React Native E2E runs should use the released native SDK artifacts declared by
the React Native sample configuration, not local in-repo native SDK overrides.

### The control link

The samples share one command channel: a deep link on the app's own scheme.

```
<app_id>://e2e/<command>?<parameters>
```

The scheme equals the app id on all four targets, so `scripts/run_maestro` derives
`E2E_CONTROL_LINK` rather than taking it as an argument. Commands are `reset`,
`cart`, `signIn`, `standIn`, `preloadStandIn`, `clearPreload`, `preloading` and
`close`. Each sample parses the link in its own E2E folder and runs the command
through one `E2EController`, so sample code that merchants read holds
a single hook.

`standIn?scenario=<steps>&port=<port>` presents checkout at the
[stand-in checkout](#the-stand-in-checkout),
`https://localhost:<port>/checkout?scenario=<steps>`. Both parameters are optional:
`scenario` defaults to `ready` and `port` to 8456. The Swift, Kotlin and React Native
samples support it. Two more optional parameters add to the URL: `cart=<token>` stands
for the cart the checkout belongs to, so a different token is a different checkout URL,
as a changed cart is; `preloadStatus=<400-599>` makes the stand-in answer a preload
request for that URL with that HTTP status.

The Swift and Kotlin samples accept two more parameters for simulating failures.

- `status=<400-599>` adds `&status=<status>` to the URL, and the stand-in answers the
  checkout page request with that HTTP status.
- `badUrl` presents a URL that the kit must refuse: `insecure` uses `http:`, `malformed`
  has no host, and `empty` is an empty string. The Swift kit takes a `URL`, which cannot
  be empty, so only the Kotlin sample accepts `empty`.

The Swift, Kotlin and React Native samples also take these preload commands:

| Command | What the app does |
|---|---|
| `preloadStandIn?<standIn parameters>` | Passes the URL that `standIn` presents for the same parameters to the kit's preload, and shows the preload markers |
| `clearPreload` | Calls the kit's `clearPreload` |
| `preloading?enabled=<true\|false>` | Turns its own preloading setting on or off, as its settings screen does |

Use `flows/app/send-control-link.yaml` to send these commands.

`close` closes the presented checkout from app code. The Kotlin sample calls `dismiss()` on the
`CheckoutHandle` that the kit returned when it presented checkout. The React Native sample calls
`dismiss()` from `useShopifyCheckout`. The Swift sample does not support it, because the Swift kit
has no API to close checkout: a Swift app dismisses its own presentation.

In the Swift and Kotlin samples, `standIn` also takes Checkout Kit settings, which the
sample applies to the kit before it presents checkout. `preloadStandIn` does not take
them. A setting that the link leaves out keeps the app's own value, and a link with no
settings leaves the kit's configuration alone, because a change clears its preload:

| Parameter | Kit setting |
|---|---|
| `appearance` | `light`, `dark` or `automatic` for the app appearance with that colour scheme, or `storefront` |
| `title` | The sheet title |
| `allowedOrigins` | Comma separated origins that may send checkout messages |

The link goes to an app that already runs. A stopped app would need a second entry
point on every platform, because iOS delivers a cold-start URL through the scene
connection options and Android through the launch intent.

### The stand-in checkout

To test the kit rather than checkout, a test can present a checkout page that we
control. `stand-in/checkout.html` speaks the Embedded Checkout Protocol to the native
SDKs the way checkout does: it posts JSON-RPC strings to the
`EmbeddedCheckoutProtocolConsumer` object that the SDK injects, and reads the SDK's
answers from `window.EmbeddedCheckoutProtocol.postMessage`. It uses the synthetic
checkout data of the Web suite's `synthetic-checkout.html`.

On load the page sends `ec.ready` and shows `stand-in-ready-answered` once the kit
answers it with a success status. Then it runs the steps that `scenario` names, in
order:

| Step | What the page does |
|---|---|
| `ready` | Nothing after the handshake |
| `start` | Sends `ec.start` |
| `change` | Sends `ec.line_items.change` with a quantity of 2 and a total of 4000 |
| `totals` | Sends `ec.totals.change` with the total 500 lower |
| `fulfillment` | Sends `ec.fulfillment.change` with the selected destination `destination_1` |
| `messages` | Sends `ec.messages.change` with a warning whose code is `inventory_updated` |
| `complete` | Sends `ec.complete` with the order `order_test_1` |
| `error` | Sends an unrecoverable `ec.error` |
| `openLink` | Sends `ec.window.open_request` and shows the kit's answer |
| `goOffline` | Asks the server to refuse connections for 2 seconds, then reloads, so the load fails as it does with no network |
| `endWebContent` | Asks the server to end the process that renders the page |
| `otherOrigin` | Loads the page again from the other loopback host, `127.0.0.1` or `localhost`, which runs the steps after this one |

The kit trusts the origin of the checkout URL it loaded, so `otherOrigin` is how a test
sends messages from an origin that only the allowed origins can trust. When the kit does not
answer `ec.ready` within 5 seconds, the page shows `stand-in-ready-unanswered`, and a later
answer replaces it.

Below its log, the page lists what the kit sent with it: the checkout URL's
`ec_color_scheme`, `ck_branding`, `ec_version` and `ec_delegate` parameters, the kit version
and platform from the user agent, the colour scheme that the web view reports, and the page's
host. The [shared app contract](#shared-app-contract) names these markers.

`start` sends the checkout `checkout_test_1`. Each change step keeps what the steps
before it changed, so `start,change,totals` ends with a total of 3500.

The server answers a preload request (one with the `Shopify-Purpose: prefetch` header that
both SDKs send) for a URL with `preloadStatus` with that status instead of the page, so a
preload fails while the same checkout opens normally. The server also writes on the page which
request loaded it: `stand-in-loaded-by-preload` for a preload request, and
`stand-in-loaded-by-present` for any other. So a test can tell a page that the kit kept from its
preload apart from a page that the kit loaded again when checkout opened.

Every step also has a button on the page, labelled `stand-in-<step>`, so a test can
tap it at any point. A test opens the page with `flows/stand-in/present.yaml`, which
takes `E2E_STAND_IN_SCENARIO` and, for a cart or for settings, `E2E_STAND_IN_PARAMS`, such as
`&appearance=dark`. The test carries the `stand-in` tag:

```yaml
tags:
  - events
  - smoke
  - stand-in
---
- runFlow: ../../flows/app/launch.yaml
- runFlow:
    file: ../../flows/stand-in/present.yaml
    env:
      E2E_STAND_IN_SCENARIO: start,complete
```

The iOS kit handles each message in a task of its own, so messages that the page posts
back to back can reach the app in another order. A test that checks what several messages
did opens the page with the `ready` scenario and sends each step with
`flows/stand-in/send.yaml`, which taps the step's button (`E2E_STAND_IN_STEP`) and waits
until the page has sent its message (`E2E_STAND_IN_METHOD`).

On Android, Maestro reads the page through the accessibility nodes that the WebView makes
from it. The WebView of the Bitrise emulator (version 124) keeps each node that it gave
out, and some changes do not reach that node. When Maestro reads the page while it loads,
the view hierarchy can keep the page with no elements, or a marker with no text, while the
screen shows them. So on Android the page replaces its marker elements with copies every
half second, and the next read gets them as they are now. Do not set
`androidWebViewHierarchy: devtools` on a stand-in test: on the Bitrise emulator, Maestro
cannot read the page through Chrome DevTools, and each read of the view hierarchy then
takes 10 seconds more.

Assert what the kit did with a message through the sample app's markers. The page's
own markers, listed under [Shared app contract](#shared-app-contract), report only what
the page received from the kit, such as its answer to the handshake.

To add a scenario, add a step to `scenarios` in `stand-in/checkout.html` and a row to
the table above. The page builds the step's button from the same entry. Step names
keep to letters, digits, `-` and `_`, because the control link accepts only those.

The native matrix excludes `stand-in`, so Bitrise and default local runs skip the
page. When a stand-in file is selected explicitly, `scripts/run_local_e2e`
starts the server. Both SDKs load only HTTPS checkout
URLs, so `scripts/stand_in_checkout` makes a certificate authority and a localhost
certificate for the run, and starts `stand-in/server.mjs` with Node:

- An iOS simulator trusts the authority through `xcrun simctl keychain add-root-cert`.
- An Android emulator takes it into its user certificate store, which needs
  `adb root`, so use an emulator image without Google Play. The Kotlin sample's debug
  build and the React Native sample trust user certificates. `adb reverse` forwards
  the port.

The script also gives the server the platform and the device, for `endWebContent`. On an
iOS simulator the server ends the WebKit web content processes of that simulator. On an
Android emulator it ends the WebView renderer process through `adb shell`, which runs as
root after the certificate step.

Set `E2E_STAND_IN_PORT` to run two targets at once, because every iOS simulator
shares the host's loopback interface. BrowserStack's real devices cannot reach the
page, so its runs exclude the `stand-in` tag. To try the page by hand, run
`e2e/scripts/stand_in_checkout ios <udid>` or
`e2e/scripts/stand_in_checkout android <serial>`, and open `<app_id>://e2e/standIn`
on the device.

## Matrix

CI runs are described by `config/matrix.yml`. `BitriseE2ERunPlan` applies its
changed-file filters and validates tags using the shared matrix loader. The
`e2e` pipeline runs one `e2e-maestro-*` workflow per selected application.

Current applications:

- React Native iOS sample app
- React Native Android sample app
- Kotlin Android sample app
- Swift iOS sample app

The `latest` OS tag is used by the optional `e2e-browserstack` real-device pipeline. Direct runs
use the simulator on the pinned Xcode stack and Android API 35; they do not resolve
BrowserStack's latest device. The planner rejects additional OS tags so new OS
coverage cannot be silently omitted.

Every run executes the whole `tests/` folder. The top-level `tags:` block sets the
default include and exclude lists, and an application may override either one to
adopt a test before the others carry it. Adding a test adds no rows here.

The run plan derives `E2E_CONTROL_LINK` as `<app_id>://e2e`, because the deep link
scheme equals the app id on all four targets. Each run also supplies `E2E_APP_ID`
and `E2E_READY_MARKER`, and the local runners supply the same three names.

Validate the matrix:

```bash
ruby e2e/scripts/e2e_matrix_to_browserstack_run_plan validate
```

Inspect the optional BrowserStack real-device run plan:

```bash
ruby e2e/scripts/e2e_matrix_to_browserstack_run_plan expand
```

Expand a single BrowserStack run plan row by index:

```bash
ruby e2e/scripts/e2e_matrix_to_browserstack_run_plan expand --index 0
```

Count BrowserStack run plan rows:

```bash
ruby e2e/scripts/e2e_matrix_to_browserstack_run_plan count
```

## Files

- `config.yaml` configures Maestro for shared platform behavior and excludes
  the `flaky`, `wip` and `stand-in` tags.
- `flows/` contains reusable Maestro subflows for app setup and checkout steps.
- `tests/shared/` holds the tests every target runs through the CI matrix.
- `tests/<platform>/` holds platform-local tests. The matrix may ignore their tags.
- `tests/shared/launch-smoke.yaml` is the shared launch smoke test.
- `tests/shared/checkout-present-and-close.yaml` seeds a cart through the control
  link, presents checkout, closes it, and asserts dismissal.
- `tests/shared/checkout-hardcoded-buyer-identity.yaml` orders from a cart that
  already carries the contact and the delivery address.
- `tests/shared/checkout-guest.yaml` orders from an empty identity, so checkout
  asks for the contact and the delivery address as well as the payment.
- `tests/shared/events-*.yaml` have the stand-in checkout send its messages and check the
  sample's `checkout-event-` markers for each event the app received.
- `tests/react-native/events-reopen-complete-and-fail.yaml` opens the stand-in checkout three
  times and checks that each completion and the failure reached the React Native sample once.
  `tests/shared/events-reopen-complete.yaml` and `events-reopen-error.yaml` check the same
  behaviour on Swift and Kotlin, and carry `swift-kotlin-only` so that React Native skips them.
  It also checks the checkout error on React Native, so `tests/shared/events-error.yaml` carries
  `swift-kotlin-only` too. That test then opens checkout again, which no React Native test
  checks yet.
- `tests/shared/native-preload-ready.yaml` checks that reopening checkout reuses a ready
  preload. `native-preload-completion.yaml` checks that dismissal after completion clears it.
- `tests/shared/stand-in-close-with-gesture.yaml`,
  `stand-in-reopen.yaml` and `stand-in-open-while-open.yaml` open and close the stand-in
  checkout in each way, and count the dismissal callbacks the app receives.
  `tests/kotlin/stand-in-close-from-app-code.yaml` closes it through the kit's handle, and
  `tests/react-native/stand-in-close-from-app-code.yaml` closes it with the React Native kit's
  `dismiss()` and then opens it again.
- `tests/shared/failures-*.yaml` make checkout fail on purpose, check the sample's
  `checkout-event-fail` marker, and then check that checkout opens normally.
- `tests/swift/settings-colour-scheme.yaml` and `tests/kotlin/settings-allowed-origins.yaml`
  set Checkout Kit settings through the `standIn` command and check what reached the stand-in
  checkout. Kit unit tests check the other settings, as `COVERAGE.md` names them.
- `stand-in/` holds the stand-in checkout page and its HTTPS server, and
  `scripts/stand_in_checkout` serves them to one simulator or emulator.
- `scripts/run_local_e2e` builds and installs any of the four local targets.
- `scripts/run_maestro` is their single Maestro invocation. It holds the
  environment contract and target-specific test-file selection in one place.
- `scripts/bitrise_ci_helpers` holds shared functions used by CI builds, including
  EJSON setup and `e2e_configure_storefront`.
- `config/matrix.yml` and `lib/bitrise_e2e_run_plan.rb` select direct CI workflows.
- `scripts/run_bitrise_maestro` installs a packaged app and invokes the shared
  runner with `--skip-build`, without rebuilding or starting Metro.

Maestro resolves the `flows:` glob in `config.yaml` relative to the path on the
command line. BrowserStack passes the workspace root because `scripts/zip_e2e_tests`
puts `config.yaml`, `tests/` and `flows/` side by side there. Local runs instead
pass the shared and target-specific test files selected by `scripts/run_maestro`.

## Shared app contract

Shared flows rely on stable cross-app identifiers. Every target app must expose
these markers:

| Marker | Appears when |
|---|---|
| `checkout-kit-sample-ready` | the app finished launching |
| `cart-checkout-ready` | the cart holds at least one line |
| `checkout-event-<event>:<key>:<count>` | the kit passed `<event>` with the key `<key>` to the app `<count>` times, for the checkouts the control link presented, on every screen ([the events](#checkout-event-markers)) |
| `checkout-dismissed-<count>` | the kit sent its dismissal callback `<count>` times for the checkouts the control link presented, starting at `checkout-dismissed-0`; on every screen |
| `checkout-present-calls-<count>` | the control link called the kit's `present` `<count>` times, starting at `checkout-present-calls-0`; on every screen |

The Swift, Kotlin and React Native samples show these preload markers. The ones a control
link preload drives sit on the window, so they show on every screen once `preloadStandIn` has
run. The React Native sample also shows the others on every screen, once it handled a control
link:

| Marker | Appears when |
|---|---|
| `preload-state-ready`, `preload-state-not-ready` | the cart's preload of its real checkout is or is not ready |
| `preload-when-held-<state>-now-<state>` | a presented real checkout's preload state when the kit held it, and now |
| `preload-cache-hit-<count>` | the kit presented a ready preload from its cache this many times |
| `preload-requested-<count>` | the app handled this many `preloadStandIn` links |
| `preload-status-<state>` | the control link preload's state: `none` (the kit returned no preload), `loading`, `ready`, `idle`, `idle-<reason>` such as `idle-expired`, or `failed-<reason>` such as `failed-http-404` |

The React Native API reports neither cache hits nor a held state, so the React Native sample
reads the native SDK's diagnostics through a native module in its E2E folder: from the SDK's
logger on iOS, and from the app's own Logcat on Android. The module starts before the first
control link command runs, because installing the iOS logger reconfigures the kit, and that
clears any preload. Its preload returns a subscription for every call, and reports only `idle`
with no reason when the kit starts no preload, so the sample shows `preload-status-none` for
that report.

The stand-in checkout shows these markers as text on its page:

| Marker | Appears when |
|---|---|
| `stand-in-ready-answered` | the kit answered `ec.ready` with a success status |
| `stand-in-ready-failed` | the kit answered `ec.ready` with an error |
| `stand-in-ready-unanswered` | the kit did not answer `ec.ready` within 5 seconds |
| `stand-in-loaded-by-preload` | the kit's preload request (`Shopify-Purpose: prefetch`) loaded the page |
| `stand-in-loaded-by-present` | a request without that header loaded the page, as the kit does when checkout opens without a preload |
| `stand-in-no-kit` | the page found no SDK message handler |
| `stand-in-sent-<method>` | the page sent the notification `<method>`, such as `stand-in-sent-ec.start` |
| `stand-in-open-link-<status>` | the kit answered `ec.window.open_request` with this `ucp.status` |
| `stand-in-unknown-scenario-<step>` | `scenario` named a step the page does not have |
| `stand-in-end-web-content-<status>` | the server refused `endWebContent` with this HTTP status, such as 501 when it does not know the device |
| `stand-in-host-<host>` | the page loaded from this host, such as `stand-in-host-127.0.0.1` |
| `stand-in-color-scheme-<value>` | the checkout URL has this `ec_color_scheme`, or `none` |
| `stand-in-branding-<value>` | the checkout URL has this `ck_branding`, or `none` |
| `stand-in-ec-version-<value>` | the checkout URL has this `ec_version`, or `none` |
| `stand-in-ec-delegate-<value>` | the checkout URL has this `ec_delegate`, or `none` |
| `stand-in-kit-version-<value>` | the user agent names this Checkout Kit version, or `none` |
| `stand-in-kit-platform-<value>` | the user agent names this Checkout Kit platform, such as `iOS` or `Android`, or `none` |
| `stand-in-prefers-color-scheme-<value>` | the web view reports this colour scheme, `light` or `dark` |

`cart-checkout-ready` is the assertion for the whole control link path. It appears
only after the app parsed the link, resolved a variant, created a cart, added the
line, and navigated to the cart.

The checkout close button uses `checkout_close_button` in the Android SDK source
and `shopify_checkout_kit_close_button` in Swift and older published Android SDKs.
The shared close and dismissal flows match both identifiers because the Kotlin
sample builds from source while React Native consumes the published native SDKs.

`flows/app/bootstrap-cart-from-link.yaml` takes `E2E_CART_PARAMS`, the query string
for the `cart` command. A test that does not care about buyer identity omits
`buyerIdentityMode` and keeps the app's configured mode.

Future shared flows should add identifiers here before they are used across
React Native, Swift, and Android sample apps.

### Checkout event markers

The Swift, Kotlin and React Native samples show a marker for each event the kit passed to
the app for the checkout that the control link's `standIn` command presented. Each is an
element whose id is `checkout-event-<event>:<key>:<count>`: the event, one key field from it,
and how many times the app received that event with that key.

| Event | Key | Example |
|---|---|---|
| `start` | the checkout id | `checkout-event-start:checkout_test_1:1` |
| `complete` | the order id | `checkout-event-complete:order_test_1:1` |
| `fail` | the error code | `checkout-event-fail:invalid_cart:1` |
| `update` | none; counts every update callback | `checkout-event-update:4` |
| `line-items` | the total quantity of the line items | `checkout-event-line-items:2:1` |
| `totals` | the amount of the `total` total | `checkout-event-totals:3500:1` |
| `delivery` | the selected destination ids | `checkout-event-delivery:destination_1:1` |
| `messages` | the message codes | `checkout-event-messages:inventory_updated:1` |

The kit passes the line items, totals, delivery and messages changes to the app as one
update callback. The samples count each callback as `update`, and also name it by the part
of checkout that changed since the last checkout the app received.

## Scope

These flows catch regressions in the sample app integration surface on all four
targets: cart bootstrap, buyer identity configuration, checkout presentation,
checkout completion, and return to the sample app. They are not a replacement for
checkout-web browser-based coverage.
