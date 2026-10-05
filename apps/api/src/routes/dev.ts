import { Router } from 'express';
import { z } from 'zod';
import { normalizePhone, phoneToWa } from '@schoolbridge/shared';
import { badRequest, forbidden } from '../lib/errors.js';
import { redis } from '../lib/redis.js';
import { Guardian, MessageLog, Student } from '../models/index.js';
import { assertCan, ctx, grantFilter, type AuthContext } from '../middleware/auth.js';
import { applyStatus } from '../services/messaging.js';
import { queue } from '../services/queue.js';
import { processWebhook } from '../services/webhookProcessor.js';
import { MOCK_OUTBOX_KEY, type MockOutboxEntry } from '../services/whatsapp/client.js';

/**
 * WhatsApp preview: while WhatsApp is in test mode, staff see the messages parents would get and can
 * chat with the bot as a parent. Mounted only when WHATSAPP_MODE=mock, behind login, and limited to
 * the parents of the classes the viewer's "messages" power reaches. Nothing here reaches a real phone.
 */
export const devRouter = Router();

devRouter.use((req, _res, next) => {
  assertCan(ctx(req), 'messages.view');
  next();
});

/** Parents of the students this person may see messages for. */
async function parentsInReach(a: AuthContext) {
  const students = await Student.find({ schoolId: a.school._id, active: true, ...grantFilter(a, 'messages.view') }, '_id').lean();
  return Guardian.find({ schoolId: a.school._id, studentIds: { $in: students.map((s) => s._id) } })
    .sort({ name: 1 })
    .limit(1000)
    .populate('studentIds', 'name')
    .lean();
}

devRouter.get('/whatsapp/outbox', async (req, res) => {
  const a = ctx(req);
  const phone = req.query.phone ? normalizePhone(String(req.query.phone)) : null;
  const allowed = new Set((await parentsInReach(a)).map((g) => g.phone));
  const raw = await redis().lrange(MOCK_OUTBOX_KEY, 0, 999);
  let entries = raw.map((r) => JSON.parse(r) as MockOutboxEntry).filter((e) => allowed.has(e.to));
  if (phone) entries = entries.filter((e) => e.to === phone);
  res.json(entries.slice(0, 500));
});

devRouter.get('/whatsapp/parents', async (req, res) => {
  const guardians = await parentsInReach(ctx(req));
  res.json(guardians.map((g) => ({ phone: g.phone, name: g.name, children: (g.studentIds as any[]).map((s) => s.name) })));
});

/** Pretend a parent sent a message; runs the real webhook processor and returns what the bot replied. */
devRouter.post('/whatsapp/inbound', async (req, res) => {
  const a = ctx(req);
  const body = z.object({ phone: z.string(), text: z.string().optional(), replyId: z.string().optional(), replyTitle: z.string().optional() }).parse(req.body);
  const phone = normalizePhone(body.phone);
  if (!phone) throw badRequest('Invalid phone');
  // Only parents in reach, or a number no school knows (to see what strangers get).
  const inReach = (await parentsInReach(a)).some((g) => g.phone === phone);
  if (!inReach && (await Guardian.exists({ phone }))) throw forbidden('You can only preview chats with parents of your classes');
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
  const replies = (await redis().lrange(MOCK_OUTBOX_KEY, 0, Math.max(0, after - before - 1)))
    .map((r) => JSON.parse(r) as MockOutboxEntry)
    .filter((e) => e.to === phone)
    .reverse();
  res.json({ replies: after > before ? replies : [] });
});

/** Pretend Meta reported a delivery status for one of this school's messages. */
devRouter.post('/whatsapp/status', async (req, res) => {
  const a = ctx(req);
  const body = z.object({ waMessageId: z.string(), status: z.enum(['sent', 'delivered', 'read', 'failed']), error: z.string().optional() }).parse(req.body);
  if (!(await MessageLog.exists({ schoolId: a.school._id, waMessageId: body.waMessageId }))) throw badRequest('No such message at this school');
  await applyStatus({
    id: body.waMessageId,
    status: body.status,
    errors: body.status === 'failed' ? [{ code: 131026, title: body.error ?? 'Message undeliverable' }] : undefined,
  });
  res.json({ ok: true });
});

/** Skip the grace window: send this school's waiting absence alerts now. */
devRouter.post('/jobs/run-alerts-now', async (req, res) => {
  const a = ctx(req);
  const mine = `${a.school._id}|`;
  const jobs = (await queue('alerts').getDelayed()).filter((j) => j.id?.startsWith(mine));
  await Promise.all(jobs.map((j) => j.promote()));
  res.json({ promoted: jobs.length });
});
