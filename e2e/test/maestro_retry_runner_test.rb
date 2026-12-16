# frozen_string_literal: true

require "fileutils"
require "minitest/autorun"
require "open3"
require "rbconfig"
require "tmpdir"
load File.expand_path("../scripts/run_maestro_with_retries", __dir__)

class MaestroRetryRunnerTest < Minitest::Test
  def setup
    @directory = Dir.mktmpdir
    @report = File.join(@directory, "final.xml")
    @files = %w[Guest Launch].map do |name|
      path = File.join(@directory, "#{name}.yaml")
      File.write(path, "appId: com.example.app\nname: #{name}\n---\n- launchApp\n")
      path
    end
    @calls = []
  end

  def teardown
    FileUtils.remove_entry(@directory)
  end

  def test_success_runs_once_and_preserves_raw_report
    assert run_with([{}])
    assert_equal [@files], @calls
    assert_equal "0", suite.attributes["failures"]
    assert_equal 1, Dir.glob(File.join(@directory, "maestro-attempts-*", "*", "junit.xml")).size
    assert_equal({"passed" => true, "retry_count" => 0, "max_retries" => 1, "duration_seconds" => 123.45}, summary)
  end

  def test_only_failed_flow_retries_and_recovery_is_visible
    assert run_with([{ "Guest" => "failure" }, {}])
    assert_equal [@files, [@files.first]], @calls
    assert_equal "2", suite.attributes["tests"]
    assert_equal "0", suite.attributes["failures"]
    assert_equal ["Guest — Passed on retry (1 / 1)", "Launch"], suite.get_elements("testcase").map { |test| test.attributes["name"] }
    assert_equal "4.0", suite.get_elements("testcase").first.attributes["time"]
    reports = Dir.glob(File.join(@directory, "maestro-attempts-*", "*", "junit.xml"))
    assert_equal 2, reports.size
    assert_includes File.read(reports.first), "<failure>"
    assert_equal 1, summary.fetch("retry_count")
    assert_equal 123.45, summary.fetch("duration_seconds")
  end

  def test_final_retry_reports_the_configured_limit_and_all_attempts
    assert run_with([{"Guest" => "failure"}, {"Guest" => "failure"}, {}], retries: "2")
    assert_equal [@files, [@files.first], [@files.first]], @calls
    assert_equal "Guest — Passed on retry (2 / 2)", suite.get_elements("testcase").first.attributes["name"]
    assert_equal "6.0", suite.get_elements("testcase").first.attributes["time"]
    assert_equal({"passed" => true, "retry_count" => 2, "max_retries" => 2, "duration_seconds" => 123.45}, summary)
  end

  def test_zero_retries_still_reports_runtime_and_never_retries_failures
    refute run_with([{"Guest" => "failure"}], retries: "0")
    assert_equal [@files], @calls
    assert_equal({"passed" => false, "retry_count" => 0, "max_retries" => 0, "duration_seconds" => 123.45}, summary)
  end

  def test_persistent_failures_stay_failed_after_retry_budget
    refute run_with([{ "Guest" => "failure" }, { "Guest" => "failure" }])
    assert_equal 2, @calls.size
    assert_equal "1", suite.attributes["failures"]
    assert_equal "Guest", suite.get_elements("testcase").first.attributes["name"]
    assert_equal false, summary.fetch("passed")
  end

  def test_errors_are_retried_and_counted
    refute run_with([{ "Guest" => "error" }, { "Guest" => "error" }])
    assert_equal "1", suite.attributes["errors"]
  end

  def test_missing_report_does_not_reuse_stale_result
    File.write(@report, "old result")
    File.write("#{@report}.summary.json", '{"passed":true,"retry_count":5}')
    error = assert_raises(RuntimeError) { run_with([:missing]) }
    assert_match(/did not produce/, error.message)
    refute_path_exists @report
    assert_equal false, summary.fetch("passed")
    assert_equal 0, summary.fetch("retry_count")
  end

  def test_missing_retry_report_preserves_original_failure
    assert_raises(RuntimeError) { run_with([{ "Guest" => "failure" }, :missing]) }
    assert_equal "1", suite.attributes["failures"]
    assert_equal false, summary.fetch("passed")
    assert_equal 1, summary.fetch("retry_count")
  end

  def test_empty_or_incomplete_report_cannot_pass
    assert_raises(RuntimeError) { run_with([:empty]) }
    assert_raises(RuntimeError) { run_with([:incomplete]) }
  end

  def test_nonzero_exit_with_all_passing_tests_is_an_infrastructure_failure
    assert_raises(RuntimeError) { run_with([:bad_exit]) }
    refute_path_exists @report
  end

  def test_skipped_retry_cannot_erase_a_failure
    assert_raises(RuntimeError) { run_with([{ "Guest" => "failure" }, { "Guest" => "skipped" }]) }
    assert_equal "1", suite.attributes["failures"]
  end

  def test_duplicate_flow_names_and_invalid_retry_counts_are_rejected
    File.write(@files.last, File.read(@files.first))
    assert_raises(ArgumentError) { run_with([{}]) }
    %w[-1 6 invalid].each do |retries|
      assert_raises(ArgumentError) { MaestroRetryRunner.new(command: [], files: @files, report: @report, retries: retries) }
    end
  end

  def test_shell_runner_opts_in_and_forwards_device_and_environment
    repo = File.expand_path("../..", __dir__)
    version = File.read(File.join(repo, "e2e/.maestro-version")).strip
    binary = File.join(@directory, version, "bin/maestro")
    FileUtils.mkdir_p(File.dirname(binary))
    File.write(binary, <<~RUBY)
      #!#{RbConfig.ruby}
      require "json"
      File.write(#{File.join(@directory, "args.json").inspect}, JSON.generate(ARGV))
      File.write(ARGV.fetch(ARGV.index("--output") + 1), '<testsuites><testsuite><testcase name="Guest"/><testcase name="Launch"/></testsuite></testsuites>')
    RUBY
    FileUtils.chmod("+x", binary)
    output, error, status = Open3.capture3(
      { "MAESTRO_VERSIONS_ROOT" => @directory, "E2E_MAESTRO_TEST_RETRIES" => "1", "E2E_JUNIT_REPORT" => @report, "E2E_DEVICE_ID" => "synthetic-device" },
      File.join(repo, "e2e/scripts/run_maestro"), "ios", "com.example.app", "ready", "", "", "swift", *@files
    )
    assert status.success?, output + error
    require "json"
    arguments = JSON.parse(File.read(File.join(@directory, "args.json")))
    assert_includes arguments, "synthetic-device"
    assert_includes arguments, "E2E_APP_ID=com.example.app"
    assert_equal "2", suite.attributes["tests"]
  end

  def test_hooks_run_before_every_attempt_and_after_failed_ones_only
    events = []
    run_with([{"Guest" => "failure"}, {}],
      before_attempt: ->(directory) { events << [:before, File.basename(directory)] },
      after_failed_attempt: ->(directory) { events << [:failed, File.basename(directory)] })
    assert_equal [[:before, "attempt-1"], [:failed, "attempt-1"], [:before, "attempt-2"]], events
  end

  def test_recovery_reinstalls_the_original_bundle_and_stops_when_install_fails
    bundle = File.join(@directory, "Demo.app")
    FileUtils.mkdir_p(bundle)
    commands = []
    recovery = IosSimulatorRecovery.new(device: "DEVICE", bundle: bundle, run: ->(*args, **_io) { commands << args; false })
    recovery.define_singleton_method(:app_id) { "com.example.app" }
    error = assert_raises(RuntimeError) { recovery.reinstall }
    assert_equal [%w[xcrun simctl terminate DEVICE com.example.app], %w[xcrun simctl uninstall DEVICE com.example.app],
      ["xcrun", "simctl", "install", "DEVICE", bundle]], commands
    assert_match(/Could not reinstall/, error.message)
  end

  def test_recovery_says_that_the_attempt_starts_from_a_clean_install
    commands = []
    recovery = IosSimulatorRecovery.new(device: "DEVICE", bundle: File.join(@directory, "Demo.app"), run: ->(*args, **_io) { commands << args; true })
    recovery.define_singleton_method(:app_id) { "com.example.app" }
    output, = capture_io { recovery.reinstall }
    assert_equal ["xcrun", "simctl", "install", "DEVICE", File.join(@directory, "Demo.app")], commands.last
    assert_equal "Installed a clean copy of Demo.app (com.example.app) before this attempt\n", output
  end

  def test_recovery_collects_simulator_log_and_crash_reports_directory
    recovery = IosSimulatorRecovery.new(device: "DEVICE", bundle: File.join(@directory, "Demo.app"), run: ->(*args, **io) { @io = [args, io]; true },
      crash_reports_dir: File.join(@directory, "DiagnosticReports"))
    destination = File.join(@directory, "attempt-1")
    output, = capture_io { recovery.collect_diagnostics(destination) }
    assert_equal %w[xcrun simctl spawn DEVICE log show --last 5m], @io.first.first(8)
    assert_includes @io.first, 'process == "Demo" OR process == "installd"'
    assert_equal File.join(destination, "simulator.log"), @io.last.fetch(:out)
    assert_path_exists File.join(destination, "crash-reports")
    assert_match(/Saved simulator diagnostics of the failed attempt: .*simulator\.log and 0 crash report/, output)
  end

  def test_diagnostics_cover_the_whole_attempt_and_only_its_crash_reports
    reports = File.join(@directory, "DiagnosticReports")
    FileUtils.mkdir_p(reports)
    started_at = Time.local(2026, 12, 15, 14, 2, 3)
    File.write(File.join(reports, "Demo-old.ips"), "{}")
    File.utime(started_at - 60, started_at - 60, File.join(reports, "Demo-old.ips"))
    File.write(File.join(reports, "Demo-new.ips"), "{}")
    File.utime(started_at + 60, started_at + 60, File.join(reports, "Demo-new.ips"))
    File.write(File.join(reports, "Other-new.ips"), "{}")
    commands = []
    recovery = IosSimulatorRecovery.new(device: "DEVICE", bundle: File.join(@directory, "Demo.app"),
      run: ->(*args, **_io) { commands << args; true }, now: -> { started_at }, crash_reports_dir: reports)
    recovery.define_singleton_method(:app_id) { "com.example.app" }
    destination = File.join(@directory, "attempt-2")
    capture_io do
      recovery.reinstall
      recovery.collect_diagnostics(destination)
    end
    assert_equal ["--start", "2026-12-15 14:02:03"], commands.last[6, 2]
    assert_equal ["Demo-new.ips"], Dir.children(File.join(destination, "crash-reports"))
  end

  def test_diagnostics_that_fail_do_not_stop_the_run
    recovery = IosSimulatorRecovery.new(device: "DEVICE", bundle: File.join(@directory, "Demo.app"), run: ->(*_args, **_io) { raise Errno::ENOENT, "xcrun" })
    _, errors = capture_io { recovery.collect_diagnostics(File.join(@directory, "attempt-1")) }
    assert_match(/Could not save simulator diagnostics in .*attempt-1: No such file or directory - xcrun/, errors)
  end

  def test_recovery_is_only_enabled_with_a_bundle_and_a_device
    assert_nil IosSimulatorRecovery.from_environment({"E2E_IOS_APP_BUNDLE" => "/tmp/Demo.app"})
    assert_nil IosSimulatorRecovery.from_environment({"E2E_DEVICE_ID" => "DEVICE"})
    assert_instance_of IosSimulatorRecovery, IosSimulatorRecovery.from_environment({"E2E_IOS_APP_BUNDLE" => "/tmp/Demo.app", "E2E_DEVICE_ID" => "DEVICE"})
  end

  private

  def suite
    REXML::Document.new(File.read(@report)).elements["testsuites/testsuite"]
  end

  def summary
    JSON.parse(File.read("#{@report}.summary.json"))
  end

  def run_with(outcomes, retries: "1", **hooks)
    @calls = []
    execute = lambda do |*arguments|
      selected = arguments & @files
      @calls << selected
      outcome = outcomes.fetch(@calls.size - 1)
      next false if outcome == :missing

      report = arguments.fetch(arguments.index("--output") + 1)
      tests = selected.map do |file|
        name = File.basename(file, ".yaml")
        state = outcome.is_a?(Hash) && outcome[name]
        detail = state ? "<#{state}>synthetic result</#{state}>" : ""
        %(<testcase name="#{name}" time="2.0">#{detail}</testcase>)
      end
      tests = [] if outcome == :empty
      tests = tests.take(1) if outcome == :incomplete
      File.write(report, "<testsuites><testsuite>#{tests.join}</testsuite></testsuites>")
      outcome != :bad_exit && (!outcome.is_a?(Hash) || outcome.values.none? { |state| %w[failure error].include?(state) })
    end
    times = [100.0, 223.45]
    runner = MaestroRetryRunner.new(command: ["maestro", "test"], files: @files, report: @report, retries: retries,
      execute: execute, clock: -> { times.shift }, **hooks)
    result = nil
    capture_io { result = runner.run }
    result
  end
end
