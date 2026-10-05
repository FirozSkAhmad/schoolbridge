import { config } from './config.js';
import { connectDb } from './lib/db.js';
import { logger } from './lib/logger.js';
import { createApp } from './app.js';
import { startWorkers } from './jobs/index.js';

if (config.DEMO_MODE) {
  const { startDemo } = await import('./lib/demo.js');
  await startDemo();
} else {
  await connectDb();
}
// The demo has no separate worker process, so it always runs the queues in-process.
if (config.INLINE_WORKER || config.DEMO_MODE) {
  startWorkers();
  logger.info('Queue workers running inside the API process');
}
createApp().listen(config.PORT, () => {
  logger.info(`SchoolBridge API on :${config.PORT} (WhatsApp mode: ${config.WHATSAPP_MODE}${config.DEMO_MODE ? ', demo' : ''})`);
});
