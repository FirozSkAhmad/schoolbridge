/**
 * DEMO_MODE: everything a principal needs to try SchoolBridge from one link.
 *
 * Starts a throwaway in-memory MongoDB, loads the demo school into it and clears Redis, so every
 * restart begins from the same clean demo. It never reads MONGODB_URI, so it cannot touch a real
 * school's database. WhatsApp stays mocked (config refuses DEMO_MODE with cloud mode).
 */
import { resolve } from 'node:path';
import { connectDb } from './db.js';
import { logger } from './logger.js';
import { redis } from './redis.js';

/** Where the MongoDB binary lives. `npm run demo:prepare` downloads it here at build time. */
export const demoBinaryDir = () => process.env.MONGOMS_DOWNLOAD_DIR || resolve(process.cwd(), '.mongodb-binaries');

export async function startDemo() {
  const { MongoMemoryServer } = await import('mongodb-memory-server-core');
  const mongo = await MongoMemoryServer.create({
    binary: { downloadDir: demoBinaryDir() },
    // Keep MongoDB small enough for a 512 MB instance. 0.25 GB is the smallest cache MongoDB accepts.
    instance: { dbName: 'schoolbridge-demo', args: ['--wiredTigerCacheSizeGB', '0.25'] },
  });
  const stop = () => mongo.stop().finally(() => process.exit(0));
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);

  await connectDb(mongo.getUri('schoolbridge-demo'));
  // Old queue jobs and mock messages point at the previous run's data.
  await redis().flushdb();
  const { seedDemo } = await import('../services/demoData.js');
  const out = await seedDemo();
  logger.info({ students: out.students, sections: out.sections.length }, `Demo school loaded: ${out.school.name}`);
}
