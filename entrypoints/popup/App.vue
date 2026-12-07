<script setup lang="ts">
// popup:#77 文本翻译工作台(变体 A 上下工作台)为默认视图;
// 翻译源配置(SourceConfigPanel)经 header 设置入口访问(保留现有能力);
// #81 设置视图往返:工作台 ⇄ 设置导航不结束文本翻译会话;
// 默认目标语言复用共享目录 + LanguageSelect,选择即持久化。
// #79:翻译经 browser.runtime.connect({ name: 'translate-stream' }) 流式 port 通道发起,
// 复用划词翻译 StreamPortMessage 契约(request / chunk / done / error);
// 译文增量渲染 + 光标反馈,主按钮在流式期间变为「停止」。
// #80:翻译出错按 ErrorType 四类差异化展示错误横幅(文案来自 errorFeedback),
// 横幅内提供重试(保留原文与当前临时目标语言);译文可复制并给出短暂已复制反馈。
// 错误横幅渲染在译文区内,不推动主操作按钮位置。
// 状态机来自 shared/popup-workbench.ts;不持久化输入文本、译文或历史。
import { ref, reactive, computed, onMounted, onUnmounted, nextTick, watch } from 'vue';
import SourceConfigPanel from '@/shared/ui/SourceConfigPanel.vue';
import UiLanguageSettings from '@/shared/ui/UiLanguageSettings.vue';
import { configMessages } from '@/shared/i18n/config';
import { popupMessages } from '@/shared/i18n/popup';
import { provideUiLanguage } from '@/shared/i18n/vue';
import { localizeRecipient } from '@/shared/recipient-label';
import Button from '@/shared/ui/components/button/Button.vue';
import ScrollArea from '@/shared/ui/components/scroll-area/ScrollArea.vue';
import LanguageSelect from '@/shared/ui/components/language-select/LanguageSelect.vue';
import { getSettings } from '@/shared/storage';
import { resolveInitialTargetLang } from '@/shared/language-catalog';
import { errorFeedback } from '@/shared/translator/error';
import {
  createStreamPortSession,
  type StreamPortLike,
  type StreamPortSession,
} from '@/shared/transport/stream-port-client';
import './popup.css';
import {
  WORKBENCH_MAX_LENGTH,
  createWorkbenchState,
  countWorkbenchCharacters,
  reduceWorkbench,
} from '@/shared/popup-workbench';

const { locale } = provideUiLanguage();
const copy = computed(() => popupMessages[locale.value]);
watch(locale, (value) => { document.documentElement.lang = value; }, { immediate: true });

const recipient = ref('');
let recipientRevision = 0;
async function refreshRecipient() {
  const revision = ++recipientRevision;
  recipient.value = '';
  try {
    const result = await browser.runtime.sendMessage({ type: 'get-recipient' });
    if (revision === recipientRevision && typeof result === 'string') recipient.value = result;
  } catch { /* 留在未就绪状态，用户可以重新打开设置。 */ }
}
function onStorageChanged(_changes: unknown, area: string) {
  if (area === 'local') void refreshRecipient();
}
const state = reactive(createWorkbenchState());
const view = ref<'translator' | 'settings'>('translator');
// 临时目标语言（BCP 47 代码，#78）：仅当前文本翻译会话生效，不写入存储；
// popup 每次打开（组件挂载）重新从默认目标语言初始化。
const targetLangCode = ref('en');
// 用户是否已在文本翻译界面临时切换目标语言（#87 设置回流）。
// true = 用户已主动切换，backToTranslator 保留该选择；false = 仍跟随默认，返回时重新读取默认值同步。
// 仅用户主动切换语言时置 true；程序化赋值（initTargetLang / 返回时同步）不触发。
// 标记在会话内不重置：提交翻译或清空原文均不代表会话结束；popup 关闭（卸载）即自然重置。
const hasUserSwitchedTargetLang = ref(false);
const sourceArea = ref<HTMLTextAreaElement | null>(null);
const settingsPanel = ref<InstanceType<typeof SourceConfigPanel> | null>(null);
// 目标语言选择器实例（#88）：unsupported-lang 错误时「更换语言」入口聚焦其触发器。
const languageSelect = ref<InstanceType<typeof LanguageSelect> | null>(null);

const charCount = computed(() => countWorkbenchCharacters(state.sourceText));
const isStreaming = computed(() => state.outputPhase === 'streaming');
const canTranslate = computed(
  () => !!recipient.value && state.inputPhase === 'ready' && state.outputPhase !== 'streaming',
);

