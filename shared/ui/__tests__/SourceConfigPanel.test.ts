// @vitest-environment jsdom
// SourceConfigPanel 设置读写单元测试（#81）：
// 默认目标语言复用共享目录 + LanguageSelect，选择即持久化；
// 翻译源切换复用 get-active-sources / set-active-source 生效源通道。
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SourceConfigPanel from '@/shared/ui/SourceConfigPanel.vue';
import type { UiLanguagePreference } from '@/shared/i18n/locale';
import type { ConfigMutation } from '@/shared/storage';
import type { Message, ProviderConfig } from '@/shared/types';

const getSettings = vi.fn();
const setSettings = vi.fn();
const getProviders = vi.fn();
const mutateConfig = vi.fn();

// AccelSettings 也从 storage 读确认态；此处补齐 mock 以免未定义导出。
vi.mock('@/shared/storage', () => ({
  getSettings: (...args: unknown[]) => getSettings(...args),
  setSettings: (...args: unknown[]) => setSettings(...args),
  getProviders: (...args: unknown[]) => getProviders(...args),
  mutateConfig: (...args: unknown[]) => mutateConfig(...args),
  getConfirmedAccelUrl: async (): Promise<string | null> => null,
  setConfirmedAccelUrl: async (): Promise<void> => undefined,
}));

interface ProviderLike {
  id: string;
  name: string;
}

interface HarnessState {
  activeSourceId: string;
  defaultTargetLang: string;
  providers: ProviderLike[];
  uiLanguage: UiLanguagePreference;
}

function setupHarness(options: Partial<HarnessState> = {}) {
  const state: HarnessState = {
    activeSourceId: options.activeSourceId ?? 'builtin:microsoft',
    defaultTargetLang: options.defaultTargetLang ?? '',
    providers: options.providers ?? [],
    uiLanguage: options.uiLanguage ?? 'zh-CN',
  };
  const sentMessages: Message[] = [];

  getSettings.mockImplementation(async () => ({
    activeProviderId: state.activeSourceId.startsWith('builtin:') ? null : state.activeSourceId,
    defaultTargetLang: state.defaultTargetLang,
    uiLanguage: state.uiLanguage,
  }));
  setSettings.mockImplementation(async (settings: { defaultTargetLang?: string }) => {
    state.defaultTargetLang = settings.defaultTargetLang ?? '';
  });
  getProviders.mockImplementation(async () => state.providers.map((p) => ({ ...p, type: 'llm' })));
  mutateConfig.mockImplementation(async (change: ConfigMutation) => {
    if (change.kind === 'language') return setSettings({ defaultTargetLang: change.code });
    if (change.kind === 'activate') state.activeSourceId = change.id;
  });

  const sendMessage = vi.fn(async (message: Message) => {
    sentMessages.push(message);
    if (message.type === 'get-active-sources') {
      return {
        sources: [
          { id: 'builtin:microsoft', name: '微软翻译', type: 'microsoft' },
          { id: 'builtin:google', name: 'Google 翻译', type: 'google' },
          ...state.providers.map((p) => ({ id: p.id, name: p.name, type: 'llm' })),
        ],
        activeSourceId: state.activeSourceId,
      };
    }
    if (message.type === 'set-active-source') {
      state.activeSourceId = message.payload.id;
      return { ok: true };
    }
    throw new Error(`Unexpected message: ${(message as Message).type}`);
  });

  vi.stubGlobal('browser', { runtime: { sendMessage } });
  return { state, sentMessages };
}

async function mountPanel(variant: 'popup' | 'options' = 'options'): Promise<VueWrapper> {
  const wrapper = mount(SourceConfigPanel, {
    props: { variant },
    attachTo: document.body,
  });
  await flushPromises();
  return wrapper;
}

function languageTrigger(wrapper: VueWrapper) {
  const trigger = wrapper
    .findAll('button[role="combobox"]')
    .find((b) => b.attributes('aria-label') === '默认目标语言');
  if (!trigger) throw new Error('默认目标语言 LanguageSelect 未渲染');
  return trigger;
}

