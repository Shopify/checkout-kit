# frozen_string_literal: true

require "minitest/autorun"
require "fileutils"
require "open3"
require "tmpdir"
require "yaml"

class ReleaseProtocolDependencyTest < Minitest::Test
  VALIDATOR = File.expand_path("../../.github/scripts/validate-release-version", __dir__)

  def test_kit_release_validates_every_features_tests_and_api
    workflow = YAML.safe_load_file(File.expand_path("../../.github/workflows/android-publish.yml", __dir__), aliases: true)
    steps = workflow.fetch("jobs").values.flat_map { |job| job.fetch("steps", []) }
    validation = steps.find { |step| step["name"] == "Test and check API against the published protocol" }

    assert_equal "./gradlew testDebugUnitTest apiCheck --console=plain", validation.fetch("run")
  end

  def test_protocol_can_release_before_kit_adopts_it
    Dir.mktmpdir("protocol-release") do |root|
      catalog_dir = File.join(root, "platforms/android/gradle")
      FileUtils.mkdir_p(catalog_dir)
      File.write(File.join(catalog_dir, "libs.versions.toml"), <<~TOML)
        [versions]
        checkoutKitAndroid = "4.0.0"
        embeddedCheckoutProtocolAndroidRelease = "2026.09.28.1"
        embeddedCheckoutProtocolAndroid = "2026.08.25.1"
      TOML

      android, error, status = Open3.capture3(VALIDATOR, "Android", chdir: root)
      assert status.success?, error
      assert_includes android.lines, "android_protocol_version=2026.08.25.1\n"

      protocol, error, status = Open3.capture3(VALIDATOR, "Embedded Checkout Protocol", chdir: root)
      assert status.success?, error
      assert_includes protocol.lines, "version=2026.09.28.1\n"
      assert_includes protocol.lines, "tag=embedded-checkout-protocol/2026.09.28.1\n"
    end
  end

  def test_ios_release_has_no_publish_workflow_and_dispatch_is_guarded
    Dir.mktmpdir("ios-release") do |root|
      swift_dir = File.join(root, "platforms/swift/Sources/ShopifyCheckout")
      FileUtils.mkdir_p(swift_dir)
      File.write(File.join(swift_dir, "ShopifyCheckoutKit.swift"), "public let version = \"4.2.0\"\n")
      File.write(File.join(swift_dir, "MetaData.swift"), "  package static let version = \"4.2.0\"\n")

      ios, error, status = Open3.capture3(VALIDATOR, "iOS", chdir: root)
      assert status.success?, error
      assert_includes ios.lines, "version=4.2.0\n"
      assert_includes ios.lines, "tag=4.2.0\n"
      assert_includes ios.lines, "publish_workflow=\n"
    end

    workflow = YAML.safe_load_file(File.expand_path("../../.github/workflows/release.yml", __dir__), aliases: true)
    steps = workflow.fetch("jobs").values.flat_map { |job| job.fetch("steps", []) }
    dispatch = steps.find { |step| step["name"] == "Dispatch publish workflow" }

    assert_includes dispatch.fetch("if"), "steps.release.outputs.publish_workflow != ''"
  end

  def test_ios_release_rejects_metadata_that_differs_from_the_sdk_version
    Dir.mktmpdir("ios-release-mismatch") do |root|
      swift_dir = File.join(root, "platforms/swift/Sources/ShopifyCheckout")
      FileUtils.mkdir_p(swift_dir)
      File.write(File.join(swift_dir, "ShopifyCheckoutKit.swift"), "public let version = \"4.3.0\"\n")
      File.write(File.join(swift_dir, "MetaData.swift"), "  package static let version = \"4.2.0\"\n")

      ios, error, status = Open3.capture3(VALIDATOR, "iOS", chdir: root)
      refute status.success?, ios
      assert_includes error, "Version '4.2.0' does not match source version '4.3.0'."
      assert_includes error, "file=platforms/swift/Sources/ShopifyCheckout/MetaData.swift"
    end
  end
end