// 保留分类错误的操作指引。无分类时回退到当前语言的提示。
const errorBanner = computed(() => {
  if (state.errorType) return errorFeedback(state.errorType, locale.value);
  if (state.errorMessage === popupMessages['zh-CN'].disconnected) {
    return { main: copy.value.disconnected, guidance: '' };
  }
  const detail = locale.value === 'zh-CN' ? state.errorMessage : '';
  return { main: detail || copy.value.failed, guidance: '' };
});

// 只要已有完整或部分译文，生成中、停止后或失败时都允许复制。
const canCopyTranslation = computed(() => state.translatedText.length > 0);
const copied = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

// 当前流式会话。StreamPortSession 内部守卫 stale 回调（旧会话延迟回调自动 no-op），
// 应用层只关心渲染派发（reduceWorkbench）。
let activeSession: StreamPortSession | null = null;

async function initTargetLang() {
  // 从设置中的默认目标语言初始化;未配置时跟随浏览器首选语言(#78 共享目录解析)。
  const settings = await getSettings();
  targetLangCode.value = resolveInitialTargetLang(
    settings.defaultTargetLang,
    navigator.language,
  ).code;
}

// 用户在文本翻译界面切换目标语言(#87):标记为用户已切换,后续设置往返不再用默认值覆盖。
function onTargetLangChange(code: string) {
  hasUserSwitchedTargetLang.value = true;
  targetLangCode.value = code;
}

watch(targetLangCode, () => dispatch({ type: 'target-changed' }), { flush: 'sync' });

onMounted(async () => {
  browser.storage?.onChanged?.addListener(onStorageChanged);
  await Promise.all([initTargetLang(), refreshRecipient()]);
  await nextTick();
  sourceArea.value?.focus();
});

onUnmounted(() => {
  browser.storage?.onChanged?.removeListener(onStorageChanged);
  // popup 关闭时断开进行中的流式 port(后台经 onDisconnect 感知,不再写消息)
  activeSession?.stop();
  activeSession = null;
  if (copiedTimer) clearTimeout(copiedTimer);
});

function dispatch(action: Parameters<typeof reduceWorkbench>[1]) {
  Object.assign(state, reduceWorkbench(state, action));
}

function onSourceInput(event: Event) {
  dispatch({ type: 'edit-text', text: (event.target as HTMLTextAreaElement).value });
}

function onSourceKeydown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault();
    translate();
  }
}

async function clearSource() {
  if (isStreaming.value) return;
  dispatch({ type: 'clear' });
  await nextTick();
  sourceArea.value?.focus();
}

/**
 * 发起一次翻译。
 * @param skipLookup 重试时为 true：跳过加速缓存查询，翻译成功后以 upsert 覆盖
 *   缓存条目——这是纠正错误缓存译文的唯一途径（ADR-0002）。
 */
/** 模板点击入口：不传参，避免把 PointerEvent 当成 skipLookup。 */
function onTranslateClick(): void {
  void translate();
}

async function translate(skipLookup = false) {
  if (!canTranslate.value) return;
  const text = state.sourceText;
  const lang = targetLangCode.value;
  dispatch({ type: 'stream-start' });

  // port 生命周期（chunk/done/error 分发、stale 守卫、异常断开归因）由
  // StreamPortSession 承担；此处只把消息派发给 workbench 状态机。
  activeSession = createStreamPortSession(
    browser.runtime.connect({ name: 'translate-stream' }) as unknown as StreamPortLike,
    // 仅重试时携带 accel：正常翻译保持原始消息形状，向后兼容既有消费方
    {
      type: 'request',
      text,
      targetLang: lang,
      recipient: recipient.value,
      ...(skipLookup ? { accel: { skipLookup: true } } : {}),
    },
    {
      onChunk(deltaText) {
        dispatch({ type: 'stream-chunk', deltaText });
      },
      onDone(result) {
        activeSession = null;
        dispatch({ type: 'stream-done', result });
      },
      onError(result) {
        activeSession = null;
        dispatch({
          type: 'stream-error',
          message: result.error ?? popupMessages['zh-CN'].failed,
          errorType: result.errorType,
        });
      },
      onAbnormalDisconnect() {
        activeSession = null;
        // 异常断开(SW 回收 / 后台重启等):归一为可恢复终态,不卡死不悬停。
        // 已有部分译文 → 视为停止并保留;无译文 → 网络错误。
        if (state.translatedText) {
          dispatch({ type: 'stream-stop' });
        } else {
          dispatch({ type: 'stream-error', message: popupMessages['zh-CN'].disconnected });
        }
      },
    },
  );
}

function stop() {
  if (!isStreaming.value) return;
  activeSession?.stop();
  activeSession = null;
  dispatch({ type: 'stream-stop' });
}

