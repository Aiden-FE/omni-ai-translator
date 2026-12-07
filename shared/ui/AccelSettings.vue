<script setup lang="ts">
/**
 * 翻译加速设置 — 端点选择、连通测试、加速范围、第三方知情确认。
 *
 * 见 CONTEXT.md §3.15 / §3.16：
 * - 三态单选：不使用（默认）/ 官方域名 / 自定义域名；选官方等价于写入官方 URL，不引入 preset 字段
 * - 默认不使用：发往项目方服务器必须是显式选择
 * - 第三方 URL 首次配置需显式确认「该节点可看到全部原文，且可返回任意译文」；
 *   确认状态按 URL 记录（换域名重新确认），官方节点不弹
 * - 「测试连通」打 /healthz，区分「节点不可达」与「节点活着但 Redis 挂了」
 */
import { ref, onMounted, computed } from 'vue';
import { accelMessages } from '@/shared/i18n/settings';
import { useUiLocale } from '@/shared/i18n/vue';
import {
  OFFICIAL_ACCEL_ENDPOINT,
  accelHealth,
  normalizeAccelEndpoint,
} from '@/shared/accel';
import {
  getSettings,
  mutateConfig,
  getConfirmedAccelUrl,

} from '@/shared/storage';
import { accelAddressFor, isSecureAccelEndpoint } from '@/shared/accel/config';
import Button from '@/shared/ui/components/button/Button.vue';
import Card from '@/shared/ui/components/card/Card.vue';
import Input from '@/shared/ui/components/input/Input.vue';
import Label from '@/shared/ui/components/label/Label.vue';
import Badge from '@/shared/ui/components/badge/Badge.vue';

type AccelMode = 'off' | 'official' | 'custom';
type TestFeedback =
  | { state: 'testing' | 'missingNode' | 'redisDown' }
  | { state: 'ready'; version: string }
  | { state: 'failed'; reason: string };
type TokenFeedback = { key: 'tokenSaved' | 'tokenCleared' | 'tokenSaveFailed' } | { detail: string };

const locale = useUiLocale();
const copy = computed(() => accelMessages[locale.value]);

const mode = ref<AccelMode>('off');
const customUrl = ref('');
const privateToken = ref('');
const tokenState = ref<TokenFeedback | null>(null);
const tokenFeedback = computed(() => {
  const message = tokenState.value;
  return message ? ('key' in message ? copy.value[message.key] : message.detail) : '';
});
const scopeAll = ref(false);
/** 未经确认的第三方 URL 暂存于此：确认前不写入设置。 */
const pendingCustomUrl = ref<string | null>(null);
const testState = ref<TestFeedback | null>(null);
const testing = ref(false);
const testMsg = computed(() => {
  const message = testState.value;
  switch (message?.state) {
    case 'testing': return copy.value.testing;
    case 'missingNode': return copy.value.testMissingNode;
    case 'ready': return copy.value.testReady(message.version);
    case 'redisDown': return copy.value.testRedisDown;
    case 'failed': return copy.value.testFailure(message.reason);
    default: return '';
  }
});

/** 归一化后的自定义 URL；为空表示未填或非法。 */
const normalizedCustom = computed(() => normalizeAccelEndpoint(customUrl.value));

/** 当前待写入设置的端点（确认通过才非空）。 */
const effectiveEndpoint = computed<string | null>(() => {
  if (mode.value === 'official') return OFFICIAL_ACCEL_ENDPOINT;
  if (mode.value === 'custom') return pendingCustomUrl.value;
  return null;
});

const customInvalid = computed(
  () => mode.value === 'custom' && customUrl.value.trim() !== '' && normalizedCustom.value === null,
);

onMounted(async () => {
  const settings = await getSettings();
  scopeAll.value = settings.accelScope === 'all';
  const endpoint = normalizeAccelEndpoint(settings.accelEndpoint);
  if (endpoint === null) {
    mode.value = 'off';
  } else if (endpoint === OFFICIAL_ACCEL_ENDPOINT) {
    mode.value = 'official';
  } else {
    mode.value = 'custom';
    customUrl.value = endpoint;
    // 已确认过的 URL 才能直接生效
    if ((await getConfirmedAccelUrl()) === endpoint) {
      pendingCustomUrl.value = endpoint;
    }
  }
});

