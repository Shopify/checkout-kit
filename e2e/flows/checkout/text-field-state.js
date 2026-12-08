var fieldValue = String(maestro.copiedText || "");
var expectedFieldValue = typeof EXPECTED_TEXT === "undefined" ? TEXT_TO_INPUT : EXPECTED_TEXT;
var fieldLabelMatch = new RegExp(LOCATOR).exec(fieldValue);
var fieldIsEmpty = fieldValue === "" ||
  (fieldLabelMatch !== null && fieldLabelMatch[0] === fieldValue) ||
  (typeof EMPTY_TEXT !== "undefined" && fieldValue === EMPTY_TEXT);
var matchFieldDigits = typeof MATCH_DIGITS !== "undefined" && MATCH_DIGITS === "true";
var normalizedFieldValue = matchFieldDigits ? fieldValue.replace(/\D/g, "") : fieldValue;
var normalizedExpectedFieldValue = matchFieldDigits ? expectedFieldValue.replace(/\D/g, "") : expectedFieldValue;

output.textFieldState = {
  empty: fieldIsEmpty,
  matches: !fieldIsEmpty && normalizedFieldValue === normalizedExpectedFieldValue
};
