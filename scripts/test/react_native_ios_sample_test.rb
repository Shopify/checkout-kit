require "fileutils"
require "minitest/autorun"
require "open3"
require "tmpdir"

class ReactNativeIOSSampleTest < Minitest::Test
  ROOT = File.expand_path("../..", __dir__)

  def test_run_generates_swiftpm_and_preserves_device_and_metro_options
    with_sample_command("sample/scripts/ios", "--udid", "synthetic-device", "--port", "8082", "--no-packager") do |commands|
      assert_equal ["pnpm", "spm", "react-native", "run-ios"], commands.first(4)
      assert_includes commands, "-disableAutomaticPackageResolution -onlyUsePackageVersionsFromResolvedFile"
      assert_equal ["--udid", "synthetic-device", "--port", "8082", "--no-packager"], commands.last(5)
      refute_includes commands, "pod-install"
    end
  end

  def test_open_generates_the_default_project_without_a_pods_workspace
    with_sample_command("scripts/open", "--ios") do |commands|
      assert_equal ["pnpm", "sample", "spm", "xed"], commands.first(4)
      assert commands.last.end_with?("sample/ios/CheckoutKitReactNativeDemo.xcodeproj"), commands.inspect
      refute commands.any? { |argument| argument.end_with?(".xcworkspace") }
    end
  end

  def test_build_checks_debug_and_release_using_the_pinned_swiftpm_project
    with_sample_command("sample/scripts/build_ios") do |commands|
      assert_equal ["pnpm", "spm"], commands.first(2)
      assert_equal 2, commands.count("xcodebuild")
      assert_equal 2, commands.count("CheckoutKitReactNativeDemo.xcodeproj")
      assert_includes commands, "Debug"
      assert_includes commands, "Release"
      assert_equal 2, commands.count("-disableAutomaticPackageResolution")
      assert_equal 2, commands.count("-onlyUsePackageVersionsFromResolvedFile")
      refute_includes commands, "-workspace"
    end
  end

  def test_install_artifacts_build_from_the_generated_project
    with_sample_command("e2e/scripts/build_react_native_ios") do |commands|
      assert_equal ["pnpm", "module", "build", "pnpm", "sample", "spm", "archive", "--project", "CheckoutKitReactNativeDemo.xcodeproj"], commands.first(9)
      assert_includes commands, "-project"
      refute_includes commands, "-workspace"
      assert_includes commands, "E2E_REACT_NATIVE_IOS_APP_PATH"
      assert_includes commands, "E2E_REACT_NATIVE_IOS_SIMULATOR_APP_PATH"
    end
  end

  def test_testflight_archive_uses_the_generated_project_and_preserves_build_number
    with_sample_command("e2e/scripts/build_react_native_ios_testflight") do |commands|
      assert_equal ["pnpm", "module", "build", "pnpm", "sample", "spm", "archive", "--project", "CheckoutKitReactNativeDemo.xcodeproj"], commands.first(9)
      assert_includes commands, "CURRENT_PROJECT_VERSION=123"
      assert_includes commands, "verify-build-number"
      assert_includes commands, "NIGHTLY_REACT_NATIVE_IOS_IPA_PATH"
      refute_includes commands, "--workspace"
    end
  end

  def test_test_ios_uses_swiftpm_and_pins_package_resolved_by_default
    with_test_ios_command do |commands, copied_resolved|
      assert_includes commands, "setup-apple-spm"
      assert_includes commands, "RCTIntegrationApp.xcodeproj"
      assert_includes commands, "-project"
      assert_includes commands, "-disableAutomaticPackageResolution"
      assert_includes commands, "-onlyUsePackageVersionsFromResolvedFile"
      refute_includes commands, "--local-sdk-path"
      assert_includes copied_resolved, '"identity": "checkout-kit"'
    end
  end

  def test_test_ios_local_injects_local_sdk_override_without_strict_resolved_pin
    with_test_ios_command("--local") do |commands, copied_resolved|
      assert_includes commands, "setup-apple-spm"
      assert_includes commands, "--local-sdk-path"
      assert_includes commands, "build/local-packages/checkout-kit"
      assert_includes commands, "-disableAutomaticPackageResolution"
      refute_includes commands, "-onlyUsePackageVersionsFromResolvedFile"
      assert_includes copied_resolved, '"identity" : "viewinspector"'
      refute_includes copied_resolved, '"identity": "checkout-kit"'
    end
  end

  def test_test_ios_falls_back_to_simulator_discovery_when_uuid_unset
    with_test_ios_command(simulator_uuid: nil) do |commands, _copied_resolved|
      assert_includes commands, "id=11111111-2222-3333-4444-555555555555"
    end
  end

  private

  def with_test_ios_command(*arguments, simulator_uuid: "synthetic-device")
    Dir.mktmpdir do |directory|
      rn_dir = File.join(directory, "platforms/react-native")
      sample_scripts = File.join(rn_dir, "sample/scripts")
      test_app = File.join(rn_dir, "test/rct-integration-app")
      swift_scripts = File.join(directory, "platforms/swift/Scripts")
      rn_scripts = File.join(rn_dir, "scripts")
      fake_rn_pkg = File.join(rn_dir, "node_modules/react-native/scripts")

      [sample_scripts, test_app, swift_scripts, rn_scripts, fake_rn_pkg].each { |dir| FileUtils.mkdir_p(dir) }

      FileUtils.cp(File.join(ROOT, "Package.resolved"), File.join(directory, "Package.resolved"))
      FileUtils.cp(File.join(ROOT, "platforms/react-native/sample/scripts/test_ios"), File.join(sample_scripts, "test_ios"))
      FileUtils.cp(File.join(ROOT, "platforms/react-native/sample/scripts/simulator"), File.join(sample_scripts, "simulator"))
      FileUtils.cp(File.join(ROOT, "platforms/react-native/package.json"), File.join(rn_dir, "package.json"))
      FileUtils.cp(File.join(ROOT, "platforms/react-native/test/rct-integration-app/Package.resolved"), File.join(test_app, "Package.resolved"))

      gen = File.join(swift_scripts, "generate_xcode_projects")
      File.write(gen, "#!/bin/bash\nmkdir -p \"#{test_app}/RCTIntegrationApp.xcodeproj\"\n")
      FileUtils.chmod("+x", gen)

      setup_spm = File.join(fake_rn_pkg, "setup-apple-spm.js")
      File.write(setup_spm, "const fs = require('node:fs'); fs.appendFileSync(process.env.COMMAND_LOG, ['setup-apple-spm', ...process.argv.slice(2)].join('\\n') + '\\n');\n")

      configure_spm = File.join(rn_scripts, "configure-rct-integration-spm.mjs")
      File.write(configure_spm, "import fs from 'node:fs'; fs.appendFileSync(process.env.COMMAND_LOG, ['configure-rct-integration-spm', ...process.argv.slice(2)].join('\\n') + '\\n');\n")

      print_codes = File.join(rn_scripts, "print-error-codes.mjs")
      File.write(print_codes, "console.log('[\"unknown\"]');\n")

      bin = File.join(directory, "bin")
      FileUtils.mkdir_p(bin)
      executable = File.join(bin, "xcodebuild")
      File.write(executable, "#!/bin/bash\nprintf '%s\\n' 'xcodebuild' \"$@\" >> \"$COMMAND_LOG\"\n[[ \" $* \" == *\" -disableAutomaticPackageResolution \"* ]] || exit 1\n")
      FileUtils.chmod("+x", executable)

      xcrun = File.join(bin, "xcrun")
      File.write(xcrun, "#!/bin/bash\necho '    iPhone 17 Pro (11111111-2222-3333-4444-555555555555) (Booted)'\n")
      FileUtils.chmod("+x", xcrun)

      log = File.join(directory, "commands")
      output, error, status = Open3.capture3(
        { "PATH" => "#{bin}:#{ENV.fetch('PATH')}", "COMMAND_LOG" => log, "CURRENT_SIMULATOR_UUID" => simulator_uuid, "CI" => "true", "USE_LOCAL_SDK" => nil },
        "bash", File.join(sample_scripts, "test_ios"), *arguments,
        chdir: File.join(rn_dir, "sample")
      )
      assert status.success?, "#{output}#{error}"
      copied_resolved = File.read(File.join(test_app, "RCTIntegrationApp.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved"))
      yield File.readlines(log, chomp: true), copied_resolved
    end
  end

  def with_sample_command(relative_path, *arguments)
    Dir.mktmpdir do |directory|
      path = relative_path.start_with?("e2e/") ? relative_path : File.join("platforms/react-native", relative_path)
      source = File.join(ROOT, path)
      destination = File.join(directory, path)
      FileUtils.mkdir_p(File.dirname(destination))
      FileUtils.mkdir_p(File.join(directory, "platforms/react-native/sample/ios"))
      FileUtils.cp(source, destination)
      if relative_path == "sample/scripts/build_ios"
        FileUtils.cp(File.join(File.dirname(source), "simulator"), File.dirname(destination))
      end
      if relative_path.start_with?("e2e/")
        File.write(File.join(File.dirname(destination), "bitrise_ci_helpers"), <<~BASH)
          e2e_configure_storefront() { :; }
          e2e_log() { :; }
          e2e_deploy_dir() { printf '%s' '#{directory}'; }
        BASH
        File.write(File.join(File.dirname(destination), "ios_build_helpers"), <<~BASH)
          e2e_reject_ios_signing_overrides() { :; }
          e2e_build_ios_device_ipa() {
            printf '%s\\n' archive "$@" >> "$COMMAND_LOG"
            E2E_IOS_PROVISIONED_IPA='#{directory}/synthetic.ipa'
          }
          e2e_assert_archived_build_number() { printf '%s\\n' verify-build-number "$@" >> "$COMMAND_LOG"; }
        BASH
      end
      bin = File.join(directory, "bin")
      FileUtils.mkdir_p(bin)
      %w[pnpm react-native xed xcodebuild sccache envman ditto].each do |command|
        executable = File.join(bin, command)
        File.write(executable, "#!/bin/bash\nprintf '%s\\n' '#{command}' \"$@\" >> \"$COMMAND_LOG\"\n")
        if command == "xcodebuild"
          File.open(executable, "a") do |file|
            file.puts '[[ " $* " == *" -disableAutomaticPackageResolution "* ]] || exit 1'
            file.puts 'while [ "$#" -gt 1 ]; do if [ "$1" = -derivedDataPath ]; then mkdir -p "$2/Build/Products/Release-iphonesimulator/CheckoutKitReactNativeDemo.app"; fi; shift; done'
          end
        end
        FileUtils.chmod("+x", executable)
      end
      log = File.join(directory, "commands")
      output, error, status = Open3.capture3(
        { "PATH" => "#{bin}:#{ENV.fetch('PATH')}", "COMMAND_LOG" => log, "CURRENT_SIMULATOR_UUID" => "synthetic-device", "CI" => "true", "USE_LOCAL_SDK" => nil,
          "BITRISE_BUILD_NUMBER" => "123", "NIGHTLY_IOS_PROVISIONING_PROFILE_SPECIFIER" => "synthetic-profile" },
        "bash", destination, *arguments,
        chdir: relative_path.start_with?("e2e/") ? directory : File.join(directory, "platforms/react-native/sample")
      )
      assert status.success?, "#{output}#{error}"
      yield File.readlines(log, chomp: true)
    end
  end
end
