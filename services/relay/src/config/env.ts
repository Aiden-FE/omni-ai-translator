import { isIP } from 'node:net';

export const DEFAULT_TTL_SECONDS = 30 * 24 * 60 * 60;
const MAX_REQUEST_BYTES = 1_500_000;

export interface RelayEnv {
  port: number;
  redisUrl: string;
  redisConnectTimeoutMs: number;
  redisCommandTimeoutMs: number;
  ttlSeconds: number;
  trustProxy: false | string[];
  lookupLimit: number;
  commitLimit: number;
  rateLimitWindowSeconds: number;
  maxRequestBytes: number;
  requestTimeoutMs: number;
  maxInflight: number;
  lookupMaxInflight: number;
  commitMaxInflight: number;
}

export class EnvParseError extends Error {}

function readInt(env: NodeJS.ProcessEnv, key: string, fallback: number, max: number): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new EnvParseError(`${key} must be an integer between 1 and ${max}`);
  }
  return parsed;
}

function readTrustedProxies(env: NodeJS.ProcessEnv): RelayEnv['trustProxy'] {
  const legacy = env.TRUST_PROXY?.trim().toLowerCase();
  if (legacy && !['0', 'false', 'no', 'off'].includes(legacy)) {
    throw new EnvParseError('TRUST_PROXY is no longer supported for proxy trust. Set TRUSTED_PROXY_CIDRS to explicit IP addresses or CIDRs.');
  }
  const raw = env.TRUSTED_PROXY_CIDRS?.trim();
  if (!raw) return false;
  const entries = raw.split(',').map((item) => item.trim());
  if (entries.length > 64) throw new EnvParseError('TRUSTED_PROXY_CIDRS allows at most 64 entries');
  for (const entry of entries) {
    const [address, length, ...rest] = entry.split('/');
    const family = isIP(address);
    if (!family || address.includes('%') || rest.length > 0 || (length !== undefined && (
      !/^\d{1,3}$/.test(length) || Number(length) < 1 || Number(length) > (family === 4 ? 32 : 128)
    ))) {
      throw new EnvParseError('TRUSTED_PROXY_CIDRS must contain explicit IP addresses or CIDRs with a nonzero prefix');
    }
  }
  return entries;
}

function readRedisUrl(env: NodeJS.ProcessEnv): string {
  const value = env.REDIS_URL?.trim() || 'redis://localhost:6379';
  try {
    const url = new URL(value);
    if (!['redis:', 'rediss:'].includes(url.protocol) || !url.hostname || url.search || url.hash) {
      throw new Error();
    }
    if (env.REDIS_PASSWORD_FILE && url.password) {
      throw new EnvParseError('Set either a password in REDIS_URL or REDIS_PASSWORD_FILE');
    }
    return value;
  } catch (error) {
    if (error instanceof EnvParseError) throw error;
    throw new EnvParseError('REDIS_URL must be a redis:// or rediss:// URL without a query or fragment');
  }
}

export function loadEnv(env: NodeJS.ProcessEnv = process.env): RelayEnv {
  return {
    port: readInt(env, 'PORT', 3000, 65_535),
    redisUrl: readRedisUrl(env),
    redisConnectTimeoutMs: readInt(env, 'REDIS_CONNECT_TIMEOUT_MS', 3_000, 30_000),
    redisCommandTimeoutMs: readInt(env, 'REDIS_COMMAND_TIMEOUT_MS', 750, 10_000),
    ttlSeconds: readInt(env, 'CACHE_TTL_SECONDS', DEFAULT_TTL_SECONDS, 31_536_000),
    trustProxy: readTrustedProxies(env),
    lookupLimit: readInt(env, 'RATE_LIMIT_LOOKUP', 120, 10_000),
    commitLimit: readInt(env, 'RATE_LIMIT_COMMIT', 30, 10_000),
    rateLimitWindowSeconds: readInt(env, 'RATE_LIMIT_WINDOW_SECONDS', 60, 3_600),
    maxRequestBytes: readInt(env, 'MAX_REQUEST_BYTES', MAX_REQUEST_BYTES, MAX_REQUEST_BYTES),
    requestTimeoutMs: readInt(env, 'REQUEST_TIMEOUT_MS', 10_000, 60_000),
    maxInflight: readInt(env, 'MAX_INFLIGHT', 64, 1024),
    lookupMaxInflight: readInt(env, 'LOOKUP_MAX_INFLIGHT', 32, 1024),
    commitMaxInflight: readInt(env, 'COMMIT_MAX_INFLIGHT', 8, 1024),
  };
}
