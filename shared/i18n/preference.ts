import { getSettings, SETTINGS_KEY } from '@/shared/storage';
import { isUiLanguagePreference, resolveUiLocale, type UiLanguagePreference, type UiLocale } from './locale';

export async function getUiLanguagePreference(): Promise<UiLanguagePreference> {
  const { uiLanguage } = await getSettings();
  return isUiLanguagePreference(uiLanguage) ? uiLanguage : 'auto';
}

export async function getUiLocale(): Promise<UiLocale> {
  return resolveUiLocale(await getUiLanguagePreference().catch(() => 'auto'));
}

export function watchUiLocale(listener: () => void): () => void {
  const changesEvent = typeof browser !== 'undefined' ? browser.storage?.onChanged : undefined;
  const onStorageChange: NonNullable<Parameters<NonNullable<typeof changesEvent>['addListener']>[0]> = (changes, area) => {
    const entry = changes[SETTINGS_KEY];
    if (area === 'local' && entry && entry.oldValue?.uiLanguage !== entry.newValue?.uiLanguage) listener();
  };
  changesEvent?.addListener(onStorageChange);
  globalThis.addEventListener?.('languagechange', listener);
  return () => {
    changesEvent?.removeListener(onStorageChange);
    globalThis.removeEventListener?.('languagechange', listener);
  };
}
