import type { FullpageSession } from '../types';
import type { TranslationTargetSnapshot } from '../translator';

interface SessionRecord {
  handle: FullpageSession;
  target: TranslationTargetSnapshot;
}
interface SessionStorage {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

/** browser.storage may reorder the keys of plain objects when serializing them. */
function configIdentity({ config, settings }: TranslationTargetSnapshot): string {
  const entries = (value: object) => Object.entries(value)
    .filter(([, field]) => field !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return JSON.stringify([config && entries(config), entries(settings)]);
}

/** One worker-private snapshot per tab. Session storage survives MV3 worker restarts. */
export function createFullpageSessions(storage?: SessionStorage) {
  const memory = new Map<number, SessionRecord>();
  const key = (tabId: number) => `fullpage-session:${tabId}`;
  const read = async (tabId: number): Promise<SessionRecord | undefined> => {
    if (storage) return (await storage.get(key(tabId)))[key(tabId)] as SessionRecord | undefined;
    return memory.get(tabId);
  };
  return {
    async open(tabId: number, target: TranslationTargetSnapshot, details: Pick<FullpageSession, 'batchStream' | 'targetLang' | 'recipient'>): Promise<FullpageSession> {
      const last = await read(tabId);
      const sameConfig = last && configIdentity(last.target) === configIdentity(target);
      const handle = {
        ...details,
        sessionId: crypto.randomUUID(),
        cacheScope: sameConfig ? last.handle.cacheScope : crypto.randomUUID(),
      };
      const record = { handle, target };
      if (storage) await storage.set({ [key(tabId)]: record });
      else memory.set(tabId, record);
      return handle;
    },
    async require(tabId: number | undefined, token: string | undefined): Promise<SessionRecord> {
      const record = tabId === undefined ? undefined : await read(tabId);
      if (!record || record.handle.sessionId !== token) {
        throw new Error('全文翻译会话已失效，请恢复原文后重新翻译');
      }
      return record;
    },
    async forget(tabId: number): Promise<void> {
      memory.delete(tabId);
      if (storage) await storage.remove(key(tabId));
    },
  };
}
