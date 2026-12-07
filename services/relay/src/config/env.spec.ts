import { describe, expect, it } from 'vitest';
import { DEFAULT_TTL_SECONDS, EnvParseError, loadEnv } from './env.js';

describe('loadEnv', () => {
  it('defaults to no proxies and bounded local Redis', () => {
    expect(loadEnv({})).toMatchObject({
      port: 3000,
      redisUrl: 'redis://localhost:6379',
      ttlSeconds: DEFAULT_TTL_SECONDS,
      trustProxy: false,
      lookupLimit: 120,
      commitLimit: 30,
      rateLimitWindowSeconds: 60,
      redisCommandTimeoutMs: 750,
    });
  });

  it('trusts only explicitly configured IPs or CIDRs', () => {
    expect(loadEnv({ TRUSTED_PROXY_CIDRS: '192.0.2.1, 2001:db8::/64' }).trustProxy)
      .toEqual(['192.0.2.1', '2001:db8::/64']);
    for (const value of ['0.0.0.0/0', '::/0', 'proxy.example', '192.0.2.1/33', '127.0.0.1,']) {
      expect(() => loadEnv({ TRUSTED_PROXY_CIDRS: value })).toThrow(EnvParseError);
    }
  });

  it('rejects any legacy setting that would enable broad proxy trust', () => {
    for (const value of ['1', 'true', 'yes', 'on', 'maybe']) {
      expect(() => loadEnv({ TRUST_PROXY: value })).toThrow(EnvParseError);
    }
    expect(loadEnv({ TRUST_PROXY: 'false' }).trustProxy).toBe(false);
  });

  it('rejects invalid numeric budgets, ports, and non-Redis URLs', () => {
    for (const input of [{ PORT: '65536' }, { REDIS_COMMAND_TIMEOUT_MS: '0' }, { REDIS_URL: 'http://redis:6379' }]) {
      expect(() => loadEnv(input)).toThrow(EnvParseError);
    }
    expect(loadEnv({ REDIS_URL: ' rediss://redis:6379 ' }).redisUrl).toBe('rediss://redis:6379');
  });
});
