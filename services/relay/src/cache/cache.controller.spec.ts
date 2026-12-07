import { afterEach, describe, expect, it, vi } from 'vitest';
import { CacheController } from './cache.controller.js';
import type { CacheService } from './cache.service.js';

const body = { items: [{ id: 'example', text: 'sample', targetLang: 'zh', translatedText: '示例' }] };

function setup() {
  const cache = { lookup: vi.fn(async () => ({ hits: [] })), commit: vi.fn(async () => 1) };
  return { cache, controller: new CacheController(cache as unknown as CacheService) };
}

afterEach(() => { vi.unstubAllEnvs(); });

it('disables both v1 routes by default', async () => {
  vi.stubEnv('PRIVATE_CACHE_TOKEN', '');
  vi.stubEnv('PRIVATE_CACHE_TOKEN_FILE', '');
  const { cache, controller } = setup();
  await expect(controller.lookup(body)).rejects.toMatchObject({ status: 404 });
  await expect(controller.commit(body)).rejects.toMatchObject({ status: 404 });
  expect(cache.lookup).not.toHaveBeenCalled();
  expect(cache.commit).not.toHaveBeenCalled();
});

describe('private v1 cache', () => {
  it('requires a matching token and provides a stable scope for reading and writing', async () => {
    vi.stubEnv('PRIVATE_CACHE_TOKEN', 'fixture-private-cache-credential-1234567890');
    vi.stubEnv('PRIVATE_CACHE_TOKEN_FILE', '');
    const { cache, controller } = setup();
    await expect(controller.lookup(body, 'Bearer other-token')).rejects.toMatchObject({ status: 401 });
    await expect(controller.commit(body)).rejects.toMatchObject({ status: 401 });
    await expect(controller.commit(body, 'Bearer fixture-private-cache-credential-1234567890')).resolves.toEqual({ accepted: 1 });
    await expect(controller.lookup(body, 'Bearer fixture-private-cache-credential-1234567890')).resolves.toEqual({ hits: [] });
    expect(cache.lookup).toHaveBeenCalledTimes(1);
    expect(cache.commit).toHaveBeenCalledTimes(1);
    expect(cache.lookup).toHaveBeenCalledWith(body.items, expect.stringMatching(/^[a-f0-9]{64}$/));
    expect(cache.lookup.mock.calls[0]).toEqual(cache.commit.mock.calls[0]);
  });
});
