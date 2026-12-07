import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import { loadEnv } from './config/env.js';
import { readPublicationToken } from './publication/config.js';
import { privateCacheAccess } from './publication/private-access.js';
import { configureEndpointBudgets } from './rate-limit/endpoint-budgets.js';

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const privateToken = readPublicationToken('PRIVATE_CACHE_TOKEN');
  const adapter = new FastifyAdapter({
    trustProxy: env.trustProxy,
    bodyLimit: env.maxRequestBytes,
    requestTimeout: env.requestTimeoutMs,
    connectionTimeout: env.requestTimeoutMs,
    keepAliveTimeout: 5_000,
  });
  const server = adapter.getInstance();
  configureEndpointBudgets(server, env, (authorization) => privateCacheAccess(authorization, privateToken).status);
  server.addHook('onSend', async (_request, reply, payload) => {
    if (!reply.hasHeader('Cache-Control')) reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    return payload;
  });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter);
  await app.listen(env.port, '0.0.0.0');
  new Logger('Bootstrap').log(`翻译加速节点监听 :${env.port}`);
}

void bootstrap();