async function openLanguageDropdown(wrapper: VueWrapper) {
  await languageTrigger(wrapper).trigger('click');
}

const wrappers: VueWrapper[] = [];

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount();
  vi.unstubAllGlobals();
});

describe('界面语言', () => {
  it('renders provider controls, hints, and validation in English', async () => {
    setupHarness({ uiLanguage: 'en' });
    const wrapper = await mountPanel();
    wrappers.push(wrapper);
    expect(wrapper.get('button[aria-label="Default target language"]').exists()).toBe(true);
    const add = wrapper.findAll('button').find((button) => button.text() === '+ Add provider');
    expect(add).toBeDefined();
    await add!.trigger('click');
    const card = wrapper.get('.provider-card');
    expect(card.get('input[placeholder="Name"]').element).toHaveProperty('value', 'New provider');
    expect(card.get('[aria-label="Request protocol"]').text()).toContain('For the OpenAI Chat Completions API');
    await card.get('input[placeholder="Name"]').setValue('');
    const testButton = card.findAll('button').find((button) => button.text() === 'Test connection');
    expect(testButton).toBeDefined();
    await testButton!.trigger('click');
    expect(card.get('.test-msg').text()).toBe('❌ Enter a provider name.');
  });
});

describe('SourceConfigPanel — 默认目标语言(#81)', () => {
  it('复用 LanguageSelect 展示当前默认目标语言', async () => {
    setupHarness({ defaultTargetLang: 'ja' });
    const wrapper = await mountPanel('popup');
    wrappers.push(wrapper);
    const trigger = languageTrigger(wrapper);
    expect(trigger.text()).toContain('日语');
    expect(trigger.text()).toContain('ja');
  });

  it('未配置默认目标语言时展示「跟随浏览器语言」', async () => {
    setupHarness({ defaultTargetLang: '' });
    const wrapper = await mountPanel('popup');
    wrappers.push(wrapper);
    expect(languageTrigger(wrapper).text()).toContain('跟随浏览器语言');
  });

  it('历史语言展示名 English 回显为英语', async () => {
    setupHarness({ defaultTargetLang: 'English' });
    const wrapper = await mountPanel('popup');
    wrappers.push(wrapper);
    expect(languageTrigger(wrapper).text()).toContain('英语');
  });

  it('选择语言即持久化（合并现有设置写入）', async () => {
    setupHarness({ defaultTargetLang: '' });
    const wrapper = await mountPanel('popup');
    wrappers.push(wrapper);

    await openLanguageDropdown(wrapper);
    await wrapper.find('[role="option"][data-code="ja"]').trigger('click');
    await flushPromises();

    expect(setSettings).toHaveBeenCalledTimes(1);
    expect(setSettings).toHaveBeenCalledWith(expect.objectContaining({ defaultTargetLang: 'ja' }));
    expect(languageTrigger(wrapper).text()).toContain('日语');
  });

  it('选择「跟随浏览器语言」持久化为空字符串', async () => {
    setupHarness({ defaultTargetLang: 'ja' });
    const wrapper = await mountPanel('popup');
    wrappers.push(wrapper);

    await openLanguageDropdown(wrapper);
    await wrapper.find('[role="option"][data-browser-default="true"]').trigger('click');
    await flushPromises();

    expect(setSettings).toHaveBeenCalledWith(expect.objectContaining({ defaultTargetLang: '' }));
    expect(languageTrigger(wrapper).text()).toContain('跟随浏览器语言');
  });
});

