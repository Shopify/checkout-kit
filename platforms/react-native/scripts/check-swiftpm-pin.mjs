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

// SwiftPM can advance independently of the last Swift SDK on CocoaPods Trunk.
const shipsPodspec = (manifest.files ?? []).some(
  entry => !entry.startsWith('!') && entry.endsWith('.podspec'),
);
if (shipsPodspec) {
  assert.equal(
    manifest.checkoutKit.nativeSdkVersions.cocoapods,
    '4.2.0',
    'checkoutKit.nativeSdkVersions.cocoapods must pin 4.2.0, the last Swift SDK on CocoaPods Trunk',
  );
}
