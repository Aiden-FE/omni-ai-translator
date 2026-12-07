import type { LlmProtocol } from '@/shared/types';
import type { UiLocale } from './locale';

interface SourceConfigMessages {
  targetLanguage: string;
  browserLanguageHint: (language: string) => string;
  providersTitle: string;
  providersDescription: string;
  activeSource: string;
  activeSourceLabel: (name: string) => string;
  freeFallback: string;
  fallbackRecipient: string;
  providerRecipient: string;
  configureOwnSourceLink: string;
  configureOwnSourceButton: string;
  expandProvider: (name: string) => string;
  collapseProvider: (name: string) => string;
  providerName: string;
  newProviderName: string;
  providerType: string;
  llmGroup: string;
  traditionalGroup: string;
  llm: string;
  googleTranslate: string;
  microsoftTranslate: string;
  usePublicSource: string;
  enable: string;
  delete: string;
  deleteProvider: (name: string, active: boolean) => string;
  confirmPublicSource: string;
  confirmLeavingLocalSource: (name: string, recipient: string) => string;
  baseUrl: string;
  llmUrlPlaceholder: string;
  traditionalUrlPlaceholder: string;
  model: string;
  protocol: string;
  protocolNames: Record<LlmProtocol, string>;
  protocolHints: Record<LlmProtocol, string>;
  apiKey: string;
  llmKeyPlaceholder: string;
  traditionalKeyPlaceholder: string;
  azureRegion: string;
  azureRegionPlaceholder: string;
  testConnection: string;
  testing: string;
  emptyTranslation: string;
  emptyTranslationHint: string;
  connectionFailed: string;
  save: string;
  cancel: string;
  unsaved: string;
  addProvider: string;
  feedback: {
    recipientChanged: string;
    nameRequired: string;
    invalidAddress: string;
    modelRequired: string;
    saved: string;
  };
}

