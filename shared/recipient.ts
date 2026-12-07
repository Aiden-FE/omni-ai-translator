import { deriveAccelSettings, isAccelEligible, OFFICIAL_ACCEL_ENDPOINT } from './accel/config';
import { DEFAULT_ACTIVE_SOURCE_ID } from './translator/builtin-sources';
import type { ProviderConfig, Settings } from './types';
import type { UiLocale } from './i18n/locale';
import { localizeRecipient, recipientLabels } from './recipient-label';

export function httpOrigin(value: string): string {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    return url.origin;
  } catch { return ''; }
}

/** Drafts bind newly entered credentials. Only the migration may infer a legacy binding. */
export function bindProviderCredential(config: ProviderConfig): ProviderConfig {
  const clean = { ...config };
  const origin = httpOrigin(config.baseUrl);
  if (!config.apiKey || !origin || config.apiKeyOrigin !== origin) {
    delete clean.apiKey;
    delete clean.apiKeyOrigin;
  }
  return clean;
}

export function describeRecipient(settings: Settings, config: ProviderConfig | null, pageTranslation = false, locale: UiLocale = 'zh-CN'): string {
  if (!config) return localizeRecipient(recipientLabels.missing[0], locale);
  let target = httpOrigin(config.baseUrl);
  if (config.id === DEFAULT_ACTIVE_SOURCE_ID) target = recipientLabels.microsoftFallback[0];
  else if (config.type !== 'llm' && !config.apiKey) target = config.type === 'google' ? recipientLabels.googlePublic[0] : recipientLabels.microsoftPublic[0];
  const { endpoint, scope } = deriveAccelSettings(settings);
  if (endpoint && isAccelEligible({ endpoint, scope, activeConfig: config, customPrompt: settings.customPrompt })) {
    if (endpoint !== OFFICIAL_ACCEL_ENDPOINT) target += `${recipientLabels.customNode[0]}${httpOrigin(endpoint)}`;
    else if (pageTranslation) target += recipientLabels.officialNode[0];
  }
  return localizeRecipient(target || recipientLabels.invalid[0], locale);
}
