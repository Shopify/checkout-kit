# CheckoutKitSwiftDemo Sample App

This sample demonstrates how to integrate Checkout Kit with the Shopify Storefront API using Apollo iOS.

## What it covers

- Product listing from the Storefront API
- Cart create, add, update, and fetch operations
- `cart.checkoutUrl` presentation with `ShopifyCheckoutKit`
- Configurable Shop Pay and Apple Pay accelerated checkout buttons
- Checkout lifecycle and completion through public Checkout Kit callbacks
- Buyer identity demo data and accelerated checkout email/phone overrides
- Customer Account API sign-in and customer access token cart identity
- Universal Links entitlements for checkout/offsite-payment returns

## Architecture

The app uses Apollo iOS for Storefront API communication. GraphQL operations are defined as `.graphql` files, and Apollo's code generation tool produces type-safe Swift code from them.

```text
CheckoutKitSwiftDemo/
|-- CheckoutKitSwiftDemo/
|   |-- Sources/
|   |   |-- Api/                         Source of truth - edit these files
|   |   |   |-- Queries/
|   |   |   |   |-- GetProducts.graphql    Product listing query
|   |   |   |   |-- CartQuery.graphql      Fetch cart by ID
|   |   |   |   |-- CartFragment.graphql   Reusable cart fields
|   |   |   |   |-- CartLineFragment.graphql
|   |   |   |   |-- CartDeliveryGroupFragment.graphql
|   |   |   |   `-- CartUserErrorFragment.graphql
|   |   |   |-- Mutations/
|   |   |   |   |-- CartCreate.graphql     Create a new cart
|   |   |   |   |-- CartLinesAdd.graphql   Add items to cart
|   |   |   |   `-- CartLinesUpdate.graphql
|   |   |   |-- Network.swift            Apollo client setup and auth interceptor
|   |   |   `-- StorefrontClient.swift   Cart input and buyer identity mapping
|   |   |-- Generated/                   Apollo-generated Swift types
|   |   |   |-- Storefront.graphql.swift  Namespace and schema metadata
|   |   |   |-- Fragments/                Swift fragment types
|   |   |   |-- Operations/
|   |   |   |   |-- Mutations/              CartCreateMutation, CartLinesAddMutation, etc.
|   |   |   |   `-- Queries/               GetProductsQuery, GetCartQuery
|   |   |   `-- Schema/                   Enums, input objects, objects, interfaces, unions
|   |   |-- App/                         App configuration, cart state, and checkout coordination
|   |   |   |-- AcceleratedCheckoutsConfiguredView.swift  Accelerated checkout settings environment
|   |   |   |-- AppConfiguration.swift    Values loaded from Storefront.xcconfig
|   |   |   |-- CartManager.swift         Cart create, add, update, and fetch operations
|   |   |   |-- CheckoutCoordinator.swift Checkout presentation
|   |   |   `-- CartResettingCheckoutDelegate.swift
|   |   `-- Scenes/                      SwiftUI screens
|-- Package.resolved                     Swift package dependency pins
|-- project.yml                          XcodeGen project, Info.plist, and entitlements spec
`-- Storefront.xcconfig                  Local store configuration, not checked in
```

Do not edit files in `Generated/` by hand. Update `.graphql` files and regenerate Apollo types instead.

### How it works

1. `Network.swift` creates an `ApolloClient` that points at the configured Storefront API endpoint and attaches the Storefront access token.
2. `StorefrontClient.swift` and `CartManager.swift` call Apollo using generated operation types such as `Storefront.CartCreateMutation` and `Storefront.GetCartQuery`.
3. `AcceleratedCheckoutsConfiguredView.swift` injects the storefront, Apple Pay, locale, contact-field, buyer contact, and shipping-country configuration used by accelerated checkout buttons.
4. `CheckoutCoordinator.swift` presents `cart.checkoutUrl` with `ShopifyCheckoutKit`. The Cart tab presents checkout with `ShopifyCheckout` (SwiftUI) or a directly constructed `CheckoutViewController` (UIKit), selected under **Settings → Features → Checkout presentation**; `CartCheckoutPresentation.swift` handles the lifecycle callbacks for both.
5. Apollo decodes responses into generated Swift types, so schema or operation changes surface as compile errors.

## Setup

From the repository root, copy `.env.example` to `.env`, fill in your
storefront values, then create or sync the sample configuration:

```bash
scripts/setup_storefront_env
(cd platforms/swift && ../../scripts/swift_mint bootstrap && ./Scripts/generate_xcode_projects --spec Samples/CheckoutKitSwiftDemo/project.yml)
```

