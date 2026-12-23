/** The languages the app's own text comes in, each named in itself. */
export const LOCALES = {
  en: "English",
  "zh-CN": "简体中文",
  es: "Español",
  ja: "日本語",
  ko: "한국어",
} as const;

export type Locale = keyof typeof LOCALES;

/** What the app is written in, and what untranslated text shows in. */
export const SOURCE_LOCALE: Locale = "en";

/** A cookie, not a saved preference: the server draws the first page with it. */
export const LOCALE_COOKIE = "kazusa-locale";

export function parseLocale(value: string | undefined): Locale {
  return value !== undefined && Object.hasOwn(LOCALES, value)
    ? (value as Locale)
    : SOURCE_LOCALE;
}
