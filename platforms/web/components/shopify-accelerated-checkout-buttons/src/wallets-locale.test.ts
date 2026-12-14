import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

// Fresh module per test: the warning fires once per language per page.
async function walletLocaleFor(
  language: string,
  warn?: (message: string) => boolean,
): Promise<string> {
  const module = await import("./wallets-locale");
  return module.walletLocaleFor(language, warn);
}

describe("walletLocaleFor", () => {
  it.each([
    ["en", "en"],
    ["EN", "en"],
    ["fr", "fr"],
    ["pt-BR", "pt-br"],
    ["PT_BR", "pt-br"],
    ["pt-pt", "pt-pt"],
    ["zh-TW", "zh-tw"],
    ["ZH_CN", "zh-cn"],
    [" ja ", "ja"],
  ])("maps %j to PW's %j bundle", async (language, locale) => {
    await expect(walletLocaleFor(language)).resolves.toBe(locale);
  });

  it.each([
    ["fr-CA", "fr"],
    ["es-MX", "es"],
    ["en-GB", "en"],
    ["de_AT", "de"],
  ])("falls back from %j to its base language %j", async (language, locale) => {
    const warn = vi.fn((_message: string) => true);
    await expect(walletLocaleFor(language, warn)).resolves.toBe(locale);
    expect(warn).not.toHaveBeenCalled();
  });

  // As on Online Store: `pt` and `zh` have no bundle of their own.
  it.each(["sw", "pt", "zh", "is", "x-private"])(
    "falls back from %j to English, with one warning",
    async (language) => {
      const warn = vi.fn((_message: string) => true);
      const { walletLocaleFor: resolve } = await import("./wallets-locale");

      expect(resolve(language, warn)).toBe("en");
      expect(resolve(language, warn)).toBe("en");
      expect(warn).toHaveBeenCalledOnce();
      expect(warn.mock.calls[0]?.[0]).toContain(`"${language}"`);
    },
  );

  it("warns again when an earlier warning didn't log", async () => {
    const { walletLocaleFor: resolve } = await import("./wallets-locale");
    const silenced = vi.fn((_message: string) => false);
    const shown = vi.fn((_message: string) => true);

    resolve("sw", silenced);
    resolve("sw", shown);
    resolve("sw", shown);

    expect(silenced).toHaveBeenCalledOnce();
    expect(shown).toHaveBeenCalledOnce();
  });

  it("logs nothing to the console itself", async () => {
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(walletLocaleFor("sw")).resolves.toBe("en");
    expect(consoleWarn).not.toHaveBeenCalled();
  });
});
