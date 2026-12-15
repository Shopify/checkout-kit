# Checkout Kit E2E Runbook

## Pipeline and reporting

The required `ci/bitrise/e2e/pr` pipeline starts on every non-draft PR.
`e2e-plan` selects applications using `e2e/config/matrix.yml` and the shared
changed-file filters. Each selected `e2e-maestro-*` workflow builds its app and
runs the enabled Maestro flows directly on a Bitrise simulator or emulator.

`e2e-report` always runs and publishes the `Checkout Kit E2E` Check Run and a
sticky PR comment. It requires a successful planner, valid selection metadata,
and a successful workflow for every selected target. A missing, failed, aborted,
or unfinished selected workflow fails the report. An explicit empty selection
runs only the planner and reporter, which publishes a successful check stating
that no E2E application was selected. Manual pipelines select all targets and
enforce the same result checks, but do not post to GitHub.

Each target exports JUnit into its **Tests** tab, including on test failure, and
uploads a compressed Maestro diagnostics artifact. Export failures also fail the
workflow. The sticky comment links these test results and the workflow logs.
Tophat install links use each recipe's `pull_request_workflow`, the target's
`e2e-maestro-*` workflow. It uploads the app it tests, and the signed device IPA
for iOS. Tophat installs only successful builds, so a target whose tests fail
keeps linking to the branch's last passing build.

## Retry behavior

Direct workflows set `E2E_MAESTRO_TEST_RETRIES=2`: one initial attempt and up to two
retries of only the failed flows. A recovered flow is labeled `Passed on retry (1 / 2)`
or `Passed on retry (2 / 2)` in the final JUnit report. The PR report shows the
last retry needed for each recovered target and its elapsed test runtime across
all attempts, excluding app build time. The artifact retains each
attempt's report and diagnostics, so a green result does not hide an earlier
failure. Missing or malformed JUnit reports fail the runner.

Local runs default to zero retries. For a local retry-enabled run, set both
`E2E_MAESTRO_TEST_RETRIES` and `E2E_JUNIT_REPORT`. Retry attempts share the workflow
step's timeout; retries do not extend its wall-clock budget.

## Typing

Checkout flows share `flows/checkout/input-text.yaml`. It focuses the selected
field, waits up to five seconds for the standard iOS keyboard, and reads the
focused field before typing. Maestro copies an empty field's hint, which on
Android can repeat the label, for example the field's name and its placeholder
joined by a space; the helper treats that as empty. A matching prefilled value is
preserved. An existing different value is cleared and verified empty before
replacement: the helper taps the focused field it read, which on Android is the
editable field inside the labelled container, not the label. The helper
checks the complete accepted value and allows one refocus and replacement retry.
These interaction retries are retained inside each flow's command artifacts;
they are separate from suite retries.

Call it with `LOCATOR` and `TEXT_TO_INPUT`. Address and hosted-field wrappers
keep their scrolling and keyboard dismissal behavior. Optional parameters are:

| Parameter | Behavior |
| --- | --- |
| `EXPECTED_TEXT` | Exact displayed value when formatting differs from typed text. |
| `INPUT_CHUNKS` | JSON array of text segments, with animation settling between segments; used for card expiration. The joined segments must equal `TEXT_TO_INPUT`. |
| `EMPTY_TEXT` | Additional exact placeholder recognized as an empty field. |
| `MATCH_DIGITS=true` | Compare digits for formatted phone numbers. Other fields use exact matching. |
| `EXPECT_SOFTWARE_KEYBOARD=false` | Skip the iOS software-keyboard check for hardware or custom keyboard tests; focused-field and accepted-value checks still apply. |

Bitrise simulator workflows and `scripts/run_local_e2e` suppress and verify the
standard keyboard's first-use Continuous Path introduction before installing the
app, with `e2e_prepare_ios_keyboard` in `scripts/bitrise_ci_helpers`. The
introduction covers the keys, so the helper finds no Delete key.
Keyboard onboarding is distinct from an absent keyboard that recovers on refocus.

