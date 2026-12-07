<script setup lang="ts">
/**
 * 共享翻译源配置面板 — popup 与 options 共用。
 * 本文件只迁移渲染层到 tailwind + shadcn-vue 基础组件,业务契约保持不变。
 */
import { ref, computed, onMounted, nextTick } from 'vue';
import type {
  ActiveSourcesResult,
  Message,
  ProviderConfig,
  ProviderType,
  TranslateResult,
  LlmProtocol,
} from '@/shared/types';
import { getProviders, getSettings, mutateConfig } from '@/shared/storage';
import { DEFAULT_ACTIVE_SOURCE_ID, getProviderDisplayName } from '@/shared/translator/builtin-sources';
import { errorFeedback } from '@/shared/translator/error';
import { sourceConfigMessages, type SourceFeedbackKey } from '@/shared/i18n/settings';
import { useUiLocale } from '@/shared/i18n/vue';
import {
  DEFAULT_LLM_BASE_URL_BY_PROTOCOL,
  resolveLlmEndpoint,
} from '@/shared/translator/llm-protocol';
import Button from '@/shared/ui/components/button/Button.vue';
import Card from '@/shared/ui/components/card/Card.vue';
import Input from '@/shared/ui/components/input/Input.vue';
import Label from '@/shared/ui/components/label/Label.vue';
import Select from '@/shared/ui/components/select/Select.vue';
import Badge from '@/shared/ui/components/badge/Badge.vue';
import LanguageSelect from '@/shared/ui/components/language-select/LanguageSelect.vue';
import AccelSettings from '@/shared/ui/AccelSettings.vue';
import { bindProviderCredential, describeRecipient, httpOrigin } from '@/shared/recipient';
import { findConfiguredLanguage } from '@/shared/language-catalog';

const props = withDefaults(defineProps<{
  variant?: 'popup' | 'options';
}>(), {
  variant: 'options',
});

const locale = useUiLocale();
const copy = computed(() => sourceConfigMessages[locale.value]);
type TestMessage =
  | { phase: 'testing' }
  | { phase: 'success'; text: string }
  | { phase: 'error'; reason: 'emptyTranslation' | 'emptyTranslationHint' | 'connectionFailed' }
  | { phase: 'error'; reason: 'input'; key: SourceFeedbackKey }
  | { phase: 'error'; reason: 'provider'; result: TranslateResult };

const providers = ref<ProviderConfig[]>([]);
const savedProviders = ref<Record<string, ProviderConfig>>({});
const feedback = ref<{ key: SourceFeedbackKey } | { detail: string } | null>(null);
const feedbackMessage = computed(() => {
  const message = feedback.value;
  return message ? ('key' in message ? copy.value.feedback[message.key] : message.detail) : '';
});
const testVersions = new Map<string, number>();
const activeSourceId = ref<string>(DEFAULT_ACTIVE_SOURCE_ID);
const allSources = ref<ProviderConfig[]>([]);
// 默认目标语言（BCP 47 代码；空字符串 = 跟随浏览器首选语言，#81）
const targetLang = ref('');
const testMsgs = ref<Record<string, TestMessage | undefined>>({});
const bannerTestMsg = ref<TestMessage | null>(null);
const browserLang = ref(navigator.language || '');
const collapsedCards = ref<Record<string, boolean>>({});
const langSelect = ref<InstanceType<typeof LanguageSelect> | null>(null);

const DEFAULT_BASE_URL: Record<ProviderType, string> = {
  llm: DEFAULT_LLM_BASE_URL_BY_PROTOCOL['openai-completions'],
  google: 'https://translation.googleapis.com',
  microsoft: 'https://api.cognitive.microsofttranslator.com/translate',
};

const LLM_PROTOCOLS: LlmProtocol[] = [
  'openai-completions',
  'openai-responses',
  'anthropic',
  'ollama',
];

