import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';

const ENTRY_WINDOW_SECONDS = 3600;
const LEASE_SECONDS = 45;
const FAILURE_WINDOW_SECONDS = 120;
const ROOT = 'omni:accel:{official-publication-v1}';
const BUDGET_KEY = `${ROOT}:budget`;

const RESERVE_BUDGET = `
  local function reserveBudget(key, limit)
    local used = tonumber(redis.call('GET', key) or '0')
    if used >= limit then return false end
    if redis.call('INCR', key) == 1 then redis.call('EXPIRE', key, 60) end
    return true
  end
`;

// Bound the set at the threshold. The expiry is anchored to the first observation.
const OBSERVE = `
  if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
  if redis.call('SCARD', KEYS[2]) >= tonumber(ARGV[2]) then return 1 end
  local added = redis.call('SADD', KEYS[2], ARGV[1])
  local count = redis.call('SCARD', KEYS[2])
  if added == 1 and count == 1 then redis.call('EXPIRE', KEYS[2], ARGV[3]) end
  if count >= tonumber(ARGV[2]) then return 1 end
  return 0
`;

const CONTRIBUTE = `
  if redis.call('EXISTS', KEYS[1]) == 1 or redis.call('EXISTS', KEYS[2]) == 0 then return 0 end
  if redis.call('SET', KEYS[3], '1', 'EX', ARGV[1], 'NX') then return 1 end
  return 0
`;

const CLAIM = `${RESERVE_BUDGET}
  if redis.call('EXISTS', KEYS[1], KEYS[4], KEYS[6]) > 0 then return 0 end
  if redis.call('EXISTS', KEYS[2]) == 0 or redis.call('SCARD', KEYS[3]) < tonumber(ARGV[1]) then return 0 end
  if not reserveBudget(KEYS[5], tonumber(ARGV[2])) then return 0 end
  redis.call('SET', KEYS[4], ARGV[3], 'EX', ARGV[4])
  return 1
`;

// Only the current lease holder can publish. A stale result must never overwrite a later result.
const PUBLISH = `
  if redis.call('GET', KEYS[2]) ~= ARGV[1] then return 0 end
  redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3], 'NX')
  redis.call('DEL', KEYS[2], KEYS[3], KEYS[4])
  return 1
`;

const MARK_TRANSLATION_FAILED = `
  if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
  redis.call('SET', KEYS[2], '1', 'EX', ARGV[2])
  redis.call('DEL', KEYS[1])
  return 1
`;

const PUBLISH_CONTRIBUTION = `${RESERVE_BUDGET}
  if redis.call('EXISTS', KEYS[1], KEYS[2], KEYS[3]) > 0 then return 0 end
  if redis.call('EXISTS', KEYS[5]) == 0 then return 0 end
  if not reserveBudget(KEYS[4], tonumber(ARGV[2])) then return 0 end
  if not redis.call('SET', KEYS[3], ARGV[1], 'EX', ARGV[3], 'NX') then return 0 end
  redis.call('DEL', KEYS[5], KEYS[6], KEYS[7])
  return 1
`;

function keys(digest: string) {
  return {
    published: `${ROOT}:published:${digest}`,
    candidate: `${ROOT}:candidate:${digest}`,
    observations: `${ROOT}:observations:${digest}`,
    lease: `${ROOT}:lease:${digest}`,
    failure: `${ROOT}:verification-failed:${digest}`,
  };
}

function contributionKey(digest: string, scope: string): string {
  return `${ROOT}:contributed:${scope}:${digest}`;
}

export class PublicationStore {
  constructor(private readonly redis: Pick<Redis, 'mget' | 'eval'>) {}

  async read(digests: string[]): Promise<Array<string | null>> {
    return digests.length ? this.redis.mget(...digests.map((digest) => keys(digest).published)) : [];
  }

  async readContributions(digests: string[], scope: string): Promise<Array<string | null>> {
    return digests.length ? this.redis.mget(...digests.map((digest) => contributionKey(digest, scope))) : [];
  }

  async publishContribution(
    digest: string,
    scope: string,
    text: string,
    jobsPerMinute: number,
    ttlSeconds: number,
  ): Promise<boolean> {
    const { published, lease, failure, observations, candidate } = keys(digest);
    return await this.redis.eval(
      PUBLISH_CONTRIBUTION, 7, published, lease, contributionKey(digest, scope), BUDGET_KEY,
      failure, observations, candidate, text, jobsPerMinute, ttlSeconds,
    ) === 1;
  }

  async observe(digest: string, source: string, threshold: number): Promise<boolean> {
    const { published, observations } = keys(digest);
    return await this.redis.eval(OBSERVE, 2, published, observations, source, threshold, ENTRY_WINDOW_SECONDS) === 1;
  }

  async contribute(digest: string): Promise<boolean> {
    const { published, observations, candidate } = keys(digest);
    return await this.redis.eval(CONTRIBUTE, 3, published, observations, candidate, ENTRY_WINDOW_SECONDS) === 1;
  }

  async claim(digest: string, threshold: number, jobsPerMinute: number): Promise<string | null> {
    const { published, candidate, observations, lease, failure } = keys(digest);
    const token = randomUUID();
    const claimed = await this.redis.eval(
      CLAIM, 6, published, candidate, observations, lease, BUDGET_KEY, failure,
      threshold, jobsPerMinute, token, LEASE_SECONDS,
    );
    return claimed === 1 ? token : null;
  }

  async markTranslationFailed(digest: string, token: string): Promise<void> {
    const { lease, failure } = keys(digest);
    await this.redis.eval(MARK_TRANSLATION_FAILED, 2, lease, failure, token, FAILURE_WINDOW_SECONDS);
  }

  async publish(digest: string, token: string, translatedText: string, ttlSeconds: number): Promise<void> {
    const { published, lease, observations, candidate } = keys(digest);
    await this.redis.eval(PUBLISH, 4, published, lease, observations, candidate, token, translatedText, ttlSeconds);
  }
}
