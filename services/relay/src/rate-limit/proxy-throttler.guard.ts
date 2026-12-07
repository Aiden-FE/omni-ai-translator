import { isIP } from 'node:net';
import { Injectable } from '@nestjs/common';
import { normalizeIp, ThrottlerGuard } from '@nestjs/throttler';

interface ProxyAwareRequest {
  ip?: string;
  raw?: { socket?: { remoteAddress?: string }; remoteAddress?: string };
}

/** Use the same network identity for quotas and publication demand. */
export function rateLimitIdentity(ip?: string): string {
  if (!ip || !isIP(ip.split('%', 1)[0])) return 'unknown';
  return normalizeIp(ip, 64);
}

@Injectable()
export class ProxyThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, unknown>): Promise<string> {
    const request = req as ProxyAwareRequest;
    return rateLimitIdentity(request.ip ?? request.raw?.socket?.remoteAddress ?? request.raw?.remoteAddress);
  }
}
