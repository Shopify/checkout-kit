import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const swiftManifest = await readFile(join(root, 'ios/Package.swift'), 'utf8');
const sdkPin = swiftManifest.match(
  /\.package\(url: "https:\/\/github\.com\/Shopify\/checkout-kit", exact: "([^"\n]+)"\)/,
)?.[1];
assert.equal(
  sdkPin,
  manifest.checkoutKit.nativeSdkVersions.ios,
  'The shipped SwiftPM literal SDK pin must match package.json',
);
