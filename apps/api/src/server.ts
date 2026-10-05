import { config } from './config.js';
import { connectDb } from './lib/db.js';
import { logger } from './lib/logger.js';
import { createApp } from './app.js';
import { startWorkers } from './jobs/index.js';

await connectDb();
if (config.INLINE_WORKER) {
  startWorkers();
  logger.info('Queue workers running inside the API process (INLINE_WORKER=true)');
}
createApp().listen(config.PORT, () => {
  logger.info(`SchoolBridge API on :${config.PORT} (WhatsApp mode: ${config.WHATSAPP_MODE})`);
});
