# frozen_string_literal: true

require "fileutils"
require "minitest/autorun"
require "open3"
require "tmpdir"
require_relative "../lib/ios_ci_run_plan"

class BitriseCIHelpersTest < Minitest::Test
  REPO_ROOT = File.expand_path("../..", __dir__)
  HELPERS = File.join(REPO_ROOT, "e2e", "scripts", "bitrise_ci_helpers")

  def test_changed_files_are_written_to_a_temporary_file
    Dir.mktmpdir do |directory|
      output, error, status = run_helper(
        "changed_files=\"$(e2e_changed_files_file)\"; printf '%s\\n' \"$changed_files\"; test -f \"$changed_files\"",
        "TMPDIR" => directory,
        "BITRISE_DEPLOY_DIR" => File.join(directory, "deploy"),
        "BITRISE_GIT_BRANCH_DEST" => "HEAD"
      )

      assert status.success?, error
      assert output.chomp.start_with?(directory), output
      refute output.chomp.start_with?(File.join(directory, "deploy")), output
    end
  end

  def test_non_pr_build_selects_all_native_jobs_without_a_complete_list
    Dir.mktmpdir do |directory|
      output, error, status = run_helper(
        'changed_files="$(e2e_changed_files_file)"; cat "$changed_files"',
        "TMPDIR" => directory,
        "BITRISE_DEPLOY_DIR" => File.join(directory, "deploy")
      )

      assert status.success?, error
      assert_all_native_jobs(output)
    end
  end

  def test_push_uses_complete_changed_files_and_falls_back_for_incomplete_input
    Dir.mktmpdir do |directory|
      files = "README.md\nplatforms/swift/Example.swift"
      env = {"BITRISE_DEPLOY_DIR" => directory}
      command = 'changed="$(e2e_changed_files_file)"; cat "$changed"'
      all_jobs = ["e2e/bitrise.yml", ".ci/changed-file-filters.yml"]
      [
        ["true", files, files.lines.map(&:chomp)],
        ["false", files, all_jobs],
        [nil, files, all_jobs],
        ["true", Array.new(3000, "file").join("\n"), all_jobs]
      ].each do |complete, changed, expected|
        output, error, status = run_helper(command, env.merge("BITRISE_GIT_CHANGED_FILES_COMPLETE" => complete, "BITRISE_GIT_CHANGED_FILES" => changed))
        assert status.success?, error
        assert_equal expected, output.lines.map(&:chomp)
        assert_all_native_jobs(output) if expected == all_jobs
      end
    end
  end

  def test_readme_only_push_skips_jobs_only_with_a_complete_list
    Dir.mktmpdir do |directory|
      ["true", "false", nil].each do |complete|
        output, error, status = run_helper(
          'changed="$(e2e_changed_files_file)"; cat "$changed"',
          "BITRISE_DEPLOY_DIR" => directory,
          "BITRISE_GIT_CHANGED_FILES" => "README.md",
          "BITRISE_GIT_CHANGED_FILES_COMPLETE" => complete
        )
        assert status.success?, error
        if complete == "true"
          assert_equal ["README.md"], output.lines.map(&:chomp)
          assert_empty selected_job_ids(output)
        else
          assert_all_native_jobs(output)
        end
      end
    end
  end

  def test_false_pull_request_value_selects_all_native_jobs
    Dir.mktmpdir do |directory|
      output, error, status = run_helper(
        'changed_files="$(e2e_changed_files_file)"; cat "$changed_files"',
        "TMPDIR" => directory,
        "BITRISE_DEPLOY_DIR" => File.join(directory, "deploy"),
        "BITRISE_PULL_REQUEST" => "false"
      )

      assert status.success?, error
      assert_all_native_jobs(output)
    end
  end

  def test_non_pr_build_does_not_require_a_github_token
    Dir.mktmpdir do |directory|
      _output, error, status = run_helper(
        "e2e_export_github_token",
        "BITRISE_DEPLOY_DIR" => directory
      )

      assert status.success?, error
    end
  end

  def test_pr_build_fails_when_branch_head_config_cannot_be_read
    Dir.mktmpdir do |directory|
      _output, error, status = run_helper(
        "e2e_branch_bitrise_config",
        "BITRISE_DEPLOY_DIR" => directory,
        "BITRISE_PULL_REQUEST" => "123",
        "BITRISE_GIT_COMMIT" => "missing-commit"
      )

      refute status.success?
      assert_includes error, "Rebase on main"
    end
  end

  def test_non_pr_build_uses_the_checked_out_config
    Dir.mktmpdir do |directory|
      output, error, status = run_helper(
        "config=\"$(e2e_branch_bitrise_config)\"; cmp e2e/bitrise.yml \"$config\"",
        "BITRISE_DEPLOY_DIR" => directory
      )

      assert status.success?, "#{output}#{error}"
    end
  end

  def test_ios_keyboard_setup_suppresses_and_verifies_first_use_onboarding
    output, error, status, calls = run_keyboard_setup("1")

    assert status.success?, "#{output}#{error}"
    assert_equal [
      "simctl spawn test-simulator defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool YES",
      "simctl spawn test-simulator defaults read com.apple.keyboard.preferences DidShowContinuousPathIntroduction"
    ], calls
  end

  def test_ios_keyboard_setup_fails_when_onboarding_suppression_was_not_applied
    _output, error, status, _calls = run_keyboard_setup("0")

    refute status.success?
    assert_includes error, "Unable to suppress iOS keyboard onboarding"
  end

  private

  def selected_job_ids(output)
    IOSCIRunPlan.load(File.join(REPO_ROOT, "e2e/config/ios_ci.yml"),
      changed_files: output.lines.map(&:chomp)).selected_job_ids
  end

  def assert_all_native_jobs(output)
    assert_equal ["e2e/bitrise.yml", ".ci/changed-file-filters.yml"], output.lines.map(&:chomp)
    assert_equal IOSCIRunPlan.load(File.join(REPO_ROOT, "e2e/config/ios_ci.yml")).job_ids,
      selected_job_ids(output)
  end

  def run_keyboard_setup(preference)
    Dir.mktmpdir do |directory|
      bin = File.join(directory, "bin")
      FileUtils.mkdir_p(bin)
      calls = File.join(directory, "calls")
      executable = File.join(bin, "xcrun")
      File.write(executable, <<~SH)
        #!/usr/bin/env bash
        printf '%s\\n' "$*" >> "$KEYBOARD_CALLS"
        if [ "$5" = read ]; then printf '%s\\n' "$KEYBOARD_PREFERENCE"; fi
      SH
      File.chmod(0o755, executable)
      output, error, status = run_helper(
        "e2e_prepare_ios_keyboard",
        "BITRISE_DEPLOY_DIR" => directory,
        "PATH" => "#{bin}:#{ENV.fetch('PATH')}",
        "E2E_DEVICE_ID" => "test-simulator",
        "KEYBOARD_CALLS" => calls,
        "KEYBOARD_PREFERENCE" => preference
      )

      [output, error, status, File.exist?(calls) ? File.readlines(calls, chomp: true) : []]
    end
  end

  def run_helper(command, environment)
    FileUtils.mkdir_p(environment.fetch("BITRISE_DEPLOY_DIR"))
    Open3.capture3(
      {"BITRISE_PULL_REQUEST" => nil, "BITRISE_GIT_CHANGED_FILES" => nil,
       "BITRISE_GIT_CHANGED_FILES_COMPLETE" => nil}.merge(environment),
      "bash",
      "-c",
      'source "$1"; eval "$2"',
      "bitrise-ci-helpers-test",
      HELPERS,
      command,
      chdir: REPO_ROOT
    )
  end
end
