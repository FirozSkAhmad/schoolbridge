import { Redis } from 'ioredis';
import { config } from '../config.js';

let client: Redis | null = null;

/** Shared Redis connection for app data (bot sessions, OTPs, rate limits). */
export function redis(): Redis {
  if (!client) client = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  return client;
}

/** BullMQ needs its own connections with maxRetriesPerRequest = null. */
export function newRedisConnection(): Redis {
  return new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
}

export async function closeRedis() {
  if (client) {
    await client.quit();
    client = null;
  }
}
