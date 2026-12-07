export const UI_LOCALES = ['zh-CN', 'en'] as const;
export type UiLocale = (typeof UI_LOCALES)[number];
export type UiLanguagePreference = 'auto' | UiLocale;

export function isUiLanguagePreference(value: unknown): value is UiLanguagePreference {
  return value === 'auto' || UI_LOCALES.some((locale) => locale === value);
}

export function getBrowserUiLanguage(): string {
  return (typeof browser !== 'undefined' ? browser.i18n?.getUILanguage?.() : undefined)
    || (typeof navigator !== 'undefined' ? navigator.language : '')
    || 'en';
}

export function resolveUiLocale(preference: unknown, browserLanguage = getBrowserUiLanguage()): UiLocale {
  if (preference === 'zh-CN' || preference === 'en') return preference;
  return /^zh(?:[-_]|$)/i.test(browserLanguage) ? 'zh-CN' : 'en';
}
