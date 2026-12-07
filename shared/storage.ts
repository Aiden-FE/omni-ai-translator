// 存储模块 — 统一封装 browser.storage.local 访问
// Key 严禁外泄，仅存本地。详见 knowledges/context/development/coding-standard.md

import type { ProviderCategory, ProviderConfig, Settings } from './types';
import { bindProviderCredential, describeRecipient, httpOrigin } from './recipient';
import { DEFAULT_ACTIVE_SOURCE_ID, getBuiltinSourceById } from './translator/builtin-sources';
import { OFFICIAL_ACCEL_ENDPOINT, isSecureAccelEndpoint, normalizeAccelEndpoint } from './accel/config';
export { bindProviderCredential, describeRecipient } from './recipient';
import { normalizeLlmProtocol } from './translator/llm-protocol';
import { isUiLanguagePreference, resolveUiLocale, type UiLanguagePreference } from './i18n/locale';
import { configMessages } from './i18n/config';

const PROVIDERS_KEY = 'llm_translator:providers';
export const SETTINGS_KEY = 'llm_translator:settings';
// 第三方加速节点的知情确认记录（存 URL 本身；URL 变更即视为未确认）。
// 刻意不放进 Settings：这是 UI 确认态而非翻译配置。
const ACCEL_CONFIRMED_KEY = 'llm_translator:accel_confirmed_url';

const DEFAULT_SETTINGS: Settings = {
  activeProviderId: null,
  // 空字符串表示使用浏览器首选语言（navigator.language）
  defaultTargetLang: '',
};

async function get<T>(key: string, fallback: T): Promise<T> {
  const result = await browser.storage.local.get(key);
  return (result[key] as T) ?? fallback;
}

/**
 * 存量配置 on-read 迁移：将旧 type 子分组(openai-compatible/ollama)收敛为新 type='llm' + responseStyle。
 * - 旧 type='ollama' → type='llm' + responseStyle='ollama'
 * - 旧 type='openai-compatible' → type='llm' + responseStyle 取原值(anthropic 保留,缺省 OpenAI Chat Completions)
 * - type='llm' → 不变(已是新形态)
 * 迁移在读出时即时完成，不回写存储，用户无感知。
 * 注意:旧 type 值('openai-compatible'/'ollama')不在当前 ProviderType 联合中,
 * 但可能存在于存量 browser.storage.local 数据,因此按 string 比较。
 */
