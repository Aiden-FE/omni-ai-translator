import { test, expect, openPopup } from './fixtures';

test.use({ uiLanguageFixture: 'auto' });

test('interface language follows the browser and synchronizes manual choices', async ({ context, extensionId }) => {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  const browserLanguage = await options.evaluate(() => chrome.i18n.getUILanguage());
  const defaultLocale = /^zh(?:[-_]|$)/i.test(browserLanguage) ? 'zh-CN' : 'en';
  const picker = options.getByRole('combobox', { name: /^(界面语言|Interface language)$/ });
  const popup = await openPopup(context, extensionId);

  await expect(picker).toHaveValue('auto');
  await expect(popup.locator('html')).toHaveAttribute('lang', defaultLocale);
  await expect(options.locator('html')).toHaveAttribute('lang', defaultLocale);

  await picker.selectOption('en');
  await expect(options.getByRole('heading', { name: 'Omni AI Translator Settings' })).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
  await popup.getByRole('button', { name: 'Settings', exact: true }).click();
  await popup.getByRole('combobox', { name: 'Interface language' }).selectOption('zh-CN');
  await expect(options.getByRole('heading', { name: 'Omni AI Translator 设置' })).toBeVisible();
  await expect(popup.getByRole('combobox', { name: '界面语言' })).toHaveValue('zh-CN');

  await options.reload();
  await expect(options).toHaveTitle('Omni AI Translator 设置');
  await expect(picker).toHaveValue('zh-CN');
  await picker.selectOption('auto');
  await expect(popup.locator('html')).toHaveAttribute('lang', defaultLocale);
  await expect(options.locator('html')).toHaveAttribute('lang', defaultLocale);
});
