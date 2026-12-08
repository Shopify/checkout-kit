# Android Samples

This directory contains Android sample apps for Checkout Kit.

Sample app storefront configuration is generated from the repo-root `.env`.
Run `scripts/setup_storefront_env` from the repository root to create or sync the generated sample config files.

| Sample | Purpose |
| --- | --- |
| `CheckoutKitAndroidDemo` | Storefront API cart flow with Apollo Kotlin, checkout presentation, typed protocol lifecycle events, file chooser handling, geolocation callbacks, buyer identity demo data, and Customer Account API sign-in. |

## Setup

From the repository root, copy `.env.example` to `.env`, fill in your
storefront values, then run:

```sh
scripts/setup_storefront_env
```

The setup script generates `platforms/android/samples/CheckoutKitAndroidDemo/.env`.

Open `CheckoutKitAndroidDemo` in Android Studio, sync Gradle, then build and run
the `app` target.
