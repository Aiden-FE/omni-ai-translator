import { chromium, expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import { resolve } from 'node:path';

// Use the actual browser channel and its own WXT artifact. A private temporary profile
// keeps the provider configuration and all page data local to each test run.
test('installed extension translates a local page and restores its original text', async ({}, info) => {
  const edge = info.project.name === 'edge';
  const artifact = resolve(`.output/${edge ? 'edge' : 'chrome'}-mv3`);
  const context = await chromium.launchPersistentContext('', {
    channel: edge ? 'msedge' : 'chromium', headless: true,
    args: [`--load-extension=${artifact}`, `--disable-extensions-except=${artifact}`],
  });
  let requests = 0;
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url?.startsWith('/translate?')) {
      requests++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{ translations: [{ text: '本地测试译文', to: 'zh-CN' }] }]));
    } else {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><p id="source">Local article sample</p>');
    }
  });
  try {
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected a loopback test port');
    const origin = `http://127.0.0.1:${addr.port}`;
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10_000 });
    const options = await context.newPage();
    await options.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
    await expect(options.getByRole('status', { name: /当前生效|Active provider/ })).toBeVisible();
    if (edge) expect(await options.evaluate(() => navigator.userAgent)).toContain('Edg/');
    await worker.evaluate(async (url) => {
      await chrome.storage.local.set({
        'llm_translator:providers': [{ id: 'mock', name: 'Smoke', type: 'microsoft', model: '',
          baseUrl: `${url}/translate`, apiKeyOrigin: url, apiKey: 'local-fixture' }],
        'llm_translator:settings': { activeProviderId: 'mock', defaultTargetLang: 'zh-CN', uiLanguage: 'zh-CN' },
      });
    }, origin);
    const page = await context.newPage();
    page.on('dialog', async (dialog) => { await dialog.accept(); });
    await page.goto(`${origin}/article`);
    await worker.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url: `${url}/*` });
      if (tab?.id === undefined) throw new Error('Missing local article tab');
      await chrome.tabs.sendMessage(tab.id, { type: 'fullpage-translate', mode: 'replace' });
    }, origin);
    await expect(page.locator('#source')).toHaveText('本地测试译文');
    expect(requests).toBe(1);
    await page.getByRole('button', { name: '恢复原文' }).click();
    await expect(page.locator('#source')).toHaveText('Local article sample');
  } finally {
    await context.close();
    server.close();
  }
});
