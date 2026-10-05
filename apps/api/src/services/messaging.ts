import type { Types } from 'mongoose';
import type { MessageType } from '@schoolbridge/shared';
import { MessageLog } from '../models/index.js';
import { logger } from '../lib/logger.js';
import { enqueue, jobIdFor } from './queue.js';
import { whatsapp, renderPreview, WhatsAppError, type OutboundMessage } from './whatsapp/client.js';

type Id = Types.ObjectId | string;

export interface QueueMessageInput {
  schoolId: Id;
  phone: string;
  type: MessageType;
  message: OutboundMessage;
  guardianId?: Id;
  studentId?: Id;
  sectionId?: Id;
  refId?: Id;
  idempotencyKey?: string;
  costCategory?: 'utility' | 'service' | 'marketing' | 'authentication';
}

/**
 * Record a message as queued and hand it to the outbound queue.
 * Returns null when a message with the same idempotency key already exists.
 */
export async function queueMessage(input: QueueMessageInput) {
  if (input.message.kind === 'document') throw new Error('Documents are sent directly, not queued');
  let log;
  try {
    log = await MessageLog.create({
      schoolId: input.schoolId,
      guardianId: input.guardianId,
      studentId: input.studentId,
      sectionId: input.sectionId,
      phone: input.phone,
      type: input.type,
      template: input.message.kind === 'template' ? input.message.name : undefined,
      preview: renderPreview(input.message),
      refId: input.refId,
      idempotencyKey: input.idempotencyKey,
      status: 'queued',
      costCategory: input.costCategory ?? 'utility',
      timestamps: { queued: new Date() },
    });
  } catch (err: any) {
    if (err?.code === 11000) return null;
    throw err;
  }
  await enqueue('outbound', 'send', { logId: String(log._id), message: input.message }, { jobId: jobIdFor(`msg:${log._id}`) });
  return log;
}

/** Outbound worker: send one queued message and record the result. */
export async function deliverQueued(logId: string, message: OutboundMessage, attempt: number, maxAttempts: number) {
  const log = await MessageLog.findById(logId);
  if (!log || log.status !== 'queued') return;
  try {
    const { waMessageId } = await whatsapp().send(log.phone!, message);
    log.waMessageId = waMessageId;
    log.status = 'sent';
    log.set('timestamps.sent', new Date());
    await log.save();
  } catch (err) {
    const wa = err instanceof WhatsAppError ? err : null;
    const finalAttempt = !wa?.retryable || attempt >= maxAttempts;
    logger.warn({ err, logId, attempt }, 'WhatsApp send failed');
    if (finalAttempt) {
      log.status = 'failed';
      log.error = { code: wa?.code ?? 'error', title: (err as Error).message };
      log.set('timestamps.failed', new Date());
      await log.save();
      return;
    }
    throw err; // let BullMQ retry
  }
}

/**
 * Send immediately (bot replies inside the 24h service window). Logged as bot_reply.
 */
export async function sendNow(input: Omit<QueueMessageInput, 'type' | 'idempotencyKey'> & { type?: MessageType }) {
  const log = await MessageLog.create({
    schoolId: input.schoolId,
    guardianId: input.guardianId,
    studentId: input.studentId,
    phone: input.phone,
    type: input.type ?? 'bot_reply',
    preview: renderPreview(input.message).slice(0, 1000),
    status: 'queued',
    costCategory: input.costCategory ?? 'service',
    timestamps: { queued: new Date() },
  });
  try {
    const { waMessageId } = await whatsapp().send(input.phone, input.message);
    log.waMessageId = waMessageId;
    log.status = 'sent';
    log.set('timestamps.sent', new Date());
  } catch (err) {
    log.status = 'failed';
    log.error = { code: err instanceof WhatsAppError ? err.code : 'error', title: (err as Error).message };
    log.set('timestamps.failed', new Date());
    logger.warn({ err }, 'bot reply failed');
  }
  await log.save();
  return log;
}

const ORDER = ['queued', 'sent', 'delivered', 'read'] as const;

/** Apply a Meta status webhook (sent/delivered/read/failed) to the matching MessageLog. */
export async function applyStatus(s: {
  id: string;
  status: string;
  timestamp?: string;
  errors?: { code?: number; title?: string; message?: string }[];
}) {
  const log = await MessageLog.findOne({ waMessageId: s.id });
  if (!log) return;
  const at = s.timestamp ? new Date(Number(s.timestamp) * 1000) : new Date();
  if (s.status === 'failed') {
    if (log.status === 'failed') return;
    log.status = 'failed';
    const e = s.errors?.[0];
    log.error = { code: String(e?.code ?? ''), title: e?.title || e?.message || 'Failed' };
    log.set('timestamps.failed', at);
    await log.save();
    return;
  }
  const next = s.status as (typeof ORDER)[number];
  if (!ORDER.includes(next)) return;
  // Statuses can arrive out of order; never move backwards.
  if (log.status === 'failed' || ORDER.indexOf(next) <= ORDER.indexOf(log.status as any)) {
    if (!log.get(`timestamps.${next}`)) {
      log.set(`timestamps.${next}`, at);
      await log.save();
    }
    return;
  }
  log.status = next;
  log.set(`timestamps.${next}`, at);
  await log.save();
}