async function persist(endpoint: string | null, confirmed = false): Promise<void> {
  await mutateConfig({ kind: 'accel-endpoint', endpoint, confirmed });
  testState.value = null;
}

async function onModeChange(next: AccelMode): Promise<void> {
  mode.value = next;
  privateToken.value = '';
  tokenState.value = null;
  testState.value = null;

  if (next === 'off') {
    pendingCustomUrl.value = null;
    await persist(null);
    return;
  }
  if (next === 'official') {
    pendingCustomUrl.value = null;
    // 官方节点属项目方服务，不需要第三方知情确认
    await persist(OFFICIAL_ACCEL_ENDPOINT);
    return;
  }
  // 切到自定义：先看已填的 URL
  await attemptCustomActivation();
}

/**
 * 自定义 URL 激活。
 * 首次（未确认过该 URL）先停在 pendingCustomUrl 等用户确认；已确认过则直接生效。
 */
async function attemptCustomActivation(): Promise<void> {
  const url = normalizedCustom.value;
  if (url === null) {
    pendingCustomUrl.value = null;
    await persist(null);
    return;
  }
  if (url === OFFICIAL_ACCEL_ENDPOINT) {
    mode.value = 'official';
    pendingCustomUrl.value = null;
    await persist(OFFICIAL_ACCEL_ENDPOINT);
    return;
  }
  if ((await getConfirmedAccelUrl()) === url) {
    pendingCustomUrl.value = url;
    await persist(url);
    return;
  }
  // 未确认：要求显式知悉
  pendingCustomUrl.value = null;
  await persist(null);
}

/** 用户阅读风险说明后确认启用。 */
async function confirmThirdParty(): Promise<void> {
  if (mode.value !== 'custom') return;
  const url = normalizedCustom.value;
  if (url === null) return;
  await persist(url, true);
  pendingCustomUrl.value = url;
}

async function onCustomInputChange(): Promise<void> {
  if (mode.value !== 'custom') return;
  privateToken.value = '';
  tokenState.value = null;
  await attemptCustomActivation();
}

async function onScopeChange(): Promise<void> {
  await mutateConfig({ kind: 'accel-scope', scope: scopeAll.value ? 'all' : 'builtin' });
}

async function savePrivateToken(): Promise<void> {
  const endpoint = effectiveEndpoint.value;
  if (!endpoint || mode.value === 'off') return;
  try {
    await mutateConfig({ kind: 'accel-credential', endpoint, token: privateToken.value });
    privateToken.value = '';
    const saved = (await getSettings()).accelCredential?.endpoint === endpoint;
    tokenState.value = { key: saved ? 'tokenSaved' : 'tokenCleared' };
  } catch (error) {
    tokenState.value = error instanceof Error ? { detail: error.message } : { key: 'tokenSaveFailed' };
  }
}

async function testAccel(): Promise<void> {
  const endpoint = effectiveEndpoint.value;
  if (endpoint === null) {
    testState.value = { state: 'missingNode' };
    return;
  }
  testing.value = true;
  testState.value = { state: 'testing' };
  const result = await accelHealth(accelAddressFor(await getSettings(), endpoint));
  testing.value = false;
  if (result.reachable && result.redis === 'ok') {
    testState.value = { state: 'ready', version: result.version };
  } else if (result.reachable) {
    testState.value = { state: 'redisDown' };
  } else {
    testState.value = { state: 'failed', reason: result.reason };
  }
}
</script>

