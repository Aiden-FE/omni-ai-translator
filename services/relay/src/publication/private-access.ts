import { createHash, timingSafeEqual } from 'node:crypto';

function hash(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

export function privateCacheAccess(
  authorization: unknown,
  token: string | undefined,
): { status: 200; scope: string } | { status: 401 | 404; scope?: never } {
  if (!token) return { status: 404 };
  const match = typeof authorization === 'string' ? authorization.match(/^Bearer ([^\s]+)$/i) : null;
  if (!match || !timingSafeEqual(hash(match[1]), hash(token))) return { status: 401 };
  const scope = hash(`private-cache\0${token}`).toString('hex');
  return { status: 200, scope };
}
