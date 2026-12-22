import assert from 'node:assert/strict';
import test from 'node:test';
import {configureRctIntegrationSpm} from './configure-rct-integration-spm.mjs';

const FIXTURE_PBXPROJ = `// !$*UTF8*$!
{
\tarchiveVersion = 1;
\tobjects = {

/* Begin PBXBuildFile section */
\t\tAAAA00000000000000000001 /* ReactHeaders in Frameworks */ = {isa = PBXBuildFile; productRef = BBBB00000000000000000001 /* ReactHeaders */; };
/* End PBXBuildFile section */

/* Begin PBXFrameworksBuildPhase section */
\t\tCCCC00000000000000000001 /* Frameworks */ = {
\t\t\tisa = PBXFrameworksBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tfiles = (
\t\t\t\tAAAA00000000000000000001 /* ReactHeaders in Frameworks */,
\t\t\t);
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};
/* End PBXFrameworksBuildPhase section */

/* Begin PBXNativeTarget section */
\t\tDDDD00000000000000000001 /* RCTIntegrationApp */ = {
\t\t\tisa = PBXNativeTarget;
\t\t\tbuildConfigurationList = EEEE00000000000000000001 /* Build configuration list for PBXNativeTarget "RCTIntegrationApp" */;
\t\t\tbuildPhases = (
\t\t\t\tCCCC00000000000000000001 /* Frameworks */,
\t\t\t);
\t\t\tname = RCTIntegrationApp;
\t\t\tpackageProductDependencies = (
\t\t\t\tBBBB00000000000000000001 /* ReactHeaders */,
\t\t\t);
\t\t};
\t\tDDDD00000000000000000002 /* RCTIntegrationAppTests */ = {
\t\t\tisa = PBXNativeTarget;
\t\t\tbuildConfigurationList = EEEE00000000000000000002 /* Build configuration list for PBXNativeTarget "RCTIntegrationAppTests" */;
\t\t\tbuildPhases = (
\t\t\t);
\t\t\tname = RCTIntegrationAppTests;
\t\t};
/* End PBXNativeTarget section */

/* Begin PBXProject section */
\t\tFFFF00000000000000000001 /* Project object */ = {
\t\t\tisa = PBXProject;
\t\t\tpackageReferences = (
\t\t\t\t111100000000000000000001 /* XCLocalSwiftPackageReference "build/xcframeworks" */,
\t\t\t);
\t\t};
/* End PBXProject section */

/* Begin XCBuildConfiguration section */
\t\t222200000000000000000001 /* Debug */ = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t\tFRAMEWORK_SEARCH_PATHS = (
\t\t\t\t\t"$(inherited)",
\t\t\t\t\t"$(RN_SPM_REACT_SEARCH_PATH)",
\t\t\t\t);
\t\t\t\tOTHER_LDFLAGS = (
\t\t\t\t\t"$(inherited)",
\t\t\t\t\t"-ObjC",
\t\t\t\t\t"$(RN_SPM_REACT_BINARY)",
\t\t\t\t);
\t\t\t\tRN_SPM_FLAVOR = debug;
\t\t\t\t"RN_SPM_REACT_BINARY[sdk=iphonesimulator*]" = "$(SRCROOT)/build/xcframeworks/$(RN_SPM_FLAVOR)/React.xcframework/ios-arm64_x86_64-simulator/React.framework/React";
\t\t\t\t"RN_SPM_REACT_SEARCH_PATH[sdk=iphonesimulator*]" = "$(SRCROOT)/build/xcframeworks/$(RN_SPM_FLAVOR)/React.xcframework/ios-arm64_x86_64-simulator";
\t\t\t};
\t\t\tname = Debug;
\t\t};
\t\t222200000000000000000002 /* Debug */ = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t\tSWIFT_VERSION = 5.0;
\t\t\t};
\t\t\tname = Debug;
\t\t};
/* End XCBuildConfiguration section */

/* Begin XCConfigurationList section */
\t\tEEEE00000000000000000001 /* Build configuration list for PBXNativeTarget "RCTIntegrationApp" */ = {
\t\t\tisa = XCConfigurationList;
\t\t\tbuildConfigurations = (
\t\t\t\t222200000000000000000001 /* Debug */,
\t\t\t);
\t\t};
\t\tEEEE00000000000000000002 /* Build configuration list for PBXNativeTarget "RCTIntegrationAppTests" */ = {
\t\t\tisa = XCConfigurationList;
\t\t\tbuildConfigurations = (
\t\t\t\t222200000000000000000002 /* Debug */,
\t\t\t);
\t\t};
/* End XCConfigurationList section */

/* Begin XCLocalSwiftPackageReference section */
\t\t111100000000000000000001 /* XCLocalSwiftPackageReference "build/xcframeworks" */ = {
\t\t\tisa = XCLocalSwiftPackageReference;
\t\t\trelativePath = "build/xcframeworks";
\t\t};
/* End XCLocalSwiftPackageReference section */

/* Begin XCSwiftPackageProductDependency section */
\t\tBBBB00000000000000000001 /* ReactHeaders */ = {
\t\t\tisa = XCSwiftPackageProductDependency;
\t\t\tpackage = 111100000000000000000001 /* XCLocalSwiftPackageReference "build/xcframeworks" */;
\t\t\tproductName = ReactHeaders;
\t\t};
/* End XCSwiftPackageProductDependency section */
\t};
\trootObject = FFFF00000000000000000001 /* Project object */;
}
`;

