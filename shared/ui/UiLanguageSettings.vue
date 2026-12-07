<script setup lang="ts">
import { computed, ref } from 'vue';
import { configMessages } from '@/shared/i18n/config';
import { isUiLanguagePreference, UI_LOCALES, type UiLocale } from '@/shared/i18n/locale';
import { useUiLanguage } from '@/shared/i18n/vue';

const { locale, preference, ready, setPreference } = useUiLanguage();
const messages = computed(() => configMessages[locale.value]);
const languageNames: Record<UiLocale, string> = { 'zh-CN': '简体中文', en: 'English' };
const saving = ref(false);
const failed = ref(false);

async function changeLanguage(event: Event) {
  const select = event.target as HTMLSelectElement;
  if (!isUiLanguagePreference(select.value)) return;
  saving.value = true;
  failed.value = false;
  try {
    await setPreference(select.value);
  } catch {
    select.value = preference.value;
    failed.value = true;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="mb-4 rounded-md border border-border bg-card px-3 py-2.5">
    <label class="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
      <span>{{ messages.interfaceLanguage }}</span>
      <select
        :value="preference"
        :disabled="!ready || saving"
        class="max-w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground"
        @change="changeLanguage"
      >
        <option value="auto">{{ messages.browserLanguage }}</option>
        <option
          v-for="language in UI_LOCALES"
          :key="language"
          :value="language"
          :lang="language"
        >
          {{ languageNames[language] }}
        </option>
      </select>
    </label>
    <p
      v-if="failed"
      role="alert"
      class="mt-2 text-sm text-destructive"
    >
      {{ messages.saveFailed }}
    </p>
  </div>
</template>
