import { getSettings } from './storage';
import { resolveInitialTargetLang } from './language-catalog';

export async function getTargetLang(): Promise<string> {
  const settings = await getSettings();
  return resolveInitialTargetLang(settings.defaultTargetLang, navigator.language).code;
}
