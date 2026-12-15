import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const check = fileURLToPath(new URL('check-swiftpm-pin.mjs', import.meta.url));

function packageRoot({ios, files}) {
  const root = mkdtempSync(join(tmpdir(), 'check-swiftpm-pin-'));
  mkdirSync(join(root, 'ios'));
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({files, checkoutKit: {nativeSdkVersions: {ios}}}),
  );
  writeFileSync(
    join(root, 'ios/Package.swift'),
    `.package(url: "https://github.com/Shopify/checkout-kit", exact: "${ios}")\n`,
  );
  return root;
}

function runCheck(options) {
  const root = packageRoot(options);
  try {
    execFileSync(process.execPath, [check, root], {stdio: 'pipe'});
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
}

test('a shipped podspec allows the last CocoaPods Swift SDK', () => {
  runCheck({ios: '4.2.0', files: ['ios', '*.podspec']});
});

test('a shipped podspec rejects a Swift SDK that CocoaPods does not have', () => {
  assert.throws(
    () => runCheck({ios: '4.3.0', files: ['ios', '*.podspec']}),
    /CocoaPods Trunk has no ShopifyCheckoutKit after 4\.2\.0/,
  );
});

test('a package without a podspec can move past the last CocoaPods Swift SDK', () => {
  runCheck({ios: '4.3.0', files: ['ios', '!RNShopifyCheckoutKit.podspec']});
});
