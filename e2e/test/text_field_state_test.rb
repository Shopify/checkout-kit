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

  private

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
