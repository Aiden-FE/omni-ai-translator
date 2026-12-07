// getTargetLang 单元测试 — 目标语言解析：用户配置优先（trim 非空），否则回退 navigator.language 映射
// 该函数自 entrypoints/content.ts 机械提取至 shared/target-lang.ts，本测试锁定其行为契约（划词与全文翻译共用）
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getTargetLang } from '../target-lang';

/** Mock browser.storage.local（settings 键），沿用 storage.test.ts 的 stub 模式 */
function mockSettings(defaultTargetLang: string | undefined): void {
  const settings =
    defaultTargetLang === undefined
      ? undefined
      : { activeProviderId: null, defaultTargetLang };
  const store: Record<string, unknown> = {};
  if (settings !== undefined) {
    store['llm_translator:settings'] = settings;
  }
  vi.stubGlobal('browser', {
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: store[key] })),
      },
    },
  });
}

/** Stub navigator.language（函数内运行时读取） */
function mockNavigatorLanguage(language: string): void {
  vi.stubGlobal('navigator', { language });
}

describe('getTargetLang — 目标语言解析', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['  ja  ', 'en-US', 'ja'],
    ['', 'zh-CN', 'zh-CN'],
    [undefined, 'zh-TW', 'zh-TW'],
    ['', 'pt-BR', 'pt'],
    ['', 'it-IT', 'it'],
    ['unknown', 'en-US', 'en'],
    ['', 'unknown', 'en'],
  ])('settings=%s browser=%s resolves %s for page translation', async (configured, browserLang, expected) => {
    mockSettings(configured);
    mockNavigatorLanguage(browserLang!);
    await expect(getTargetLang()).resolves.toBe(expected);
  });
});