// 复制当前译文;成功后短暂展示「已复制」反馈(约 1.5s 后恢复)
async function copyTranslation() {
  if (!canCopyTranslation.value) return;
  try {
    await navigator.clipboard.writeText(state.translatedText);
  } catch {
    return; // 剪贴板不可用时保持原状
  }
  copied.value = true;
  if (copiedTimer) clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => {
    copied.value = false;
    copiedTimer = null;
  }, 1500);
}

async function openSettings() {
  // PRD「翻译生命周期」:流式期间进入设置先终止请求并保留部分译文,再切换视图。
  // 返回文本翻译时不自动续传已停止的流(见 backToTranslator,仅切回视图)。
  // stop() 在非流式时为 no-op,故无需在此重复判定 isStreaming。
  stop();
  view.value = 'settings';
  await nextTick();
  settingsPanel.value?.focusFirst();
}

function handleErrorAction() {
  if (state.errorType === 'no-config') {
    void openSettings();
    return;
  }
  // 重试：绕过可能已过期的缓存条目（accel.skipLookup）
  void translate(true);
}

// #88：翻译源不支持当前目标语言时，「更换语言」入口聚焦目标语言选择器，供用户改选后重试。
function changeLanguage() {
  languageSelect.value?.focusTrigger();
}

async function backToTranslator() {
  // #87 设置回流:用户未临时切换目标语言时,返回文本翻译前重新读取默认值同步(用户可能在设置中改了默认目标语言);
  // 已临时切换时保留用户选择,不覆盖。同步完成后再切视图,避免短暂闪现旧值。
  if (!hasUserSwitchedTargetLang.value) {
    await initTargetLang();
  }
  await refreshRecipient();
  view.value = 'translator';
  void nextTick().then(() => sourceArea.value?.focus());
}

function openOptions() {
  browser.runtime.openOptionsPage();
}

function handleAddProvider() {
  settingsPanel.value?.addProvider();
}
</script>

