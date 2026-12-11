import Redis from 'ioredis';
import { config } from './config';

/** Lazy singleton — created on first use so tests/tools don't need a live server at import time. */
let client: Redis | null = null;

export function getRedis(): Redis {
  if (!client) {
    client = new Redis(config.redisUrl, {
      maxRetriesPerRequest: null, // required for Lua scripts and blocking commands
      enableAutoPipelining: true,
    });
    client.on('error', (err) => {
      // Log without secrets; connection failures should surface to callers via failed ops.
      console.error('[redis] connection error:', err.message);
    });
  }
  return client;
}

/** Test helper: drop the cached client so a fresh one can be created per suite. */
export function resetRedisForTests(): void {
  client?.disconnect();
  client = null;
}