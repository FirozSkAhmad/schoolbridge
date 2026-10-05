/**
 * EMBEDDED_DB: run MongoDB inside the server when no MONGODB_URI is set, so SchoolBridge can be
 * tried on a free host before a real database is connected. Everything is lost when the server
 * restarts (on Render's free plan, after 15 idle minutes); the app warns the principal about it.
 */
import { resolve } from 'node:path';
import { connectDb } from './db.js';
import { logger } from './logger.js';
import { redis } from './redis.js';

/** Where the MongoDB binary lives. `npm run db:prepare` downloads it here at build time. */
export const embeddedBinaryDir = () => process.env.MONGOMS_DOWNLOAD_DIR || resolve(process.cwd(), '.mongodb-binaries');

export async function startEmbeddedDb() {
  const { MongoMemoryServer } = await import('mongodb-memory-server-core');
  const mongo = await MongoMemoryServer.create({
    binary: { downloadDir: embeddedBinaryDir() },
    // Keep MongoDB small enough for a 512 MB instance. 0.25 GB is the smallest cache MongoDB accepts.
    instance: { dbName: 'schoolbridge', args: ['--wiredTigerCacheSizeGB', '0.25'] },
  });
  const stop = () => mongo.stop().finally(() => process.exit(0));
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);

  await connectDb(mongo.getUri('schoolbridge'));
  // Old queue jobs and test-mode messages point at the previous run's data, which is gone.
  await redis().flushdb();
  logger.warn('Using the built-in database: data is lost when the server restarts. Set MONGODB_URI to keep it.');
}
