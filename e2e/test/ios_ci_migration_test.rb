# frozen_string_literal: true

require "minitest/autorun"
require "bundler"
require "yaml"
require_relative "../lib/ios_ci_run_plan"

class IOSCIMigrationTest < Minitest::Test
  ROOT = File.expand_path("../..", __dir__)
  CONFIG_PATH = File.join(ROOT, "e2e/config/ios_ci.yml")
  CHECKS = {
    "Swift lint" => ["./Scripts/lint check --verbose --skip-pod", [
      "platforms/swift/Sources/ShopifyCheckoutKit/Checkout.swift",
      ".swiftlint.yml",
      "scripts/swift_mint",
      ".github/workflows/swift-lint.yml"
    ]],
    "CocoaPods validation" => ["bundle exec pod lib lint ShopifyCheckoutKit.podspec --allow-warnings", [
      "ShopifyCheckoutKit.podspec",
      "platforms/swift/Gemfile.lock",
      ".github/workflows/swift-lint.yml"
    ]],
    "React Native Swift lint" => ["./scripts/lint_swift check", [
      "platforms/react-native/ios/ShopifyCheckoutKit.swift",
      "platforms/react-native/.swiftlint.yml",
      "platforms/react-native/test/rct-integration-app/RCTIntegrationApp/AppDelegate.swift",
      "platforms/swift/Mintfile",
      "scripts/check_xcodebuild_package_resolution",
      ".github/workflows/rn-lint.yml"
    ]],
    "Swift API compatibility" => ["./Scripts/api check", [
      "platforms/swift/Sources/ShopifyCheckoutKit/Checkout.swift",
      "protocols/universal-commerce-protocol/embedded-checkout-protocol/languages/swift/Models.swift",
      "Package.swift",
      ".github/workflows/breaking-changes.yml"
    ]],
    "Protocol consumer compatibility" => ["compat/check.sh", [
      "protocols/universal-commerce-protocol/embedded-checkout-protocol/languages/swift/Models.swift",
      "protocols/universal-commerce-protocol/embedded-checkout-protocol/languages/kotlin/Models.kt",
      "protocols/universal-commerce-protocol/embedded-checkout-protocol/languages/typescript/models.ts",
      "protocols/universal-commerce-protocol/embedded-checkout-protocol/scripts/generate_models.sh",
      ".github/workflows/protocol-test.yml"
    ]]
  }.freeze

  def pipeline
    @pipeline ||= YAML.safe_load_file(File.join(ROOT, "e2e/bitrise.yml"), aliases: true)
  end

  def ci_workflows
    pipeline.fetch("pipelines").fetch("ci-ios").fetch("workflows")
  end

  def script_contents(steps)
    steps.flat_map do |step|
      name, options = step.first
      if name.start_with?("bundle::")
        script_contents(pipeline.fetch("step_bundles").fetch(name.delete_prefix("bundle::")).fetch("steps"))
      else
        (options || {}).fetch("inputs", []).filter_map { |input| input["content"] }
      end
    end.join("\n")
  end

  def workflows_for(command)
    ci_workflows.keys.select do |name|
      script_contents(pipeline.fetch("workflows").fetch(name).fetch("steps")).include?(command)
    end
  end

  def test_every_previously_github_hosted_check_runs_in_the_ios_pipeline
    CHECKS.each do |name, (command, _paths)|
      refute_empty workflows_for(command), "#{name} must run in ci-ios"
    end
  end

  def test_changed_files_select_every_migrated_check_they_affect
    CHECKS.each do |name, (command, paths)|
      workflows = workflows_for(command)
      refute_empty workflows, "#{name} must run in ci-ios"
      paths.each do |path|
        selected = IOSCIRunPlan.load(CONFIG_PATH, changed_files: [path]).selected_job_ids.map { |id| "ci-ios-#{id}" }
        refute_empty selected & workflows, "#{path} must select #{name}"
      end
    end
  end

  def test_only_ios_ci_handles_main_pushes
    pipelines = pipeline.fetch("pipelines")
    assert_equal [{"branch" => "main"}], pipelines.dig("ci-ios", "triggers", "push")
    refute pipelines.fetch("e2e").fetch("triggers").key?("push")
  end

  def test_protocol_compatibility_pins_the_java_setup_step
    steps = pipeline.dig("workflows", "ci-ios-protocol-compat", "steps")
    java = steps.flat_map(&:keys).find { |key| key.start_with?("set-java-version@") }
    assert_match(/\Aset-java-version@\d+\.\d+\.\d+\z/, java)
  end

  def test_ios_report_waits_for_every_declared_check
    report = ci_workflows.fetch("ci-ios-report")
    assert_equal "workflow", report.fetch("should_always_run")
    assert_equal IOSCIRunPlan.load(CONFIG_PATH).workflow_names.sort, report.fetch("depends_on").sort
  end

  def test_each_migrated_check_has_an_independently_selected_workflow
    expected = %w[swift-lint swift-podspec react-native-swift-lint swift-api protocol-compat]
    assert_empty expected - IOSCIRunPlan.load(CONFIG_PATH).job_ids
    assert_equal 9, IOSCIRunPlan.load(CONFIG_PATH).job_ids.length
    expected.each do |id|
      workflow = ci_workflows.fetch("ci-ios-#{id}")
      assert_equal ["ci-ios-plan"], workflow.fetch("depends_on")
      assert_equal '{{ enveq "CI_IOS_' + id.upcase.tr("-", "_") + '" "true" }}', workflow.dig("run_if", "expression")
    end
  end

  def test_frozen_cocoapods_bundle_supports_changing_stack_platforms
    lockfile = Bundler::LockfileParser.new(File.read(File.join(ROOT, "platforms/swift/Gemfile.lock")))
    assert_includes lockfile.platforms.map(&:to_s), "ruby"

    environment = pipeline.fetch("workflows").fetch("ci-ios-swift-podspec").fetch("envs").reduce({}, :merge)
    assert_equal "true", environment.fetch("BUNDLE_FROZEN")
    assert_equal "true", environment.fetch("BUNDLE_FORCE_RUBY_PLATFORM")
  end

  def test_javascript_and_android_changes_skip_react_native_swift_lint
    %w[
      platforms/react-native/src/index.ts
      platforms/react-native/android/build.gradle
      protocols/universal-commerce-protocol/embedded-checkout-protocol/languages/typescript/models.ts
    ].each do |path|
      refute_includes IOSCIRunPlan.load(CONFIG_PATH, changed_files: [path]).selected_job_ids, "react-native-swift-lint", path
    end
  end

  def test_docs_and_maestro_flow_changes_skip_all_ios_jobs
    %w[README.md platforms/swift/docs/usage.md e2e/tests/checkout/launch.yaml].each do |path|
      assert_empty IOSCIRunPlan.load(CONFIG_PATH, changed_files: [path]).selected_job_ids, path
    end
  end

  def test_linter_update_instructions_point_to_the_pipeline_that_runs_swift_lint
    updates = YAML.safe_load_file(File.join(ROOT, ".github/workflows/swift-update-linters.yml"))
    publish = updates.fetch("jobs").fetch("check-updates").fetch("steps").last.fetch("run")

    assert_includes publish, "ci-ios"
    assert_includes publish, "auto/update-linters"
    refute_includes publish, "gh workflow run swift-lint.yml"
  end

  def test_product_github_workflow_graph_uses_linux_runners
    pending = [".github/workflows/ci.yml"]
    visited = []
    until pending.empty?
      path = pending.shift
      next if visited.include?(path)

      visited << path
      document = YAML.safe_load_file(File.join(ROOT, path), aliases: true)
      document.fetch("jobs").each do |name, job|
        if job["uses"]
          pending << job.fetch("uses").delete_prefix("./")
        else
          assert_equal "ubuntu-latest", job.fetch("runs-on"), "#{path}:#{name} requires a Linux runner"
        end
      end
    end
  end
end