const KNOWN_DEFAULT_BASE_URLS = new Set([
  'https://api.openai.com',
  'https://api.anthropic.com',
  ...Object.values(DEFAULT_BASE_URL),
  ...LLM_PROTOCOLS.flatMap((protocol) => {
    const baseUrl = DEFAULT_LLM_BASE_URL_BY_PROTOCOL[protocol];
    return [baseUrl, resolveLlmEndpoint(baseUrl, protocol)];
  }),
]);
const FALLBACK_SOURCE_ID = DEFAULT_ACTIVE_SOURCE_ID;

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

function isKnownDefaultBaseUrl(baseUrl: string): boolean {
  return KNOWN_DEFAULT_BASE_URLS.has(normalizeBaseUrl(baseUrl));
}

function isLlmType(type: ProviderType): boolean {
  return type === 'llm';
}

function baseUrlPlaceholder(type: ProviderType): string {
  return type === 'llm' ? copy.value.llmUrlPlaceholder : copy.value.traditionalUrlPlaceholder;
}

function apiKeyPlaceholder(type: ProviderType): string {
  return isLlmType(type) ? copy.value.llmKeyPlaceholder : copy.value.traditionalKeyPlaceholder;
}

const isFallback = computed(() => activeSourceId.value.startsWith('builtin:'));

const activeSourceName = computed(() => {
  const s = allSources.value.find((x) => x.id === activeSourceId.value);
  return s ? getProviderDisplayName(s, locale.value) : copy.value.freeFallback;
});

function sendMessage<T>(message: Message): Promise<T> {
  return browser.runtime.sendMessage(message) as Promise<T>;
}

async function loadActiveSources() {
  const r = await sendMessage<ActiveSourcesResult>({ type: 'get-active-sources' });
  activeSourceId.value = r.activeSourceId;
  allSources.value = r.sources;
}

onMounted(async () => {
  await loadActiveSources();
  const stored = await getProviders();
  savedProviders.value = Object.fromEntries(stored.map((p) => [p.id, { ...p }]));
  providers.value = stored.map((p) => ({ ...p }));
  const s = await getSettings();
  targetLang.value = findConfiguredLanguage(s.defaultTargetLang)?.code ?? '';

  if (props.variant === 'popup') {
    await nextTick();
    langSelect.value?.focusTrigger();
    for (const p of providers.value) {
      collapsedCards.value[p.id] = p.id !== activeSourceId.value;
    }
  }
});

defineExpose({
  focusFirst() {
    langSelect.value?.focusTrigger();
  },
  addProvider,
});

function dirty(p: ProviderConfig) {
  return JSON.stringify(p) !== JSON.stringify(savedProviders.value[p.id]);
}

function editDraft(p: ProviderConfig) {
  if (p.apiKey && p.apiKeyOrigin !== httpOrigin(p.baseUrl)) {
    delete p.apiKey;
    delete p.apiKeyOrigin;
    feedback.value = { key: 'recipientChanged' };
  }
  delete testMsgs.value[p.id];
  testVersions.set(p.id, (testVersions.get(p.id) ?? 0) + 1);
}

function updateKey(p: ProviderConfig, key?: string) {
  p.apiKey = key;
  p.apiKeyOrigin = key ? httpOrigin(p.baseUrl) : undefined;
  editDraft(p);
}

function validateDraft(p: ProviderConfig): SourceFeedbackKey | null {
  if (!p.name.trim()) return 'nameRequired';
  if (!httpOrigin(p.baseUrl)) return 'invalidAddress';
  if (p.type === 'llm' && !p.model.trim()) return 'modelRequired';
  return null;
}

async function saveDraft(p: ProviderConfig) {
  const invalid = validateDraft(p);
  feedback.value = invalid ? { key: invalid } : null;
  if (invalid) return;
  try {
    const raw = JSON.stringify(p);
    const snapshot = bindProviderCredential(p);
    await mutateConfig({ kind: 'save-provider', provider: snapshot, expected: savedProviders.value[p.id] ?? null });
    savedProviders.value[p.id] = snapshot;
    if (JSON.stringify(p) === raw) providers.value = providers.value.map((item) => item.id === p.id ? { ...snapshot } : item);
    feedback.value = { key: 'saved' };
    await loadActiveSources();
  } catch (err) { feedback.value = { detail: (err as Error).message }; }
}

