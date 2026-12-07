<script setup lang="ts">
import { computed, watchEffect } from 'vue';
import { configMessages } from '@/shared/i18n/config';
import { provideUiLanguage } from '@/shared/i18n/vue';
import SourceConfigPanel from '@/shared/ui/SourceConfigPanel.vue';
import UiLanguageSettings from '@/shared/ui/UiLanguageSettings.vue';

const { locale } = provideUiLanguage();
const title = computed(() => configMessages[locale.value].settingsTitle);
watchEffect(() => {
  document.documentElement.lang = locale.value;
  document.title = title.value;
});
</script>

<template>
  <main class="mx-auto w-full max-w-[720px] px-6 py-6 text-foreground">
    <h1 class="mb-6 text-[22px] font-semibold leading-tight">
      {{ title }}
    </h1>
    <UiLanguageSettings />
    <SourceConfigPanel variant="options" />
  </main>
</template>
