import { embeddedDb } from './config.js';
import { connectDb } from './lib/db.js';
import { logger } from './lib/logger.js';
import { startWorkers, stopWorkers } from './jobs/index.js';

if (embeddedDb) throw new Error('The built-in database runs its queues inside the API process; do not start a separate worker');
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
