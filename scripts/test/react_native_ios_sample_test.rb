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

  private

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
