import { connectDb } from './lib/db.js';
import { logger } from './lib/logger.js';
import { startWorkers, stopWorkers } from './jobs/index.js';

await connectDb();
startWorkers();
logger.info('SchoolBridge worker started');

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    logger.info(`${sig}: draining workers`);
    await stopWorkers();
    process.exit(0);
  });
}
