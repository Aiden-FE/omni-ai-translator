import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { MAX_ID_LENGTH, MAX_ITEMS_PER_REQUEST, MAX_TRANSLATED_TEXT_LENGTH, type LookupResponse } from '../contracts.js';
import { loadEnv } from '../config/env.js';
import { rateLimitIdentity } from '../rate-limit/proxy-throttler.guard.js';
import { REDIS_CLIENT } from '../redis/redis.provider.js';
import type { PublicCacheItem } from '../public-contract.js';
import { readPublicationConfig } from './config.js';
import { PublicationStore } from './publication-store.js';
import { translateCatalogEntry } from './trusted-translation.js';

const DIGEST = /^[a-f0-9]{64}$/;

@Injectable()
export class PublicationService {
  private readonly logger = new Logger(PublicationService.name);
  private readonly config = readPublicationConfig();
  private readonly ttlSeconds = loadEnv().ttlSeconds;
  private readonly store: PublicationStore;
  private working = false;

  constructor(@Inject(REDIS_CLIENT) redis: Redis) {
    this.store = new PublicationStore(redis);
  }

  catalog(): { digests: string[] } {
    return { digests: [...this.config.catalog.keys()].sort() };
  }

  async lookup(body: unknown, networkAddress: string): Promise<LookupResponse> {
    const items = this.parse(body, false);
    const digests = [...new Set(items.map(({ digest }) => digest))];
    const values = await this.store.read(digests);
    const scope = this.config.contributors?.scope;
    const missing = digests.filter((_, index) => !values[index]);
    const contributed = scope ? await this.store.readContributions(missing, scope) : [];
    const byDigest = new Map(digests.map((digest, index) => [digest, values[index]]));
    missing.forEach((digest, index) => { if (contributed[index]) byDigest.set(digest, contributed[index]); });
    const hits = items.flatMap(({ id, digest }) => {
      const translatedText = byDigest.get(digest);
      return translatedText ? [{ id, translatedText }] : [];
    });
    if (this.config.translator && networkAddress) {
      const source = this.sourceIdentity(networkAddress);
      const misses = digests.filter((digest) => !byDigest.get(digest));
      const observed = await Promise.all(misses.map(async (digest) => ({
        digest,
        eligible: await this.store.observe(digest, source, this.config.lookupThreshold),
      })));
      this.schedule(observed.filter(({ eligible }) => eligible).map(({ digest }) => digest));
    }
    return { hits };
  }

  async contribute(
    body: unknown,
    authorization?: string,
    withinLoad: (limit: number) => boolean = () => false,
  ): Promise<{ accepted: number }> {
    if (!this.config.translator) return { accepted: 0 };
    const entries = this.parse(body, true);
    const { contributors, jobsPerMinute } = this.config;
    const token = authorization?.match(/^Bearer ([A-Za-z0-9._~-]{32,256})$/i)?.[1];
    if (contributors && token && withinLoad(contributors.maxInflight)) {
      const hash = createHash('sha256').update(token).digest();
      if (contributors.tokenHashes.some((expected) => timingSafeEqual(hash, expected))) {
        const published = new Set<string>();
        for (const { digest, translatedText } of entries) {
          if (!withinLoad(contributors.maxInflight)) break;
          if (translatedText && !published.has(digest) && await this.store.publishContribution(
            digest, contributors.scope, translatedText, jobsPerMinute, Math.min(this.ttlSeconds, 86_400),
          )) published.add(digest);
        }
        if (published.size > 0) return { accepted: published.size };
      }
    }
    const digests = [...new Set(entries.map(({ digest }) => digest))];
    const accepted = await Promise.all(digests.map((digest) => this.store.contribute(digest)));
    const candidates = digests.filter((_, index) => accepted[index]);
    this.schedule(candidates);
    return { accepted: candidates.length };
  }

  private parse(body: unknown, contribution: boolean): Array<PublicCacheItem & { translatedText?: string }> {
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1) return [];
    const { items } = body as { items?: unknown };
    if (!Array.isArray(items)) return [];
    return items.slice(0, MAX_ITEMS_PER_REQUEST).flatMap((value: unknown) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
      const entry = value as Record<string, unknown>;
      if (Object.keys(entry).length !== (contribution ? 3 : 2)) return [];
      if (typeof entry.id !== 'string' || !entry.id || entry.id.length > MAX_ID_LENGTH
        || typeof entry.digest !== 'string' || !DIGEST.test(entry.digest) || !this.config.catalog.has(entry.digest)) return [];
      if (contribution && (typeof entry.translatedText !== 'string' || !entry.translatedText.trim()
        || entry.translatedText.length > MAX_TRANSLATED_TEXT_LENGTH)) return [];
      return [{ id: entry.id, digest: entry.digest,
        ...(contribution && typeof entry.translatedText === 'string' ? { translatedText: entry.translatedText } : {}),
      }];
    });
  }

  private sourceIdentity(address: string): string {
    const normalized = rateLimitIdentity(address);
    return this.config.sourceSecret
      ? createHmac('sha256', this.config.sourceSecret).update(normalized).digest('hex')
      : createHash('sha256').update(normalized).digest('hex');
  }

  private schedule(digests: string[]): void {
    if (this.working || digests.length === 0) return;
    this.working = true;
    void this.publishNext(digests)
      .catch(() => this.logger.warn('Trusted cache publication deferred after a dependency failure'))
      .finally(() => { this.working = false; });
  }

  private async publishNext(digests: string[]): Promise<void> {
    const { translator, lookupThreshold, jobsPerMinute, catalog } = this.config;
    if (!translator) return;
    for (const digest of digests) {
      const entry = catalog.get(digest);
      if (!entry) continue;
      const lease = await this.store.claim(digest, lookupThreshold, jobsPerMinute);
      if (!lease) continue;
      let translatedText: string;
      try {
        translatedText = await translateCatalogEntry(translator, entry);
      } catch (error) {
        await this.store.markTranslationFailed(digest, lease);
        throw error;
      }
      await this.store.publish(digest, lease, translatedText, this.ttlSeconds);
      return;
    }
  }
}
