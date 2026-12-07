// CI provides an isolated Redis through the same variable as the cache contract tests.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Redis } from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { PublicationService } from './publication.service.js';
import { PublicationStore } from './publication-store.js';

const redisUrl = process.env.RELAY_CONTRACT_REDIS_URL;
const fixtures = ['Public article', 'Official help paragraph'].map((name) => {
  const text = `${name} ${randomUUID()}`;
  return { text, digest: createHash('sha256').update(JSON.stringify([text, '', 'zh'])).digest('hex') };
});

// All requests stay within this test process. Fetch resolves from the fixture immediately.
function translation(text: string, finishReason = 'stop'): Response {
  return Response.json({ choices: [{ finish_reason: finishReason, message: { content: text } }] });
}

const realRedis = describe.skipIf(!redisUrl);
realRedis('public publication with separate Relay instances', () => {
  let redis: Redis;
  let peerRedis: Redis;
  let first: PublicationService;
  let second: PublicationService;

  beforeEach(async () => {
    redis = new Redis(redisUrl!, { maxRetriesPerRequest: 1 });
    peerRedis = new Redis(redisUrl!, { maxRetriesPerRequest: 1 });
    const keys = await redis.keys('omni:accel:{official-publication-v1}:*');
    if (keys.length) await redis.del(...keys);
    vi.stubEnv('PUBLIC_CACHE_CATALOG_FILE', '');
    vi.stubEnv('PUBLIC_CACHE_CATALOG', JSON.stringify(fixtures.map(({ text }) => ({ text, targetLang: 'zh' }))));
    vi.stubEnv('PUBLIC_CACHE_TRANSLATOR_URL', 'https://translation.invalid/v1/chat/completions');
    vi.stubEnv('PUBLIC_CACHE_TRANSLATOR_MODEL', 'fixture-model');
    vi.stubEnv('PUBLIC_CACHE_TRANSLATOR_TOKEN_FILE', '');
    vi.stubEnv('PUBLIC_CACHE_TRANSLATOR_TOKEN', 'server-fixture-token');
    vi.stubEnv('PUBLIC_CACHE_LOOKUP_THRESHOLD', '3');
    vi.stubEnv('PUBLIC_CACHE_MAX_JOBS_PER_MINUTE', '1');
    first = new PublicationService(redis);
    second = new PublicationService(peerRedis);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await Promise.all([redis.quit(), peerRedis.quit()]);
  });

  const request = (digest: string) => ({ items: [{ id: 'requested', digest }] });
  const candidate = (digest: string) => ({ items: [{ id: 'candidate', digest, translatedText: 'Untrusted content' }] });
  const one = fixtures[0].digest;
  const two = fixtures[1].digest;
  const sourceA = '192.0.2.101';
  const sourceB = '192.0.2.102';
  const sourceC = '192.0.2.103';

  it('publishes only independently verified content once, then enforces one shared job budget', async () => {
    const fetch = vi.fn(async () => translation('可信结果'));
    vi.stubGlobal('fetch', fetch);
    await expect(first.contribute(candidate(one))).resolves.toEqual({ accepted: 0 });
    await expect(first.lookup(request(one), sourceA)).resolves.toEqual({ hits: [] });
    await expect(first.contribute(candidate(one))).resolves.toEqual({ accepted: 1 });
    await expect(second.lookup(request(one), '::ffff:192.0.2.101')).resolves.toEqual({ hits: [] });
    await expect(first.lookup(request(one), sourceB)).resolves.toEqual({ hits: [] });
    expect(fetch).not.toHaveBeenCalled();
    await Promise.all([first.lookup(request(one), sourceC), second.lookup(request(one), sourceC)]);
    await vi.waitFor(async () => {
      expect(await second.lookup(request(one), sourceC))
        .toEqual({ hits: [{ id: 'requested', translatedText: '可信结果' }] });
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith('https://translation.invalid/v1/chat/completions', expect.objectContaining({
      redirect: 'error', body: expect.stringContaining(fixtures[0].text),
    }));
    await second.lookup(request(two), sourceA);
    await second.contribute(candidate(two));
    await first.lookup(request(two), sourceB);
    await second.lookup(request(two), sourceC);
    await expect(second.lookup(request(two), sourceA)).resolves.toEqual({ hits: [] });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('fences the expired lease, then allows a later worker to publish and the TTL to expire', async () => {
    const store = new PublicationStore(redis);
    const peer = new PublicationStore(peerRedis);
    await store.observe(one, 'first', 2);
    await store.contribute(one);
    await peer.observe(one, 'second', 2);
    const lease = await store.claim(one, 2, 2);
    expect(lease).toEqual(expect.any(String));
    await expect(peer.claim(one, 2, 2)).resolves.toBeNull();
    // Simulate a dead worker whose lease has expired without waiting 45 seconds.
    await redis.pexpire(`omni:accel:{official-publication-v1}:lease:${one}`, 0);
    const later = await peer.claim(one, 2, 2);
    expect(later).toEqual(expect.any(String));
    await store.publish(one, lease!, 'stale', 10);
    await expect(peer.read([one])).resolves.toEqual([null]);
    await peer.publish(one, later!, 'fresh', 1);
    await expect(store.read([one])).resolves.toEqual(['fresh']);
    await expect(store.contribute(one)).resolves.toBe(false);
    await vi.waitFor(async () => {
      expect(await store.read([one])).toEqual([null]);
    }, { timeout: 2_000 });
    await store.observe(one, 'first', 2);
    await expect(store.contribute(one)).resolves.toBe(true);
    await peer.observe(one, 'second', 2);
    // The independent Redis-wide budget must also permit a new job after the entry expires.
    await expect(peer.claim(one, 2, 2)).resolves.toBeNull();
    await expect(peer.claim(one, 2, 3)).resolves.toEqual(expect.any(String));
  });

  it('accepts one authorized fallback only after the leased translation fails', async () => {
    const store = new PublicationStore(redis);
    const peer = new PublicationStore(peerRedis);
    await expect(peer.publishContribution(one, 'scope', 'premature', 4, 10)).resolves.toBe(false);
    await store.observe(one, 'first', 2);
    await store.contribute(one);
    await peer.observe(one, 'second', 2);
    const lease = await store.claim(one, 2, 4);
    expect(lease).toEqual(expect.any(String));
    await peer.markTranslationFailed(one, 'obsolete-lease');
    await expect(peer.publishContribution(one, 'scope', 'while leased', 4, 10)).resolves.toBe(false);
    await store.markTranslationFailed(one, lease!);
    await expect(peer.claim(one, 2, 4)).resolves.toBeNull();
    await store.publish(one, lease!, 'late verified response', 10);
    await expect(peer.read([one])).resolves.toEqual([null]);

    const results = await Promise.all([
      store.publishContribution(one, 'scope', 'first fallback', 4, 10),
      peer.publishContribution(one, 'scope', 'second fallback', 4, 10),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const published = results[0] ? 'first fallback' : 'second fallback';
    await expect(peer.readContributions([one, two], 'scope')).resolves.toEqual([published, null]);
    await expect(peer.readContributions([one], 'rotated')).resolves.toEqual([null]);
    await expect(peer.publishContribution(one, 'rotated', 'replacement', 4, 10)).resolves.toBe(false);
    await expect(peer.claim(one, 2, 4)).resolves.toBeNull();
  });

  it('shares verification and contribution quota and allows retry after the budget window', async () => {
    const store = new PublicationStore(redis);
    await store.observe(one, 'first', 2);
    await store.contribute(one);
    await store.observe(one, 'second', 2);
    const lease = await store.claim(one, 2, 1);
    expect(lease).toEqual(expect.any(String));
    await store.markTranslationFailed(one, lease!);
    await expect(store.publishContribution(one, 'scope', 'fallback', 1, 10)).resolves.toBe(false);
    await redis.pexpire('omni:accel:{official-publication-v1}:budget', 0);
    await expect(store.claim(one, 2, 1)).resolves.toBeNull();
    await expect(store.publishContribution(one, 'scope', 'fallback', 1, 10)).resolves.toBe(true);
    await store.observe(two, 'first', 2);
    await store.contribute(two);
    await store.observe(two, 'second', 2);
    await expect(store.claim(two, 2, 1)).resolves.toBeNull();
  });

  it('expires the failure marker and protects a later verified result', async () => {
    const store = new PublicationStore(redis);
    const peer = new PublicationStore(peerRedis);
    await store.observe(one, 'first', 2);
    await store.contribute(one);
    await peer.observe(one, 'second', 2);
    const lease = await store.claim(one, 2, 4);
    expect(lease).toEqual(expect.any(String));
    await store.markTranslationFailed(one, lease!);
    const marker = `omni:accel:{official-publication-v1}:verification-failed:${one}`;
    expect(await redis.ttl(marker)).toBeGreaterThan(0);
    await redis.pexpire(marker, 0);
    await expect(peer.publishContribution(one, 'scope', 'expired fallback', 4, 10)).resolves.toBe(false);
    const retry = await peer.claim(one, 2, 4);
    expect(retry).toEqual(expect.any(String));
    await peer.publish(one, retry!, 'verified', 10);
    await store.markTranslationFailed(one, retry!);
    await expect(store.publishContribution(one, 'scope', 'replacement', 4, 10)).resolves.toBe(false);
    await expect(store.read([one])).resolves.toEqual(['verified']);
  });

  it('leaves the cache unpublished after truncated upstream output', async () => {
    const fetch = vi.fn(async () => translation('incomplete', 'length'));
    vi.stubGlobal('fetch', fetch);
    await first.lookup(request(one), sourceA);
    await first.contribute(candidate(one));
    await first.lookup(request(one), sourceB);
    await second.lookup(request(one), sourceC);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    await expect(first.lookup(request(one), sourceA)).resolves.toEqual({ hits: [] });
  });
});
