var fieldValue = String(maestro.copiedText || "");
var expectedFieldValue = typeof EXPECTED_TEXT === "undefined" ? TEXT_TO_INPUT : EXPECTED_TEXT;

function isFieldLabel(value) {
  var match = new RegExp(LOCATOR).exec(value);
  return match !== null && match[0] === value;
}

// Maestro copies an empty field's hint. Android's hint for a checkout field can join the
// field's name and its placeholder, which both repeat the label, with a space.
function isFieldLabelText(value) {
  if (isFieldLabel(value)) {
    return true;
  }
  for (var space = value.indexOf(" "); space > 0; space = value.indexOf(" ", space + 1)) {
    if (isFieldLabel(value.slice(0, space)) && isFieldLabelText(value.slice(space + 1))) {
      return true;
    }
  }
  return false;
}

var fieldIsEmpty = fieldValue === "" ||
  isFieldLabelText(fieldValue) ||
  (typeof EMPTY_TEXT !== "undefined" && fieldValue === EMPTY_TEXT);
var matchFieldDigits = typeof MATCH_DIGITS !== "undefined" && MATCH_DIGITS === "true";
var normalizedFieldValue = matchFieldDigits ? fieldValue.replace(/\D/g, "") : fieldValue;
var normalizedExpectedFieldValue = matchFieldDigits ? expectedFieldValue.replace(/\D/g, "") : expectedFieldValue;

output.textFieldState = {
  empty: fieldIsEmpty,
  matches: !fieldIsEmpty && normalizedFieldValue === normalizedExpectedFieldValue
};