function cancelDraft(p: ProviderConfig) {
  const saved = savedProviders.value[p.id];
  providers.value = saved ? providers.value.map((item) => item.id === p.id ? { ...saved } : item)
    : providers.value.filter((item) => item.id !== p.id);
  delete testMsgs.value[p.id];
  testVersions.set(p.id, (testVersions.get(p.id) ?? 0) + 1);
  feedback.value = null;
}

async function onTargetLangChange(code: string) {
  try {
    await mutateConfig({ kind: 'language', code });
    targetLang.value = code;
  } catch (err) { feedback.value = { detail: (err as Error).message }; }
}

async function addProvider() {
  const id = crypto.randomUUID();
  providers.value.push({
    id,
    name: copy.value.newProviderName,
    type: 'llm',
    baseUrl: DEFAULT_BASE_URL['llm'],
    apiKey: '',
    model: 'gpt-4o-mini',
    responseStyle: 'openai-completions',
  });

  if (props.variant === 'popup') {
    collapsedCards.value[id] = false;
  }
}

async function configureOwnSource() {
  await addProvider();
  await nextTick();
  const cards = document.querySelectorAll('.provider-card');
  const last = cards[cards.length - 1];
  last?.querySelector('input')?.focus();
}

async function removeProvider(id: string) {
  const expected = savedProviders.value[id];
  if (!expected) return;
  const switching = activeSourceId.value === id;
  if (!window.confirm(copy.value.deleteProvider(expected.name, switching))) return;
  try {
    await mutateConfig({ kind: 'delete-provider', id, expected, expectedActiveId: activeSourceId.value });
    delete savedProviders.value[id];
    providers.value = providers.value.filter((p) => p.id !== id);
    await loadActiveSources();
  } catch (err) { feedback.value = { detail: (err as Error).message }; }
}

async function activate(id: string) {
  const target = activeSourceId.value === id ? FALLBACK_SOURCE_ID : id;
  const from = savedProviders.value[activeSourceId.value];
  const fromOrigin = from && httpOrigin(from.baseUrl);
  const fromLocal = from?.responseStyle === 'ollama' || (fromOrigin && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(fromOrigin).hostname));
  if (target === FALLBACK_SOURCE_ID) {
    if (!window.confirm(copy.value.confirmPublicSource)) return;
  } else if (fromLocal) {
    const next = savedProviders.value[target];
    const recipient = describeRecipient(await getSettings(), next, false, locale.value);
    if (!window.confirm(copy.value.confirmLeavingLocalSource(from.name, recipient))) return;
  }
  try {
    await mutateConfig({ kind: 'activate', id: target, expectedActiveId: activeSourceId.value });
    await loadActiveSources();
  } catch (err) { feedback.value = { detail: (err as Error).message }; }
}

async function onTypeChange(p: ProviderConfig) {
  if (isKnownDefaultBaseUrl(p.baseUrl)) {
    p.baseUrl = DEFAULT_BASE_URL[p.type];
  }
  delete p.category;
  if (p.type !== 'llm') delete p.responseStyle;
  else p.responseStyle ??= 'openai-completions';
  const next = { ...testMsgs.value };
  delete next[p.id];
  testMsgs.value = next;
  editDraft(p);
}

async function onResponseStyleChange(p: ProviderConfig, style: LlmProtocol) {
  p.responseStyle = style;
  if (isKnownDefaultBaseUrl(p.baseUrl)) {
    p.baseUrl = DEFAULT_LLM_BASE_URL_BY_PROTOCOL[style];
  }
  const next = { ...testMsgs.value };
  delete next[p.id];
  testMsgs.value = next;
  editDraft(p);
}

async function testProvider(p: ProviderConfig) {
  const invalid = validateDraft(p);
  if (invalid) {
    testMsgs.value[p.id] = { phase: 'error', reason: 'input', key: invalid };
    return;
  }
  const version = (testVersions.get(p.id) ?? 0) + 1;
  testVersions.set(p.id, version);
  testMsgs.value[p.id] = { phase: 'testing' };
  try {
    const resp = await sendMessage<TranslateResult>({ type: 'test-provider', payload: { ...p } });
    if (version !== testVersions.get(p.id)) return;
    testMsgs.value[p.id] = resultMessage(resp, 'emptyTranslationHint');
  } catch {
    if (version === testVersions.get(p.id)) testMsgs.value[p.id] = { phase: 'error', reason: 'connectionFailed' };
  }
}

