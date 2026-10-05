import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { config, devRoutesEnabled } from './config.js';
import { errorHandler } from './lib/errors.js';
import { logger } from './lib/logger.js';
import { authenticate } from './middleware/auth.js';
import { authRouter, meRouter } from './routes/auth.js';
import { setupRouter } from './routes/setup.js';
import { studentsRouter } from './routes/students.js';
import { attendanceRouter } from './routes/attendance.js';
import { webhookRouter } from './routes/webhooks.js';
import { devRouter } from './routes/dev.js';
import { examsRouter, marksRouter, reportCardRouter } from './routes/marks.js';
import { noticesRouter } from './routes/notices.js';
import { reportsRouter } from './routes/reports.js';
import { messagesRouter } from './routes/messages.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: config.CORS_ORIGIN.split(','), credentials: true }));
  // Keep the raw body: the WhatsApp webhook signature is computed over the exact bytes.
  app.use(express.json({ limit: '2mb', verify: (req, _res, buf) => ((req as any).rawBody = buf) }));
  if (config.NODE_ENV !== 'test') app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/health' } }));

  app.get('/health', (_req, res) => res.json({ ok: true, whatsapp: config.WHATSAPP_MODE }));

  app.use('/webhooks/whatsapp', webhookRouter);

  const api = express.Router();
  api.use('/auth', authRouter);
  if (devRoutesEnabled) api.use('/dev', devRouter);
  api.use(authenticate);
  api.use('/me', meRouter);
  api.use('/', setupRouter);
  api.use('/students', reportCardRouter);
  api.use('/students', studentsRouter);
  api.use('/attendance', attendanceRouter);
  api.use('/exams', examsRouter);
  api.use('/marks', marksRouter);
  api.use('/notices', noticesRouter);
  api.use('/reports', reportsRouter);
  api.use('/messages', messagesRouter);
  app.use('/api/v1', api);

  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(errorHandler);
  return app;
}
