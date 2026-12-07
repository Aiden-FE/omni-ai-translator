import type { UiLocale } from './locale';

const zh = {
  settingsTitle: 'Omni AI Translator 设置',
  interfaceLanguage: '界面语言',
  browserLanguage: '跟随浏览器语言',
  saveFailed: '保存失败，请重试。',
  invalidLanguage: '无效的界面语言。',
  conflict: '配置已在其他窗口更改。请重新打开设置，核对后再保存。',
  confirmNode: '请先确认此加速节点。',
  secureNode: '请先启用对应的官方节点，或使用 HTTPS 或回环地址的私有节点。',
  invalidToken: '节点访问令牌格式无效。',
  invalidProvider: '无效的自有翻译源。',
  invalidProviderFields: '请检查名称、地址和模型名。',
  reenterKey: '请为新地址重新输入 API Key。',
  unknownOperation: '未知设置操作。',
};

export const configMessages: Record<UiLocale, typeof zh> = {
  'zh-CN': zh,
  en: {
    settingsTitle: 'Omni AI Translator Settings',
    interfaceLanguage: 'Interface language',
    browserLanguage: 'Use browser language',
    saveFailed: 'Could not save settings. Please try again.',
    invalidLanguage: 'Invalid interface language.',
    conflict: 'Settings changed in another window. Reopen settings and review them before saving.',
    confirmNode: 'Confirm this acceleration node first.',
    secureNode: 'Enable the matching official node or use a private node on HTTPS or a loopback address.',
    invalidToken: 'Invalid node access token format.',
    invalidProvider: 'Invalid custom translation provider.',
    invalidProviderFields: 'Check the name, URL, and model name.',
    reenterKey: 'Enter the API key again for the new URL.',
    unknownOperation: 'Unknown settings operation.',
  },
};