async function testBuiltin() {
  const cfg = allSources.value.find((s) => s.id === activeSourceId.value);
  if (!cfg) return;
  bannerTestMsg.value = { phase: 'testing' };
  try {
    const resp = await sendMessage<TranslateResult>({ type: 'test-provider', payload: cfg });
    bannerTestMsg.value = resultMessage(resp, 'emptyTranslation');
  } catch {
    bannerTestMsg.value = { phase: 'error', reason: 'connectionFailed' };
  }
}

function resultMessage(result: TranslateResult, emptyReason: 'emptyTranslation' | 'emptyTranslationHint'): TestMessage {
  if (result.error) return { phase: 'error', reason: 'provider', result };
  if (!result.translatedText?.trim()) return { phase: 'error', reason: emptyReason };
  return { phase: 'success', text: result.translatedText };
}

function testMessageText(message: TestMessage | null | undefined): string {
  if (!message) return '';
  if (message.phase === 'testing') return copy.value.testing;
  if (message.phase === 'success') return `✅ ${message.text}`;
  if (message.reason === 'provider') {
    const { error, errorType } = message.result;
    const detail = error ?? copy.value.connectionFailed;
    const summary = errorType && locale.value === 'en' ? errorFeedback(errorType, locale.value).main : '';
    return `❌ ${summary && summary !== detail ? `${summary} ${detail}` : detail}`;
  }
  const detail = message.reason === 'input' ? copy.value.feedback[message.key] : copy.value[message.reason];
  return `❌ ${detail}`;
}

function messageVariant(msg: TestMessage | null | undefined): 'success' | 'destructive' | 'secondary' {
  if (msg?.phase === 'success') return 'success';
  if (msg?.phase === 'error') return 'destructive';
  return 'secondary';
}

function toggleCollapse(id: string) {
  collapsedCards.value[id] = !collapsedCards.value[id];
}

function isCollapsed(id: string): boolean {
  return collapsedCards.value[id] ?? false;
}
</script>

