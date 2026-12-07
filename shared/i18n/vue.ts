import { computed, inject, onScopeDispose, provide, ref, type InjectionKey } from 'vue';
import { mutateConfig } from '@/shared/storage';
import { getBrowserUiLanguage, resolveUiLocale, type UiLanguagePreference } from './locale';
import { getUiLanguagePreference, watchUiLocale } from './preference';

function createUiLanguage() {
  const preference = ref<UiLanguagePreference>('auto');
  const browserLanguage = ref(getBrowserUiLanguage());
  const ready = ref(false);
  let revision = 0;

  async function refresh() {
    const currentRevision = ++revision;
    browserLanguage.value = getBrowserUiLanguage();
    const stored = await getUiLanguagePreference().catch(() => 'auto' as const);
    if (revision !== currentRevision) return;
    preference.value = stored;
    ready.value = true;
  }

  const unwatch = watchUiLocale(() => void refresh());
  onScopeDispose(() => {
    revision++;
    unwatch();
  });
  void refresh();

  return {
    preference,
    ready,
    locale: computed(() => resolveUiLocale(preference.value, browserLanguage.value)),
    async setPreference(value: UiLanguagePreference) {
      await mutateConfig({ kind: 'ui-language', value });
      await refresh();
    },
  };
}

type UiLanguage = ReturnType<typeof createUiLanguage>;
const uiLanguageKey: InjectionKey<UiLanguage> = Symbol('ui-language');

export function provideUiLanguage(): UiLanguage {
  const state = createUiLanguage();
  provide(uiLanguageKey, state);
  return state;
}

export function useUiLanguage(): UiLanguage {
  return inject(uiLanguageKey, null) ?? createUiLanguage();
}

export function useUiLocale(): UiLanguage['locale'] {
  return useUiLanguage().locale;
}
