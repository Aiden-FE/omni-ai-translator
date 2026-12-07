import { Body, Controller, Get, Header, HttpCode, Post, Req } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { FastifyRequest } from 'fastify';
import type { CommitResponse, LookupResponse } from '../contracts.js';
import { PUBLIC_CATALOG_PATH, PUBLIC_CONTRIBUTE_PATH, PUBLIC_LOOKUP_PATH } from '../public-contract.js';
import { withinContributionLoad } from '../rate-limit/endpoint-budgets.js';
import { PublicationService } from './publication.service.js';

@Controller()
export class PublicationController {
  constructor(private readonly publication: PublicationService) {}

  @Get(PUBLIC_CATALOG_PATH)
  @Header('Cache-Control', 'public, max-age=300')
  @SkipThrottle({ commit: true })
  catalog(): { digests: string[] } {
    return this.publication.catalog();
  }

  @Post(PUBLIC_LOOKUP_PATH)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @SkipThrottle({ commit: true })
  lookup(@Body() body: unknown, @Req() request: FastifyRequest): Promise<LookupResponse> {
    return this.publication.lookup(body, request.ip);
  }

  @Post(PUBLIC_CONTRIBUTE_PATH)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @SkipThrottle({ lookup: true })
  contribute(@Body() body: unknown, @Req() request: FastifyRequest): Promise<CommitResponse> {
    return this.publication.contribute(body, request.headers.authorization, (limit) => withinContributionLoad(request, limit));
  }
}