<template>
  <div
    class="source-config flex flex-col gap-3 text-sm text-foreground"
    :class="variant === 'popup' ? 'source-config--popup' : 'source-config--options'"
  >
    <p
      v-if="feedbackMessage"
      role="status"
    >
      {{ feedbackMessage }}
    </p>
    <section class="space-y-2">
      <Label>{{ copy.targetLanguage }}</Label>
      <LanguageSelect
        ref="langSelect"
        :model-value="targetLang"
        allow-browser-default
        :aria-label="copy.targetLanguage"
        @update:model-value="onTargetLangChange"
      />
      <p class="text-xs leading-5 text-muted-foreground">
        {{ copy.browserLanguageHint(browserLang) }}
      </p>
    </section>

    <section class="space-y-3">
      <div
        v-if="variant === 'options'"
        class="space-y-1"
      >
        <h2 class="text-base font-semibold text-foreground">
          {{ copy.providersTitle }}
        </h2>
        <p class="text-xs leading-5 text-muted-foreground">
          {{ copy.providersDescription }}
        </p>
      </div>

      <Card
        class="flex items-start gap-3 p-3"
        :class="isFallback ? 'bg-muted' : 'bg-card'"
        :data-state="isFallback ? 'fallback' : 'active'"
        role="status"
        :aria-label="copy.activeSourceLabel(isFallback ? copy.freeFallback : activeSourceName)"
      >
        <span
          class="mt-1.5 h-2 w-2 flex-none rounded-full"
          :class="isFallback ? 'bg-muted-foreground' : 'bg-success'"
          aria-hidden="true"
        />
        <div class="min-w-0 flex-1">
          <div class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {{ copy.activeSource }}
          </div>
          <div class="mt-0.5 truncate text-sm font-semibold text-foreground">
            {{ isFallback ? copy.freeFallback : activeSourceName }}
          </div>
          <div class="mt-1 text-xs leading-5 text-muted-foreground">
            <template v-if="isFallback">
              {{ copy.fallbackRecipient }}
            </template>
            <template v-else>
              {{ copy.providerRecipient }}
            </template>
          </div>
        </div>
        <Button
          v-if="isFallback && variant === 'options'"
          variant="link"
          size="sm"
          class="h-auto px-0 py-0"
          @click="configureOwnSource"
        >
          {{ copy.configureOwnSourceLink }}
        </Button>
      </Card>

      <div
        v-if="isFallback"
        class="flex items-center gap-2"
      >
        <Button
          variant="outline"
          size="sm"
          :disabled="bannerTestMsg?.phase === 'testing'"
          @click="testBuiltin"
        >
          {{ copy.testConnection }}
        </Button>
        <Badge
          v-if="bannerTestMsg"
          class="test-msg inline"
          :variant="messageVariant(bannerTestMsg)"
        >
          {{ testMessageText(bannerTestMsg) }}
        </Badge>
      </div>

      <Button
        v-if="isFallback && variant === 'popup'"
        class="w-full"
        @click="configureOwnSource"
      >
        {{ copy.configureOwnSourceButton }}
      </Button>

      <Card
        v-for="p in providers"
        :key="p.id"
        class="provider-card overflow-hidden"
        :class="activeSourceId === p.id ? 'ring-1 ring-primary' : ''"
        :data-active="activeSourceId === p.id"
        :data-collapsed="variant === 'popup' ? isCollapsed(p.id) : false"
      >
        <div
          class="flex items-center gap-2 p-3"
        >
          <Button
            v-if="variant === 'popup'"
            variant="ghost"
            size="sm"
            :aria-expanded="!isCollapsed(p.id)"
            :aria-controls="`details-${p.id}`"
            :aria-label="isCollapsed(p.id) ? copy.expandProvider(p.name) : copy.collapseProvider(p.name)"
            @click="toggleCollapse(p.id)"
          >
            {{ isCollapsed(p.id) ? '▸' : '▾' }}
          </Button>
          <Input
            v-model="p.name"
            class="min-w-0 flex-1"
            :placeholder="copy.providerName"
            @click.stop
            @update:model-value="editDraft(p)"
          />
          <Button
            size="sm"
            :variant="activeSourceId === p.id ? 'default' : 'outline'"
            :disabled="!savedProviders[p.id] || dirty(p)"
            @click.stop="activate(p.id)"
          >
            {{ activeSourceId === p.id ? copy.usePublicSource : copy.enable }}
          </Button>
          <Button
            v-if="savedProviders[p.id]"
            size="sm"
            variant="ghost"
            @click.stop="removeProvider(p.id)"
          >
            {{ copy.delete }}
          </Button>
        </div>

        <div
          v-show="variant !== 'popup' || !isCollapsed(p.id)"
          :id="`details-${p.id}`"
          class="flex flex-col gap-2 px-3 pb-3"
        >
          <Select
            v-model="p.type"
            :aria-label="copy.providerType"
            @change="onTypeChange(p)"
          >
            <optgroup :label="copy.llmGroup">
              <option value="llm">
                {{ copy.llm }}
              </option>
            </optgroup>
            <optgroup :label="copy.traditionalGroup">
              <option value="google">
                {{ copy.googleTranslate }}
              </option>
              <option value="microsoft">
                {{ copy.microsoftTranslate }}
              </option>
            </optgroup>
          </Select>

          <div class="grid gap-2 sm:grid-cols-2">
            <div class="grid gap-1">
              <Label :for="`base-url-${p.id}`">{{ copy.baseUrl }}</Label>
              <Input
                :id="`base-url-${p.id}`"
                v-model="p.baseUrl"
                data-testid="base-url"
                :placeholder="baseUrlPlaceholder(p.type)"
                @update:model-value="editDraft(p)"
              />
            </div>
            <div
              v-if="isLlmType(p.type)"
              class="grid gap-1"
            >
              <Label :for="`model-${p.id}`">{{ copy.model }}</Label>
              <Input
                :id="`model-${p.id}`"
                v-model="p.model"
                :placeholder="copy.model"
                @update:model-value="editDraft(p)"
              />
            </div>
          </div>

          <div
            v-if="isLlmType(p.type)"
            class="flex flex-wrap items-center gap-2 rounded-md bg-muted p-2"
            data-testid="response-style"
            role="group"
            :aria-label="copy.protocol"
          >
            <span class="text-xs font-medium text-muted-foreground">{{ copy.protocol }}</span>
            <label class="inline-flex items-center gap-1 text-xs text-foreground">
              <input
                type="radio"
                value="openai-completions"
                :name="`response-style-${p.id}`"
                :checked="(p.responseStyle ?? 'openai-completions') === 'openai-completions'"
                @change="onResponseStyleChange(p, 'openai-completions')"
              >
              {{ copy.protocolNames['openai-completions'] }}
            </label>
            <label class="inline-flex items-center gap-1 text-xs text-foreground">
              <input
                type="radio"
                value="openai-responses"
                :name="`response-style-${p.id}`"
                :checked="p.responseStyle === 'openai-responses'"
                @change="onResponseStyleChange(p, 'openai-responses')"
              >
              {{ copy.protocolNames['openai-responses'] }}
            </label>
            <label class="inline-flex items-center gap-1 text-xs text-foreground">
              <input
                type="radio"
                value="anthropic"
                :name="`response-style-${p.id}`"
                :checked="p.responseStyle === 'anthropic'"
                @change="onResponseStyleChange(p, 'anthropic')"
              >
              {{ copy.protocolNames.anthropic }}
            </label>
            <label class="inline-flex items-center gap-1 text-xs text-foreground">
              <input
                type="radio"
                value="ollama"
                :name="`response-style-${p.id}`"
                :checked="p.responseStyle === 'ollama'"
                @change="onResponseStyleChange(p, 'ollama')"
              >
              {{ copy.protocolNames.ollama }}
            </label>
            <span class="min-w-0 flex-1 text-xs leading-5 text-muted-foreground">
              {{ copy.protocolHints[p.responseStyle ?? 'openai-completions'] }}
            </span>
          </div>

          <div class="grid gap-2 sm:grid-cols-[1fr_auto]">
            <Input
              :model-value="p.apiKey"
              :aria-label="copy.apiKey"
              type="password"
              :placeholder="apiKeyPlaceholder(p.type)"
              @update:model-value="updateKey(p, $event)"
            />
            <Button
              variant="outline"
              :disabled="testMsgs[p.id]?.phase === 'testing'"
              @click="testProvider(p)"
            >
              {{ copy.testConnection }}
            </Button>
          </div>

          <Input
            v-if="p.type === 'microsoft' && p.apiKey"
            v-model="p.region"
            data-testid="region"
            :placeholder="copy.azureRegionPlaceholder"
            :aria-label="copy.azureRegion"
            @update:model-value="editDraft(p)"
          />

          <div
            v-if="dirty(p)"
            class="flex items-center gap-2"
          >
            <Button
              size="sm"
              @click="saveDraft(p)"
            >
              {{ copy.save }}
            </Button>
            <Button
              size="sm"
              variant="outline"
              @click="cancelDraft(p)"
            >
              {{ copy.cancel }}
            </Button>
            <span class="text-xs">{{ copy.unsaved }}</span>
          </div>
          <Badge
            v-if="testMsgs[p.id]"
            class="test-msg inline w-fit"
            :variant="messageVariant(testMsgs[p.id])"
          >
            {{ testMessageText(testMsgs[p.id]) }}
          </Badge>
        </div>
      </Card>

      <Button
        v-if="variant === 'options'"
        variant="dashed"
        @click="addProvider"
      >
        {{ copy.addProvider }}
      </Button>
    </section>

    <!-- 翻译加速：与翻译源并列的独立配置（加速节点不是 ProviderConfig） -->
    <AccelSettings />
  </div>
</template>