describe('SourceConfigPanel — 翻译源切换(#81)', () => {
  it('展示当前生效源（get-active-sources 通道）', async () => {
    setupHarness({
      activeSourceId: 'builtin:microsoft',
      providers: [{ id: 'p1', name: '我的 LLM' }],
    });
    const wrapper = await mountPanel('popup');
    wrappers.push(wrapper);
    expect(wrapper.text()).toContain('免 Key 兜底');
  });

  it('启用提供方经 set-active-source 持久化并刷新生效源', async () => {
    setupHarness({
      activeSourceId: 'builtin:microsoft',
      providers: [{ id: 'p1', name: '我的 LLM' }],
    });
    const wrapper = await mountPanel('popup');
    wrappers.push(wrapper);

    await wrapper.findAll('button').find((b) => b.text() === '启用')!.trigger('click');
    await flushPromises();

    // 翻译源切换复用生效源通道并持久化
    expect(mutateConfig).toHaveBeenCalledWith({ kind: 'activate', id: 'p1', expectedActiveId: 'builtin:microsoft' });

    // 面板重新加载后，生效源状态卡片应展示新启用的提供方
    const statusCard = wrapper.find('[role="status"]');
    expect(statusCard.attributes('aria-label')).toContain('我的 LLM');
    expect(statusCard.text()).toContain('我的 LLM');
  });
});


describe('翻译源草稿与接收方变更', () => {
  const config: ProviderConfig = {
    id: 'mine', name: 'My source', type: 'llm', model: 'm', baseUrl: 'https://api.openai.com/v1',
    responseStyle: 'openai-completions', apiKey: 'dummy-key', apiKeyOrigin: 'https://api.openai.com',
  };
  async function existing(active = false) {
    setupHarness({ providers: [config], activeSourceId: active ? config.id : undefined });
    getProviders.mockResolvedValue([{ ...config }]);
    const wrapper = await mountPanel('options');
    wrappers.push(wrapper);
    return wrapper;
  }
  it('切换跨域协议清除旧凭据，草稿测试和取消均不保存配置', async () => {
    const wrapper = await existing(true);
    const card = wrapper.get('.provider-card');
    await card.get('input[value="anthropic"]').setValue(true);
    expect((card.get('input[type="password"]').element as HTMLInputElement).value).toBe('');
    const send = vi.mocked(browser.runtime.sendMessage);
    send.mockResolvedValueOnce({ translatedText: 'ok' });
    await card.findAll('button').find((b) => b.text() === '测试连通')!.trigger('click');
    expect(send).toHaveBeenLastCalledWith({ type: 'test-provider', payload: expect.objectContaining({ baseUrl: 'https://api.anthropic.com/v1' }) });
    expect(JSON.stringify(send.mock.lastCall)).not.toContain('dummy-key');
    expect(mutateConfig).not.toHaveBeenCalled();
    await card.findAll('button').find((b) => b.text() === '取消')!.trigger('click');
    expect((card.get('input[type="password"]').element as HTMLInputElement).value).toBe('dummy-key');
  });
  it('拒绝空测试结果，更改字段后延迟回复不会复活旧测试结果', async () => {
    const wrapper = await existing();
    const card = wrapper.get('.provider-card');
    const testButton = card.findAll('button').find((b) => b.text() === '测试连通')!;
    const send = vi.mocked(browser.runtime.sendMessage);
    send.mockResolvedValueOnce({ translatedText: '  ' });
    await testButton.trigger('click');
    await flushPromises();
    expect(card.text()).toContain('空译文');
    let finish!: (value: unknown) => void;
    send.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await testButton.trigger('click');
    await card.get('input[placeholder="模型名"]').setValue('changed');
    finish({ translatedText: 'obsolete' });
    await flushPromises();
    expect(card.find('.test-msg').exists()).toBe(false);
    expect(mutateConfig).not.toHaveBeenCalled();
    await card.findAll('button').find((b) => b.text() === '保存')!.trigger('click');
    expect(mutateConfig).toHaveBeenCalledWith(expect.objectContaining({ kind: 'save-provider', expected: config, provider: { ...config, model: 'changed' } }));
  });
  it('取消删除或停用当前源，不改变配置', async () => {
    const wrapper = await existing(true);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    try {
      const buttons = wrapper.get('.provider-card').findAll('button');
      for (const label of ['切换到公共源', '删除']) await buttons.find((b) => b.text() === label)!.trigger('click');
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(confirm.mock.calls.every(([msg]) => msg.includes('微软') && msg.includes('Google'))).toBe(true);
      expect(mutateConfig).not.toHaveBeenCalled();
    } finally { confirm.mockRestore(); }
  });
});
