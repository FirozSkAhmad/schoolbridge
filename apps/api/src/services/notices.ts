import type { Types } from 'mongoose';
import { Floor, Guardian, MessageLog, Notice, School, Section, Student } from '../models/index.js';
import { queueMessage } from './messaging.js';
import { template } from './whatsapp/templates.js';

type Id = Types.ObjectId | string;

/** Sections a notice reaches. */
export async function audienceSectionIds(schoolId: Id, audience: { type: string; ids?: unknown[] }): Promise<string[]> {
  if (audience.type === 'school') return (await Section.find({ schoolId }, '_id').lean()).map((s) => String(s._id));
  if (audience.type === 'floor') {
    return (await Section.find({ schoolId, floorId: { $in: audience.ids ?? [] } }, '_id').lean()).map((s) => String(s._id));
  }
  return (audience.ids ?? []).map(String);
}

/** Latest published notices visible to a student (their section, its floor, or the whole school). */
export async function noticesForStudents(schoolId: Id, sectionIds: string[], limit = 5) {
  const sections = await Section.find({ _id: { $in: sectionIds } }, 'floorId').lean();
  const floorIds = sections.map((s) => s.floorId).filter(Boolean);
  return Notice.find({
    schoolId,
    status: 'published',
    $or: [
      { 'audience.type': 'school' },
      { 'audience.type': 'floor', 'audience.ids': { $in: floorIds } },
      { 'audience.type': 'section', 'audience.ids': { $in: sectionIds } },
    ],
  })
    .sort({ publishedAt: -1 })
    .limit(limit)
    .lean();
}

/** Parents a notice's WhatsApp broadcast reaches: one per phone, opted-in only when the school requires it. */
export async function noticeRecipients(schoolId: Id, audience: { type: string; ids?: unknown[] }, requireOptIn: boolean) {
  const sectionIds = await audienceSectionIds(schoolId, audience);
  const students = await Student.find({ schoolId, sectionId: { $in: sectionIds }, active: true }, 'guardianIds').lean();
  let guardians = await Guardian.find({ _id: { $in: students.flatMap((s) => s.guardianIds) } }).lean();
  if (requireOptIn) guardians = guardians.filter((g) => g.whatsappOptIn?.at);
  return [...new Map(guardians.map((g) => [g.phone, g])).values()];
}

/** Worker: fan a published notice out to every parent in the audience (one message per phone). */
export async function broadcastNotice(noticeId: string) {
  const notice = await Notice.findById(noticeId);
  if (!notice || notice.status !== 'published') return { skipped: true };
  const school = await School.findById(notice.schoolId).lean();
  if (!school) return { skipped: true };
  const unique = await noticeRecipients(notice.schoolId, notice.audience as any, Boolean(school.settings?.requireOptIn));
  await Notice.updateOne({ _id: notice._id }, { $set: { 'stats.recipients': unique.length } });
  let queued = 0;
  for (const g of unique) {
    // Keep the template short; the full text is available via the bot ("Reply NOTICES").
    const summary = `${notice.title}. ${notice.body}`.replace(/\s+/g, ' ');
    const log = await queueMessage({
      schoolId: notice.schoolId,
      guardianId: g._id,
      phone: g.phone,
      type: 'notice',
      refId: notice._id,
      idempotencyKey: `${notice.schoolId}:notice:${notice._id}:${g.phone}`,
      message: template('school_notice', [school.name, summary.length > 600 ? `${summary.slice(0, 597)}...` : summary]),
    });
    if (log) queued++;
  }
  return { queued };
}

export async function floorNames(schoolId: Id) {
  return new Map((await Floor.find({ schoolId }).lean()).map((f) => [String(f._id), f.name]));
}

/**
 * Delivery counts for notices, computed from the message log so they are always exact
 * (a message that was read also counts as delivered and sent).
 * Notices with no logged messages keep their stored stats.
 */
export async function withLiveStats<T extends { _id: unknown; stats?: any }>(notices: T[]): Promise<T[]> {
  const logs = await MessageLog.find({ type: 'notice', refId: { $in: notices.map((n) => n._id) } }, 'refId status').lean();
  const by = new Map<string, { sent: number; delivered: number; read: number; failed: number; total: number }>();
  for (const l of logs) {
    const k = String(l.refId);
    const c = by.get(k) ?? { sent: 0, delivered: 0, read: 0, failed: 0, total: 0 };
    c.total++;
    if (l.status === 'failed') c.failed++;
    if (l.status === 'sent' || l.status === 'delivered' || l.status === 'read') c.sent++;
    if (l.status === 'delivered' || l.status === 'read') c.delivered++;
    if (l.status === 'read') c.read++;
    by.set(k, c);
  }
  return notices.map((n) => {
    const c = by.get(String(n._id));
    if (!c) return n;
    return { ...n, stats: { recipients: n.stats?.recipients || c.total, sent: c.sent, delivered: c.delivered, read: c.read, failed: c.failed } };
  });
}