Optional values enable Customer Account API and buyer identity demo flows:

```text
CUSTOMER_ACCOUNT_API_CLIENT_ID=your-client-id
CUSTOMER_ACCOUNT_API_SHOP_ID=your-shop-id
EMAIL=test.buyer@example.com
PHONE=+16135550123
```

Install Mint first (for example, `brew install mint`). Configuration setup writes
this sample's `Storefront.xcconfig`. The second command bootstraps the pinned
Mintfile tools and generates the ignored Xcode project before you open it.

Open the project in Xcode, let Swift Package Manager resolve dependencies, then build and run.

## Apollo tools

Both verification recipes below require `curl`, `tar`, and `shasum` with
SHA-256 support on `PATH`; provision those through your trusted platform
package manager first.

Schema downloads require Rover on `PATH`. The following recipe uses the fixed
[official Rover 0.34.1 release](https://github.com/apollographql/rover/releases/tag/v0.34.1)
and verifies each supported archive before extraction. It supports macOS and
glibc Linux on ARM64 or x86-64; other hosts need a separately verified release
archive, not an unchecked remote-installer shortcut.

```sh
(
  set -e
  version=0.34.1
  case "$(uname -s)/$(uname -m)" in
    Darwin/arm64)
      target=aarch64-apple-darwin
      digest=7162285cf77cc46b0f1fe852bc64038decc6bbf60d597d7858008f7ef39c50c5 ;;
    Darwin/x86_64)
      target=x86_64-apple-darwin
      digest=d941aae1e9eb10c877dbe51943faf039087b6625440e5a7588ecadba13acb278 ;;
    Linux/aarch64)
      target=aarch64-unknown-linux-gnu
      digest=91563398f30caacc1ad4ef3861b8569c7cbdd1c9d257bf15a50a96d9e0e286d3 ;;
    Linux/x86_64)
      target=x86_64-unknown-linux-gnu
      digest=fff40731e5f8f198bb7474b32a8cec5ed8025e34fd00ef59f3077a2001b31b81 ;;
    *) echo "Unsupported host for this verified Rover recipe" >&2; exit 1 ;;
  esac
  case "$target" in
    *linux*) getconf GNU_LIBC_VERSION >/dev/null 2>&1 || { echo "This recipe requires glibc Linux" >&2; exit 1; } ;;
  esac
  archive="$(mktemp "${TMPDIR:-/tmp}/checkout-kit-rover.XXXXXX")"
  trap 'rm -f "$archive"' EXIT
  curl --fail --location --proto '=https' --tlsv1.2 \
    "https://github.com/apollographql/rover/releases/download/v$version/rover-v$version-$target.tar.gz" \
    --output "$archive"
  printf '%s  %s\n' "$digest" "$archive" | shasum -a 256 -c -
  install_dir="${ROVER_BIN_DIR:-$HOME/.local/share/checkout-kit-tools/rover-$version}"
  mkdir -p "$install_dir"
  install_dir="$(cd "$install_dir" && pwd -P)"
  tar -xzf "$archive" -C "$install_dir" --strip-components=1 dist/rover dist/README.md dist/LICENSE
  chmod u+x "$install_dir/rover"
  export PATH="$install_dir:$PATH"
  test "$(rover --version)" = "Rover $version"
)
```

The digests match that release's official asset metadata and archives. Stop if
verification fails; do not bypass the checksum or execute an unchecked installer.
After this recipe succeeds, normalize the verified directory and put its
absolute path on `PATH` in the shell used for schema downloads. Run this from
the same directory as installation when using a relative override:

```sh
ROVER_BIN_DIR="$(cd "${ROVER_BIN_DIR:-$HOME/.local/share/checkout-kit-tools/rover-0.34.1}" && pwd -P)" &&
  export PATH="$ROVER_BIN_DIR:$PATH"
```

Stop if normalization fails. `ROVER_BIN_DIR` can select another local install
directory; it is converted to an absolute path before export so later directory
changes cannot select a different binary. The recipe makes no shell-profile
changes, and `rover --version` must report `Rover 0.34.1` before running schema
downloads. It does not change the managed Dev/World tool list.

Code generation also requires the standalone Apollo iOS CLI in this sample
directory; it is gitignored and **not** installed by Mint. The sample's committed
`Package.resolved` pins Apollo iOS **2.2.0**. From the repository root, download
the CLI for that same [official release](https://github.com/apollographql/apollo-ios/releases/tag/2.2.0),
verify the published archive SHA-256, then extract only the CLI:

```sh
(
  set -e
  cd platforms/swift/Samples/CheckoutKitSwiftDemo
  archive="$(mktemp "${TMPDIR:-/tmp}/checkout-kit-apollo-cli.XXXXXX")"
  trap 'rm -f "$archive"' EXIT
  curl --fail --location --proto '=https' --tlsv1.2 \
    https://github.com/apollographql/apollo-ios/releases/download/2.2.0/apollo-ios-cli.tar.gz \
    --output "$archive"
  printf '%s  %s\n' 'a7608289ee55d7e4a6452c4111e0a969b2633bb44fda7bca72e11b60a851e42e' "$archive" | shasum -a 256 -c -
  tar -xzf "$archive" apollo-ios-cli
  chmod u+x apollo-ios-cli
  ./apollo-ios-cli --version
)
```

The digest above matches the official release asset metadata and was checked
against the archive. Stop on a checksum failure; do not bypass it. When the
approved Apollo dependency changes, update this CLI version and digest to match
that release rather than changing the package pin to accommodate a local tool.
Do not commit the downloaded CLI or archive.

## Updating the Storefront API version

1. Update `API_VERSION` in the repo-root `.env`.
2. Sync the generated platform config:

   ```sh
   scripts/setup_storefront_env
   ```

3. Download the schema. This introspects your store's Storefront API and writes `schema.<version>.graphqls` into the sample app directory.

   ```sh
   platforms/swift/Scripts/apollo_download_schema swift
   ```

4. Update `.graphql` operations if the schema changed. For example, add a product field to `CheckoutKitSwiftDemo/Sources/Api/Queries/GetProducts.graphql` before regenerating types:

   ```graphql
   query GetProducts(...) {
     products(first: $first) {
       nodes {
         id
         title
         myNewField
       }
     }
   }
   ```

5. Regenerate Swift types with the Apollo iOS CLI and this sample's `apollo-codegen-config.json`. This reads the schema and `.graphql` files, then regenerates Swift code in `CheckoutKitSwiftDemo/Sources/Generated/`.

   ```sh
   (cd platforms/swift/Samples/CheckoutKitSwiftDemo && ./apollo-ios-cli generate --path apollo-codegen-config.json)
   ```

6. Build in Xcode and fix any compile errors from schema changes.

## Commands reference

All commands are run from the **repo root** (`checkout-kit/`):

| Command | Description |
|---------|-------------|
| `platforms/swift/Scripts/apollo_download_schema swift` | Download the Storefront API schema for this sample app |
| `(cd platforms/swift/Samples/CheckoutKitSwiftDemo && ./apollo-ios-cli generate --path apollo-codegen-config.json)` | Regenerate Swift types from `.graphql` files |
| `(cd platforms/swift && ./Scripts/lint)` | Run SwiftLint + SwiftFormat checks |
| `(cd platforms/swift && ./Scripts/lint fix)` | Auto-format and apply safe lint autocorrections |
| `(cd platforms/swift && ./Scripts/build_samples)` | Build the Swift sample app |

## Key files

| File | Purpose |
| --- | --- |
| `Storefront.xcconfig` | Generated sample config from the repo-root `.env` (not checked into git). |
| `schema.<version>.graphqls` | Storefront API schema downloaded with the Apollo iOS CLI. |
| `apollo-codegen-config.json` | Apollo code generation configuration. |
| `CheckoutKitSwiftDemo/Sources/Api/Network.swift` | Apollo client setup and authentication interceptor. |
| `CheckoutKitSwiftDemo/Sources/Api/StorefrontClient.swift` | Cart input creation and buyer identity mapping. |
| `CheckoutKitSwiftDemo/Sources/App/AcceleratedCheckoutsConfiguredView.swift` | Injects accelerated checkout and Apple Pay configuration into app flows. |
| `CheckoutKitSwiftDemo/Sources/Scenes/AcceleratedCheckoutsSettingsView.swift` | Dedicated accelerated checkout and Apple Pay settings screen. |
| `CheckoutKitSwiftDemo/Sources/App/CartManager.swift` | Cart state and Storefront API mutations. |
| `CheckoutKitSwiftDemo/Sources/App/CheckoutCoordinator.swift` | Checkout presentation. |
| `CheckoutKitSwiftDemo/Sources/Scenes/Cart/CartView.swift` | Cart tab with regular and accelerated checkout entrypoints. |
| `CheckoutKitSwiftDemo/Sources/Scenes/Cart/CartCheckoutPresentation.swift` | SwiftUI or UIKit checkout presentation and public checkout callbacks for the Cart tab. |
| `Package.resolved` | Dependency pins copied into the generated Xcode project's workspace. |
| `project.yml` | Generates the Xcode project, Info.plist, and Associated Domains entitlements through XcodeGen. |
