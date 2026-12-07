import {
  MAX_PUBLIC_CATALOG_ENTRIES,
  PUBLIC_CATALOG_PATH,
  publicCacheIdentity,
} from '@/services/relay/src/public-contract';
import { OFFICIAL_ACCEL_ENDPOINT } from './config';
import type { AccelLookupQuery } from './client';

const CATALOG_TTL_MS = 5 * 60_000;
const MAX_CATALOG_BYTES = 384_000;
let catalog: { expiresAt: number; digests: ReadonlySet<string> } | undefined;
let loading: Promise<ReadonlySet<string>> | undefined;

/** Fetch and parse the public allowlist within a fixed byte and time budget. */
async function fetchCatalog(): Promise<ReadonlySet<string>> {
  const signal = AbortSignal.timeout(1_200);
  const response = await fetch(`${OFFICIAL_ACCEL_ENDPOINT}${PUBLIC_CATALOG_PATH}`, {
    credentials: 'omit', redirect: 'error', cache: 'no-store', signal,
  });
  if (!response.ok || !response.body) throw new Error('公开缓存目录不可用');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      const { value } = part;
      bytes += value.byteLength;
      if (bytes > MAX_CATALOG_BYTES) throw new Error('公开缓存目录超出大小上限');
      text += decoder.decode(value, { stream: true });
    }
    const body: unknown = JSON.parse(text + decoder.decode());
    const digests = (body as { digests?: unknown } | null)?.digests;
    if (!Array.isArray(digests) || digests.length > MAX_PUBLIC_CATALOG_ENTRIES
      || !digests.every((digest): digest is string => typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest))) {
      throw new Error('公开缓存目录格式无效');
    }
    return new Set(digests);
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

async function getCatalog(): Promise<ReadonlySet<string>> {
  if (catalog && catalog.expiresAt > Date.now()) return catalog.digests;
  loading ??= fetchCatalog().then((digests) => {
    catalog = { expiresAt: Date.now() + CATALOG_TTL_MS, digests };
    return digests;
  }).finally(() => { loading = undefined; });
  return loading;
}

/** Eligibility stays local. The official service never receives an unlisted digest. */
export async function publicItems<T extends AccelLookupQuery, U>(
  items: T[], build: (item: T, digest: string) => U,
): Promise<U[]> {
  if (items.length === 0) return [];
  const digests = await getCatalog();
  if (digests.size === 0) return [];
  const encoder = new TextEncoder();
  const candidates = await Promise.all(items.map(async (item) => {
    const bytes = encoder.encode(publicCacheIdentity(item.text, item.sourceLang, item.targetLang));
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const digest = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return digests.has(digest) ? [build(item, digest)] : [];
  }));
  return candidates.flat();
}
