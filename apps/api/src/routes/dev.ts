import { Router } from 'express';
import { z } from 'zod';
import { normalizePhone, phoneToWa } from '@schoolbridge/shared';
import { config } from '../config.js';
import { badRequest } from '../lib/errors.js';
import { redis } from '../lib/redis.js';
import { Guardian } from '../models/index.js';
import { applyStatus } from '../services/messaging.js';
import { queue } from '../services/queue.js';
import { processWebhook } from '../services/webhookProcessor.js';
import { MOCK_OUTBOX_KEY, type MockOutboxEntry } from '../services/whatsapp/client.js';

/**
 * Development helpers: a WhatsApp simulator that works without Meta credentials.
 * Mounted only outside production, and every route refuses to run unless WHATSAPP_MODE=mock,
 * so nothing here can message a real phone.
 */
export const devRouter = Router();

devRouter.use((_req, _res, next) => {
  if (config.WHATSAPP_MODE !== 'mock') throw badRequest('Dev WhatsApp tools only work with WHATSAPP_MODE=mock');
  next();
});

devRouter.get('/whatsapp/outbox', async (req, res) => {
  const phone = req.query.phone ? normalizePhone(String(req.query.phone)) : null;
  const raw = await redis().lrange(MOCK_OUTBOX_KEY, 0, 499);
  let entries = raw.map((r) => JSON.parse(r) as MockOutboxEntry);
  if (phone) entries = entries.filter((e) => e.to === phone);
  res.json(entries);
});

devRouter.delete('/whatsapp/outbox', async (_req, res) => {
  await redis().del(MOCK_OUTBOX_KEY);
  res.status(204).end();
});

/** Parents in the database, so the simulator can pick one. */
devRouter.get('/whatsapp/parents', async (_req, res) => {
  const guardians = await Guardian.find({}).sort({ name: 1 }).limit(500).populate('studentIds', 'name').lean();
  res.json(guardians.map((g) => ({ phone: g.phone, name: g.name, children: (g.studentIds as any[]).map((s) => s.name) })));
});

/** Pretend a parent sent a message; runs the real webhook processor and returns what the bot replied. */
devRouter.post('/whatsapp/inbound', async (req, res) => {
  const body = z.object({ phone: z.string(), text: z.string().optional(), replyId: z.string().optional(), replyTitle: z.string().optional() }).parse(req.body);
  const phone = normalizePhone(body.phone);
  if (!phone) throw badRequest('Invalid phone');
  const before = await redis().llen(MOCK_OUTBOX_KEY);
  const id = `wamid.sim.${Date.now()}.${Math.random().toString(36).slice(2)}`;
  const message: Record<string, unknown> = { from: phoneToWa(phone), id, timestamp: String(Math.floor(Date.now() / 1000)) };
  if (body.replyId?.startsWith('menu:') || body.replyId?.startsWith('child:') || body.replyId?.startsWith('exam:')) {
    Object.assign(message, { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: body.replyId, title: body.replyTitle ?? body.replyId } } });
  } else if (body.replyId) {
    Object.assign(message, { type: 'button', button: { payload: body.replyId, text: body.replyTitle ?? body.replyId } });
  } else {
    Object.assign(message, { type: 'text', text: { body: body.text ?? '' } });
  }
  await processWebhook({
    object: 'whatsapp_business_account',
    entry: [{ id: 'sim', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: 'sim' }, messages: [message] } }] }],
  });
  const after = await redis().llen(MOCK_OUTBOX_KEY);
  const replies = (await redis().lrange(MOCK_OUTBOX_KEY, 0, Math.max(0, after - before - 1))).map((r) => JSON.parse(r)).reverse();
  res.json({ replies: after > before ? replies : [] });
});

/** Pretend Meta reported a delivery status. */
devRouter.post('/whatsapp/status', async (req, res) => {
  const body = z.object({ waMessageId: z.string(), status: z.enum(['sent', 'delivered', 'read', 'failed']), error: z.string().optional() }).parse(req.body);
  await applyStatus({
    id: body.waMessageId,
    status: body.status,
    errors: body.status === 'failed' ? [{ code: 131026, title: body.error ?? 'Message undeliverable' }] : undefined,
  });
  res.json({ ok: true });
});

/** Skip the grace window: run every waiting absence alert now. */
devRouter.post('/jobs/run-alerts-now', async (_req, res) => {
  const jobs = await queue('alerts').getDelayed();
  await Promise.all(jobs.map((j) => j.promote()));
  res.json({ promoted: jobs.length });
});
