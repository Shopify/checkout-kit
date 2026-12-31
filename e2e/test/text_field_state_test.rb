require "json"
require "minitest/autorun"
require "open3"
require "yaml"

class TextFieldStateTest < Minitest::Test
  SCRIPT = File.expand_path("../flows/checkout/text-field-state.js", __dir__)

  def test_empty_value_and_complete_placeholder_are_empty
    ["", "Email", "Email or mobile phone number"].each do |value|
      assert_equal({"empty" => true, "matches" => false}, state(value))
    end
  end

  def test_partial_input_requires_replacement
    assert_equal({"empty" => false, "matches" => false}, state("partial@example.test"))
  end

  def test_already_correct_value_is_preserved
    assert_equal({"empty" => false, "matches" => true}, state("qa+checkout@example.test"))
  end

  def test_exact_matching_preserves_punctuation_and_case
    ["qacheckout@example.test", "QA+checkout@example.test", "qa+checkout@example.test "].each do |value|
      refute state(value).fetch("matches")
    end
  end

  # Android's hint for an empty checkout field can join the field's name and placeholder.
  def test_a_hint_that_repeats_the_label_is_empty
    ["Email or mobile phone number Email or mobile phone number",
     "Email or mobile phone number Email"].each do |value|
      assert_equal({"empty" => true, "matches" => false}, state(value))
    end
  end

  def test_a_value_that_only_contains_the_label_is_not_empty
    ["Email or mobile phone number qa+checkout@example.test",
     "Email Email or mobile phone number x"].each do |value|
      refute state(value).fetch("empty"), value
    end
    refute state("Address 123 Address", "LOCATOR" => "Address", "TEXT_TO_INPUT" => "700 Flower St").fetch("empty")
  end

  def test_placeholder_must_match_the_entire_copied_value
    result = state("123 Address Lane", "LOCATOR" => "Address", "TEXT_TO_INPUT" => "700 Flower St")

    refute result.fetch("empty")
  end

  def test_formatted_phone_and_card_values_can_match_digits
    assert state("(213) 555-0142", "TEXT_TO_INPUT" => "213 555 0142", "MATCH_DIGITS" => "true").fetch("matches")
    assert state("4111 1111 1111 1111", "TEXT_TO_INPUT" => "4111111111111111", "MATCH_DIGITS" => "true").fetch("matches")
    refute state("(213) 555-014", "TEXT_TO_INPUT" => "213 555 0142", "MATCH_DIGITS" => "true").fetch("matches")
  end

  def test_formatted_expected_value_does_not_change_typed_text
    assert state("12 / 30", "TEXT_TO_INPUT" => "1230", "EXPECTED_TEXT" => "12 / 30").fetch("matches")
    refute state("12 / 3", "TEXT_TO_INPUT" => "1230", "EXPECTED_TEXT" => "12 / 30").fetch("matches")
  end

  def test_hosted_placeholder_is_explicit_and_exact
    assert state("MM / YY", "EMPTY_TEXT" => "MM / YY").fetch("empty")
    refute state("MM / YY remaining", "EMPTY_TEXT" => "MM / YY").fetch("empty")
  end

  def test_normalization_does_not_treat_a_placeholder_as_success
    result = state("Security code", "LOCATOR" => "^Security code$", "TEXT_TO_INPUT" => "123", "MATCH_DIGITS" => "true")

    assert result.fetch("empty")
    refute result.fetch("matches")
  end

  def test_checkout_typing_cannot_bypass_the_shared_helper
    directory = File.expand_path("../flows", __dir__)
    direct_input_flows = Dir.glob("#{directory}/**/*.yaml").select do |path|
      contains_input?(YAML.parse_stream(File.read(path)))
    end

    assert_equal [File.join(directory, "checkout", "input-text.yaml")], direct_input_flows
  end

  # The replacement taps the focused field before it erases. On Android the focused element is
  # the editable field, not the label, so a tap on the focused label never matches.
  def test_replacement_taps_the_focused_field_that_was_read_on_each_platform
    read = platform_commands(flow("read-focused-text-field.yaml"), "copyTextFrom")
    taps = platform_commands(flow("input-text.yaml"), "tapOn").select { |_, tap| tap["focused"] }

    assert_equal %w[android ios], taps.map(&:first).sort
    taps.each do |platform, tap|
      assert_equal read.to_h.fetch(platform), tap.except("point"), "#{platform} replacement tap"
    end
  end

  # Hosted PCI card iframes on iOS expose a visually-hidden <label> whose StaticText
  # wraps vertically past the 48pt input, so bare text selectors tap the next field.
  def test_ios_hosted_field_scroll_and_focus_target_the_iframe_form_container
    hosted_flows = %w[fill-hosted-text-field.yaml assert-hosted-text-field-value.yaml]
    hosted_flows.each do |name|
      ios_scrolls = platform_commands(flow(name), "scrollUntilVisible").select { |platform, _| platform == "ios" }
      refute_empty ios_scrolls, "#{name} should scroll hosted fields on iOS"
      ios_scrolls.each do |_, scroll|
        assert_equal({"text" => "^form$", "containsDescendants" => [{"text" => "^${FIELD_LABEL}$"}]}, scroll["element"], name)
      end
    end

    hosted_input = flow("fill-hosted-text-field.yaml").find { |step| step.dig("runFlow", "file") == "input-text.yaml" }
    assert_equal "true", hosted_input.dig("runFlow", "env", "HOSTED_FIELD")

    ios_focus_taps = platform_commands(flow("input-text.yaml"), "tapOn")
      .select { |platform, tap| platform == "ios" && !tap["focused"] }
      .map(&:last)
    assert_includes ios_focus_taps, {"text" => "^form$", "containsDescendants" => [{"text" => "${LOCATOR}"}]}
    assert_includes ios_focus_taps, {"text" => "${LOCATOR}"}
  end

  private

  def flow(name)
    YAML.safe_load(File.read(File.expand_path("../flows/checkout/#{name}", __dir__)).split(/^---\s*$/).last)
  end

  # Each command of this kind, with the platform of the runFlow that holds it.
  def platform_commands(node, command, platform = nil)
    case node
    when Array
      node.flat_map { |child| platform_commands(child, command, platform) }
    when Hash
      found = node.key?(command) ? [[platform, node[command]]] : []
      run = node["runFlow"]
      inner = run.is_a?(Hash) ? platform_commands(run["commands"], command, run.dig("when", "platform") || platform) : []
      nested = node.reject { |key, _| key == "runFlow" }.values.flat_map { |value| platform_commands(value, command, platform) }
      found + inner + nested
    else
      []
    end
  end

  def contains_input?(node)
    if node.mapping?
      return true if node.children.each_slice(2).any? { |key, _| key.scalar? && key.value == "inputText" }
    end
    Array(node.children).any? { |child| contains_input?(child) }
  end

  def state(value, environment = {})
    context = {
      "LOCATOR" => "^Email( or mobile phone number)?$",
      "TEXT_TO_INPUT" => "qa+checkout@example.test",
      "maestro" => {"copiedText" => value},
      "output" => {}
    }.merge(environment)
    program = <<~JS
      const fs = require('node:fs');
      const vm = require('node:vm');
      const context = JSON.parse(process.argv[2]);
      vm.runInNewContext(fs.readFileSync(process.argv[1], 'utf8'), context);
      process.stdout.write(JSON.stringify(context.output.textFieldState));
    JS
    result, error, status = Open3.capture3("node", "-e", program, SCRIPT, JSON.generate(context))

    assert status.success?, error
    JSON.parse(result)
  end
end
