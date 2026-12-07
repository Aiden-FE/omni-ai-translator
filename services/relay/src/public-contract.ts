export const MAX_PUBLIC_CATALOG_ENTRIES = 5000;
export const PUBLIC_CATALOG_PATH = '/v2/cache/catalog';
export const PUBLIC_LOOKUP_PATH = '/v2/cache/lookup';
export const PUBLIC_CONTRIBUTE_PATH = '/v2/cache/contribute';

export interface PublicCacheItem {
  id: string;
  digest: string;
}

export interface PublicContribution extends PublicCacheItem {
  translatedText: string;
}

/** Serialize the exact text and normalized language labels identically on both runtimes. */
export function publicCacheIdentity(text: string, sourceLang: string | undefined, targetLang: string): string {
  return JSON.stringify([text, sourceLang?.trim().toLowerCase() ?? '', targetLang.trim().toLowerCase()]);
}
