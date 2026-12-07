import { describe, expect, it } from 'vitest';
import { createFullpageSessions } from './background-sessions';
import type { TranslationTargetSnapshot } from '../translator';

const details = { batchStream: true, targetLang: 'pt', recipient: 'local test recipient' };
function target(model: string): TranslationTargetSnapshot {
  return {
    settings: { activeProviderId: 'local', defaultTargetLang: 'pt' },
    config: { id: 'local', name: 'Local', type: 'llm', baseUrl: 'http://localhost', model },
  };
}

describe('full-page background sessions', () => {
  it('pins the whole configuration and survives a worker restart with session storage', async () => {
    const data: Record<string, unknown> = {};
    const storage = {
      get: async (key: string) => ({ [key]: JSON.parse(JSON.stringify(data[key] ?? null, (_, value) =>
        value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value)) }),
      set: async (items: Record<string, unknown>) => { Object.assign(data, structuredClone(items)); },
      remove: async (key: string) => { delete data[key]; },
    };
    const original = target('first');
    const first = await createFullpageSessions(storage).open(8, original, details);
    original.config!.model = 'second';
    const restored = createFullpageSessions(storage);
    expect((await restored.require(8, first.sessionId)).target.config!.model).toBe('first');
    await expect(restored.require(9, first.sessionId)).rejects.toThrow('会话已失效');
    const second = await restored.open(8, original, details);
    expect(second.cacheScope).not.toBe(first.cacheScope);
    await expect(restored.require(8, first.sessionId)).rejects.toThrow('会话已失效');
    expect(await restored.open(8, original, details)).toMatchObject({ cacheScope: second.cacheScope });
    await restored.forget(8);
    expect(Object.keys(data)).toEqual([]);
  });
});
