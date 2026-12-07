import { describe, expect, it } from 'vitest';
import { buildCacheKey, CACHE_KEY_PREFIX } from './cache-key.js';

describe('buildCacheKey', () => {
  it.each([
    ['10³ meters', '103 meters'],
    ['one\ntwo', 'one two'],
    ['a  b', 'a b'],
  ])('preserves different source texts %j and %j', (first, second) => {
    const a = buildCacheKey({ text: first, targetLang: 'zh' });
    const b = buildCacheKey({ text: second, targetLang: 'zh' });
    expect(a).not.toBe(b);
  });

  it('separates new entries from the old lossy namespace', () => {
    expect(buildCacheKey({ text: 'hello', targetLang: 'zh' })).toMatch(/^omni:accel:private-v1:/);
  });

  it('目标语言不同 → key 不同', () => {
    const zh = buildCacheKey({ text: 'hello', targetLang: 'zh' });
    const en = buildCacheKey({ text: 'hello', targetLang: 'en' });
    expect(zh).not.toBe(en);
  });

  it('源语言不同 → key 不同', () => {
    const auto = buildCacheKey({ text: 'hello', targetLang: 'zh' });
    const en = buildCacheKey({ text: 'hello', targetLang: 'zh', sourceLang: 'en' });
    expect(auto).not.toBe(en);
  });

  it('源语言大小写/空白归一后等价', () => {
    const lower = buildCacheKey({ text: 'hello', targetLang: 'zh', sourceLang: 'en' });
    const upper = buildCacheKey({ text: 'hello', targetLang: 'zh', sourceLang: ' EN ' });
    expect(lower).toBe(upper);
  });

  it('空串源语言 ≠ undefined 之外的其他值，但都表示自动检测', () => {
    const empty = buildCacheKey({ text: 'hello', targetLang: 'zh', sourceLang: '' });
    const undef = buildCacheKey({ text: 'hello', targetLang: 'zh' });
    expect(empty).toBe(undef);
  });

  it('语言用分隔符包裹，避免拼接歧义', () => {
    // 若直接拼接，"zh"+"CN" 与 "zhC"+"N" 会撞
    const zhcn = buildCacheKey({ text: 'x', targetLang: 'zh', sourceLang: 'CN' });
    const zhc = buildCacheKey({ text: 'x', targetLang: 'zhC', sourceLang: 'N' });
    expect(zhcn).not.toBe(zhc);
  });

  it('key 带前缀且原文不出现在 key 中（不泄露原文）', () => {
    const key = buildCacheKey({ text: '机密内容', targetLang: 'zh' });
    expect(key.startsWith(CACHE_KEY_PREFIX)).toBe(true);
    expect(key).not.toContain('机密内容');
  });

  it('不同原文 → 不同 key', () => {
    const a = buildCacheKey({ text: 'hello', targetLang: 'zh' });
    const b = buildCacheKey({ text: 'world', targetLang: 'zh' });
    expect(a).not.toBe(b);
  });
});
