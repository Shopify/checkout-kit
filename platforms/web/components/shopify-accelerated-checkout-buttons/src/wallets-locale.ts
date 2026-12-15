/**
 * The locales Online Store loads PW in: storefront's `PAYMENT_SHEET_SUPPORTED_LOCALES`.
 * PW builds a few more, but these are the ones a shop's buyers already see, so the
 * headless buttons match Online Store.
 */
const WALLET_LOCALES = [
  "ar",
  "bg",
  "cs",
  "da",
  "de",
  "el",
  "en",
  "es",
  "fi",
  "fr",
  "he",
  "hi",
  "hr",
  "hu",
  "id",
  "it",
  "ja",
  "ka",
  "ko",
  "lt",
  "ms",
  "nb",
  "nl",
  "pl",
  "pt-BR",
  "pt-PT",
  "ro",
  "ru",
  "sk",
  "sl",
  "sr",
  "sv",
  "th",
  "tr",
  "ur",
  "vi",
  "zh-CN",
  "zh-TW",
] as const;

const DEFAULT_LOCALE = "en";
const byLowerCase = new Map<string, string>(
  WALLET_LOCALES.map((locale) => [locale.toLowerCase(), locale]),
);
const warned = new Set<string>();

/**
 * PW's bundle for a buyer `language`, as Online Store picks it: the language itself, then
 * its base language (`fr-CA` → `fr`), then English. Accepts BCP 47 tags (`pt-BR`) and
 * Storefront API `LanguageCode`s (`PT_BR`). Returns PW's file id, which is lowercase. `warn`
 * logs the English fallback for the merchant, once per language among warnings that logged.
 */
export function walletLocaleFor(language: string, warn?: (message: string) => boolean): string {
  const tag = language.trim().replace(/_/g, "-").toLowerCase();
  const base = tag.split("-")[0] ?? "";
  const locale = byLowerCase.get(tag) ?? byLowerCase.get(base);
  if (locale) return locale.toLowerCase();

  // The merchant's only signal that buyers see English. Only a warning that logged counts as
  // given, so an element whose log level hides it doesn't use it up for the page.
  if (
    warn &&
    !warned.has(tag) &&
    warn(`Wallet text isn't translated into "${language}"; showing English.`)
  ) {
    warned.add(tag);
  }
  return DEFAULT_LOCALE;
}
