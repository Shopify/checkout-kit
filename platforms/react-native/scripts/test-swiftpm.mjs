import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {
  cp,
  mkdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const require = createRequire(import.meta.url);
const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');
const Metro = require('metro');
const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const {values} = parseArgs({
  options: {
    configuration: {
      type: 'string',
      multiple: true,
      default: ['Debug', 'Release'],
    },
    destination: {type: 'string'},
  },
});

assert.equal(process.platform, 'darwin', 'The SwiftPM consumer requires Xcode');
for (const configuration of values.configuration) {
  assert.ok(
    ['Debug', 'Release'].includes(configuration),
    'Use Debug or Release',
  );
}

const consumer = join(root, 'build/swiftpm-consumer');
await rm(consumer, {recursive: true, force: true});
await cp(join(root, 'test/swiftpm-consumer'), consumer, {recursive: true});
const installed = join(consumer, 'node_modules', manifest.name);
await mkdir(installed, {recursive: true});
const archive = join(consumer, 'package.tgz');
execFileSync('pnpm', ['pack', '--out', archive], {cwd: root, stdio: 'pipe'});
execFileSync('tar', ['-xzf', archive, '--strip-components=1', '-C', installed]);
for (const name of ['react', 'react-native', '@babel/runtime']) {
  await mkdir(dirname(join(consumer, 'node_modules', name)), {recursive: true});
  await symlink(
    await realpath(join(root, 'node_modules', name)),
    join(consumer, 'node_modules', name),
  );
}
await writeFile(
  join(consumer, 'package.json'),
  JSON.stringify({
    name: 'checkout-kit-swiftpm-consumer',
    version: '0.0.0',
    private: true,
    dependencies: {
      [manifest.name]: manifest.version,
      react: manifest.devDependencies.react,
      'react-native': manifest.devDependencies['react-native'],
    },
  }),
);
await writeFile(
  join(consumer, 'babel.config.cjs'),
  `module.exports = {presets: [${JSON.stringify(require.resolve('@react-native/babel-preset'))}]};`,
);
await writeFile(join(consumer, 'main.jsbundle'), '');
const project = 'CheckoutKitSwiftPMConsumer.xcodeproj';
execFileSync(
  join(root, '../swift/Scripts/generate_xcode_projects'),
  ['--spec', join(consumer, 'project.yml')],
  {cwd: root, stdio: 'inherit'},
);
const pins = JSON.parse(
  await readFile(join(consumer, 'Package.resolved'), 'utf8'),
);
assert.equal(
  pins.pins[0].state.version,
  manifest.checkoutKit.nativeSdkVersions.ios,
);
const resolutionDirectory = join(
  consumer,
  project,
  'project.xcworkspace/xcshareddata/swiftpm',
);
await mkdir(resolutionDirectory, {recursive: true});
await cp(
  join(consumer, 'Package.resolved'),
  join(resolutionDirectory, 'Package.resolved'),
);
execFileSync(
  process.execPath,
  [
    require.resolve('react-native/scripts/setup-apple-spm'),
    'add',
    '--xcodeproj',
    project,
    '--product-name',
    'CheckoutKitSwiftPMConsumer',
    '--yes',
  ],
  {cwd: consumer, stdio: 'inherit'},
);

const devices = JSON.parse(
  execFileSync('xcrun', ['simctl', 'list', 'devices', 'available', '--json'], {
    encoding: 'utf8',
  }),
);
const simulators = Object.entries(devices.devices)
  .filter(([runtime]) => runtime.includes('.iOS-'))
  .flatMap(([, entries]) => entries);
const simulator =
  simulators.find(device => device.state === 'Booted') ?? simulators[0];
const destination =
  values.destination ??
  `id=${process.env.CURRENT_SIMULATOR_UUID ?? simulator?.udid}`;
assert.ok(!destination.includes('undefined'), 'No available iOS simulator');

for (const configuration of values.configuration) {
  const config = mergeConfig(getDefaultConfig(consumer), {
    projectRoot: consumer,
    watchFolders: [consumer, join(root, 'node_modules')],
    maxWorkers: 2,
    resolver: {useWatchman: false},
    reporter: {update() {}},
  });
  await Metro.runBuild(config, {
    entry: join(consumer, 'index.js'),
    bundleOut: join(consumer, 'main.jsbundle'),
    platform: 'ios',
    dev: configuration === 'Debug',
    minify: configuration === 'Release',
  });
  assert.ok(
    (await readFile(join(consumer, 'main.jsbundle'))).length > 0,
    'The consumer JavaScript bundle must not be empty',
  );
  execFileSync(
    'xcodebuild',
    [
      'test',
      '-project',
      project,
      '-scheme',
      'CheckoutKitSwiftPMConsumer',
      '-configuration',
      configuration,
      '-sdk',
      'iphonesimulator',
      '-destination',
      destination,
      '-parallel-testing-enabled',
      'NO',
      '-collect-test-diagnostics',
      'never',
      '-derivedDataPath',
      join(consumer, 'DerivedData'),
      '-resultBundlePath',
      join(consumer, `${configuration}.xcresult`),
      '-disableAutomaticPackageResolution',
      '-onlyUsePackageVersionsFromResolvedFile',
      'CODE_SIGNING_ALLOWED=NO',
    ],
    {cwd: consumer, stdio: 'inherit'},
  );
}
