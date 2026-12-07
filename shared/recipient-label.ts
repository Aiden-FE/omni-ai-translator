import type { UiLocale } from './i18n/locale';

export const recipientLabels = {
  missing: ['未配置可用翻译源', 'No translation provider configured'],
  microsoftFallback: ['微软（不可用时转 Google）', 'Microsoft (Google if unavailable)'],
  googlePublic: ['Google 公共翻译', 'Google public translation'],
  microsoftPublic: ['微软公共翻译', 'Microsoft public translation'],
  invalid: ['地址无效', 'Invalid address'],
  customNode: ['，加速节点 ', ', acceleration node '],
  officialNode: ['，公开目录内的条目由官方加速节点处理', ', with public catalog entries handled by the official acceleration node'],
} as const;

/** The canonical description is also an approval token. Only localize the displayed copy. */
export function localizeRecipient(description: string, locale: UiLocale): string {
  if (locale === 'zh-CN') return description;
  for (const [canonical, english] of Object.values(recipientLabels)) {
    description = description.replace(canonical, english);
  }
  return description;
}