## Failure triage

1. Open the failing target's **Tests** tab from the PR comment or pipeline.
2. If no tests were exported, inspect the build log for setup, build, install,
   or runner errors.
3. Download `tests.zip` from **Artifacts**. Preserve the first failed attempt,
   including when a later retry passed. Raw attempts are under
   `maestro-attempts-*/attempt-*`; Maestro's diagnostics are in hidden
   `.maestro/tests/` directories within each attempt.
4. Use the failed flow's command JSON, screenshot, and hierarchy to identify the
   failing action and its timestamp. A missing checkout field or preload marker
   is a symptom; inspect the device logs for the first underlying error before
   changing selectors, adding retries, or attributing the failure to a crash.
5. Correlate device, app, and driver messages around that action. Record the
   underlying error, affected process, app commit, Maestro version, device/runtime,
   and attempt number. Diagnose local and CI runs independently: matching assertion
   text alone does not establish a shared cause.

A failed planner can skip every target. Check its log for changed-file retrieval,
matrix validation, or missing branch workflows. Rebase a stale branch when its
pipeline lacks a target selected by the merged matrix. The report intentionally
fails when the planner or its metadata is missing.

### Find the diagnostic files

With Maestro 2.12.1, flow bundles are under
`attempt-*/.maestro/tests/<timestamp>/<flow>/`. Use `manifest.json` as the index
of captured artifacts. Older Maestro versions and BrowserStack can have different
layouts, and available files depend on the platform and failure.

| File or artifact | What to inspect |
|---|---|
| `attempt-*/junit.xml` and the flow's `commands.json` | Failed command, assertion, timing, and per-attempt outcome. The merged JUnit report can show a later successful retry. |
| Flow `manifest.json`, `screenshots/`, and `screen-hierarchy/` | Visible app state and artifact locations. A successful tap can leave another input focused if the keyboard covers the intended field. |
| Flow `logs/device-simulator.log` | iOS app, WebKit, networking, and process messages. Filter by the sample app process and the time of the failing action. |
| Flow `logs/device-xctest.log` and run-level `xctest_runner_*.log` | XCTest driver startup and automation errors. Identify whether a message concerns the app, WebKit, or the test driver. |
| Flow `logs/maestro.log` and run-level `maestro.log` | Maestro command execution, driver communication, and exception details. |
| Crash or ANR artifacts listed in the manifest | Process termination, exception, and backtrace evidence. A process can terminate without producing a crash report, so inspect device logs too. |

Inspect runtime logs even when the final error is an assertion timeout. For
example, checkout fields can be absent because the SDK already dismissed a
checkout that failed to load. A preload-ready timeout can have the same network
failure underneath it.

### Certificate failures can look like checkout failures

`Provisional navigation failed - domain:NSURLErrorDomain code:-1202` means iOS
rejected the server certificate. This can prevent preload from becoming ready
and cause the SDK to dismiss checkout, leaving the app on the cart screen. The
resulting missing-field assertion alone does not identify this cause.

Check the server certificate chain, simulator trust setup, and any local TLS
proxy configuration. Resolve the trust failure and rerun the affected flow before
using that run to assess a Maestro upgrade or compare local and CI behavior.

For `App crashed or stopped`, inspect process termination and crash evidence as
well as the Maestro/XCTest logs. Describe a passing retry as an intermittent
failure that recovered, and retain the original evidence while its cause remains
unresolved.

### An Android stand-in marker that the screenshot shows