interface StoredProvider {
  id: string;
  name: string;
  type: string;
  baseUrl: string;
  model: string;
  category?: unknown;
  apiKey?: unknown;
  apiKeyOrigin?: unknown;
  region?: unknown;
  responseStyle?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isStoredProvider(value: unknown): value is StoredProvider {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.name === 'string'
    && typeof value.type === 'string'
    && typeof value.baseUrl === 'string'
    && typeof value.model === 'string';
}

function optionalProviderFields(p: StoredProvider): {
  category?: ProviderCategory;
  apiKey?: string;
  apiKeyOrigin?: string;
  region?: string;
} {
  return {
    ...(
      p.category === 'llm' || p.category === 'traditional'
        ? { category: p.category }
        : {}
    ),
    ...(typeof p.apiKey === 'string' ? { apiKey: p.apiKey, apiKeyOrigin: p.apiKeyOrigin === undefined ? httpOrigin(p.baseUrl) : String(p.apiKeyOrigin) } : {}),
    ...(typeof p.region === 'string' ? { region: p.region } : {}),
  };
}

function migrateProvider(value: unknown): ProviderConfig | null {
  if (!isStoredProvider(value)) return null;

  const fields = optionalProviderFields(value);
  const base = {
    id: value.id,
    name: value.name,
    baseUrl: value.baseUrl,
    model: value.model,
    ...fields,
  };
  if (value.type === 'ollama') {
    return { ...base, type: 'llm', responseStyle: 'ollama' };
  }
  if (value.type === 'openai-compatible' || value.type === 'llm') {
    return {
      ...base,
      type: 'llm',
      responseStyle: normalizeLlmProtocol(value.responseStyle),
    };
  }
  if (value.type === 'google' || value.type === 'microsoft') {
    return { ...base, type: value.type };
  }
  return null;
}

export async function getProviders(): Promise<ProviderConfig[]> {
  const value = await get<unknown>(PROVIDERS_KEY, null);
  return Array.isArray(value)
    ? value.map(migrateProvider).filter((provider): provider is ProviderConfig => provider !== null).map(bindProviderCredential)
    : [];
}

export async function getSettings(): Promise<Settings> {
  return get<Settings>(SETTINGS_KEY, DEFAULT_SETTINGS);
}

/**
 * 读取已确认的第三方加速节点 URL。
 * 与当前配置的 URL 相等才视为已确认——换域名需重新确认。
 */
export async function getConfirmedAccelUrl(): Promise<string | null> {
  return get<string | null>(ACCEL_CONFIRMED_KEY, null);
}


export type ConfigMutation =
  | { kind: 'language'; code: string }
  | { kind: 'ui-language'; value: UiLanguagePreference }
  | { kind: 'accel-endpoint'; endpoint: string | null; confirmed?: boolean }
  | { kind: 'accel-credential'; endpoint: string; token: string }
  | { kind: 'accel-scope'; scope: 'all' | 'builtin' }
  | { kind: 'activate'; id: string; expectedActiveId?: string }
  | { kind: 'save-provider'; provider: ProviderConfig; expected: ProviderConfig | null }
  | { kind: 'delete-provider'; id: string; expected: ProviderConfig; expectedActiveId: string };

function sameProvider(left: ProviderConfig | null, right: ProviderConfig | null): boolean {
  if (!left || !right) return left === right;
  return (Object.keys({ ...left, ...right }) as (keyof ProviderConfig)[])
    .every((key) => left[key] === right[key]);
}

/** Runs in the background process. Every command reads the latest state while holding the queue. */
async function commitMutation(change: ConfigMutation): Promise<void> {
  const settings = await getSettings();
  const activeId = settings.activeProviderId ?? DEFAULT_ACTIVE_SOURCE_ID;
  const update: Record<string, unknown> = {};
  const messages = configMessages[resolveUiLocale(settings.uiLanguage)];
  switch (change.kind) {
    case 'language':
      update[SETTINGS_KEY] = { ...settings, defaultTargetLang: change.code };
      break;
    case 'ui-language':
      if (!isUiLanguagePreference(change.value)) throw new Error(messages.invalidLanguage);
      update[SETTINGS_KEY] = { ...settings, uiLanguage: change.value };
      break;
    case 'accel-scope':
      update[SETTINGS_KEY] = { ...settings, accelScope: change.scope };
      break;
    case 'accel-endpoint':
      if (change.endpoint && change.endpoint !== OFFICIAL_ACCEL_ENDPOINT) {
        if (change.confirmed) update[ACCEL_CONFIRMED_KEY] = change.endpoint;
        else if (await getConfirmedAccelUrl() !== change.endpoint) throw new Error(messages.confirmNode);
      }
      update[SETTINGS_KEY] = {
        ...settings, accelEndpoint: change.endpoint,
        accelCredential: settings.accelCredential?.endpoint === change.endpoint ? settings.accelCredential : undefined,
      };
      break;
    case 'accel-credential': {
      const endpoint = normalizeAccelEndpoint(change.endpoint);
      if (!endpoint || endpoint !== settings.accelEndpoint || !isSecureAccelEndpoint(endpoint)) {
        throw new Error(messages.secureNode);
      }
      const token = change.token.trim();
      if (token && !/^[A-Za-z0-9._~+/-]{32,256}={0,2}$/.test(token)) {
        throw new Error(messages.invalidToken);
      }
      update[SETTINGS_KEY] = { ...settings, accelCredential: token ? { endpoint, token } : undefined };
      break;
    }
    case 'activate': {
      if (change.expectedActiveId && change.expectedActiveId !== activeId) throw new Error(messages.conflict);
      if (!getBuiltinSourceById(change.id) && !(await getProviders()).some((p) => p.id === change.id)) throw new Error(messages.conflict);
      update[SETTINGS_KEY] = { ...settings, activeProviderId: change.id };
      break;
    }
    case 'save-provider':
    case 'delete-provider': {
      const sources = await getProviders();
      const id = change.kind === 'save-provider' ? change.provider.id : change.id;
      if (!id || id.startsWith('builtin:')) throw new Error(messages.invalidProvider);
      const current = sources.find((p) => p.id === id) ?? null;
      if (!sameProvider(current, change.expected)) throw new Error(messages.conflict);
      if (change.kind === 'save-provider') {
        const saved = bindProviderCredential(change.provider);
        if (!saved.name.trim() || !httpOrigin(saved.baseUrl) || (saved.type === 'llm' && !saved.model.trim())) throw new Error(messages.invalidProviderFields);
        if (change.provider.apiKey && !saved.apiKey) throw new Error(messages.reenterKey);
        update[PROVIDERS_KEY] = current ? sources.map((p) => p.id === id ? saved : p) : [...sources, saved];
      } else {
        if (change.expectedActiveId !== activeId) throw new Error(messages.conflict);
        update[PROVIDERS_KEY] = sources.filter((p) => p.id !== id);
        if (id === activeId) update[SETTINGS_KEY] = { ...settings, activeProviderId: DEFAULT_ACTIVE_SOURCE_ID };
      }
      break;
    }
    default: throw new Error(messages.unknownOperation);
  }
  await browser.storage.local.set(update);
}

let writeQueue = Promise.resolve();
export function applyConfigMutation(change: ConfigMutation): Promise<void> {
  const result = writeQueue.then(() => commitMutation(change));
  writeQueue = result.catch(() => undefined);
  return result;
}

export async function mutateConfig(change: ConfigMutation): Promise<void> {
  // Firefox uses structured clone. Vue reactive objects must not cross the RPC boundary.
  const payload: ConfigMutation = JSON.parse(JSON.stringify(change));
  const result = await browser.runtime.sendMessage({ type: 'mutate-config', payload });
  if (!result?.ok) {
    const settings = await getSettings().catch(() => DEFAULT_SETTINGS);
    throw new Error(result?.error || configMessages[resolveUiLocale(settings.uiLanguage)].saveFailed);
  }
}

export async function getRecipientDescription(): Promise<string> {
  const [settings, providers] = await Promise.all([getSettings(), getProviders()]);
  const id = settings.activeProviderId ?? DEFAULT_ACTIVE_SOURCE_ID;
  return describeRecipient(settings, providers.find((p) => p.id === id) ?? getBuiltinSourceById(id) ?? null);
}
