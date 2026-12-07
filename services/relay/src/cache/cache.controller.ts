import { Body, Controller, Headers, Header, HttpCode, Post, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { CommitResponse, LookupResponse } from '../contracts.js';
import { readPublicationToken } from '../publication/config.js';
import { privateCacheAccess } from '../publication/private-access.js';
import { CacheService } from './cache.service.js';

/** The v1 envelope is retained for authenticated private deployments only. */
@Controller()
export class CacheController {
  private readonly token = readPublicationToken('PRIVATE_CACHE_TOKEN');

  constructor(private readonly cache: CacheService) {}

  @Post('/v1/cache/lookup')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @SkipThrottle({ commit: true })
  async lookup(@Body() body: unknown, @Headers('authorization') authorization?: string): Promise<LookupResponse> {
    return this.cache.lookup(readItems(body), this.scope(authorization));
  }

  @Post('/v1/cache/commit')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @SkipThrottle({ lookup: true })
  async commit(@Body() body: unknown, @Headers('authorization') authorization?: string): Promise<CommitResponse> {
    return { accepted: await this.cache.commit(readItems(body), this.scope(authorization)) };
  }

  private scope(authorization: string | undefined): string {
    const access = privateCacheAccess(authorization, this.token);
    if (access.status === 200) return access.scope;
    if (access.status === 404) throw new NotFoundException();
    throw new UnauthorizedException();
  }
}

function readItems(body: unknown): unknown {
  if (typeof body !== 'object' || body === null) return [];
  return (body as Record<string, unknown>).items;
}
