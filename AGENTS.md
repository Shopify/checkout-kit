## Repository layout

```
platforms/
  swift/         # iOS Swift Package sources
  android/       # Android library and sample apps
  react-native/  # React Native wrapper
  web/           # Web component package and sample app
protocols/universal-commerce-protocol/embedded-checkout-protocol/        # cross-platform communication layer and protocol language artifacts based on UCP
protocols/universal-commerce-protocol/embedded-protocol/                 # host-to-embedded-page protocol based on UCP: its OpenRPC contract and TypeScript bindings
e2e/             # cross-platform end-to-end tests
.github/         # workflows, issue templates, CODEOWNERS
```

## Local workflow

Run the underlying tools directly. Commands below are relative to the repository
root unless a platform directory is stated. Install the platform's dependencies
first; see [.github/CONTRIBUTING.md](.github/CONTRIBUTING.md) and its platform
sections. Shopify employees have additional internal tooling.

- Android: `platforms/android/gradlew -p platforms/android test detekt lintRelease`.
- Swift: `(cd platforms/swift && ./Scripts/lint && ./Scripts/xcode_run test ShopifyCheckoutKit-Package)`.
- React Native: `pnpm --dir platforms/react-native test`, with native test commands
  in [its contributing guide](platforms/react-native/CONTRIBUTING.md).
- Web: `pnpm --dir platforms/web lint` and `pnpm --dir platforms/web test`.
- Embedded Checkout Protocol: `protocols/universal-commerce-protocol/embedded-checkout-protocol/scripts/test.sh <kotlin|swift|typescript>`.
- Embedded Protocol: `pnpm --dir protocols/universal-commerce-protocol/embedded-protocol test`.

Run all affected platforms for shared changes. Lint is read-only; use the
platform formatter only when intentionally applying corrections. API baseline
updates still require explicit authorization.

## Experiments

Experiment source and tests are allowed in the public repository; they must be
safe to disclose. Incubating work is confidential and must never land in the
public repository or its artifacts. Disabling a build flag does not make source
private and does not replace an incubation or promotion review.

For Web experiments, use a per-feature compile-time constant that defaults to
false in every ordinary build. Opt in only through an explicit preview/test configuration. Keep
experimental modules free of top-level effects. Check emitted JS, source maps,
declarations, manifests, and the npm tarball; a runtime flag alone is insufficient.
Do not add experiment-only members to approved public API contracts.

## Web public API contracts

Web SDK packages keep approved declarations and package exports in their `api/`
directories. These are approval-controlled contracts. Do not edit, regenerate,
or accept changes to these baselines without explicit user authorization to
update the contract, including when an API check fails. Fix the implementation
or report the proposed interface changes instead. A request to change an
implementation does not by itself authorize changing the contract.

Run `pnpm --dir platforms/web api:check` to build and compare the Web SDK. The checker writes
proposed declarations to `build/api/` and reports additions, removals, and
changes. Build, test, check, and formatting commands must never rewrite the
approved `api/` files. Keep them outside source compilation and formatter inputs.

## Swift Xcode builds

Use `platforms/swift/Scripts/xcode_run` and `build_samples` for Swift builds. When
running `xcodebuild` directly for Swift package, Swift sample, or React Native
iOS sample work, always include `-disableAutomaticPackageResolution` so Xcode
uses the committed `Package.resolved` files instead of silently updating package
pins. This prevents sample app dependencies such as Apollo iOS from being
written into the repo-root Swift package lockfile.

## React Native and the native SDKs

**Default: do not pass `--local`, and do not set `USE_LOCAL_SDK=1`.** React Native builds
resolve the published native SDKs through SwiftPM for the iOS sample and native iOS
unit tests, and Maven Central for Android. That is what CI does, and
it is what almost all React Native work needs.

### The question that decides it

Does the native API you need already exist in the published version pinned at
`checkoutKit.nativeSdkVersions` in
`platforms/react-native/package.json`?

- **Yes** — do not use `--local`. Editing files under `platforms/swift/` or
  `platforms/android/` does not on its own require it.
- **No** — you are adding that API in this PR. Only then is `--local` correct.

### The one workflow that needs it

`--local` covers a single case: you changed the Swift or Kotlin **public API**, and you want to
integrate the React Native side against it now, before that native SDK version ships.

1. Make the Swift or Kotlin public API change and submit it in a PR.
2. Use `--local` to build the React Native side against those in-repo sources.