A stand-in test can fail on Android while it waits for a page marker, such as
`stand-in-ready-answered` or `stand-in-sent-ec.start`, that the failure screenshot shows.
Then look for the marker in the flow's `screen-hierarchy/` file. When the hierarchy does not
have it, the WebView gave Maestro accessibility nodes that a later change did not reach
([The stand-in checkout](README.md#the-stand-in-checkout)). On Android the page replaces its
marker elements every half second, so a later read gets the marker. When no read gets it,
check that the test does not set `androidWebViewHierarchy: devtools`: with that setting, the
flow's `maestro.log` has `WebView hierarchy augmentation timed out` at each read. The device
log shows what the kit received, such as `Received bridge message: method=ec.start`.

### Retain diagnostics for a local reproduction

From the repository root, after provisioning and booting the target simulator,
set `E2E_JUNIT_REPORT` to retain a fresh attempt directory even with zero retries:

```bash
shadowenv exec -- env \
  E2E_JUNIT_REPORT="${TMPDIR:-/tmp}/checkout-kit-e2e/junit.xml" \
  E2E_MAESTRO_TEST_RETRIES=0 \
  ./e2e/scripts/run_local_e2e swift-ios tests/shared/checkout-present-and-close.yaml
```

The report is saved at the requested path, with raw attempts beside it. Locate
files inside the hidden directories with:

```bash
shadowenv exec -- rg --hidden --files "${TMPDIR:-/tmp}/checkout-kit-e2e" \
  -g 'manifest.json' -g 'commands.json' -g '*.log'
```

Preserve the report and its attempt directory before rerunning. Redact environment
values, checkout identifiers, and customer data before sharing log excerpts.

## Reruns

Choose the PR branch and the specific `e2e-maestro-*` workflow in Bitrise's
**Start build** screen to rerun one target, or choose `e2e` to run all four.

For local reproduction, provision with `scripts/setup_storefront_env`, boot a simulator or emulator,
and run the matching target with the failed YAML file, for example:

```bash
./e2e/scripts/run_local_e2e react-native-android tests/shared/checkout-guest.yaml
```

Use the published native SDKs for React Native. Direct CI pins Android API 35 and
the iOS runtime provided by the Xcode stack in `e2e/bitrise.yml`; it does not use
BrowserStack's dynamic device selectors.

## BrowserStack real-device runs

BrowserStack remains available alongside the default Bitrise simulator/emulator
pipeline. In Bitrise, choose **Start build**, select the branch, and select
`e2e-browserstack`. It has no automatic triggers and uses the existing signed
artifact builds, matrix, and credentials. The reporter saves
`browserstack-summary.md` to Bitrise and fails on missing or failed results,
without replacing the required direct E2E check or PR comment.

Keep this path for hardware-dependent tests and future Apple Pay coverage. Apple
Pay support for Maestro and the required device/signing setup still need to be
confirmed before adding those flows. BrowserStack-specific retry, polling, and
signing settings are documented in [BITRISE.md](BITRISE.md).

## The iOS check failed or never posted

`Checkout Kit iOS` comes from the `ci-ios` pipeline, described in `BITRISE.md`. Three
layers can break, and the symptom tells you which one. Work down the list in order.

**The check never appears.** The pipeline did not start. Its target-based pull request
trigger has no file filter, so the usual cause is the branch head: Bitrise reads the
pipeline trigger from the pull request's own commit, and a branch older than the trigger
never starts it. Rebase on `main` and push. The trigger also sets `draft_enabled: false`,
so a draft posts nothing until it is marked ready.

**The check is red but every job says skipped.** `ci-ios-plan` failed, and the reporter
refuses to call an empty selection green. Open that workflow's log. It fetches the changed
file list from GitHub and reads `e2e/config/ios_ci.yml`, so the usual causes are an expired
build token or a malformed config file.

**The check is red and names a job.** That macOS workflow failed or never finished. The
reporter lists a selected job that produced no result as a failure, so a timeout and a
compile error look different in the summary: a timeout shows as missing, a compile error
shows as failed. Both link back to the Bitrise pipeline.

**The check is green and every job says skipped.** Expected on a change that touches no
iOS input — documentation, Android, or web. `ci-ios-plan` and `ci-ios-report` still run,
which costs about a minute on Linux. To confirm the selection is right rather than empty by
accident, run the plan locally against the same file list:

```bash
ruby e2e/scripts/ios_ci_run_plan selected-jobs --changed-file <path>
```

It prints a comma-separated job list, or nothing when no macOS job is needed.
