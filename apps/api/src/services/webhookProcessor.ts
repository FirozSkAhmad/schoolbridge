import { normalizePhone } from '@schoolbridge/shared';
import { logger } from '../lib/logger.js';
import { InboundMessage, School } from '../models/index.js';
import { handleInbound } from './bot.js';
import { applyStatus } from './messaging.js';

/** Process one WhatsApp webhook payload (statuses and inbound parent messages). */
export async function processWebhook(body: any) {
  if (body?.object !== 'whatsapp_business_account') return;
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      const phoneNumberId = value.metadata?.phone_number_id;
      const school = phoneNumberId ? await School.findOne({ 'whatsapp.phoneNumberId': phoneNumberId }, '_id').lean() : null;

      for (const s of value.statuses ?? []) await applyStatus(s);

      for (const m of value.messages ?? []) {
        // Meta retries deliveries; the unique waMessageId makes processing idempotent.
        try {
          await InboundMessage.create({
            schoolId: school?._id,
            waMessageId: m.id,
            from: m.from,
            type: m.type,
            text: m.text?.body ?? m.button?.text ?? m.interactive?.list_reply?.title ?? m.interactive?.button_reply?.title,
            payload: m,
            receivedAt: m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date(),
          });
        } catch (err: any) {
          if (err?.code === 11000) continue;
          throw err;
        }
        const phone = normalizePhone(`+${m.from}`);
        if (!phone) continue;
        const replyId = m.interactive?.list_reply?.id ?? m.interactive?.button_reply?.id ?? m.button?.payload;
        const text = m.text?.body ?? m.button?.text;
        if (!replyId && !text) {
          logger.info({ type: m.type }, 'ignoring non-text inbound message');
          await handleInbound({ phone, text: 'menu', schoolId: school ? String(school._id) : undefined });
          continue;
        }
        await handleInbound({ phone, text, replyId, schoolId: school ? String(school._id) : undefined });
      }
    }
  }
}
