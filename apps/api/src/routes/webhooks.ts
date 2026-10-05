import { Router } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { enqueue } from '../services/queue.js';

export const webhookRouter = Router();

// Meta's verification handshake when the webhook URL is saved in the app dashboard.
webhookRouter.get('/', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === config.WHATSAPP_VERIFY_TOKEN) {
    res.status(200).type('text/plain').send(String(challenge ?? ''));
    return;
  }
  res.sendStatus(403);
});

export function verifySignature(rawBody: Buffer | undefined, header: string | undefined, secret: string): boolean {
  if (!rawBody || !header?.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const got = header.slice(7);
  if (got.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(expected, 'hex'));
}

webhookRouter.post('/', async (req, res) => {
  const secret = config.WHATSAPP_APP_SECRET;
  if (secret) {
    if (!verifySignature((req as any).rawBody, req.get('x-hub-signature-256'), secret)) {
      logger.warn('WhatsApp webhook with a bad signature');
      res.sendStatus(401);
      return;
    }
  } else if (config.WHATSAPP_MODE === 'cloud') {
    logger.error('WHATSAPP_APP_SECRET is not set; refusing webhook in cloud mode');
    res.sendStatus(500);
    return;
  }
  // Acknowledge fast; Meta retries on slow or failed responses. Processing happens on the queue.
  res.sendStatus(200);
  try {
    await enqueue('webhooks', 'whatsapp', req.body, { attempts: 3 });
  } catch (err) {
    logger.error({ err }, 'failed to enqueue webhook');
  }
});
