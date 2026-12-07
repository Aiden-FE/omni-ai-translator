import {
  MAX_TRANSLATED_TEXT_LENGTH,
  type HealthResponse,
} from '@/services/relay/src/contracts';
import { PUBLIC_CONTRIBUTE_PATH, PUBLIC_LOOKUP_PATH } from '@/services/relay/src/public-contract';
import { OFFICIAL_ACCEL_ENDPOINT, type AccelAddress, isSecureAccelEndpoint } from './config';
import { publicItems } from './public-catalog';

const DEFAULT_TIMEOUT_MS = 3000;
const MAX_RESPONSE_BYTES = 2_500_000;

export interface AccelHit {
  id: string;
  translatedText: string;
}

export interface AccelLookupQuery {
  id: string;
  text: string;
  sourceLang?: string;
  targetLang: string;
}

export interface AccelCommitItem extends AccelLookupQuery {
  translatedText: string;
}

export interface AccelOutcome {
  ok: boolean;
  retryAfterMs?: number;
}

export interface AccelLookupOutcome extends AccelOutcome {
  hits: AccelHit[];
}

export function newAccelId(): string {
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function fetchNode(address: AccelAddress, path: string, timeoutMs: number, items?: unknown[]): Promise<Response> {
  const url = typeof address === 'string' ? address : address.url;
  if (!isSecureAccelEndpoint(url)) throw new Error('加速节点需要 HTTPS 或本机回环地址');
  const headers: Record<string, string> = {};
  if (typeof address !== 'string' && address.token && (url !== OFFICIAL_ACCEL_ENDPOINT || path === PUBLIC_CONTRIBUTE_PATH)) {
    headers.authorization = `Bearer ${address.token}`;
  }
  if (items) headers['content-type'] = 'application/json';
  return fetch(`${url}${path}`, {
    method: items ? 'POST' : 'GET', headers,
    body: items ? JSON.stringify({ items }) : undefined,
    credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
  });
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error('加速节点返回空响应');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      const { value } = part;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new Error('加速节点响应超出限制');
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

function parseRetryAfter(resp: Response): number | undefined {
  const raw = resp.headers.get('retry-after');
  if (raw === null || raw.trim() === '') return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(120_000, Math.round(seconds * 1000));
  const at = Date.parse(raw);
  if (Number.isFinite(at)) return Math.min(120_000, Math.max(0, at - Date.now()));
  return undefined;
}

function responseOutcome(response: Response): AccelOutcome {
  void response.body?.cancel().catch(() => undefined);
  return { ok: response.ok, retryAfterMs: parseRetryAfter(response) };
}

function isOfficial(address: AccelAddress): boolean {
  return (typeof address === 'string' ? address : address.url) === OFFICIAL_ACCEL_ENDPOINT;
}

export async function requestLookup(
  address: AccelAddress,
  items: AccelLookupQuery[],
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<AccelLookupOutcome> {
  try {
    const official = isOfficial(address);
    const queries = official ? await publicItems(items, (item, digest) => ({ id: item.id, digest })) : items;
    if (official && queries.length === 0) return { ok: true, hits: [] };
    const response = await fetchNode(address, official ? PUBLIC_LOOKUP_PATH : '/v1/cache/lookup', timeoutMs, queries);
    if (!response.ok) return { ...responseOutcome(response), hits: [] };
    const body = await readJson(response);
    const hits = (body as { hits?: unknown } | null)?.hits;
    if (!Array.isArray(hits)) return { ok: true, hits: [] };
    return {
      ok: true,
      hits: hits.filter((hit): hit is AccelHit => typeof hit === 'object' && hit !== null
        && typeof hit.id === 'string' && typeof hit.translatedText === 'string'
        && hit.translatedText.length <= MAX_TRANSLATED_TEXT_LENGTH && hit.translatedText.trim().length > 0),
    };
  } catch {
    return { ok: false, hits: [] };
  }
}

export async function accelLookup(address: AccelAddress, items: AccelLookupQuery[], timeoutMs?: number): Promise<AccelHit[]> {
  return (await requestLookup(address, items, timeoutMs)).hits;
}

export async function requestCommit(
  address: AccelAddress,
  items: AccelCommitItem[],
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<AccelOutcome> {
  try {
    const official = isOfficial(address);
    const submissions = official
      ? await publicItems(items, (item, digest) => ({ id: item.id, digest, translatedText: item.translatedText }))
      : items;
    if (official && submissions.length === 0) return { ok: true };
    const path = official ? PUBLIC_CONTRIBUTE_PATH : '/v1/cache/commit';
    const itemBudget = official ? 480_000 : 1_400_000;
    const encoder = new TextEncoder();
    let chunk: Array<(typeof submissions)[number]> = [];
    let chunkBytes = 12;
    for (const item of submissions) {
      const bytes = encoder.encode(JSON.stringify(item)).byteLength + 1;
      if (bytes + 12 > itemBudget) continue;
      if (chunk.length > 0 && chunkBytes + bytes > itemBudget) {
        const outcome = responseOutcome(await fetchNode(address, path, timeoutMs, chunk));
        if (!outcome.ok) return outcome;
        chunk = [];
        chunkBytes = 12;
      }
      chunk.push(item);
      chunkBytes += bytes;
    }
    return chunk.length ? responseOutcome(await fetchNode(address, path, timeoutMs, chunk)) : { ok: true };
  } catch {
    return { ok: false };
  }
}

export function accelCommit(address: AccelAddress, items: AccelCommitItem[]): void {
  void requestCommit(address, items);
}

export type AccelHealthStatus =
  | { reachable: true; redis: 'ok' | 'down'; version: string }
  | { reachable: false; reason: string };

export async function accelHealth(
  address: AccelAddress,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<AccelHealthStatus> {
  try {
    const response = await fetchNode(address, '/healthz', timeoutMs);
    const body = await readJson(response).catch(() => null) as Partial<HealthResponse> | null;
    if (body?.redis === 'ok' || body?.redis === 'down') {
      return { reachable: true, redis: body.redis, version: typeof body.version === 'string' ? body.version : 'unknown' };
    }
    return { reachable: false, reason: `HTTP ${response.status}` };
  } catch (err) {
    return { reachable: false, reason: err instanceof Error ? err.message : String(err) };
  }
}
