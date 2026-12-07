import { MAX_TRANSLATED_TEXT_LENGTH } from '../contracts.js';
import type { CatalogEntry, TrustedTranslatorConfig } from './config.js';

const MAX_RESPONSE_BYTES = 96 * 1024;
const TRANSLATION_TIMEOUT_MS = 8000;

async function readBoundedResponse(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Trusted translator returned no body');
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw new Error('Trusted translator exceeded response limit');
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Server-operated, non-streaming OpenAI Chat Completions endpoint. */
export async function translateCatalogEntry(
  config: TrustedTranslatorConfig,
  entry: CatalogEntry,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (config.token) headers.set('Authorization', `Bearer ${config.token}`);
  const source = entry.sourceLang ? `from ${entry.sourceLang} ` : '';
  const response = await fetcher(config.endpoint, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(TRANSLATION_TIMEOUT_MS),
    redirect: 'error',
    body: JSON.stringify({
      model: config.model,
      stream: false,
      messages: [
        { role: 'system', content: `Translate ${source}to ${entry.targetLang}. Return only the complete translation of the user's text.` },
        { role: 'user', content: entry.text },
      ],
    }),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error('Trusted translator returned an unsuccessful status');
  }
  const result = await readBoundedResponse(response) as {
    choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown } }>;
  } | null;
  const choice = result?.choices?.[0];
  const text = choice?.message?.content;
  if (choice?.finish_reason !== 'stop' || typeof text !== 'string' || !text.trim() || text.length > MAX_TRANSLATED_TEXT_LENGTH) {
    throw new Error('Trusted translator returned no usable complete translation');
  }
  return text;
}
