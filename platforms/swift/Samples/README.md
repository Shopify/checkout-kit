# Swift Samples

This directory contains the iOS sample app for Checkout Kit.

The sample app reads a generated `Storefront.xcconfig` file. From the repository root, run `scripts/setup_storefront_env` to create or sync
it from the shared `.env`.

| Sample | Purpose |
| --- | --- |
| `CheckoutKitSwiftDemo` | Storefront API cart flow with Apollo iOS, checkout presentation, Shop Pay and Apple Pay accelerated checkout buttons, buyer identity modes, Customer Account API sign-in, and protocol lifecycle events. |

## Prerequisites

- Xcode with Swift Package Manager support
- A Shopify store with a Storefront API access token
- Optional Customer Account API app configuration for authenticated buyer flows
- Optional Apple Pay merchant identifier and payment processing certificate for accelerated checkout

## CheckoutKitSwiftDemo

### Getting Started

From the repository root, copy `.env.example` to `.env`, fill in your
storefront values, then run:

```sh
scripts/setup_storefront_env
(cd platforms/swift && ../../scripts/swift_mint bootstrap && ./Scripts/generate_xcode_projects --spec Samples/CheckoutKitSwiftDemo/project.yml)
```

Install Mint first (for example, `brew install mint`). The first command writes
`platforms/swift/Samples/CheckoutKitSwiftDemo/Storefront.xcconfig`; the second
bootstraps the pinned Mintfile tools and generates the ignored sample Xcode
project from its XcodeGen spec.

Open `platforms/swift/Samples/CheckoutKitSwiftDemo/CheckoutKitSwiftDemo.xcodeproj` in Xcode,
then build and run the `CheckoutKitSwiftDemo` scheme.

XcodeGen generates associated-domain and Apple Pay entitlements that read values from `Storefront.xcconfig` at build time. The app's Settings tab can configure the accelerated checkout locale, Apple Pay contact fields and button style, buyer email and phone overrides, supported shipping countries, and logging.

For schema or generated-model updates, first provision Rover and the CLI
matching the existing Apollo package pin, as described in the
[sample's Apollo tools section](CheckoutKitSwiftDemo/README.md#apollo-tools).
These tools are not installed by the Mint bootstrap above.

## Troubleshooting

| Build log output | Cause | Fix |
| --- | --- | --- |
| `Storefront.xcconfig: no such file or directory` | `Storefront.xcconfig` file is missing. | Run `scripts/setup_storefront_env` from the repository root. |
| `STOREFRONT_DOMAIN` is blank in generated entitlements | `Storefront.xcconfig` exists but `STOREFRONT_DOMAIN` is blank. | Set it in `.env.local` (Shopify employees) or `.env` (external contributors), then rerun setup. |
| Associated domains not working at runtime | Domain value is incorrect. | Correct it in `.env.local` (Shopify employees) or `.env` (external contributors), then rerun setup. |
