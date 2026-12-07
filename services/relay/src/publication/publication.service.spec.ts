import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Redis } from 'ioredis';
import { createHash } from 'node:crypto';
import { PublicationService } from './publication.service.js';

const original = 'Public fixture';
const digest = createHash('sha256').update('["Public fixture","","zh"]', 'utf8').digest('hex');

function configure() {
  vi.stubEnv('PUBLIC_CACHE_CATALOG_FILE', '');
  vi.stubEnv('PUBLIC_CACHE_CATALOG', JSON.stringify([{ text: original, targetLang: 'zh' }]));
  vi.stubEnv('PUBLIC_CACHE_TRANSLATOR_URL', 'https://controlled.example/v1/chat/completions');
  vi.stubEnv('PUBLIC_CACHE_TRANSLATOR_MODEL', 'fixture-model');
}

afterEach(() => { vi.unstubAllEnvs(); });

describe('public cache intake', () => {
  it('publishes the digest catalog and rejects unknown digests and raw query fields before Redis', async () => {
    configure();
    const redis = { mget: vi.fn(), eval: vi.fn() };
    const service = new PublicationService(redis as unknown as Redis);
    expect(service.catalog()).toEqual({ digests: [digest] });
    await expect(service.lookup({ items: [
      { id: 'not-public', digest: '0'.repeat(64) },
      { id: 'raw', digest, text: 'unexpected free text' },
    ] }, '192.0.2.1')).resolves.toEqual({ hits: [] });
    await expect(service.contribute({ items: [
      { id: 'bad-candidate', digest: '0'.repeat(64), translatedText: 'candidate' },
      { id: 'raw', digest, translatedText: 'candidate', text: 'unexpected free text' },
    ] })).resolves.toEqual({ accepted: 0 });
    expect(redis.mget).not.toHaveBeenCalled();
    expect(redis.eval).not.toHaveBeenCalled();
  });

  it('keeps serving existing verified translations during upstream disablement', async () => {
    configure();
    vi.stubEnv('PUBLIC_CACHE_TRANSLATOR_URL', '');
    const redis = { mget: vi.fn().mockResolvedValue(['verified']), eval: vi.fn() };
    const service = new PublicationService(redis as unknown as Redis);
    await expect(service.lookup({ items: [{ id: 'one', digest }] }, '192.0.2.1'))
      .resolves.toEqual({ hits: [{ id: 'one', translatedText: 'verified' }] });
    await expect(service.contribute({ items: [{ id: 'one', digest, translatedText: 'candidate' }] }))
      .resolves.toEqual({ accepted: 0 });
    expect(redis.eval).not.toHaveBeenCalled();
  });
});
