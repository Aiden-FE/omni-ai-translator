import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderConfig } from '../types';
import { applyConfigMutation, getProviders, getSettings, getConfirmedAccelUrl } from '../storage';
import { bindProviderCredential, describeRecipient } from '../recipient';

const provider = (id: string): ProviderConfig => ({ id, name: id, type: 'llm', baseUrl: 'https://a.example/api', model: 'm', responseStyle: 'openai-completions' });
function installStorage(saved: ProviderConfig[] = []) {
  const stored: Record<string, unknown> = { 'llm_translator:providers': saved };
  const set = vi.fn(async (update: object) => { Object.assign(stored, structuredClone(update)); });
  vi.stubGlobal('browser', {
    i18n: { getUILanguage: () => 'zh-CN' },
    storage: { local: { set, get: async (key: string) => ({ [key]: structuredClone(stored[key]) }) } },
  });
  return set;
}

afterEach(() => vi.unstubAllGlobals());

describe('后台配置写入', () => {
  it('交错的字段更新和不同源新增都保留', async () => {
    installStorage();
    await Promise.all([
      applyConfigMutation({ kind: 'language', code: 'ja' }),
      applyConfigMutation({ kind: 'save-provider', provider: provider('a'), expected: null }),
      applyConfigMutation({ kind: 'accel-scope', scope: 'all' }),
      applyConfigMutation({ kind: 'save-provider', provider: provider('b'), expected: null }),
    ]);
    expect(await getSettings()).toMatchObject({ defaultTargetLang: 'ja', accelScope: 'all' });
    expect((await getProviders()).map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('过期的同源草稿被拒绝，后续写入继续，已删除的源不会复活', async () => {
    installStorage([provider('a')]);
    const [before] = await getProviders();
    const first = { ...before, name: 'first' };
    await applyConfigMutation({ kind: 'save-provider', provider: first, expected: before });
    await expect(applyConfigMutation({ kind: 'save-provider', provider: { ...before, model: 'second' }, expected: before })).rejects.toThrow('其他窗口');
    await applyConfigMutation({ kind: 'delete-provider', id: 'a', expected: first, expectedActiveId: 'builtin:microsoft' });
    await expect(applyConfigMutation({ kind: 'save-provider', provider: before, expected: first })).rejects.toThrow('其他窗口');
    expect(await getProviders()).toEqual([]);
  });

  it('删除生效源与切换接收方原子保存', async () => {
    const set = installStorage([provider('a')]);
    await applyConfigMutation({ kind: 'activate', id: 'a' });
    await expect(applyConfigMutation({ kind: 'delete-provider', id: 'a', expected: provider('a'), expectedActiveId: 'builtin:microsoft' })).rejects.toThrow();
    await applyConfigMutation({ kind: 'delete-provider', id: 'a', expected: provider('a'), expectedActiveId: 'a' });
    expect(set.mock.lastCall?.[0]).toMatchObject({ 'llm_translator:providers': [], 'llm_translator:settings': { activeProviderId: 'builtin:microsoft' } });
  });

  it('第三方确认与启用使用同一笔写入', async () => {
    const set = installStorage();
    const change = { kind: 'accel-endpoint' as const, endpoint: 'https://relay.example' };
    await expect(applyConfigMutation(change)).rejects.toThrow('确认');
    await applyConfigMutation({ ...change, confirmed: true });
    expect(set).toHaveBeenCalledTimes(1);
    expect(await getConfirmedAccelUrl()).toBe(change.endpoint);
    expect((await getSettings()).accelEndpoint).toBe(change.endpoint);
  });

  it('旧凭据按原有 origin 迁移，同域更换路径可用，跨域更换协议与端口不能沿用', async () => {
    installStorage([{ ...provider('a'), apiKey: 'dummy-test-key' }]);
    const [saved] = await getProviders();
    expect(saved.apiKeyOrigin).toBe('https://a.example');
    expect(bindProviderCredential({ ...saved, baseUrl: 'https://a.example/v2' }).apiKey).toBe(saved.apiKey);
    for (const baseUrl of ['https://b.example', 'http://a.example', 'https://a.example:8443']) {
      expect(bindProviderCredential({ ...saved, baseUrl }).apiKey).toBeUndefined();
      await expect(applyConfigMutation({ kind: 'save-provider', provider: { ...saved, baseUrl }, expected: saved })).rejects.toThrow('API Key');
    }
  });

  it('公开接收方只包含实际外发 origin，匹配加速范围，不含凭据或 URL 查询', () => {
    const config = { ...provider('a'), baseUrl: 'https://a.example/v1?token=private' };
    const settings = { activeProviderId: 'a', defaultTargetLang: 'de', accelEndpoint: 'https://cache.example/v2' };
    expect(describeRecipient(settings, config)).toBe('https://a.example');
    expect(describeRecipient({ ...settings, accelScope: 'all' }, config)).toBe('https://a.example，加速节点 https://cache.example');
  });
});
