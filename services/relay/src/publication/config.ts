import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { MAX_LANG_LENGTH, MAX_TEXT_LENGTH } from '../contracts.js';
import { MAX_PUBLIC_CATALOG_ENTRIES, publicCacheIdentity } from '../public-contract.js';

export interface CatalogEntry {
  text: string;
  sourceLang: string;
  targetLang: string;
}

export interface TrustedTranslatorConfig {
  endpoint: string;
  model: string;
  token?: string;
}

export interface PublicationConfig {
  catalog: ReadonlyMap<string, CatalogEntry>;
  translator: TrustedTranslatorConfig | null;
  lookupThreshold: number;
  jobsPerMinute: number;
  sourceSecret?: string;
  contributors: { tokenHashes: Buffer[]; scope: string; maxInflight: number } | null;
}

const MAX_CATALOG_BYTES = 5 * 1024 * 1024;
const TOKEN_NAMES = ['PRIVATE_CACHE_TOKEN', 'PUBLIC_CACHE_TRANSLATOR_TOKEN', 'PUBLIC_CACHE_SOURCE_SECRET'] as const;
type TokenName = typeof TOKEN_NAMES[number];

export function readPublicationToken(name: TokenName, env = process.env): string | undefined {
  const file = env[`${name}_FILE`]?.trim();
  const direct = env[name]?.trim();
  if (file && direct) throw new Error(`${name} and ${name}_FILE are mutually exclusive`);
  let value: string | undefined = direct;
  if (file) {
    try {
      value = readFileSync(file, 'utf8').trim();
    } catch {
      throw new Error(`${name}_FILE cannot be read`);
    }
    if (!value) throw new Error(`${name}_FILE is empty`);
  }
  if (value && (value.length > 4096 || /\s/.test(value))) throw new Error(`${name} is invalid`);
  if (name === 'PRIVATE_CACHE_TOKEN' && value && !/^[A-Za-z0-9._~+/-]{32,256}={0,2}$/.test(value)) {
    throw new Error('PRIVATE_CACHE_TOKEN must be a 32–256 character random Bearer token');
  }
  return value || undefined;
}

function readCatalog(env: NodeJS.ProcessEnv): ReadonlyMap<string, CatalogEntry> {
  const file = env.PUBLIC_CACHE_CATALOG_FILE?.trim();
  let raw = env.PUBLIC_CACHE_CATALOG?.trim();
  if (file && raw) throw new Error('PUBLIC_CACHE_CATALOG and PUBLIC_CACHE_CATALOG_FILE are mutually exclusive');
  if (file) {
    try {
      raw = readFileSync(file, 'utf8');
    } catch {
      throw new Error('PUBLIC_CACHE_CATALOG_FILE cannot be read');
    }
  }
  if (!raw) return new Map();
  if (Buffer.byteLength(raw) > MAX_CATALOG_BYTES) throw new Error('PUBLIC_CACHE_CATALOG exceeds its byte limit');
  let entries: unknown;
  try {
    entries = JSON.parse(raw);
  } catch {
    throw new Error('PUBLIC_CACHE_CATALOG must be a JSON array');
  }
  if (!Array.isArray(entries) || entries.length > MAX_PUBLIC_CATALOG_ENTRIES) {
    throw new Error(`PUBLIC_CACHE_CATALOG must be an array with at most ${MAX_PUBLIC_CATALOG_ENTRIES} entries`);
  }
  const catalog = new Map<string, CatalogEntry>();
  entries.forEach((value: unknown, index: number) => {
    const fail = () => new Error(`PUBLIC_CACHE_CATALOG entry ${index + 1} is invalid`);
    if (!value || typeof value !== 'object') throw fail();
    const { text, sourceLang, targetLang } = value as Record<string, unknown>;
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT_LENGTH
      || typeof targetLang !== 'string' || (sourceLang !== undefined && typeof sourceLang !== 'string')) throw fail();
    const source = (sourceLang ?? '').trim().toLowerCase();
    const target = targetLang.trim().toLowerCase();
    const language = /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/;
    if (source.length > MAX_LANG_LENGTH || (source && !language.test(source))
      || target.length > MAX_LANG_LENGTH || !language.test(target)) throw fail();
    const digest = createHash('sha256').update(publicCacheIdentity(text, source, target)).digest('hex');
    catalog.set(digest, { text, sourceLang: source, targetLang: target });
  });
  return catalog;
}

function readTranslator(env: NodeJS.ProcessEnv): TrustedTranslatorConfig | null {
  const endpoint = env.PUBLIC_CACHE_TRANSLATOR_URL?.trim();
  if (!endpoint) return null;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error('PUBLIC_CACHE_TRANSLATOR_URL must be an absolute URL');
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local))
    || url.username || url.password || url.hash || url.search) {
    throw new Error('PUBLIC_CACHE_TRANSLATOR_URL must use HTTPS (HTTP allowed for loopback tests), without credentials, query or fragment');
  }
  const model = env.PUBLIC_CACHE_TRANSLATOR_MODEL?.trim();
  if (!model || model.length > 256) throw new Error('PUBLIC_CACHE_TRANSLATOR_MODEL is required when an endpoint is set');
  return { endpoint: url.href, model, token: readPublicationToken('PUBLIC_CACHE_TRANSLATOR_TOKEN', env) };
}

function integer(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim();
  const value = raw ? Number(raw) : fallback;
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be an integer from ${min} to ${max}`);
  return value;
}

function readContributors(env: NodeJS.ProcessEnv): PublicationConfig['contributors'] {
  const raw = env.PUBLIC_CACHE_CONTRIBUTOR_TOKENS?.trim();
  if (!raw) return null;
  const tokens = [...new Set(raw.split(',').map((token) => token.trim()))];
  if (tokens.length > 32 || tokens.some((token) => !/^[A-Za-z0-9._~-]{32,256}$/.test(token))) {
    throw new Error('PUBLIC_CACHE_CONTRIBUTOR_TOKENS requires up to 32 comma-separated random tokens of 32–256 characters');
  }
  const hashes = tokens.map((token) => createHash('sha256').update(token).digest('hex')).sort();
  return {
    tokenHashes: hashes.map((hash) => Buffer.from(hash, 'hex')),
    scope: createHash('sha256').update(JSON.stringify(hashes)).digest('hex'),
    maxInflight: integer(env, 'PUBLIC_CACHE_CONTRIBUTOR_MAX_INFLIGHT', 4, 1, 32),
  };
}

export function readPublicationConfig(env = process.env): PublicationConfig {
  const translator = readTranslator(env);
  const contributors = readContributors(env);
  if (contributors && !translator) throw new Error('PUBLIC_CACHE_CONTRIBUTOR_TOKENS requires PUBLIC_CACHE_TRANSLATOR_URL');
  return {
    catalog: readCatalog(env),
    translator,
    contributors,
    lookupThreshold: integer(env, 'PUBLIC_CACHE_LOOKUP_THRESHOLD', 3, 2, 20),
    jobsPerMinute: integer(env, 'PUBLIC_CACHE_MAX_JOBS_PER_MINUTE', 4, 1, 60),
    sourceSecret: readPublicationToken('PUBLIC_CACHE_SOURCE_SECRET', env),
  };
}