export const sourceConfigMessages: Record<UiLocale, SourceConfigMessages> = {
  'zh-CN': {
    targetLanguage: '默认目标语言',
    browserLanguageHint: (language) => `选择「跟随浏览器语言」时按浏览器首选语言解析（${language}）。`,
    providersTitle: '翻译源管理',
    providersDescription: '未配置时使用免 Key 兜底翻译;配置自有源后覆盖兜底。',
    activeSource: '当前生效',
    activeSourceLabel: (name) => `当前生效:${name}`,
    freeFallback: '免 Key 兜底',
    fallbackRecipient: '待翻译文本将发送到微软，不可用时转 Google。',
    providerRecipient: '翻译请求将发送到该翻译源。',
    configureOwnSourceLink: '配置自有源 →',
    configureOwnSourceButton: '+ 配置自有源',
    expandProvider: (name) => `展开 ${name}`,
    collapseProvider: (name) => `收起 ${name}`,
    providerName: '名称',
    newProviderName: '新提供方',
    providerType: '翻译源类型',
    llmGroup: 'LLM 接口配置',
    traditionalGroup: '传统翻译',
    llm: 'LLM',
    googleTranslate: 'Google 翻译',
    microsoftTranslate: '微软翻译',
    usePublicSource: '切换到公共源',
    enable: '启用',
    delete: '删除',
    deleteProvider: (name, active) => `删除翻译源「${name}」？${active ? '下次翻译会发送到微软，必要时转 Google。' : ''}`,
    confirmPublicSource: '切换到公共翻译源？下次翻译会发送到微软，必要时转 Google。',
    confirmLeavingLocalSource: (name, recipient) => `停用本地源「${name}」并切换？下次翻译的接收方为 ${recipient}。`,
    baseUrl: 'Base URL',
    llmUrlPlaceholder: '如 https://api.openai.com/v1',
    traditionalUrlPlaceholder: '默认官方端点,可改',
    model: '模型名',
    protocol: '请求协议',
    protocolNames: {
      'openai-completions': 'OpenAI Chat Completions',
      'openai-responses': 'OpenAI Responses',
      anthropic: 'Anthropic Messages',
      ollama: 'Ollama Chat',
    },
    protocolHints: {
      'openai-completions': '适用于 OpenAI Chat Completions API(如 https://api.openai.com/v1)',
      'openai-responses': '适用于 OpenAI Responses API(如 https://api.openai.com/v1)',
      anthropic: '适用于原生 Anthropic Messages API(如 https://api.anthropic.com/v1)',
      ollama: '适用于本地 Ollama Chat API(如 http://localhost:11434)',
    },
    apiKey: 'API Key',
    llmKeyPlaceholder: 'API Key(Ollama 可留空)',
    traditionalKeyPlaceholder: '留空使用免 Key 兜底;填入则走官方 API',
    azureRegion: 'Azure 区域',
    azureRegionPlaceholder: 'Azure 区域,如 eastus',
    testConnection: '测试连通',
    testing: '测试中…',
    emptyTranslation: '接口返回空译文',
    emptyTranslationHint: '接口返回空译文，请检查协议和模型。',
    connectionFailed: '无法连接，请重试。',
    save: '保存',
    cancel: '取消',
    unsaved: '尚未保存',
    addProvider: '+ 添加提供方',
    feedback: {
      recipientChanged: '接收地址已改变，请为新地址重新输入 API Key。',
      nameRequired: '请填写翻译源名称。',
      invalidAddress: '请填写不含用户名和密码的 HTTP(S) 地址。',
      modelRequired: '请填写模型名。',
      saved: '已保存。',
    },
  },
  en: {
    targetLanguage: 'Default target language',
    browserLanguageHint: (language) => `“Use browser language” uses your browser’s preferred language (${language}).`,
    providersTitle: 'Translation providers',
    providersDescription: 'The no-key fallback is used by default. Enabling your own provider replaces it.',
    activeSource: 'Active provider',
    activeSourceLabel: (name) => `Active provider: ${name}`,
    freeFallback: 'No-key fallback',
    fallbackRecipient: 'Text is sent to Microsoft. If Microsoft is unavailable, it is sent to Google.',
    providerRecipient: 'Translation requests are sent to this provider.',
    configureOwnSourceLink: 'Configure your own provider →',
    configureOwnSourceButton: '+ Configure your own provider',
    expandProvider: (name) => `Expand ${name}`,
    collapseProvider: (name) => `Collapse ${name}`,
    providerName: 'Name',
    newProviderName: 'New provider',
    providerType: 'Provider type',
    llmGroup: 'LLM APIs',
    traditionalGroup: 'Traditional translation',
    llm: 'LLM',
    googleTranslate: 'Google Translate',
    microsoftTranslate: 'Microsoft Translator',
    usePublicSource: 'Switch to public provider',
    enable: 'Enable',
    delete: 'Delete',
    deleteProvider: (name, active) => `Delete the provider “${name}”?${active ? ' The next translation will be sent to Microsoft, or to Google if Microsoft is unavailable.' : ''}`,
    confirmPublicSource: 'Switch to the public provider? The next translation will be sent to Microsoft, or to Google if Microsoft is unavailable.',
    confirmLeavingLocalSource: (name, recipient) => `Disable the local provider “${name}” and switch? The next translation will be sent to ${recipient}.`,
    baseUrl: 'Base URL',
    llmUrlPlaceholder: 'e.g. https://api.openai.com/v1',
    traditionalUrlPlaceholder: 'Official endpoint by default',
    model: 'Model name',
    protocol: 'Request protocol',
    protocolNames: {
      'openai-completions': 'OpenAI Chat Completions',
      'openai-responses': 'OpenAI Responses',
      anthropic: 'Anthropic Messages',
      ollama: 'Ollama Chat',
    },
    protocolHints: {
      'openai-completions': 'For the OpenAI Chat Completions API (e.g. https://api.openai.com/v1)',
      'openai-responses': 'For the OpenAI Responses API (e.g. https://api.openai.com/v1)',
      anthropic: 'For the native Anthropic Messages API (e.g. https://api.anthropic.com/v1)',
      ollama: 'For the local Ollama Chat API (e.g. http://localhost:11434)',
    },
    apiKey: 'API Key',
    llmKeyPlaceholder: 'API key (optional for Ollama)',
    traditionalKeyPlaceholder: 'Leave blank to use the no-key endpoint, or enter a key for the official API',
    azureRegion: 'Azure region',
    azureRegionPlaceholder: 'Azure region, e.g. eastus',
    testConnection: 'Test connection',
    testing: 'Testing…',
    emptyTranslation: 'The API returned an empty translation',
    emptyTranslationHint: 'The API returned an empty translation. Check the protocol and model.',
    connectionFailed: 'Could not connect. Please try again.',
    save: 'Save',
    cancel: 'Cancel',
    unsaved: 'Unsaved',
    addProvider: '+ Add provider',
    feedback: {
      recipientChanged: 'The endpoint changed. Enter the API key for the new address.',
      nameRequired: 'Enter a provider name.',
      invalidAddress: 'Enter an HTTP(S) address without a username or password.',
      modelRequired: 'Enter a model name.',
      saved: 'Saved.',
    },
  },
};

export type SourceFeedbackKey = keyof SourceConfigMessages['feedback'];

