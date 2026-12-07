import { readFileSync } from 'node:fs';
import { Logger, Provider } from '@nestjs/common';
import { Redis, type RedisOptions } from 'ioredis';
import { loadEnv } from '../config/env.js';

export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

export function provideRedis(client: Redis): Provider {
  return { provide: REDIS_CLIENT, useValue: client };
}

function readRedisPassword(): string | undefined {
  const path = process.env.REDIS_PASSWORD_FILE?.trim();
  if (!path) return undefined;
  let password: string;
  try {
    password = readFileSync(path, 'utf8').replace(/\r?\n$/, '');
  } catch {
    throw new Error('Cannot read REDIS_PASSWORD_FILE');
  }
  if (!password || /[\r\n]/.test(password) || password.includes('\0')) throw new Error('Invalid REDIS_PASSWORD_FILE');
  return password;
}

export const RedisProvider: Provider = {
  provide: REDIS_CLIENT,
  useFactory: (): Redis => {
    const env = loadEnv();
    const password = readRedisPassword();
    const options: RedisOptions = {
      lazyConnect: false,
      enableReadyCheck: false,
      enableOfflineQueue: false,
      autoResendUnfulfilledCommands: false,
      maxRetriesPerRequest: 0,
      connectTimeout: env.redisConnectTimeoutMs,
      commandTimeout: env.redisCommandTimeoutMs,
    };
    const redisUrl = new URL(env.redisUrl);
    if (password !== undefined) redisUrl.password = encodeURIComponent(password);
    const client = new Redis(redisUrl.toString(), options);
    const logger = new Logger('Redis');
    let unavailable = false;
    client.on('error', () => {
      if (!unavailable) logger.warn('Redis connection unavailable');
      unavailable = true;
    });
    client.on('ready', () => { unavailable = false; });
    return client;
  },
};
