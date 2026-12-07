import type { FastifyInstance, FastifyRequest } from 'fastify';
import { PUBLIC_CONTRIBUTE_PATH } from '../public-contract.js';
import type { RelayEnv } from '../config/env.js';

type BudgetGroup = 'read' | 'write' | 'other';
interface EndpointBudget { group: BudgetGroup; maxBytes?: number }

const endpoints = new Map<string, EndpointBudget>([
  ['GET /v2/cache/catalog', { group: 'read' }],
  ['POST /v2/cache/lookup', { group: 'read', maxBytes: 128 * 1024 }],
  ['POST /v2/cache/contribute', { group: 'write', maxBytes: 512 * 1024 }],
  ['POST /v1/cache/lookup', { group: 'read' }],
  ['POST /v1/cache/commit', { group: 'write' }],
]);

type Gate = (authorization?: string) => 200 | 401 | 404;
const activeCounts = new WeakMap<FastifyRequest, () => number>();

export function withinContributionLoad(request: FastifyRequest, maxInflight: number): boolean {
  const count = activeCounts.get(request);
  return count !== undefined && count() <= maxInflight;
}

/** Install before routes so body limits also apply to chunked requests. */
export function configureEndpointBudgets(app: FastifyInstance, env: RelayEnv, privateGate: Gate): void {
  app.addHook('onRoute', (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) {
      const maxBytes = endpoints.get(`${method} ${route.url}`)?.maxBytes;
      if (maxBytes !== undefined) route.bodyLimit = Math.min(env.maxRequestBytes, maxBytes);
    }
  });

  let total = 0;
  const inFlight = { read: 0, write: 0, other: 0 };
  const limits = { read: env.lookupMaxInflight, write: env.commitMaxInflight, other: 4 };
  app.addHook('onRequest', async (request, reply) => {
    const path = request.routeOptions.url ?? '';
    if (path === '/v1/cache/lookup' || path === '/v1/cache/commit') {
      const status = privateGate(request.headers.authorization);
      if (status !== 200) {
        reply.code(status).send({ error: status === 401 ? 'Unauthorized' : 'Not found' });
        return;
      }
    }
    const group = endpoints.get(`${request.method} ${path}`)?.group ?? 'other';
    if (total >= env.maxInflight || inFlight[group] >= limits[group]) {
      reply.header('Retry-After', '1').code(503).send({ error: 'Relay busy' });
      return;
    }
    total++;
    inFlight[group]++;
    if (path === PUBLIC_CONTRIBUTE_PATH) activeCounts.set(request, () => total);
    const release = () => {
      activeCounts.delete(request);
      reply.raw.removeListener('finish', release);
      reply.raw.removeListener('close', release);
      total--;
      inFlight[group]--;
    };
    reply.raw.once('finish', release);
    reply.raw.once('close', release);
  });
}