interface AccelMessages {
  title: string;
  description: string;
  node: string;
  off: string;
  default: string;
  official: string;
  officialHint: string;
  custom: string;
  guide: string;
  guideLabel: string;
  addressLabel: string;
  invalidAddress: string;
  trustLabel: string;
  trustSees: string;
  allOriginalText: string;
  trustReturns: string;
  arbitraryContent: string;
  trustWarning: string;
  confirm: string;
  contributorToken: string;
  privateToken: string;
  saveToken: string;
  scope: string;
  builtinScope: string;
  builtinScopeHint: string;
  allSources: string;
  allSourcesHint: string;
  test: string;
  testing: string;
  testMissingNode: string;
  testReady: (version: string) => string;
  testRedisDown: string;
  testFailure: (reason: string) => string;
  tokenSaved: string;
  tokenCleared: string;
  tokenSaveFailed: string;
}

export const accelMessages: Record<UiLocale, AccelMessages> = {
  'zh-CN': {
    title: '翻译加速',
    description: '开启后先查缓存，未命中时照常翻译。官方节点仅处理公开目录内的全文翻译条目。 自定义节点会收到原文。两种节点均无法获取翻译源的 API Key。',
    node: '加速节点',
    off: '不使用加速',
    default: '（默认）',
    official: '官方加速节点',
    officialHint: '仅为全文翻译目录内的公开内容加速，原文在本机计算摘要。',
    custom: '自定义节点地址',
    guide: '自建节点指南',
    guideLabel: '自建节点指南（在新标签页打开）',
    addressLabel: '加速节点地址',
    invalidAddress: '请使用 HTTPS 地址。本机回环节点可使用 HTTP。',
    trustLabel: '请确认你信任该节点：',
    trustSees: '它可以看到你翻译的',
    allOriginalText: '每一段原文',
    trustReturns: '， 并且可以返回',
    arbitraryContent: '任意内容',
    trustWarning: '作为译文，插件无法验证其是否被篡改。 你的 API Key 不会发往该节点。',
    confirm: '我已了解，启用',
    contributorToken: '贡献令牌（可选）',
    privateToken: '私有节点访问令牌',
    saveToken: '保存令牌（留空可清除）',
    scope: '加速范围',
    builtinScope: '仅免 Key 翻译源',
    builtinScopeHint: '默认。你的自有源原文不会外发。',
    allSources: '所有翻译源',
    allSourcesHint: '自有源的原文也会发往加速节点。',
    test: '测试连通',
    testing: '测试中…',
    testMissingNode: '请先选择或填写加速节点',
    testReady: (version) => `连接正常（服务版本 v${version}，缓存就绪）`,
    testRedisDown: '节点可访问，但缓存（Redis）未就绪，请检查服务端 Redis 配置',
    testFailure: (reason) => `无法连接：${reason}`,
    tokenSaved: '节点令牌已保存',
    tokenCleared: '节点令牌已清除',
    tokenSaveFailed: '保存节点令牌失败',
  },
  en: {
    title: 'Translation acceleration',
    description: 'When enabled, the extension checks the cache first and translates as usual on a miss. The official node only handles public catalog entries from full-page translations. Custom nodes receive the original text. Neither type receives your translation provider’s API key.',
    node: 'Acceleration node',
    off: 'Disable acceleration',
    default: ' (default)',
    official: 'Official acceleration node',
    officialHint: 'Accelerates only public content in the full-page translation catalog. The extension hashes the original text on your device.',
    custom: 'Custom node address',
    guide: 'Self-hosting guide',
    guideLabel: 'Self-hosting guide (opens in a new tab)',
    addressLabel: 'Acceleration node address',
    invalidAddress: 'Use an HTTPS address. HTTP is allowed for local loopback addresses.',
    trustLabel: 'Confirm that you trust this node. ',
    trustSees: 'It can see ',
    allOriginalText: 'every passage you translate',
    trustReturns: ' and return ',
    arbitraryContent: 'arbitrary content',
    trustWarning: ' as the translation. The extension cannot verify whether the translation has been tampered with. Your API key is never sent to this node.',
    confirm: 'I understand. Enable this node',
    contributorToken: 'Contributor token (optional)',
    privateToken: 'Private node access token',
    saveToken: 'Save token (leave blank to clear)',
    scope: 'Acceleration scope',
    builtinScope: 'No-key providers only',
    builtinScopeHint: 'Default. Original text from your own providers stays off the acceleration node.',
    allSources: 'All translation providers',
    allSourcesHint: 'Original text from your own providers is also sent to the acceleration node.',
    test: 'Test connection',
    testing: 'Testing…',
    testMissingNode: 'Select or enter an acceleration node first',
    testReady: (version) => `Connected (server v${version}, cache ready)`,
    testRedisDown: 'The node is reachable, but the cache (Redis) is unavailable. Check the server’s Redis configuration.',
    testFailure: (reason) => `Could not connect: ${reason}`,
    tokenSaved: 'Node token saved',
    tokenCleared: 'Node token cleared',
    tokenSaveFailed: 'Could not save the node token',
  },
};