<template>
  <div
    class="popup-shell"
    role="dialog"
    :aria-label="view === 'translator' ? copy.textTranslationTitle : configMessages[locale].settingsTitle"
  >
    <!-- 统一 header -->
    <header class="popup-header">
      <template v-if="view === 'settings'">
        <Button
          variant="ghost"
          size="icon"
          class="popup-header-button -ml-1"
          :aria-label="copy.backToTranslation"
          @click="backToTranslator"
        >
          ←
        </Button>
        <span>{{ copy.settings }}</span>
      </template>
      <template v-else>
        <img
          src="/icon/128.png"
          alt=""
          width="28"
          height="28"
        >
        <span>Omni AI Translator</span>
        <Button
          variant="ghost"
          size="icon"
          class="popup-header-button -mr-1"
          :aria-label="copy.settings"
          @click="openSettings"
        >
          ⚙
        </Button>
      </template>
    </header>

    <!-- 文本翻译工作台(变体 A:工具条 / 原文区 / 翻译按钮 / 译文区) -->
    <main
      v-if="view === 'translator'"
      class="translator-body"
      :aria-label="copy.textTranslation"
    >
      <div class="translator-toolbar">
        <span class="source-mode">{{ copy.autoDetect }}</span>
        <span
          class="flow-arrow"
          aria-hidden="true"
        >→</span>
        <!-- 可搜索目标语言选择器(#78):临时目标语言,流式期间锁定切换 -->
        <LanguageSelect
          ref="languageSelect"
          :model-value="targetLangCode"
          :disabled="isStreaming"
          variant="workbench"
          :label="copy.targetLanguage"
          :aria-label="copy.targetLanguage"
          @update:model-value="onTargetLangChange"
        />
      </div>

      <p
        class="recipient-note"
        role="status"
      >
        {{ recipient ? copy.recipient(localizeRecipient(recipient, locale)) : copy.checkingRecipient }}
      </p>
      <section
        class="text-pane source-pane"
        :class="state.inputPhase === 'overlimit' ? 'is-overlimit' : ''"
        :aria-label="copy.sourceText"
      >
        <div class="pane-heading">
          <label for="popup-source-text">{{ copy.sourceText }}</label>
          <span
            class="character-count"
          >
            {{ charCount }} / {{ WORKBENCH_MAX_LENGTH }}
          </span>
        </div>
        <textarea
          id="popup-source-text"
          ref="sourceArea"
          :value="state.sourceText"
          :disabled="isStreaming"
          :placeholder="copy.sourcePlaceholder"
          :aria-label="copy.sourceInput"
          @input="onSourceInput"
          @keydown="onSourceKeydown"
        />
        <button
          v-if="state.sourceText"
          type="button"
          class="pane-icon-button clear-source-button"
          :aria-label="copy.clearSource"
          :title="copy.clearSource"
          :disabled="isStreaming"
          @click="clearSource"
        >
          ×
        </button>
        <span
          v-if="state.inputPhase === 'overlimit'"
          class="overlimit-message"
          role="alert"
        >{{ copy.overLimit(charCount - WORKBENCH_MAX_LENGTH) }}</span>
      </section>

      <!-- 主操作按钮:位置固定在原文区与译文区之间,不随状态跳动;
           流式期间同位置按钮变为「停止」(#79) -->
      <button
        v-if="isStreaming"
        type="button"
        class="stop-action"
        @click="stop"
      >
        <span aria-hidden="true">■</span>
        <span>{{ copy.stop }}</span>
      </button>
      <button
        v-else
        type="button"
        class="primary-action"
        :disabled="!canTranslate"
        @click="onTranslateClick"
      >
        <span>{{ copy.translate }}</span>
        <kbd>⌘ ↵</kbd>
      </button>

      <section
        class="text-pane result-pane"
        :class="state.outputPhase === 'error' ? 'has-error' : ''"
        :aria-label="copy.translation"
      >
        <div class="pane-heading">
          <div class="result-heading-group">
            <span>{{ copy.translation }}</span>
            <span
              v-if="state.outputPhase === 'success'"
              class="status-badge status-badge--success"
            >{{ copy.complete }}</span>
            <span
              v-else-if="isStreaming"
              class="status-badge status-badge--info"
            >{{ copy.translating }}</span>
            <span
              v-else-if="state.outputPhase === 'stopped'"
              class="status-badge status-badge--warning"
            >{{ copy.stopped }}</span>
            <span
              v-else-if="state.outputPhase === 'error'"
              class="status-badge status-badge--destructive"
            >{{ copy.incomplete }}</span>
          </div>
          <button
            v-if="canCopyTranslation"
            type="button"
            class="pane-icon-button"
            :class="copied ? 'is-copied' : ''"
            :aria-label="copied ? `${copy.copied} ✓` : copy.copy"
            :title="copied ? copy.copied : copy.copyTranslation"
            @click="copyTranslation"
          >
            {{ copied ? '✓' : '⧉' }}
          </button>
        </div>
        <ScrollArea class="result-content">
          <!-- 完整或部分译文始终保留；错误横幅作为 pane 内次级状态呈现。 -->
          <div
            v-if="state.translatedText"
            class="result-text"
            aria-live="polite"
          >
            {{ state.translatedText }}<span
              v-if="isStreaming"
              class="stream-cursor"
              aria-hidden="true"
            />
          </div>
          <div
            v-else-if="isStreaming"
            class="empty-result"
          >
            {{ copy.pendingTranslation }}
          </div>
          <div
            v-else
            class="empty-result"
          >
            {{ copy.emptyTranslation }}
          </div>
        </ScrollArea>
        <!-- 错误横幅(#80):位于结果 pane 内部，不推动主操作按钮。 -->
        <div
          v-if="state.outputPhase === 'error'"
          class="error-banner"
          role="alert"
        >
          <span>
            <strong>{{ errorBanner.main }}</strong>
            <small v-if="errorBanner.guidance">{{ errorBanner.guidance }}</small>
          </span>
          <span class="error-banner-actions">
            <button
              v-if="state.errorType === 'unsupported-lang'"
              type="button"
              @click="changeLanguage"
            >
              {{ copy.changeLanguage }}
            </button>
            <button
              v-else
              type="button"
              @click="handleErrorAction"
            >
              {{ state.errorType === 'no-config' ? copy.openSettings : copy.retry }}
            </button>
          </span>
        </div>
      </section>
    </main>

    <!-- 翻译源配置(保留现有能力) -->
    <template v-else>
      <ScrollArea class="flex-1 px-4 py-3">
        <UiLanguageSettings />
        <SourceConfigPanel
          ref="settingsPanel"
          variant="popup"
        />
      </ScrollArea>

      <footer class="flex flex-none items-center gap-2 border-t border-border bg-card px-4 py-2">
        <Button
          variant="dashed"
          class="flex-1"
          @click="handleAddProvider"
        >
          {{ copy.addProvider }}
        </Button>
        <Button
          variant="link"
          size="sm"
          class="px-0 text-xs"
          @click="openOptions"
        >
          {{ copy.openAllSettings }}
        </Button>
      </footer>
    </template>
  </div>
</template>
