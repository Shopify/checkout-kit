# Contributing

We welcome code contributions, feature requests, and reporting of issues. Please
see [guidelines and instructions](../../.github/CONTRIBUTING.md).

---

This platform is a pnpm workspace. Its root package,
`@shopify/checkout-kit-react-native`, is the published SDK; `pnpm module ...`
is a convenience filter for that same package, not a separate module directory.
The workspace also contains private component and core packages, the `sample`
application, the native integration app, and the shared TypeScript protocol
package. Membership is declared in `pnpm-workspace.yaml`.

See [Platform and component architecture](../../.github/ARCHITECTURE.md#react-native)
for ownership rules and the component-addition checklist.

## Getting started

The development workspace and sample use React Native 0.89.0 with React 19.3.1.
Use Node 22.13+ (or a supported newer LTS release), Xcode 26+, and JDK 17.
The Android sample uses Gradle 9.9.4, Android SDK/Build Tools 37, and targets API 37.
TypeScript stays on 5.9 while the declaration bundler uses API Extractor's 5.9 compiler.

The following commands run from `platforms/react-native`. The iOS sample and
native iOS unit tests use SwiftPM and XcodeGen; install the tools pinned in
`platforms/swift/Mintfile` before generating them.

1. Install the NPM dependencies

   ```sh
   pnpm install
   ```

2. Generate the iOS project and dependencies. Android dependencies are installed by Gradle.

   ```sh
   pnpm sample spm
   ```

3. Build the Native Module

   ```sh
   pnpm module build
   ```

4. Start the Metro server

   ```sh
   pnpm sample start
   ```

5. Run the sample application (in a new terminal / tab)

   ```sh
   pnpm sample ios
   # or
   pnpm sample android
   ```

## Swift Package Manager consumer tests

The npm package includes an iOS Swift package for React Native's experimental
SwiftPM autolinker. Test the packed package in a minimal consumer app:

```sh
pnpm module test:swiftpm
pnpm module test:swiftpm --configuration Debug
```

The default runs Debug and Release simulator tests. It generates the Xcode
project, Codegen output, and JavaScript bundle under `build/swiftpm-consumer`.
The consumer exercises native configuration, accelerated-button events, and
configuration updates after mount using synthetic storefront configuration.
Its Podfile lets the React Native CLI discover the generated iOS project.
It resolves the published Swift SDK pinned by `checkoutKit.nativeSdkVersions`.
Update `test/swiftpm-consumer/Package.resolved` when changing that iOS pin.

## Swift Package Manager sample

The iOS sample uses React Native's experimental SwiftPM integration and a project
generated with XcodeGen. Install the npm dependencies and the Mint tools in
`platforms/swift/Mintfile`, then run:

```sh
pnpm module build
pnpm sample build:ios
./scripts/open --ios
../../e2e/scripts/run_local_e2e react-native-ios
```

Use `pnpm sample spm` from this directory to regenerate without a build. The build command defaults to Debug and
Release; it accepts `--configuration Debug|Release` and `--destination`. The
generated project is `sample/ios/CheckoutKitReactNativeDemo.xcodeproj`. Keep
its XcodeGen spec, rather than generated project files, in source control.

The checkout tests run the matrix-selected Maestro flows in Release with bundled
JavaScript and do not need Metro. The picker, tags, and `--device` still work.
CI builds Debug and Release and runs one SwiftPM checkout suite. Device archives,
simulator install artifacts, and TestFlight builds also use SwiftPM.

The sample's empty Podfile lets React Native CLI 21 discover its generated iOS
project. It declares no Pods, and automatic Pod installation is disabled.
`pnpm sample test:ios` also uses SwiftPM with XcodeGen, while the published
library still retains its podspec.

Five native sample dependencies currently require committed SwiftPM patches.
Gesture Handler, Screens, and secure random values use upstream manifests. These
dependencies and patches belong to the sample and are excluded from the
published SDK. PKCE uses `@noble/hashes` with `react-native-get-random-values`
for secure randomness.

Screens 5 is pinned to a beta release in the sample for its upstream SwiftPM
support. The published library does not depend on that sample version.

The sample and native iOS unit tests resolve the published Swift SDK. Update
`sample/ios/Package.resolved` and `test/rct-integration-app/Package.resolved`
alongside the consumer resolution when changing the iOS SDK pin. After changing
dependencies, regenerate the SwiftPM project with `pnpm sample spm` before
building it in Xcode.

## Local SDK development (`--local`)

The RN module wraps the Shopify Swift and Android SDKs, which live in this same monorepo at `platforms/swift/` and `platforms/android/`. Both the sample app and the native iOS unit-test harness build against the **published** artifacts through SwiftPM / Maven Central, matching CI.

**Most work does not need `--local`.** Before reaching for it, check whether the native API you need already exists in the published version pinned at `checkoutKit.nativeSdkVersions` in `package.json`. If it does, build normally. Editing `platforms/swift/` or `platforms/android/` does not on its own require the flag.

`--local` is for one case: you changed the Swift or Kotlin **public API** and want to integrate the RN side against it before that native version ships.

```sh
pnpm sample android --local        # publishes lib to ~/.m2/ then builds the sample against it
pnpm sample test:ios --local       # native integration tests against the local Swift SDK
./scripts/test_android --local   # RN module Android tests against the local Android SDK
```

The SwiftPM sample currently requires the published SDK and rejects `--local`.
Use the native unit-test harness to validate an unreleased Swift API.

CI resolves published artifacts only. A React Native integration using an unreleased API becomes mergeable once the native SDK is published to every supported channel and `nativeSdkVersions` is bumped to it. Swift SDK `4.2.0` is the last release on CocoaPods Trunk, and the library still ships its podspec. Before you move `nativeSdkVersions.ios` past `4.2.0`, decide the library's CocoaPods compatibility policy. `scripts/check-swiftpm-pin.mjs` fails until then.

### How it works

- **Android**: every `--local` invocation runs `scripts/publish_android_snapshot`, which publishes the current local `com.shopify:embedded-checkout-protocol` and `com.shopify:checkout-kit` versions to `~/.m2/` via the Android Gradle build. The sample's `build.gradle` uses exclusive Maven Local resolution for those modules, so validation fails rather than falling back to a published artifact if the local publish is missing.
- **iOS native tests**: with `--local`, `sample/scripts/test_ios` adds a local SwiftPM package reference (`build/local-packages/checkout-kit` → repo root) to the generated `RCTIntegrationApp.xcodeproj`, overriding the remote `checkout-kit` pin without modifying tracked files.

Internally `--local` exports `USE_LOCAL_SDK=1` before invoking the underlying tool. Pass the flag rather than exporting the variable in your shell profile — an ambient `USE_LOCAL_SDK=1` silently applies to every later build.

### CI

CI uses the published path and never sets the flag. Two guards keep it that way:

- `sample/scripts/test_ios` verifies `test/rct-integration-app/Package.resolved` matches `checkoutKit.nativeSdkVersions.ios` and passes `-onlyUsePackageVersionsFromResolvedFile` when `--local` is not set.
- `scripts/check_no_local_sdk_default` fails the Android jobs if `USE_LOCAL_SDK=1` is hardcoded into a script, development configuration, or a workflow, or if `mavenLocal()` is added outside the `useLocalSdk` branch. The sample Gradle build also aborts when the variable is set while `CI` is set.

Local mode has to stay an explicit command-line choice. Hardcoding it makes local runs disagree with CI, and because Maven Local keeps the same version across republishes, it can quietly resolve a stale artifact from `~/.m2`.

### Gotchas

- **iOS native tests**: `pnpm sample test:ios` regenerates `RCTIntegrationApp.xcodeproj` from `project.yml` and runs `setup-apple-spm add` on each run; pass `--local` to override `checkout-kit` with the local repo root.
- **Android (CLI)**: covered automatically by the publish script — every `--local` run re-publishes the local Android and Kotlin protocol artifacts before building.
- **Android (Android Studio)**: when running the sample via Android Studio's Run button after editing `platforms/android/**` or `protocols/universal-commerce-protocol/embedded-checkout-protocol/languages/kotlin/**`, run `platforms/react-native/scripts/publish_android_snapshot` once manually (with `USE_LOCAL_SDK=1`) or run `pnpm sample android --local` from a terminal to refresh `~/.m2/`.
- The flag affects **only the RN build**. The standalone Swift and Android SDK builds (`(cd ../android && ./gradlew build)`, `swift build`, etc.) are unaffected.

## Optional: Speed up builds with sccache

For faster native compilation (especially on incremental builds), you can install [sccache](https://github.com/mozilla/sccache), a shared compilation cache:

```sh
# macOS (using Homebrew)
brew install sccache

# Ubuntu/Debian
cargo install sccache

# Other systems: see https://github.com/mozilla/sccache#installation
```

The Android build scripts detect and use sccache if available. React Native's CMake files look for a command named `ccache`, so the sample Android scripts put an sccache-backed compatibility command first on `PATH`. If you encounter any build issues, you can temporarily disable it:

```sh
# Disable sccache for a single build
SCCACHE=false pnpm sample android
```

## Package boundaries

The platform publishes one `@shopify/checkout-kit-react-native` package. Its
checkout, accelerated checkout and native binding packages are private workspace
packages with placeholder version `0.0.0`; they are bundled, not independently
released. They share the platform TypeScript configuration, Vite build, Jest
suite, and dependency rules.

```text
platforms/react-native/
├── src/                           # Public exports
├── components/
│   ├── shopify-checkout/           # Checkout API and React context
│   └── shopify-accelerated-checkouts/ # AcceleratedCheckoutButtons
├── internal/core/      # Shared configuration, contracts and native bindings
├── ios/                           # Production Swift/Objective-C bindings
├── android/                       # Production Android bindings
├── sample/                        # Existing consumer application
└── test/                          # Native integration and package consumers
```

Components import declared package exports. The TypeScript `internal/core`
package must not depend on components or the public facade; dependency-cruiser
checks that direction and rejects runtime cycles. Keep component-specific
behavior in its component package; extract shared internals only when needed.

`pnpm build` uses Vite to bundle private component/core sources into ESM and
CommonJS output in `lib/`, along with rolled-up declarations. It then verifies
the built API, packed-package consumption, Metro bundling, and native codegen
inputs. Raw native specs are also shipped for consumer-side codegen. No private
component or core package needs to be published or installed by SDK consumers.
The local sample's Metro configuration uses workspace sources.

## Making changes to the Native Module

If your intentions are to modify the TS code in `src/`, `components/` or `internal/`, note that you will not need to rebuild to
observe your changes in the sample app. This is because the sample app is
importing the TS files directly from the module directory (through symlinking).

However, if you're running the iOS/Android tests against the module, you will
first need to run `pnpm module build` each time you change the TS code.

## Cleaning the workspaces

There are a handful of commands to clean the individual workspaces.

```sh
# Remove the SDK's lib/ build output
pnpm clean

# Removes the "sample/node_modules" directory
# Removes "ios/pods" directory
# Removes "ios/build" directory
pnpm sample clean

# Removes the "lib" directory for the Native Module
pnpm module clean
```

## Linting and formatting

Linting the codespaces will (1) compile the code with TypeScript and (2) run
eslint over the source code.

```sh
# Lint the Native Module TS code
pnpm module lint

# Lint the Sample App TS code
pnpm sample lint

# Apply JS/TS lint and formatting corrections
pnpm module format
pnpm sample format

# Format native Swift bindings
pnpm module format:swift
```

Lint commands are read-only. `(pnpm module format && pnpm sample format && pnpm module format:swift)` runs all three formatting commands
above; `(./scripts/lint_swift && pnpm module lint && pnpm sample lint)` checks JS/TS and Swift without applying corrections.

## Testing

There are 3 types of tests in this repo: Typescript, Swift and Java - each for
testing the Native Module.

```sh
# Run the SDK's JavaScript/TypeScript Jest suite
pnpm test

# Run swift tests for the Native Module
pnpm sample test:ios

# Run Java tests for the Native Module
pnpm sample test:android
```

## Running the sample app

To run the sample app in this repo with `pnpm`, first run the following commands
from `platforms/react-native`.

### Install NPM dependencies

```sh
pnpm install
```

### Generate the SwiftPM iOS project

```sh
pnpm sample spm
```

### Build the local module

```sh
pnpm module build
```

### Update sample configuration

From the repository root, copy `.env.example` to `.env`, fill in local values,
then run `scripts/setup_storefront_env` to create or sync the sample app dotenv
file. Keep these values untracked.

```
# Storefront Details
STOREFRONT_DOMAIN="YOUR_STORE.myshopify.com"
STOREFRONT_ACCESS_TOKEN="YOUR_PUBLIC_STOREFRONT_ACCESS_TOKEN"
API_VERSION="2026-04"
```

### Start the sample app

```sh
pnpm sample start
```
