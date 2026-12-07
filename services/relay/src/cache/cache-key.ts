// 缓存身份 — 规范化与哈希全部在服务端完成，插件不实现哈希算法。
//
// 见 ADR-0002：缓存条目身份 = 规范化原文 + 源语言 + 目标语言。
// 刻意不含 model / customPrompt 指纹——那属于用户个性化场景，不进共享缓存。

import { createHash } from 'node:crypto';

/** Private cache namespace. Older anonymous prefixes are unreachable. */
export const CACHE_KEY_PREFIX = 'omni:accel:private-v1:';

/** 缓存条目的身份三元组。 */
export interface CacheIdentity {
  text: string;
  targetLang: string;
  sourceLang?: string;
}

/** 语言标签忽略大小写和外围空白。缺省与空串都表示自动检测。 */
function normalizeLang(lang: string | undefined): string {
  if (lang === undefined) return '';
  return lang.normalize('NFKC').trim().toLowerCase();
}

/** 哈希完整身份，序列化数组保留字段边界与原文字符。 */
export function buildCacheKey(identity: CacheIdentity, scope?: string): string {
  const fields = [identity.text, normalizeLang(identity.sourceLang), normalizeLang(identity.targetLang)];
  const digest = createHash('sha256').update(JSON.stringify(fields), 'utf8').digest('hex');
  const namespace = scope ? `${CACHE_KEY_PREFIX}${scope}:` : CACHE_KEY_PREFIX;
  return `${namespace}${digest}`;
}