<template>
  <Card class="space-y-3 p-3">
    <div class="space-y-1">
      <Label>{{ copy.title }}</Label>
      <p class="text-xs leading-5 text-muted-foreground">
        {{ copy.description }}
      </p>
    </div>

    <fieldset class="space-y-2">
      <legend class="sr-only">
        {{ copy.node }}
      </legend>

      <label class="flex items-start gap-2">
        <input
          type="radio"
          name="accel-mode"
          value="off"
          :checked="mode === 'off'"
          @change="onModeChange('off')"
        >
        <span class="min-w-0 flex-1 text-xs leading-5">
          {{ copy.off }}<span class="text-muted-foreground">{{ copy.default }}</span>
        </span>
      </label>

      <label class="flex items-start gap-2">
        <input
          type="radio"
          name="accel-mode"
          value="official"
          data-testid="accel-official"
          :checked="mode === 'official'"
          @change="onModeChange('official')"
        >
        <span class="min-w-0 flex-1 text-xs leading-5">
          {{ copy.official }}
          <span class="block text-muted-foreground">{{ copy.officialHint }}</span>
        </span>
      </label>

      <div class="flex items-center gap-2">
        <label class="flex items-center gap-2">
          <input
            type="radio"
            name="accel-mode"
            value="custom"
            data-testid="accel-custom"
            :checked="mode === 'custom'"
            @change="onModeChange('custom')"
          >
          <span class="text-xs leading-5">{{ copy.custom }}</span>
        </label>
        <a
          href="https://aiden-fe.github.io/omni-ai-translator/relay/#quickstart"
          target="_blank"
          rel="noopener noreferrer"
          :aria-label="copy.guideLabel"
          :title="copy.guide"
          class="inline-flex size-5 shrink-0 items-center justify-center rounded-full border text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <span aria-hidden="true">?</span>
        </a>
      </div>
    </fieldset>

    <div
      v-if="mode === 'custom'"
      class="space-y-2"
    >
      <Input
        v-model="customUrl"
        data-testid="accel-custom-url"
        placeholder="https://accel.example.com"
        :aria-label="copy.addressLabel"
        @change="onCustomInputChange"
      />
      <p
        v-if="customInvalid"
        class="text-xs text-destructive"
      >
        {{ copy.invalidAddress }}
      </p>
    </div>

    <!-- 第三方节点首次配置：显式知悉后才生效（CONTEXT.md §3.15） -->
    <div
      v-if="mode === 'custom' && pendingCustomUrl === null && normalizedCustom !== null && normalizedCustom !== OFFICIAL_ACCEL_ENDPOINT"
      class="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3"
      data-testid="accel-confirm"
    >
      <p class="text-xs leading-5">
        <strong>{{ copy.trustLabel }}</strong>{{ copy.trustSees }}<strong>{{ copy.allOriginalText }}</strong>{{ copy.trustReturns }}<strong>{{ copy.arbitraryContent }}</strong>{{ copy.trustWarning }}
      </p>
      <div class="flex gap-2">
        <Button
          size="sm"
          data-testid="accel-confirm-accept"
          @click="confirmThirdParty"
        >
          {{ copy.confirm }}
        </Button>
      </div>
    </div>

    <div
      v-if="mode !== 'off' && effectiveEndpoint && isSecureAccelEndpoint(effectiveEndpoint)"
      class="space-y-2"
    >
      <Label for="accel-private-token">{{ mode === 'official' ? copy.contributorToken : copy.privateToken }}</Label>
      <Input
        id="accel-private-token"
        v-model="privateToken"
        type="password"
        autocomplete="off"
      />
      <Button
        size="sm"
        variant="outline"
        @click="savePrivateToken"
      >
        {{ copy.saveToken }}
      </Button>
      <p
        v-if="tokenFeedback"
        role="status"
        class="text-xs"
      >
        {{ tokenFeedback }}
      </p>
    </div>

    <div class="space-y-2">
      <Label>{{ copy.scope }}</Label>
      <label class="flex items-start gap-2">
        <input
          type="radio"
          name="accel-scope"
          value="builtin"
          data-testid="accel-scope-builtin"
          :checked="!scopeAll"
          @change="scopeAll = false; onScopeChange()"
        >
        <span class="min-w-0 flex-1 text-xs leading-5">
          {{ copy.builtinScope }}<span class="block text-muted-foreground">{{ copy.builtinScopeHint }}</span>
        </span>
      </label>
      <label class="flex items-start gap-2">
        <input
          type="radio"
          name="accel-scope"
          value="all"
          data-testid="accel-scope-all"
          :checked="scopeAll"
          @change="scopeAll = true; onScopeChange()"
        >
        <span class="min-w-0 flex-1 text-xs leading-5">
          {{ copy.allSources }}<span class="block text-muted-foreground">{{ copy.allSourcesHint }}</span>
        </span>
      </label>
    </div>

    <div class="flex items-center gap-2">
      <Button
        variant="outline"
        :disabled="testing"
        data-testid="accel-test"
        @click="testAccel"
      >
        {{ testing ? copy.testing : copy.test }}
      </Button>
      <Badge
        v-if="testMsg"
        class="test-msg inline"
        :variant="testState?.state === 'ready' ? 'default' : 'secondary'"
        data-testid="accel-test-msg"
      >
        {{ testMsg }}
      </Badge>
    </div>
  </Card>
</template>
