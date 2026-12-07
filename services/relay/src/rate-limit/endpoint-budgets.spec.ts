import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../config/env.js';
import { configureEndpointBudgets } from './endpoint-budgets.js';

describe('Relay HTTP admission', () => {
  it('rejects unauthenticated private requests before parsing JSON', async () => {
    const app = Fastify();
    configureEndpointBudgets(app, loadEnv({}), () => 401);
    app.post('/v1/cache/commit', async () => ({ entered: true }));
    try {
      const response = await app.inject({
        method: 'POST', url: '/v1/cache/commit', headers: { 'content-type': 'application/json' }, payload: '{',
      });
      expect(response.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('sets a smaller body budget for public reads than contributions', async () => {
    const app = Fastify();
    configureEndpointBudgets(app, loadEnv({}), () => 404);
    app.post('/v2/cache/lookup', async () => ({}));
    app.post('/v2/cache/contribute', async () => ({}));
    try {
      const payload = { fixture: 'x'.repeat(128 * 1024) };
      expect((await app.inject({ method: 'POST', url: '/v2/cache/lookup', payload })).statusCode).toBe(413);
      expect((await app.inject({ method: 'POST', url: '/v2/cache/contribute', payload })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('bounds requests in progress and releases the slot after a response', async () => {
    const app = Fastify();
    configureEndpointBudgets(app, loadEnv({ LOOKUP_MAX_INFLIGHT: '1' }), () => 404);
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => { enter = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    app.post('/v2/cache/lookup', async () => {
      enter();
      await released;
      return {};
    });
    const first = app.inject({ method: 'POST', url: '/v2/cache/lookup' });
    try {
      await entered;
      expect((await app.inject({ method: 'POST', url: '/v2/cache/lookup' })).statusCode).toBe(503);
      release();
      expect((await first).statusCode).toBe(200);
      expect((await app.inject({ method: 'POST', url: '/v2/cache/lookup' })).statusCode).toBe(200);
    } finally {
      release();
      await app.close();
    }
  });
});