test('attaches header-only ReactNative products and mirrors dynamic RN_SPM framework settings onto the test target', () => {
  const result = configureRctIntegrationSpm(FIXTURE_PBXPROJ, {});

  for (const product of ['ReactHeaders', 'ReactNativeHeaders', 'ReactNativeDependenciesHeaders']) {
    assert.match(result, new RegExp(`productName = ${product};`));
    assert.match(result, new RegExp(`\\/\\* ${product} in Frameworks \\*\\/`));
  }

  // Test target gets its own Frameworks build phase and packageProductDependencies.
  const testTargetBlock = result.slice(
    result.indexOf('DDDD00000000000000000002 /* RCTIntegrationAppTests */'),
    result.indexOf('/* End PBXNativeTarget section */'),
  );
  assert.match(testTargetBlock, /packageProductDependencies = \(/);
  assert.match(testTargetBlock, /\/\* Frameworks \*\//);

  // Test Debug build configuration mirrors RN_SPM_* scalars and dynamic framework flags without -ObjC.
  const testConfigBlock = result.slice(
    result.indexOf('222200000000000000000002 /* Debug */'),
    result.indexOf('/* End XCBuildConfiguration section */'),
  );
  assert.match(testConfigBlock, /RN_SPM_FLAVOR = debug;/);
  assert.match(testConfigBlock, /"RN_SPM_REACT_BINARY\[sdk=iphonesimulator\*\]"/);
  assert.match(testConfigBlock, /"\$\(RN_SPM_REACT_BINARY\)"/);
  assert.match(testConfigBlock, /"\$\(RN_SPM_REACT_SEARCH_PATH\)"/);
  assert.doesNotMatch(testConfigBlock, /"-ObjC"/);

  // Does not add a local SDK override when omitted, and re-running is idempotent.
  assert.doesNotMatch(result, /build\/local-packages\/checkout-kit/);
  assert.equal(configureRctIntegrationSpm(result, {}), result);
});

test('handles scalar OTHER_LDFLAGS and FRAMEWORK_SEARCH_PATHS on both app and test targets', () => {
  const scalarFixture = FIXTURE_PBXPROJ
    .replace(
      /FRAMEWORK_SEARCH_PATHS = \(\n\t\t\t\t\t"\$\(inherited\)",\n\t\t\t\t\t"\$\(RN_SPM_REACT_SEARCH_PATH\)",\n\t\t\t\t\);/,
      'FRAMEWORK_SEARCH_PATHS = "$(RN_SPM_REACT_SEARCH_PATH)";',
    )
    .replace(
      /SWIFT_VERSION = 5\.0;/,
      'FRAMEWORK_SEARCH_PATHS = "$(inherited)";\n\t\t\t\tOTHER_LDFLAGS = "-lz";\n\t\t\t\tSWIFT_VERSION = 5.0;',
    );

  const result = configureRctIntegrationSpm(scalarFixture, {});
  const testConfigBlock = result.slice(
    result.indexOf('222200000000000000000002 /* Debug */'),
    result.indexOf('/* End XCBuildConfiguration section */'),
  );
  assert.match(
    testConfigBlock,
    /FRAMEWORK_SEARCH_PATHS = \(\n\t\t\t\t\t"\$\(inherited\)",\n\t\t\t\t\t"\$\(RN_SPM_REACT_SEARCH_PATH\)",\n\t\t\t\t\);/,
  );
  assert.match(
    testConfigBlock,
    /OTHER_LDFLAGS = \(\n\t\t\t\t\t"-lz",\n\t\t\t\t\t"\$\(RN_SPM_REACT_BINARY\)",\n\t\t\t\t\);/,
  );
  assert.equal(configureRctIntegrationSpm(result, {}), result);
});

test('adds a local checkout-kit package reference when localSdkPath is provided', () => {
  const result = configureRctIntegrationSpm(FIXTURE_PBXPROJ, {
    localSdkPath: 'build/local-packages/checkout-kit',
  });
  assert.match(result, /relativePath = "build\/local-packages\/checkout-kit";/);
  assert.match(
    result.slice(
      result.indexOf('/* Begin PBXProject section */'),
      result.indexOf('/* End PBXProject section */'),
    ),
    /XCLocalSwiftPackageReference "build\/local-packages\/checkout-kit"/,
  );
  assert.equal(
    configureRctIntegrationSpm(result, {localSdkPath: 'build/local-packages/checkout-kit'}),
    result,
  );
});

test('mirrors dynamic RN_SPM framework settings from ReactNativeSPM.xcconfig onto the test target', () => {
  const xcconfigBackedFixture = FIXTURE_PBXPROJ.replace(
    /buildSettings = \{\n\t\t\t\tFRAMEWORK_SEARCH_PATHS = \([\s\S]*?\t\t\t\};/,
    'buildSettings = {\n\t\t\t\tSWIFT_VERSION = 5.0;\n\t\t\t};',
  );
  const xcconfigText = `// Generated by React Native on every \`spm add\` and \`spm update\`.

CLANG_CXX_LANGUAGE_STANDARD = c++20
REACT_NATIVE_PATH = $(SRCROOT)/../../node_modules/react-native

HEADER_SEARCH_PATHS = $(inherited) "$(SRCROOT)/build/generated/autolinking/headers"
OTHER_LDFLAGS = $(inherited) -ObjC "$(RN_SPM_REACT_BINARY)" "$(RN_SPM_HERMES_BINARY)"
FRAMEWORK_SEARCH_PATHS = $(inherited) "$(RN_SPM_REACT_SEARCH_PATH)" "$(RN_SPM_HERMES_SEARCH_PATH)"
LD_RUNPATH_SEARCH_PATHS = $(inherited) @executable_path/Frameworks

RN_SPM_FLAVOR = release
RN_SPM_FLAVOR[config=Debug] = debug
SWIFT_ACTIVE_COMPILATION_CONDITIONS[config=Debug] = $(inherited) DEBUG
RN_SPM_FLAVOR[config=Release] = release

RN_SPM_REACT_FRAMEWORK[sdk=iphonesimulator*] = $(SRCROOT)/build/xcframeworks/$(RN_SPM_FLAVOR)/React.xcframework/ios-arm64_x86_64-simulator/React.framework
RN_SPM_REACT_BINARY[sdk=iphonesimulator*] = $(SRCROOT)/build/xcframeworks/$(RN_SPM_FLAVOR)/React.xcframework/ios-arm64_x86_64-simulator/React.framework/React
RN_SPM_REACT_SEARCH_PATH[sdk=iphonesimulator*] = $(SRCROOT)/build/xcframeworks/$(RN_SPM_FLAVOR)/React.xcframework/ios-arm64_x86_64-simulator
RN_SPM_HERMES_BINARY[sdk=iphonesimulator*] = $(SRCROOT)/build/xcframeworks/$(RN_SPM_FLAVOR)/hermesvm.xcframework/ios-arm64_x86_64-simulator/hermesvm.framework/hermesvm
RN_SPM_HERMES_SEARCH_PATH[sdk=iphonesimulator*] = $(SRCROOT)/build/xcframeworks/$(RN_SPM_FLAVOR)/hermesvm.xcframework/ios-arm64_x86_64-simulator
`;

  const result = configureRctIntegrationSpm(xcconfigBackedFixture, {xcconfigText});
  const testConfigBlock = result.slice(
    result.indexOf('222200000000000000000002 /* Debug */'),
    result.indexOf('/* End XCBuildConfiguration section */'),
  );
  assert.match(testConfigBlock, /RN_SPM_FLAVOR = debug;/);
  assert.match(
    testConfigBlock,
    /"RN_SPM_REACT_BINARY\[sdk=iphonesimulator\*\]" = "\$\(SRCROOT\)\/build\/xcframeworks\/\$\(RN_SPM_FLAVOR\)\/React\.xcframework\/ios-arm64_x86_64-simulator\/React\.framework\/React";/,
  );
  assert.match(testConfigBlock, /"\$\(RN_SPM_REACT_BINARY\)"/);
  assert.match(testConfigBlock, /"\$\(RN_SPM_HERMES_BINARY\)"/);
  assert.match(testConfigBlock, /"\$\(RN_SPM_REACT_SEARCH_PATH\)"/);
  assert.match(testConfigBlock, /"\$\(RN_SPM_HERMES_SEARCH_PATH\)"/);
  assert.doesNotMatch(testConfigBlock, /"-ObjC"/);
  assert.equal(configureRctIntegrationSpm(result, {xcconfigText}), result);
});
