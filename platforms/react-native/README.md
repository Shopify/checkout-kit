# Shopify Checkout Kit - React Native

[![GitHub license](https://img.shields.io/badge/license-MIT-lightgrey.svg?style=flat)](https://github.com/Shopify/checkout-kit/blob/main/LICENSE)

<img width="3200" height="800" alt="gradients" src="https://github.com/user-attachments/assets/156492b7-5a64-43d2-b574-2e8f29ed8780" />

**Shopify Checkout Kit** is a Native Module that enables React Native apps
to provide the world’s highest converting, customizable, one-page checkout
within the app. The presented experience is a fully-featured checkout that
preserves all of the store customizations: Checkout UI extensions, Functions,
branding, and more. It also provides platform idiomatic defaults such as support
for light and dark mode, and convenient developer APIs to embed, customize, and
follow the lifecycle of the checkout experience.

Check out our blog to
[learn how and why we built the Shopify Checkout Kit](https://www.shopify.com/partners/blog/mobile-checkout-sdks-for-ios-and-android).

The React Native SDK is part of
[Shopify's Mobile Kit](https://shopify.dev/docs/custom-storefronts/mobile-kit)
which enables developers to delivery best-in-class iOS and Android commerce
experiences.

- [Platform Requirements](#platform-requirements)
- [Version Compatibility](#version-compatibility)
- [Getting Started](#getting-started)
  - [1. Installation](#1-installation)
  - [2. Minimum Android requirements](#2-minimum-android-requirements)
  - [3. Minimum iOS requirements](#3-minimum-ios-requirements)
  - [Experimental Swift Package Manager](#experimental-swift-package-manager)
- [Basic Usage](#basic-usage)
- [Programmatic Usage](#programmatic-usage)
- [Usage with the Shopify Storefront API](#usage-with-the-shopify-storefront-api)
- [Configuration](#configuration)
  - [Appearance](#appearance)
  - [Localization](#localization)
    - [Checkout Sheet title](#checkout-sheet-title)
      - [iOS - Localization](#ios---localization)
      - [Android - Localization](#android---localization)
      - [Expo - Localization](#expo---localization)
    - [Currency](#currency)
    - [Language](#language)
- [Preloading](#preloading)
  - [Important considerations](#important-considerations)
  - [Flash Sales](#flash-sales)
  - [When to preload](#when-to-preload)
  - [Cache invalidation](#cache-invalidation)
- [Checkout lifecycle](#checkout-lifecycle)
  - [SDK callbacks on `present()`](#sdk-callbacks-on-present)
- [Identity \& customer accounts](#identity--customer-accounts)
  - [Cart: buyer bag, identity, and preferences](#cart-buyer-bag-identity-and-preferences)
    - [Multipass](#multipass)
    - [Shop Pay](#shop-pay)
    - [Customer Account API](#customer-account-api)
- [Offsite Payments](#offsite-payments)
  - [Universal Links - iOS](#universal-links---ios)
- [Pickup points / Pickup in store](#pickup-points--pickup-in-store)
  - [Geolocation - iOS](#geolocation---ios)
  - [Geolocation - Android](#geolocation---android)
    - [Opting out of the default behavior](#opting-out-of-the-default-behavior)
- [Contributing](#contributing)
- [License](#license)

## Platform Requirements

- **React Native** - Minimum version `0.77` (v4+) / `0.70` (v3 and earlier)
- **iOS** - Minimum version iOS 15
- **Android** - Minimum JDK 17, Android SDK version `24`, and Kotlin `2.0+`

## Version Compatibility

Starting with **v4.0.0**, `@shopify/checkout-kit-react-native` requires the React Native
**New Architecture** (TurboModules + Fabric). Apps on the old architecture must
stay on the `v3.x` line until they migrate.

| Package version | React Native   | Architecture       |
| --------------- | -------------- | ------------------ |
| `4.x`           | `>= 0.77`      | New Architecture   |
| `3.x`           | `>= 0.70`      | Old Architecture   |

See the [React Native upgrade guide](https://reactnative.dev/docs/the-new-architecture/use-the-new-architecture)
for help enabling the New Architecture in your app.

## Getting Started

Shopify Checkout Kit is an open-source NPM package.

Use the following steps to get started with adding it to your React Native
application:

### 1. Installation

Install Shopify Checkout Kit `4.1.1`:

```sh
pnpm add @shopify/checkout-kit-react-native@4.1.1

# or using yarn
yarn add @shopify/checkout-kit-react-native@4.1.1

# or using npm
npm install @shopify/checkout-kit-react-native@4.1.1
```

### 2. Minimum Android requirements

Check the `minSdkVersion` property in your `android/build.gradle` file is at
least `24`, and run Gradle with JDK 17 or later.

The Android package also requires Kotlin `2.0+`. React Native `0.77+` templates
use compatible Kotlin defaults (`2.0.21` for React Native `0.77`–`0.79`, and
`2.1.20` for React Native `0.80`, and `2.2.0` for React Native `0.87`). If your app
defines a Kotlin version, the
package will use `rootProject.ext.kotlinVersion`, `rootProject.ext.kotlin_version`,
or matching Gradle properties before falling back to `2.0.21`.

```diff
// android/build.gradle
buildscript {
    ext {
        buildToolsVersion = "33.0.0"
-       minSdkVersion = 21
+       minSdkVersion = 24
        compileSdkVersion = 33
        targetSdkVersion = 33
    }
  // ...
}
```

### 3. Minimum iOS requirements

Check the `platform :ios` property of your `ios/Podfile` to ensure that the
minimum version number is at least `15`.

```diff
# ios/Podfile
- platform :ios, min_ios_version_supported
+ platform :ios, 15
```

### Experimental Swift Package Manager

React Native 0.89 apps can use Checkout Kit with React Native's experimental
Swift Package Manager integration. The npm package includes the iOS manifest
used by React Native's autolinker and resolves the published Shopify Swift SDK.

Follow the [React Native SwiftPM setup instructions](https://reactnative.dev/blog/2026/08/11/react-native-0.87#experimental-swift-package-manager-support-for-ios)
to prepare your app. Its other native libraries must also provide SwiftPM
support or be scaffolded as described there. CocoaPods remains the default
iOS integration and uses Swift SDK 4.2.0, the last version available on CocoaPods
Trunk. To use a newer Swift SDK, use the SwiftPM integration.

The [iOS sample](./CONTRIBUTING.md#swift-package-manager-sample) and native
unit-test harness use SwiftPM and XcodeGen.

## Basic Usage

Once the SDK has been added as a package dependency and the minimum platform
requirements have been checked, you can begin by importing the library in your
application code:

```tsx
import {ShopifyCheckoutProvider} from '@shopify/checkout-kit-react-native';

function AppWithContext() {
  return (
    <ShopifyCheckoutProvider>
      <App />
    </ShopifyCheckoutProvider>
  );
}
```

Doing so will now allow you to access the Native Module anywhere in your
application using React hooks:

```tsx
import {useShopifyCheckout} from '@shopify/checkout-kit-react-native';

function App() {
  const shopifyCheckout = useShopifyCheckout();

  // Present the checkout
  shopifyCheckout.present(checkoutUrl);
}
```

See [usage with the Storefront API](#usage-with-the-storefront-api) below for details on how
to obtain a checkout URL to pass to the kit.

> [!NOTE]
> The recommended usage of the library is through a
> `ShopifyCheckoutProvider` Context provider, but see
> [Programmatic usage](#programamatic-usage) below for details on how to use the
> library without React context.

## Programmatic Usage

To use the library without React context, import the `ShopifyCheckout`
class from the package and instantiate it. We recommend to instantiating the
class at a relatively high level in your application, and exporting it for use
throughout your app.

```tsx
// shopify.ts
import {ShopifyCheckout} from '@shopify/checkout-kit-react-native';

export const shopifyCheckout = new ShopifyCheckout({
  // optional configuration
});
```

Similar to the context approach, you can consume the instance as you would using
hooks.

```tsx
import {shopifyCheckout} from './shopify.ts';

shopifyCheckout.present(checkoutUrl);
```

## Usage with the Shopify Storefront API

To present a checkout to the buyer, your application must first obtain a
checkout URL. The most common way is to use the
[Storefront GraphQL API](https://shopify.dev/docs/api/storefront), to create a
cart, add line items, and retrieve a
[checkoutUrl](https://shopify.dev/docs/api/storefront/2023-10/objects/Cart#field-cart-checkouturl)
value. Alternatively, a [cart permalink](https://help.shopify.com/en/manual/products/details/cart-permalink) can be provided.

You can use any GraphQL client to accomplish this - but as an example, our
[sample app](./sample) uses Apollo.

Here's an example of how to get started with Apollo:

```tsx
import {ApolloClient, gql, ApolloProvider, InMemoryCache} from '@apollo/client';
import {ShopifyCheckoutProvider} from '@shopify/checkout-kit-react-native';
import {API_VERSION, STOREFRONT_DOMAIN, STOREFRONT_ACCESS_TOKEN} from '@env';

// Create a new instance of the ApolloClient
const client = new ApolloClient({
  uri: `https://${STOREFRONT_DOMAIN}/api/${API_VERSION}/graphql.json`,
  cache: new InMemoryCache(),
  headers: {
    'X-Shopify-Storefront-Access-Token': STOREFRONT_ACCESS_TOKEN,
  },
});

// Create Cart Mutation
const createCartMutation = gql`
  mutation CreateCart {
    cartCreate {
      cart {
        id
        checkoutUrl
      }
    }
  }
`;

// Add to Cart Mutation
const addToCartMutation = gql`
  mutation AddToCart($cartId: ID!, $lines: [CartLineInput!]!) {
    cartLinesAdd(cartId: $cartId, lines: $lines) {
      cart {
        id
        checkoutUrl
      }
    }
  }
`;

function YourReactNativeApp() {
  return (
    <ApolloProvider client={client}>
      <ShopifyCheckoutProvider>
        <App />
      </ShopifyCheckoutProvider>
    </ApolloProvider>
  );
}
```

The `checkoutUrl` value is a standard web checkout URL that can be opened in any
browser. To present a native checkout sheet in your application, provide the
`checkoutUrl` to the `present(checkoutUrl)` function provided by the SDK:

```tsx
import {useCallback, useRef} from 'react';
import {Button} from 'react-native';
import {useMutation} from '@apollo/client';
import {useShopifyCheckout} from '@shopify/checkout-kit-react-native';

function App() {
  const shopifyCheckout = useShopifyCheckout();
  const checkoutUrl = useRef<string | null>(null);
  const [createCart] = useMutation(createCartMutation);
  const [addToCart] = useMutation(addToCartMutation);

  const handleAddToCart = useCallback(
    async (merchandiseId: string) => {
      // Create a cart
      const {data: cartCreateResponse} = await createCart();
      // Add an item to the cart
      const {data: addToCartResponse} = await addToCart({
        variables: {
          cartId: cartCreateResponse.cartCreate.cart.id,
          lines: [{quantity: 1, merchandiseId}],
        },
      });
      // Retrieve checkoutUrl from the Storefront response
      checkoutUrl.current = addToCartResponse.cartLinesAdd.cart.checkoutUrl;
    },
    [createCart, addToCart],
  );

  const handleCheckout = useCallback(() => {
    if (checkoutUrl.current) {
      // Present the checkout to the buyer
      shopifyCheckout.present(checkoutUrl.current);
    }
  }, [shopifyCheckout]);

  return (
    <Catalog>
      <Product onAddToCart={handleAddToCart} />
      <Button title="Checkout" onPress={handleCheckout} />
    </Catalog>
  );
}
```

`Catalog` and `Product` represent your app's components. Handle cart mutation
errors in your app and only offer checkout after the cart has a valid URL.

> [!TIP]
> To help optimize and deliver the best experience the SDK also provides
> a [preloading API](#preloading) that can be used to initialize the checkout
> session when the buyer is likely to check out, such as when they open the cart.

## Configuration

The SDK provides a way to customize the presented checkout experience through a
`configuration` object in the Context Provider or a `setConfig` method on an
instance of the `ShopifyCheckout` class.

| Name          | Required | Default     | Description                                                                                                                                                    |
| ------------- | -------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`       |          | `Checkout`  | Sets the title of the checkout sheet at runtime on both iOS and Android. For per-locale localization, use the platform resource files. See [Localization](#localization). |
| `appearance`  |          | `{type: 'storefront'}` | Sets the checkout appearance: the storefront's branding, or Checkout Kit's built-in style with a `light`, `dark` or `automatic` color scheme. Each appearance holds its own native colors. See [Appearance](#appearance). |
| `preloading`  |          | `true`      | Enable/disable [preloading](#preloading).                                                                                                                      |
| `telemetry`   |          | `true`      | Sends anonymous diagnostic metrics to Shopify on iOS and Android. Set to `false` to opt out.                                                                   |
| `logLevel`    |          | `error`     | Sets the log level for the native SDK. Use `LogLevel.debug` for verbose logging during development, or `LogLevel.error` for production.                        |
| `allowedMessageOrigins` |          | `[]`        | Extra origins trusted to send incoming checkout messages. See [Incoming message origin validation](#incoming-message-origin-validation).                       |

On Android, `logLevel` also filters checkout WebView console messages in debuggable apps.
Checkout Kit redacts URL queries from those messages and their sources. Non-debuggable Android apps suppress the messages at every log level.

Checkout Kit reports limited, anonymous diagnostic metrics, including checkout
errors, protocol decoding failures, navigation retries, and checkout navigation
timing. These diagnostics never include checkout URLs, message payloads, buyer
data, or checkout, order, customer, or shop identifiers. Disabling telemetry stops new
collection and discards measurements that have not already been handed to the
operating system for delivery.

Here's an example of how a fully customized configuration object might look:

```tsx
import {
  CheckoutAppearanceType,
  Configuration,
  LogLevel,
  ShopifyCheckoutProvider,
} from '@shopify/checkout-kit-react-native';

const config: Configuration = {
  preloading: true,
  logLevel: LogLevel.error,
  appearance: {
    type: CheckoutAppearanceType.storefront,
    colors: {
      ios: {
        webViewBackgroundColor: '#f0f0e8',
        headerBackgroundColor: '#f0f0e8',
        headerTitleColor: '#2d2a38',
        progressIndicatorColor: '#2d2a38',
      },
      android: {
        webViewBackgroundColor: '#f0f0e8',
        headerBackgroundColor: '#f0f0e8',
        headerTitleColor: '#2d2a38',
        progressIndicatorColor: '#2d2a38',
      },
    },
  },
};

// If using React Context
function AppWithContext() {
  return (
    <ShopifyCheckoutProvider configuration={config}>
      <App />
    </ShopifyCheckoutProvider>
  );
}

// If using ShopifyCheckout directly
const shopifyCheckout = new ShopifyCheckout(config);
```

`setConfig` returns a Promise that resolves after the native SDK applies the
configuration. The Promise resolves with the configuration that the native SDK
reports right after it applies this call, so overlapping calls each get their
own result. If you call `getConfig()` before the Promise resolves, it can return
the earlier values. Calls apply and resolve in the order you make them.

```tsx
const applied = await shopifyCheckout.setConfig({logLevel: LogLevel.debug});

applied.logLevel; // 'debug'
```

The Promise rejects with `code: 'set_config_failed'` when `title`, `preloading`,
`telemetry`, `allowedMessageOrigins` or `logLevel` has the wrong type or is
`null`. It also rejects, without that code, when React Native cannot send a
value to the native SDK, such as a Symbol or a BigInt in `appearance`. A
rejected call changes nothing.
Input that the SDK ignores, such as an unknown `logLevel`, still resolves, and
the resolved configuration keeps the current value. An `appearance` that the
SDK cannot read also resolves. See [Updates](#updates).
`useShopifyCheckout().setConfig` returns the same result. The
`ShopifyCheckout` constructor and the `ShopifyCheckoutProvider`
`configuration` prop apply the configuration for you and log a rejection with
`console.error`.

### Appearance

`appearance` mirrors the native `CheckoutAppearance` on iOS and Android. It
holds the native colors: there is no separate `colors` setting.

| `type` | Description |
| --- | --- |
| `storefront` | Uses the merchant's web checkout branding, with a light native sheet. This is the native SDK default. |
| `app` | Uses Checkout Kit's built-in light or dark style, not the merchant's branding. A `CheckoutColorScheme` picks the style: `automatic` (follows the device's light or dark setting, and is the default when you omit `colorScheme`), `light` or `dark`. |

```tsx
import {
  CheckoutAppearanceType,
  CheckoutColorScheme,
} from '@shopify/checkout-kit-react-native';
import type {Configuration} from '@shopify/checkout-kit-react-native';

const storefront: Configuration = {
  appearance: {type: CheckoutAppearanceType.storefront},
};
const automatic: Configuration = {
  appearance: {type: CheckoutAppearanceType.app},
};
const dark: Configuration = {
  appearance: {
    type: CheckoutAppearanceType.app,
    colorScheme: CheckoutColorScheme.dark,
  },
};
```

React Native keeps the host app's native appearance until a configuration
update sets `appearance`. Set the appearance before you present checkout. The
colors change the native elements around checkout, not the merchant's web
checkout branding.

#### Colors

Each field of `appearance.colors.ios` and `appearance.colors.android` has the
same name as the matching color field of the native `CheckoutColors` (iOS) or
`Colors` (Android). Every field is optional. A field that you omit uses the
native default of the appearance.

| Field | iOS | Android |
| --- | --- | --- |
| `webViewBackgroundColor` | Web view background | Web view background |
| `headerBackgroundColor` | Navigation bar background | Sheet header background |
| `headerTitleColor` | Navigation title color | Header title color |
| `progressIndicatorColor` | Progress indicator color | Progress indicator color |
| `closeIconTintColor` | Close icon tint. `null` uses the system close button | Close icon tint. `null` uses the native default |
| `headerBorderColor` | Border under the navigation bar. `null` uses the native default | Header border. `null` uses the native default |
| `dragHandleColor` | Not supported | Drag handle color. `null` follows `headerTitleColor` |

A color is a hex string: six digits (`RRGGBB`) or eight digits (`AARRGGBB`),
with an optional leading `#`. Surrounding whitespace is ignored. An invalid
field is ignored. The other fields still apply.

```tsx
import {
  CheckoutAppearanceType,
  CheckoutColorScheme,
} from '@shopify/checkout-kit-react-native';
import type {
  CheckoutColors,
  Configuration,
} from '@shopify/checkout-kit-react-native';

const colors: CheckoutColors = {
  webViewBackgroundColor: '#ffffff',
  headerBackgroundColor: '#ffffff',
  headerTitleColor: '#000000',
  progressIndicatorColor: '#2d2a38',
  closeIconTintColor: '#333333',
};

const config: Configuration = {
  appearance: {
    type: CheckoutAppearanceType.app,
    colorScheme: CheckoutColorScheme.light,
    colors: {ios: colors, android: colors},
  },
};
```

#### Automatic colors

With `colorScheme: CheckoutColorScheme.automatic` (or no `colorScheme`), both
platforms accept shared colors and separate `light` and `dark` colors. On iOS,
checkout switches between them when the system appearance changes. On Android,
it does the same when the host activity declares `uiMode` in
`android:configChanges`, as the React Native template does.
Shared colors apply in both modes. Colors in `light` or `dark` override them in
that mode. You can omit `light`, `dark` or both. In `light` or `dark`, set
`closeIconTintColor`, `headerBorderColor` or Android's `dragHandleColor` to
`null` to remove a shared color and use the native default in that mode.

```tsx
import {CheckoutAppearanceType} from '@shopify/checkout-kit-react-native';
import type {
  AutomaticColors,
  Configuration,
} from '@shopify/checkout-kit-react-native';

const colors: AutomaticColors = {
  progressIndicatorColor: '#0087ff',
  closeIconTintColor: '#333333',
  light: {
    webViewBackgroundColor: '#ffffff',
    closeIconTintColor: null,
  },
  dark: {
    webViewBackgroundColor: '#1d1d1f',
    headerBackgroundColor: '#1d1d1f',
    headerTitleColor: '#ffffff',
    closeIconTintColor: '#ffffff',
  },
};

const config: Configuration = {
  appearance: {
    type: CheckoutAppearanceType.app,
    colors: {ios: colors, android: colors},
  },
};
```

Use `IosColors` and `AndroidColors` for `light`, `dark` and `storefront`
appearances, and `IosAutomaticColors` and `AndroidAutomaticColors` for
automatic appearances. Only the Android types have `dragHandleColor`.

#### Updates

Each `appearance` replaces the previous appearance, like an assignment to
`configuration.appearance` in the native SDKs. Colors are never merged with an
earlier appearance.

| Update | iOS and Android behavior |
| --- | --- |
| No `appearance` key, for example only `title`, `logLevel` or `preloading` | Keeps the current appearance and its colors. |
| A valid `appearance` without `colors` | Uses the native default colors of that appearance. |
| A valid `appearance` with `colors` | Uses the native default colors of that appearance, then applies the given colors. |
| A valid `appearance` with `colors: null`, `colors: {}`, `colors` that is not an object, or colors only for the other platform | Uses the native default colors of that appearance. |
| `appearance: null` or another value that is not an object, a missing or unknown `type`, or `type: 'app'` with an unknown `colorScheme` | Keeps the current appearance. |

An `appearance` that the SDK cannot read does not reject the call. The other
settings in the call still apply.

On iOS and Android, every `setConfig` call clears the preloaded checkout,
including title-only updates. Call `preload` again after changing the
configuration.

`getConfig()` returns `appearance` as `{type: 'app', colorScheme}` or
`{type: 'storefront'}`. It does not return the colors.

#### Migrate from `colorScheme` and `colors`

The old names are removed. There are no aliases.

| Old configuration | New configuration |
| --- | --- |
| `colorScheme: ColorScheme.storefront` | `appearance: {type: CheckoutAppearanceType.storefront}` |
| `colorScheme: ColorScheme.automatic` | `appearance: {type: CheckoutAppearanceType.app}` |
| `colorScheme: ColorScheme.light` or `ColorScheme.dark` | `appearance: {type: CheckoutAppearanceType.app, colorScheme: CheckoutColorScheme.light}` (or `dark`) |
| `colorScheme` and top-level `colors` | `appearance: {type, colorScheme, colors}` |
| `ColorScheme` enum | `CheckoutColorScheme` enum (no `storefront` value) and `CheckoutAppearanceType` enum |
| `getConfig().colorScheme` | `getConfig().appearance` |

| New color name | Old iOS name | Old Android name |
| --- | --- | --- |
| `webViewBackgroundColor` | `backgroundColor` | `backgroundColor` |
| `headerBackgroundColor` | Not available | `headerBackgroundColor` (unchanged) |
| `headerTitleColor` | Not available | `headerTextColor` |
| `progressIndicatorColor` | `tintColor` | `progressIndicator` |
| `closeIconTintColor` | `closeButtonColor` | `closeButtonColor` |
| `headerBorderColor` | Not available | Not available |
| `dragHandleColor` | Not supported | Not available |

Android colors no longer need every field, and automatic colors have the same
shape on iOS and Android.

### Incoming message origin validation

Native checkout accepts messages from every origin by default. To restrict
messages, configure one or more exact origins or wildcard subdomains. The
checkout URL's origin and Shopify-owned `shop.app` and `shop.com` domains (including their subdomains) remain trusted automatically.

```tsx
const config: Configuration = {
  allowedMessageOrigins: [
    'https://checkout.example.com',
    'https://*.example.org',
  ],
};
```

Entries may be exact origins (`https://example.com`), wildcard subdomains
(`https://*.example.com`, matching subdomains but not the apex), or `'*'` to
explicitly disable origin validation.

Messages dropped by origin validation are never silently discarded: the native
SDK logs each rejection as a warning with the message origin and the reason it
was dropped. The message body is untrusted and is not logged.

### Localization

#### Checkout Sheet title

The `title` configuration attribute sets the checkout sheet title at runtime on
**both iOS and Android**:

```tsx
await shopify.setConfig({title: 'Checkout'});
```

Use `setConfig({title: dynamicTitle})` when you derive or retrieve the value at
runtime, e.g. from an API or based on the cart contents.

For **per-locale localization**, provide translated values through the platform
resource files below. The runtime `title` takes precedence when set, so leave it
unset when relying on the resource files for localization.

##### iOS - Localization

Use a `Localizable.xcstrings` file in your app by doing the following:

1. Create a `Localizable.xcstrings` file under "ios/{YourApplicationName}"
2. Add an entry for the key `"shopify_checkout_kit_title"`

##### Android - Localization

Add a string entry for the key `"checkout_web_view_title"` to the
"android/app/src/main/res/values/strings.xml" file for your application. Add a
`values-<locale>/strings.xml` file for each additional locale you support.

```diff
<resources>
    <string name="app_name">Your App Name</string>
+    <string name="checkout_web_view_title">Checkout</string>
</resources>
```

##### Expo - Localization

Expo apps that use [prebuild](https://docs.expo.dev/workflow/prebuild/) do not
commit the native `android/` and `ios/` directories, so the Android
`strings.xml` edit above is not persistent. Add the string through a local
[config plugin](https://docs.expo.dev/config-plugins/introduction/) instead so
it is reapplied on every prebuild.

Create `plugins/withCheckoutSheetTitle.js`:

```js
const {withStringsXml, AndroidConfig} = require('expo/config-plugins');

const {setStringItem} = AndroidConfig.Strings;

module.exports = function withCheckoutSheetTitle(config, title = 'Checkout') {
  return withStringsXml(config, (config) => {
    config.modResults = setStringItem(
      [{$: {name: 'checkout_web_view_title'}, _: title}],
      config.modResults,
    );
    return config;
  });
};
```

Then reference it from `app.json` / `app.config.js`:

```json
{
  "expo": {
    "plugins": [["./plugins/withCheckoutSheetTitle", "Checkout"]]
  }
}
```

You'll need to run `npx expo prebuild` to apply it, and re-run your android
build (not just restart metro, as this is a native gradle change).

> [!NOTE]
> The config plugin writes the default `values/strings.xml`. Per-locale titles
> require writing `values-<locale>/strings.xml` for each locale, which the
> snippet above does not cover. On iOS, localized titles continue to use the
> `Localizable.xcstrings` step above.

#### Currency

To set an appropriate currency for a given cart, the Storefront API offers an
`@inContext(country)` directive which will ensure the correct currency is
presented.

```tsx
const CREATE_CART_MUTATION = gql`
  mutation CreateCart($input: CartInput, $country: CountryCode = CA)
  @inContext(country: $country) {
    cartCreate(input: $input) {
      cart {
        id
        checkoutUrl
      }
    }
  }
`;
```

See [Storefront Directives](https://shopify.dev/docs/api/storefront#directives)
for more information.

#### Language

Similarly to currency, you can use an `@inContext(language)` directive to set
the language for your checkout.

```tsx
const CREATE_CART_MUTATION = gql`
  mutation CreateCart($input: CartInput, $language: Language = EN)
  @inContext(language: $language) {
    cartCreate(input: $input) {
      cart {
        id
        checkoutUrl
      }
    }
  }
`;
```

See [Storefront Directives](https://shopify.dev/docs/api/storefront#directives)
for more information.

## Preloading

Initializing a checkout session requires communicating with Shopify servers,
thus depending on the network quality and bandwidth available to the buyer can
result in undesirable waiting time for the buyer. To help optimize and deliver
the best experience, the SDK provides a `preloading` "hint" that allows
developers to signal that the checkout session should be initialized in the
background, ahead of time.

Preloading is an advanced feature that can be disabled by setting the
`preloading` configuration value to `false`. It is enabled by default.

Once enabled, preloading a checkout is as simple as calling
`preload(checkoutUrl)` with a valid `checkoutUrl`.

```tsx
// using hooks
const shopifyCheckout = useShopifyCheckout();
shopifyCheckout.preload(checkoutUrl);

// using a class instance
const shopifyCheckout = new ShopifyCheckout();
shopifyCheckout.preload(checkoutUrl);
```

### Observe preload state

Pass `onStateChange` when the application needs preload diagnostics or wants to
reflect its progress. The callback receives the current native state immediately
and every subsequent transition for that preload.

```tsx
const preloadSubscription = shopifyCheckout.preload(checkoutUrl, {
  onStateChange(state) {
    if (state.type === 'ready') {
      reportPreloadReady();
    }

    if (state.type === 'failed') {
      reportPreloadFailure(state.reason, state.statusCode);
    }
  },
});

// Stops state callbacks without invalidating the cached checkout.
preloadSubscription.remove();
```

`preloadSubscription.state` contains the latest observed state. Calling
`preload(...)` again replaces the previous preload observer, so repeated calls
do not accumulate native or JavaScript event subscriptions. A previous
subscription retains its last state but receives no further callbacks.

| State     | Meaning                                                                                                |
| --------- | ------------------------------------------------------------------------------------------------------ |
| `idle`    | No checkout is currently being preloaded. `reason` is absent initially, or identifies why a cached checkout became unavailable, such as `invalidated` or `expired`. |
| `loading` | Checkout is loading in the background.                                                                 |
| `ready`   | The matching checkout is ready for presentation.                                                       |
| `failed`  | Preload could not retain usable checkout content. Inspect `reason` and the optional HTTP `statusCode`. |

Preload state is not presentation lifecycle state. Do not disable checkout while
waiting for `ready`, and do not automatically retry from `failed` or an `idle`
state with a reason.
Calling `present(checkoutUrl)` still loads checkout normally when a preload is
unavailable or incomplete.

### Respond to cart activity

Applications should preload when buyer intent is strong and after successful
cart mutations, using the cart returned by the Storefront API mutation. A
typical integration calls the same helper when the buyer enters the cart,
changes an item quantity, or removes an item:

```tsx
let preloadSubscription: CheckoutPreloadSubscription | undefined;

function preloadCart(cart: Cart) {
  if (!cart.checkoutUrl || cart.totalQuantity === 0) {
    shopifyCheckout.clearPreload();
    return;
  }

  preloadSubscription = shopifyCheckout.preload(cart.checkoutUrl, {
    onStateChange(state) {
      reportPreloadState(state);
    },
  });
}

function onCartScreenEntered(cart: Cart) {
  preloadCart(cart);
}

async function changeQuantity(lineId: string, quantity: number) {
  const updatedCart = await updateCartLine(lineId, quantity);
  preloadCart(updatedCart);
}

async function removeItem(lineId: string) {
  const updatedCart = await removeCartLine(lineId);
  preloadCart(updatedCart);
}

function onCartScreenDisposed() {
  preloadSubscription?.remove();
}
```

Each explicit `preload(...)` call refreshes the cached checkout, even when the
`checkoutUrl` is unchanged. No separate `clearPreload()` call is needed after a
successful cart mutation.

Removing the subscription only stops observation. It intentionally leaves the
preloaded checkout available so navigation from the cart to checkout can reuse
it. Use `clearPreload()` when the cart becomes empty or the cached checkout is
no longer applicable.

### Important considerations

1. Initiating preload results in background network requests and additional
   CPU/memory utilization for the client, and should be used when there is a
   high likelihood that the buyer will soon request to checkout—e.g. when the
   buyer navigates to the cart overview or a similar app-specific experience.
2. A preloaded checkout session reflects the cart contents at the time when
   `preload` is called. If the cart is updated after `preload` is called, the
   application needs to call `preload` again to reflect the updated checkout
   session.
3. Calling `preload(checkoutUrl)` is a hint, **not a guarantee**: the library
   may debounce or ignore calls to this API depending on various conditions; the
   preload may not complete before `present(checkoutUrl)` is called, in which
   case the buyer may still see a spinner while the checkout session is
   finalized.

### Flash Sales

It is important to note that during Flash Sales or periods of high amounts of traffic, buyers may be entered into a queue system.

**Calls to preload which result in a buyer being enqueued will be rejected.** This means that a buyer will never enter the queue without their knowledge.

### When to preload

Calling `preload()` each time an item is added to a buyer's cart can put significant strain on Shopify systems, which in return can result in rejected requests. Rejected requests will not result in a visual error shown to users, but will degrade the experience since they will need to load checkout from scratch.

Instead, a better approach is to call `preload()` when you have a strong enough signal that the buyer intends to check out. In some cases this might mean a buyer has navigated to a "cart" screen.

### Cache invalidation

To manually clear the preload cache, call `clearPreload()` on your
`ShopifyCheckout` instance or the value returned by `useShopifyCheckout()`.

Updating configuration through `shopifyCheckout.setConfig(...)` or the
`configuration` prop on `ShopifyCheckoutProvider` triggers
`shopifyCheckout.clearPreload()`. Discarding cached preloads avoids presenting a
stale checkout. If a preload may already have run when configuration changes,
call `preload` again. Keep a provider's configuration object stable across renders to
avoid unintentionally invalidating preloads.

## Checkout lifecycle

Lifecycle callbacks are passed to `present()` or as props on
`AcceleratedCheckoutButtons`. Start, update, and complete events contain a
`Checkout` snapshot. Known fields use camelCase; extension fields keep their
original keys. Snapshots include checkout data such as line items, totals,
fulfillment, actions, and policies, without protocol metadata.

### SDK callbacks on `present()`

```tsx
let completed = false;
shopify.present(checkoutUrl, {
  onStart: ({checkout}) => {
    completed = false;
  },
  onUpdate: ({checkout}) => {
    // Observe changes to checkout.lineItems, checkout.totals, etc.
  },
  onComplete: ({checkout}) => {
    completed = true;
    // checkout.order contains the order confirmation when available.
  },
  onDismiss: () => {
    // Also runs after completion or failure, once checkout closes.
    if (completed) clearCart();
  },
  onFail: ({error}) => {
    // Inspect error.code, error.message, and optional error.statusCode.
  },
});
```

| Callback | Payload | When it fires |
| --- | --- | --- |
| `onStart` | `{checkout: Checkout}` | Checkout starts. Android does not replay a start received during preload. |
| `onUpdate` | `{checkout: Checkout}` | Checkout data changes. The native SDK suppresses duplicate snapshots. |
| `onComplete` | `{checkout: Checkout}` | Checkout completes. The confirmation UI can remain visible. |
| `onDismiss` | None | The checkout presentation closes, independently of outcome. |
| `onFail` | `{error: CheckoutException}` | Checkout cannot continue. `onDismiss` follows when checkout closes. |
| `onLinkClick` | `{url: string}` | Checkout requests opening a link. |
| `onGeolocationRequest` | `GeolocationRequestEvent` | Android sheets only. See [geolocation handling](#opting-out-of-the-default-behavior). |

Callbacks stay active until `onDismiss`, including after completion or failure.
Delay changes that unmount checkout UI, such as clearing the cart that owns
accelerated buttons, until dismissal. Calling `dismiss()` closes checkout without
firing `onDismiss` or `onFail`, like programmatic dismissal in the native SDKs.

Repeated `present()` calls while a checkout session is active are ignored,
including calls from another `ShopifyCheckout` instance. The original checkout
and callbacks and link policy remain active. Calls made while the previous sheet is closing are
also ignored, without firing callbacks for the ignored attempt. The session is
still active when `onFail` runs, so presenting from `onFail` is ignored. Presenting
from `onDismiss` is not guaranteed to open another checkout while the sheet
finishes closing.

`teardown()` stops consumer callbacks and cancels
pending geolocation responses without dismissing the sheet; another checkout
can be presented once the native session ends.

### Error handling

A checkout lifecycle failure is delivered to `onFail({error})`. Its `error` is a
`CheckoutException` with a stable `code`, diagnostic `message`, and optional
`statusCode`. Use the stable code for recovery and analytics. Use diagnostic
text only for debugging and logging.

| `CheckoutErrorCode` | Meaning | Suggested app action |
| --- | --- | --- |
| `CheckoutErrorCode.storefrontPasswordRequired` | The storefront is password protected. | Treat this checkout URL as unavailable until storefront password protection has been disabled. |
| `CheckoutErrorCode.customerAccountRequired` | Checkout requires a customer account unavailable to this session. | Prompt the customer to [authenticate](https://shopify.dev/docs/storefronts/mobile/checkout-kit/authenticate-checkouts), then retry. |
| `CheckoutErrorCode.cartExpired` | The cart or checkout session is no longer available. | Create a new cart and retry. |
| `CheckoutErrorCode.cartCompleted` | The cart has already completed checkout. | Clear or create a new cart. |
| `CheckoutErrorCode.invalidCart` | The cart cannot continue checkout. | Create a new cart and retry. |
| `CheckoutErrorCode.httpError` | Checkout returned an HTTP error response. `statusCode` is available. | Inspect `statusCode`; retry only when it makes sense for your app. |
| `CheckoutErrorCode.networkError` | Checkout navigation failed before an HTTP response was available. | Offer a retry when connectivity is available. |
| `CheckoutErrorCode.webViewNotSupported` | Android only. The device WebView provider lacks a required capability. | WebView support is widely available, but offer a browser fallback when it is unavailable. |
| `CheckoutErrorCode.webContentProcessTerminated` | The web content process terminated or crashed. | Let the buyer explicitly retry; Checkout Kit does not reload automatically. |
| `CheckoutErrorCode.sdkError` | An internal Checkout Kit error has occurred (e.g. a protocol message could not be decoded). | Log diagnostic context and offer a browser fallback. |
| `CheckoutErrorCode.unknown` | An unexpected error occurred. | Log diagnostic context and offer a browser fallback. |

### Link handling

Set `linkAction` before presentation (or on the accelerated buttons):

- `cancel`: prevent links from opening.
- `default`: let the native SDK open links.
- `handled`: your app opens or routes links itself.

`onLinkClick` is an asynchronous notification. Its return value cannot change the
native decision. For custom routing, pair it with `linkAction: 'handled'`:

```tsx
shopify.present(checkoutUrl, {
  linkAction: 'handled',
  onLinkClick: ({url}) => Linking.openURL(url),
});
```

### Migrating from protocol callbacks

Replace the third `present()` argument and accelerated `events` prop with the
lifecycle callbacks above. `ec.start` becomes `onStart`, `ec.complete` becomes
`onComplete`, and checkout change notifications become `onUpdate`. Read checkout
data from `event.checkout`. Terminal protocol errors now arrive through `onFail`;
checkout messages remain available in snapshots.

Rename sheet `onClose` and accelerated `onCancel` to `onDismiss`. Change
`onFail(error)` to `onFail({error})`, and accelerated `onClickLink(url)` to
`onLinkClick({url})` with the appropriate `linkAction`. `CheckoutProtocol`,
`ProtocolHandlers`, and protocol payload exports have been removed.

## Identity & customer accounts

Buyer-aware checkout experience reduces friction and increases conversion.
Depending on the context of the buyer (guest or signed-in), knowledge of buyer
preferences, or account/identity system, the application can use one of the
following methods to initialize a personalized and contextualized buyer
experience.

### Cart: buyer bag, identity, and preferences

In addition to specifying the line items, the Cart can include buyer identity
(name, email, address, etc.), and delivery and payment preferences: see
[guide](https://shopify.dev/docs/custom-storefronts/building-with-the-storefront-api/cart/manage).
Included information will be used to present pre-filled and pre-selected choices
to the buyer within checkout.

#### Multipass

[Shopify Plus](https://help.shopify.com/en/manual/intro-to-shopify/pricing-plans/plans-features/shopify-plus-plan)
merchants that already use
[Multipass](https://shopify.dev/docs/api/customer-authentication/multipass)
can keep using it to integrate an external identity system and initialize a
buyer-aware checkout session.

> [!NOTE]
> [Multipass](https://shopify.dev/docs/api/customer-authentication/multipass) is still supported for stores that already use it. New integrations should [connect a third-party identity provider](https://shopify.dev/docs/api/customer-authentication#third-party-identity-providers-idps).

```json
{
  "email": "<Customer's email address>",
  "created_at": "<Current timestamp in ISO8601 encoding>",
  "remote_ip": "<Client IP address>",
  "return_to": "<Checkout URL obtained from Storefront API>"
}
```

1. Follow the [Multipass documentation](https://shopify.dev/docs/api/customer-authentication/multipass)
   to create a Multipass URL and set `return_to` to be the obtained
   `checkoutUrl`
2. Provide the Multipass URL to `present(checkoutUrl)`

> [!IMPORTANT]
> The above JSON omits useful customer attributes that should be
> provided where possible and encryption and signing should be done server-side
> to ensure Multipass keys are kept secret.

#### Shop Pay

To initialize accelerated Shop Pay checkout, the cart can set a
[walletPreference](https://shopify.dev/docs/api/storefront/latest/mutations/cartBuyerIdentityUpdate#field-cartbuyeridentityinput-walletpreferences)
to 'shop_pay'. The sign-in state of the buyer is app-local. The buyer will be
prompted to sign in to their Shop account on their first checkout, and their
sign-in state will be remembered for future checkout sessions.

#### Customer Account API

We are working on a library to provide buyer sign-in and authentication powered
by the
[new Customer Account API](https://www.shopify.com/partners/blog/introducing-customer-account-api-for-headless-stores)—stay
tuned.

## Offsite Payments

Certain payment providers finalize transactions by redirecting customers to
external banking apps. To enhance the user experience for your buyers, you can
set up your storefront to support Universal Links on iOS and App links on
Android, allowing customers to be redirected back to your app once the payment
is completed.

### Universal Links - iOS

See the
[Universal Links guide](https://github.com/Shopify/checkout-kit/blob/main/documentation/universal_links_ios.md)
for information on how to get started with adding support for Offsite Payments
in your app.

Checkout Kit opens delegated web links in `SFSafariViewController` on iOS and
Android Custom Tabs on Android by default. Non-web links open through the
platform's native app opener.

## Pickup points / Pickup in store

### Geolocation - iOS

Geolocation permission requests are handled out of the box by iOS, provided you've added the required location usage description to your `Info.plist` file:

```xml
<key>NSLocationWhenInUseUsageDescription</key>
<string>Your location is required to locate pickup points near you.</string>
```

> [!TIP]
> Consider also adding `NSLocationAlwaysAndWhenInUseUsageDescription` if your app needs background location access for other features.

### Geolocation - Android

Android differs to iOS in that permission requests must be handled in two places:
(1) in your `AndroidManifest.xml` and (2) at runtime.

```xml
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
```

When the webview requests geolocation information, the Checkout Kit native
module surfaces it to JS so the app can respond. By default, the kit handles
the request itself and asks for both coarse and fine access on the buyer's
behalf.

The geolocation request flow follows this sequence:

1. When checkout needs location data (e.g., to show nearby pickup points), it triggers a geolocation request.
2. If you've passed an `onGeolocationRequest` callback to `present()`, that callback is invoked. Request or check Android permissions, then call `event.respond(allow)`.
3. Otherwise, with `features.handleGeolocationRequests: true` (the default), the module automatically handles the Android runtime permission request.
4. The response is passed back to checkout, which then proceeds to show relevant pickup points if permission was granted.

> [!NOTE]
> If the user denies location permissions, the checkout will still function but will not be able to show nearby pickup points. Users can manually enter their location instead.

#### Opting out of the default behavior

> [!NOTE]
> This section is only applicable for Android.

There are two ways to customize Android geolocation handling, depending on
whether you want to override the behavior for one presentation or disable the
fallback globally.

**Per-call override.** Pass an `onGeolocationRequest` callback to
`present()`. When set, the callback fires instead of the default handler
for that one presentation; the consumer is responsible for resolving
permissions and calling `event.respond(allow)`:

```tsx
shopify.present(checkoutUrl, {
  onGeolocationRequest: async (event: GeolocationRequestEvent) => {
    const coarse = 'android.permission.ACCESS_COARSE_LOCATION';
    const fine = 'android.permission.ACCESS_FINE_LOCATION';

    const results = await PermissionsAndroid.requestMultiple([coarse, fine]);
    const granted =
      results[coarse] === 'granted' || results[fine] === 'granted';

    event.respond(granted);
  },
});
```

`event.respond(...)` resolves checkout's pending WebView geolocation request.
It does not request OS permissions by itself.

**Process-wide default-handler opt-out.** Set
`features.handleGeolocationRequests` to `false` when you instantiate the
`ShopifyCheckout` class to disable the default handler entirely. When this is
set, pass `onGeolocationRequest` to any `present()` call that may need
geolocation; otherwise the checkout geolocation request will not be resolved.

```tsx
const shopifyCheckout = new ShopifyCheckout(config, {handleGeolocationRequests: false});
```

If you're using the context provider, pass the same `features` object as a prop:

```tsx
<ShopifyCheckoutProvider configuration={config} features={{handleGeolocationRequests: false}}>
  {children}
</ShopifyCheckoutProvider>
```

Custom permission handling lets you:

- Customize the permission request UI/UX
- Coordinate location permissions with other app features
- Implement custom fallback behavior when permissions are denied

---

## Accelerated Checkouts

Accelerated checkout buttons surface Apple Pay and Shop Pay options earlier in the buyer journey so more orders complete without leaving your app.

### Limitations

Buyers can’t select store pickup or a pickup point in Checkout Kit’s Apple Pay sheet. If an item in the cart is available only for pickup, or the buyer selects pickup in your app, hide Apple Pay and keep Shop Pay visible. See [how to choose which wallets to show](#customize-wallet-options). If the buyer needs to select a pickup location, [open the full checkout sheet](#programmatic-usage).

### Prerequisites

- iOS 16 or later
- The `write_cart_wallet_payments` access scope ([request access](https://www.appsheet.com/start/1ff317b6-2da1-4f39-b041-c01cfada6098))
- Apple Pay payment processing certificates ([setup guide](https://shopify.dev/docs/storefronts/mobile/create-apple-payment-processing-certificates))
- A device configured for Apple Pay ([Apple setup instructions](https://developer.apple.com/documentation/passkit/setting-up-apple-pay))

### Configure the integration

Pass an `acceleratedCheckouts` configuration when setting up the provider or `ShopifyCheckout` instance. This connects the accelerated checkout buttons to your storefront.

```tsx
import {ShopifyCheckoutProvider} from '@shopify/checkout-kit-react-native';

const config = {
  acceleratedCheckouts: {
    storefrontDomain: 'your-shop.myshopify.com',
    storefrontAccessToken: 'your-storefront-access-token',
    // Identify the buyer using exactly one of the supported modes:
    customer: {
      // For buyers authenticated with Shopify Customer Accounts
      accessToken: 'customer-access-token',
    },
    // OR, for buyers identified by contact fields:
    // customer: {
    //   email: 'customer@example.com',
    //   phoneNumber: '0123456789',
    // },
    wallets: {
      applePay: {
        merchantIdentifier: 'merchant.com.yourcompany',
        contactFields: ['email', 'phone'],
        // Optionally restrict shipping countries (ISO 3166-1 alpha-2)
        // supportedShippingCountries: ['US', 'CA'],
      },
    },
  },
};

function App() {
  return (
    <ShopifyCheckoutProvider configuration={config}>
      <YourApp />
    </ShopifyCheckoutProvider>
  );
}
```

`customer` accepts either `{accessToken}` for authenticated Customer Account buyers, or `{email, phoneNumber}` for contact-field identification. These modes are mutually exclusive.

### Render accelerated checkout buttons

Use `AcceleratedCheckoutButtons` to attach accelerated checkout calls-to-action to product or cart surfaces.

```tsx
import {
  AcceleratedCheckoutButtons,
  AcceleratedCheckoutWallet,
} from '@shopify/checkout-kit-react-native';

function CartFooter({cartId}: {cartId: string}) {
  return (
    <AcceleratedCheckoutButtons
      cartId={cartId}
      wallets={[AcceleratedCheckoutWallet.shopPay, AcceleratedCheckoutWallet.applePay]}
    />
  );
}
```

Checkout starts from an existing Storefront cart, or from an app-owned Buy Now cart. On a product page, pass the selected variant and create or reuse its cart only when the buyer taps a wallet button. The callback runs once per accepted tap, never while the buttons render:

```tsx
<AcceleratedCheckoutButtons
  variantId={selectedVariant.id}
  getCart={async ({wallet}) => {
    return createOrReuseBuyNowCart(selectedVariant.id, wallet);
  }}
  wallets={[AcceleratedCheckoutWallet.applePay]}
/>
```

Return `undefined` when your app has already handled cart creation failure. Reject the promise to report the failure through `onFail`.

#### Customize wallet options

Accelerated checkout buttons display every available wallet by default. Use `wallets` to show a subset or adjust the order.

```tsx
// Display only Shop Pay
<AcceleratedCheckoutButtons
  cartId={cartId}
  wallets={[AcceleratedCheckoutWallet.shopPay]}
/>

// Display Shop Pay first, then Apple Pay
<AcceleratedCheckoutButtons
  cartId={cartId}
  wallets={[AcceleratedCheckoutWallet.shopPay, AcceleratedCheckoutWallet.applePay]}
/>
```

If your app offers pickup, show only Shop Pay when the cart contains a pickup-only item or the buyer has selected pickup. For other carts, the example shows both Apple Pay and Shop Pay.

```tsx
<AcceleratedCheckoutButtons
  cartId={cartId}
  wallets={
    cartRequiresPickup || buyerSelectedPickup
      ? [AcceleratedCheckoutWallet.shopPay]
      : [AcceleratedCheckoutWallet.shopPay, AcceleratedCheckoutWallet.applePay]
  }
/>
```

#### Modify the Apple Pay button label

Use `applePayLabel` to map to the native `PayWithApplePayButtonLabel` values. The default is `plain`.

```tsx
import {ApplePayLabel} from '@shopify/checkout-kit-react-native';

<AcceleratedCheckoutButtons
  cartId={cartId}
  applePayLabel={ApplePayLabel.buy}
/>
```

#### Customize the Apple Pay button style

Use `applePayStyle` to set the color style of the Apple Pay button. The default is `automatic`, which adapts to the current appearance (light/dark mode).

```tsx
import {ApplePayStyle} from '@shopify/checkout-kit-react-native';

<AcceleratedCheckoutButtons
  cartId={cartId}
  applePayStyle={ApplePayStyle.whiteOutline}
/>
```

Available styles: `automatic`, `black`, `white`, `whiteOutline`.

#### Customize button corners

The `cornerRadius` prop lets you match the buttons to other calls-to-action in your app. Buttons default to an 8pt radius.

```tsx
// Pill-shaped buttons
<AcceleratedCheckoutButtons cartId={cartId} cornerRadius={16} />

// Square buttons
<AcceleratedCheckoutButtons cartId={cartId} cornerRadius={0} />
```

### Handle loading, errors, and lifecycle events

Accelerated buttons use the same lifecycle callbacks and link policy as sheets.
Use a ref to remember completion without unmounting the button's confirmation UI:

```tsx
const completed = useRef(false);

<AcceleratedCheckoutButtons
  cartId={cartId}
  onStart={() => { completed.current = false; }}
  onComplete={({checkout}) => { completed.current = true; }}
  onDismiss={() => {
    if (completed.current) {
      completed.current = false;
      clearCart();
    }
  }}
  onFail={({error}) => {
    console.error('Accelerated checkout failed:', error.code);
  }}
  onRenderStateChange={(event) => setRenderState(event.state)}
  linkAction="handled"
  onLinkClick={({url}) => Linking.openURL(url)}
/>
```

---

## Contributing

See the [contributing documentation](CONTRIBUTING.md) for details on how to get started.

## License

Shopify's Checkout Kit is provided under an [MIT License](LICENSE).