Expect this state while you do it:

- CI stays red and the PR is not mergeable. CI resolves published artifacts only. It does not
  accept a Maven resolution or `Package.resolved` pin that cannot resolve from published artifacts.
- The PR becomes mergeable once the native release reaches every supported channel and
  `checkoutKit.nativeSdkVersions` is bumped to it.

This is a local development aid for early integration. It is not part of normal development.

### Review staged native and React Native work

The native SDK release and its React Native adoption are intentionally separate:

1. Land and publish the Swift and/or Android public API.
2. Once that version is available through the supported SwiftPM and Maven Central integrations, open a React Native PR that bumps `checkoutKit.nativeSdkVersions` and adopts the API.

The iOS sample and native iOS unit tests use SwiftPM exclusively. The published wrapper still
includes `RNShopifyCheckoutKit.podspec`, which pins the `ShopifyCheckoutKit` pods to
`checkoutKit.nativeSdkVersions.ios`. `4.2.0` is the last Swift SDK release on CocoaPods Trunk:
`ShopifyCheckoutKit.podspec` and the repository's CocoaPods tooling are removed. Before you move
`checkoutKit.nativeSdkVersions.ios` past `4.2.0`, decide the wrapper's CocoaPods compatibility
policy. `platforms/react-native/scripts/check-swiftpm-pin.mjs` fails while the package ships a
podspec and the iOS pin is past `4.2.0`.

When reviewing either PR, do not report the absence of the other step as a defect. In
particular, do not ask a native SDK PR to update the React Native pin or bridge in the
same PR. Do not report an early React Native integration that uses `--local` as broken
solely because its default CI build still resolves the previous published SDK; that is an
expected, temporary merge gate until the native release is published and the pin is
updated.

A version-pin mismatch is a defect only when the React Native change is intended to
merge against published artifacts and the required native release is already available,
but the PR does not update `checkoutKit.nativeSdkVersions`.

### Scope

`--local` concerns the native SDK sources:

- `platforms/swift/` — the iOS Swift SDK sources
- `platforms/android/` — the Android SDK / Maven artifact sources
- `protocols/universal-commerce-protocol/embedded-checkout-protocol/languages/kotlin/` — Kotlin protocol artifacts consumed by the Android SDK

It does **not** concern the React Native wrapper platform folders, which build from source
either way:

- `platforms/react-native/ios/`
- `platforms/react-native/android/`

### What it does

- iOS native tests: injects a local SwiftPM override pointing at the repo root (`checkout-kit`) into the generated `RCTIntegrationApp.xcodeproj` without modifying tracked files. The SwiftPM sample requires published SDKs and rejects local mode.
- Android: publishes the in-repo Android SDK and Kotlin protocol artifacts to Maven Local, then resolves `com.shopify:checkout-kit` and `com.shopify:embedded-checkout-protocol` from there.

```bash
(cd platforms/react-native && pnpm sample test:ios --local)
(cd platforms/react-native && pnpm sample android --local)
(cd platforms/react-native && ./scripts/test_android --local)
```

Re-run the relevant command whenever `platforms/swift/`, `platforms/android/`, or
`protocols/universal-commerce-protocol/embedded-checkout-protocol/languages/kotlin/` changes, so the build re-resolves those sources.

### Rules

- Keep `platforms/react-native/test/rct-integration-app/Package.resolved` pinned to
  `checkoutKit.nativeSdkVersions.ios` in `platforms/react-native/package.json`.
- Never hardcode `USE_LOCAL_SDK=1` into a script, development configuration, or a workflow. It has to stay an
  explicit choice made on the command line, or local runs stop matching CI and can resolve a
  stale artifact from `~/.m2`. `platforms/react-native/scripts/check_no_local_sdk_default` fails
  CI on it.
- The React Native Android sample uses exclusive Maven Local resolution for those two
  `com.shopify` modules when `USE_LOCAL_SDK=1`. Keep that filtering in the sample Gradle build;
  duplicating exclusive repository filters for the same modules elsewhere can break dependency
  resolution.

## Sensitive configuration

Treat storefront environment and generated sample app configuration values as
sensitive. Never print, commit, paste, or document real values from `.env`,
generated platform config, access tokens, merchant identifiers, shop IDs,
account IDs. Use synthetic placeholders for docs and
verification.
