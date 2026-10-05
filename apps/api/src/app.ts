import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { config, devRoutesEnabled, embeddedDb, otpAvailable } from './config.js';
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

  // In production one service serves both the API and the built staff app (same origin, no CORS).
  const webDist = config.WEB_DIST_DIR || resolve(dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  const serveWeb = config.NODE_ENV !== 'test' && existsSync(resolve(webDist, 'index.html'));
  // Which build of the staff app this server has, so a browser running an older saved copy can tell.
  const webBuild = serveWeb ? (readFileSync(resolve(webDist, 'index.html'), 'utf8').match(/\/assets\/index-([\w-]+)\.js/)?.[1] ?? null) : null;

  app.get('/health', (_req, res) =>
    res.json({
      ok: true,
      whatsapp: config.WHATSAPP_MODE,
      // The WhatsApp preview inside the staff app (test mode only).
      preview: devRoutesEnabled,
      database: embeddedDb ? 'built-in' : 'connected',
      otp: otpAvailable,
      signup: config.ALLOW_SCHOOL_SIGNUP,
      web: webBuild,
    }),
  );

  app.use('/webhooks/whatsapp', webhookRouter);

  const api = express.Router();
  api.use('/auth', authRouter);
  api.use(authenticate);
  if (devRoutesEnabled) api.use('/dev', devRouter);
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

  if (serveWeb) {
    app.use(
      express.static(webDist, {
        index: false,
        maxAge: '1h',
        // The service worker and HTML must never be stale, or teachers keep an old app after a deploy.
        setHeaders: (res, p) => /(sw\.js|registerSW\.js|\.html|\.webmanifest)$/.test(p) && res.setHeader('Cache-Control', 'no-cache'),
      }),
    );
    app.get(/^\/(?!api\/|webhooks\/|health$).*/, (_req, res) => res.sendFile(resolve(webDist, 'index.html')));
  }

  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(errorHandler);
  return app;
}
