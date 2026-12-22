import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const check = fileURLToPath(new URL('check-swiftpm-pin.mjs', import.meta.url));

function packageRoot({ios, cocoapods, files}) {
  const root = mkdtempSync(join(tmpdir(), 'check-swiftpm-pin-'));
  mkdirSync(join(root, 'ios'));
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({files, checkoutKit: {nativeSdkVersions: {ios, cocoapods}}}),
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

test('a shipped podspec can stay on the last CocoaPods release while SwiftPM advances', () => {
  runCheck({ios: '4.2.1', cocoapods: '4.2.0', files: ['ios', '*.podspec']});
});

for (const cocoapods of [undefined, '4.2.1']) {
  test(`a shipped podspec rejects CocoaPods pin ${cocoapods}`, () => {
    assert.throws(
      () => runCheck({ios: '4.2.1', cocoapods, files: ['ios', '*.podspec']}),
      /nativeSdkVersions\.cocoapods must pin/,
    );
  });
}

test('a package without a podspec can move past the last CocoaPods Swift SDK', () => {
  runCheck({ios: '4.3.0', files: ['ios', '!RNShopifyCheckoutKit.podspec']});
});
