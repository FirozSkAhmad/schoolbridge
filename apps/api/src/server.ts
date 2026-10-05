import { config, embeddedDb } from './config.js';
import { connectDb } from './lib/db.js';
import { logger } from './lib/logger.js';
import { createApp } from './app.js';
import { startWorkers } from './jobs/index.js';
import { syncAllSchools } from './services/school.js';

if (embeddedDb) {
  const { startEmbeddedDb } = await import('./lib/embeddedDb.js');
  await startEmbeddedDb();
} else {
  await connectDb();
}
await syncAllSchools();
// The built-in database lives in this process, so a separate worker could not reach it.
if (config.INLINE_WORKER || embeddedDb) {
  startWorkers();
  logger.info('Queue workers running inside the API process');
}
createApp().listen(config.PORT, () => {
  logger.info(`SchoolBridge API on :${config.PORT} (WhatsApp mode: ${config.WHATSAPP_MODE}${embeddedDb ? ', built-in database' : ''})`);
});
