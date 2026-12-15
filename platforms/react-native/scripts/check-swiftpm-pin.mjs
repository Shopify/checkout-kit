import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const expectedVersion = manifest.checkoutKit.nativeSdkVersions.ios;
const swiftManifest = await readFile(join(root, 'ios/Package.swift'), 'utf8');
const sdkPin = swiftManifest.match(
  /\.package\(url: "https:\/\/github\.com\/Shopify\/checkout-kit", exact: "([^"\n]+)"\)/,
)?.[1];
assert.equal(
  sdkPin,
  expectedVersion,
  'The shipped SwiftPM literal SDK pin must match package.json',
);

for (const relativePath of [
  'sample/ios/Package.resolved',
  'test/rct-integration-app/Package.resolved',
  'test/swiftpm-consumer/Package.resolved',
]) {
  const resolvedPath = join(root, relativePath);
  if (!existsSync(resolvedPath)) continue;
  const resolved = JSON.parse(await readFile(resolvedPath, 'utf8'));
  const pin = resolved.pins?.find(entry => entry.identity === 'checkout-kit');
  assert.ok(pin, `${relativePath} must pin checkout-kit`);
  assert.equal(
    pin.state?.version,
    expectedVersion,
    `${relativePath} must match checkoutKit.nativeSdkVersions.ios`,
  );
}

// CocoaPods Trunk has no ShopifyCheckoutKit release after this version, because
// the Swift podspec is gone. RNShopifyCheckoutKit.podspec pins the pods to
// nativeSdkVersions.ios, so a later pin breaks `pod install` for its consumers.
const lastCocoaPodsSwiftSdk = '4.2.0';
const shipsPodspec = (manifest.files ?? []).some(
  entry => !entry.startsWith('!') && entry.endsWith('.podspec'),
);
assert.ok(
  !shipsPodspec || expectedVersion === lastCocoaPodsSwiftSdk,
  `package.json ships a podspec, and CocoaPods Trunk has no ShopifyCheckoutKit ` +
    `after ${lastCocoaPodsSwiftSdk}. Decide the CocoaPods compatibility policy ` +
    `before checkoutKit.nativeSdkVersions.ios moves past ${lastCocoaPodsSwiftSdk}.`,
);
