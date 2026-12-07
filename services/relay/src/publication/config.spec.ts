import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readPublicationConfig } from './config.js';

const text = '10³ units';
const catalog = JSON.stringify([{ text, sourceLang: ' EN ', targetLang: 'zh-CN' }]);

describe('public catalog configuration', () => {
  it('admits exact public text and normalized language labels', () => {
    const config = readPublicationConfig({ PUBLIC_CACHE_CATALOG: catalog });
    const digest = createHash('sha256').update('["10³ units","en","zh-cn"]').digest('hex');
    expect([...config.catalog]).toEqual([[digest, { text, sourceLang: 'en', targetLang: 'zh-cn' }]]);
  });

  it('starts with no public content or translator by default', () => {
    expect(readPublicationConfig({})).toMatchObject({ catalog: new Map(), translator: null });
  });

  it('rejects invalid publication config before accepting traffic', () => {
    expect(() => readPublicationConfig({ PUBLIC_CACHE_CATALOG: '[{"text":"x"}]' })).toThrow('PUBLIC_CACHE_CATALOG');
    expect(() => readPublicationConfig({
      PUBLIC_CACHE_TRANSLATOR_URL: 'http://unsafe.example/translate', PUBLIC_CACHE_TRANSLATOR_MODEL: 'test',
    })).toThrow('PUBLIC_CACHE_TRANSLATOR_URL');
  });
});
