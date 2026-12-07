import { afterEach, describe, expect, it, vi } from 'vitest';
import { getBrowserUiLanguage, resolveUiLocale } from '../i18n/locale';
import { getUiLocale } from '../i18n/preference';
import { applyConfigMutation, getSettings, SETTINGS_KEY } from '../storage';
import type { Settings } from '../types';

afterEach(() => vi.unstubAllGlobals());

function stubSettings(settings: Settings, browserLanguage: string) {
  let stored = settings;
  vi.stubGlobal('browser', {
    i18n: { getUILanguage: () => browserLanguage },
    storage: { local: {
      get: async () => ({ [SETTINGS_KEY]: stored }),
      set: async (update: Record<string, Settings>) => { stored = update[SETTINGS_KEY]; },
    } },
  });
}

describe('interface language', () => {
  it('follows the browser UI language independently of the browser preferred content language', () => {
    vi.stubGlobal('navigator', { language: 'en-GB' });
    vi.stubGlobal('browser', { i18n: { getUILanguage: () => 'zh-Hant-TW' } });
    expect(getBrowserUiLanguage()).toBe('zh-Hant-TW');
    expect(resolveUiLocale(undefined)).toBe('zh-CN');
    expect(resolveUiLocale('auto', 'en-AU')).toBe('en');
    expect(resolveUiLocale('unknown', 'de-DE')).toBe('en');
  });

  it('saves the interface language independently of translation settings and can return to auto', async () => {
    stubSettings({ activeProviderId: 'my-provider', defaultTargetLang: 'ja', accelScope: 'all' }, 'zh-CN');
    expect(await getUiLocale()).toBe('zh-CN');
    await applyConfigMutation({ kind: 'ui-language', value: 'en' });
    expect(await getUiLocale()).toBe('en');
    expect(await getSettings()).toEqual({ activeProviderId: 'my-provider', defaultTargetLang: 'ja', accelScope: 'all', uiLanguage: 'en' });
    await applyConfigMutation({ kind: 'ui-language', value: 'auto' });
    expect(await getUiLocale()).toBe('zh-CN');
  });
});
