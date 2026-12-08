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
invocation. `flaky` and `wip` are excluded from automatic and tag-selected runs
by default.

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
| Coverage | `launch`, `cart`, `checkout-presentation`, `checkout-completion`, `buyer-identity`, `account`, `preload`, `handshake` | Exactly one per test |
| Cost tier | `smoke`, `full` | Exactly one per test |
| Stand-in | `stand-in` | On every test that opens the [stand-in checkout](#the-stand-in-checkout) |
| Quarantine | `flaky`, `wip` | Excluded by default, in `config.yaml` |

A coverage tag names the primary behavior whose regression the test detects,
not every application surface the flow happens to traverse.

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
`cart`, `signIn` and `standIn`. Each sample parses the link in its own E2E folder and
runs the command through one `E2EController`, so sample code that merchants read holds
a single hook.

`standIn?scenario=<steps>&port=<port>` presents checkout at the
[stand-in checkout](#the-stand-in-checkout),
`https://localhost:<port>/checkout?scenario=<steps>`. Both parameters are optional:
`scenario` defaults to `ready` and `port` to 8456. The Swift and Kotlin samples support
it so far.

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
| `change` | Sends `ec.line_items.change` with a quantity of 2 |
| `complete` | Sends `ec.complete` with an order |
| `error` | Sends an unrecoverable `ec.error` |
| `openLink` | Sends `ec.window.open_request` and shows the kit's answer |

Every step also has a button on the page, labelled `stand-in-<step>`, so a test can
tap it at any point. A test opens the page with `flows/stand-in/present.yaml`, which
takes `E2E_STAND_IN_SCENARIO`, and carries the `stand-in` tag:

```yaml
tags:
  - handshake
  - smoke
  - stand-in
---
- runFlow: ../../flows/app/launch.yaml
- runFlow:
    file: ../../flows/stand-in/present.yaml
    env:
      E2E_STAND_IN_SCENARIO: start,complete
```

Assert what the kit did with a message through the sample app's markers. The page's
own markers, listed under [Shared app contract](#shared-app-contract), report only what
the page received from the kit, such as its answer to the handshake.

To add a scenario, add a step to `scenarios` in `stand-in/checkout.html` and a row to
the table above. The page builds the step's button from the same entry. Step names
keep to letters, digits, `-` and `_`, because the control link accepts only those.

`scripts/run_local_e2e`, and with it every Bitrise E2E workflow, serves the page
when a selected test carries the `stand-in` tag. Both SDKs load only HTTPS checkout
URLs, so `scripts/stand_in_checkout` makes a certificate authority and a localhost
certificate for the run, and starts `stand-in/server.mjs` with Node:

- An iOS simulator trusts the authority through `xcrun simctl keychain add-root-cert`.
- An Android emulator takes it into its user certificate store, which needs
  `adb root`, so use an emulator image without Google Play. The Kotlin sample's debug
  build trusts user certificates. `adb reverse` forwards the port.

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

- `config.yaml` configures Maestro for shared platform behavior and quarantines
  the `flaky` and `wip` tags.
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
- `tests/shared/stand-in-handshake.yaml` presents the stand-in checkout, checks that the
  kit answered its ready handshake, closes it, and asserts dismissal.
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

The stand-in checkout shows these markers as text on its page:

| Marker | Appears when |
|---|---|
| `stand-in-ready-answered` | the kit answered `ec.ready` with a success status |
| `stand-in-ready-failed` | the kit answered `ec.ready` with an error |
| `stand-in-no-kit` | the page found no SDK message handler |
| `stand-in-sent-<method>` | the page sent the notification `<method>`, such as `stand-in-sent-ec.start` |
| `stand-in-open-link-<status>` | the kit answered `ec.window.open_request` with this `ucp.status` |
| `stand-in-unknown-scenario-<step>` | `scenario` named a step the page does not have |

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

## Scope

These flows catch regressions in the sample app integration surface on all four
targets: cart bootstrap, buyer identity configuration, checkout presentation,
checkout completion, and return to the sample app. They are not a replacement for
checkout-web browser-based coverage.
