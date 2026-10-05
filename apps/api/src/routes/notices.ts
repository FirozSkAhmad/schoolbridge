import { Router } from 'express';
import { z } from 'zod';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { Floor, Notice, Section, audit } from '../models/index.js';
import { assertCan, ctx, type AuthContext } from '../middleware/auth.js';
import { enqueue } from '../services/queue.js';
import { noticeRecipients, withLiveStats } from '../services/notices.js';

export const noticesRouter = Router();

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const NoticeBody = z.object({
  title: z.string().min(2).max(120),
  body: z.string().min(2).max(2000),
  attachmentUrl: z.string().url().optional().or(z.literal('')),
  audience: z.object({ type: z.enum(['school', 'floor', 'section']), ids: z.array(objectId).default([]) }),
});

/** The notices power decides the audience: whole school, the floors it covers, or the classes it reaches. */
async function assertAudience(a: AuthContext, audience: z.infer<typeof NoticeBody>['audience']) {
  if (audience.type !== 'school' && !audience.ids.length) throw badRequest('Choose at least one floor or class');
  const g = a.access['notices.send'];
  if (!g) throw forbidden('Your role cannot send notices. Ask your principal.');
  if (g.all) return;
  if (audience.type === 'school') throw forbidden('Only someone who can send notices to the whole school can do this');
  if (audience.type === 'floor') {
    if (!audience.ids.every((id) => g.floorIds.includes(id))) throw forbidden('You can only send notices to your own floors');
    return;
  }
  if (!audience.ids.every((id) => g.sectionIds.includes(id))) throw forbidden('You can only send notices to your own classes');
}

/** Anyone with whole-school notice powers may edit or send other people's drafts. */
const canManageAll = (a: AuthContext) => Boolean(a.access['notices.send']?.all);

/** Floors that hold any of these sections, so a teacher sees notices sent to their class's floor. */
async function floorsOf(sectionIds: string[]) {
  const sections = await Section.find({ _id: { $in: sectionIds } }, 'floorId').lean();
  return [...new Set(sections.filter((s) => s.floorId).map((s) => String(s.floorId)))];
}

async function audienceLabel(schoolId: unknown, audience: { type: string; ids?: unknown[] }) {
  if (audience.type === 'school') return 'Whole school';
  if (audience.type === 'floor') return (await Floor.find({ _id: { $in: audience.ids }, schoolId }).lean()).map((f) => f.name).join(', ');
  return (await Section.find({ _id: { $in: audience.ids }, schoolId }).lean()).map((s) => `${s.grade}-${s.name}`).join(', ');
}

noticesRouter.get('/', async (req, res) => {
  const a = ctx(req);
  const filter: Record<string, unknown> = { schoolId: a.school._id };
  if (!canManageAll(a)) {
    // Staff see notices they wrote plus anything that reaches their classes.
    filter.$or = [
      { createdBy: a.user._id },
      { status: 'published', 'audience.type': 'school' },
      { status: 'published', 'audience.type': 'floor', 'audience.ids': { $in: [...a.scope.floorIds, ...(await floorsOf(a.scope.sectionIds))] } },
      { status: 'published', 'audience.type': 'section', 'audience.ids': { $in: a.scope.sectionIds } },
    ];
  }
  const notices = await withLiveStats(await Notice.find(filter).sort({ createdAt: -1 }).limit(200).populate('createdBy', 'name').lean());
  res.json(await Promise.all(notices.map(async (n) => ({ ...n, audienceLabel: await audienceLabel(a.school._id, n.audience as any) }))));
});

/** How many parents a WhatsApp broadcast to this audience would reach, for the composer's button. */
noticesRouter.post('/audience-count', async (req, res) => {
  const a = ctx(req);
  assertCan(a, 'notices.send');
  const { audience } = NoticeBody.pick({ audience: true }).parse(req.body);
  await assertAudience(a, audience);
  const parents = await noticeRecipients(a.school._id, audience, Boolean(a.school.settings?.requireOptIn));
  res.json({ parents: parents.length });
});

noticesRouter.post('/', async (req, res) => {
  const a = ctx(req);
  assertCan(a, 'notices.send');
  const body = NoticeBody.parse(req.body);
  await assertAudience(a, body.audience);
  const notice = await Notice.create({ ...body, attachmentUrl: body.attachmentUrl || undefined, schoolId: a.school._id, createdBy: a.user._id, status: 'draft' });
  res.status(201).json(notice);
});

noticesRouter.put('/:id', async (req, res) => {
  const a = ctx(req);
  const notice = await Notice.findOne({ _id: req.params.id, schoolId: a.school._id });
  if (!notice) throw notFound('Notice not found');
  if (notice.status !== 'draft') throw badRequest('A published notice cannot be edited');
  if (!canManageAll(a) && String(notice.createdBy) !== String(a.user._id)) throw forbidden('Only the person who wrote this notice can change it');
  const body = NoticeBody.partial().parse(req.body);
  if (body.audience) await assertAudience(a, body.audience);
  notice.set(body);
  await notice.save();
  res.json(notice);
});

noticesRouter.post('/:id/publish', async (req, res) => {
  const a = ctx(req);
  const notice = await Notice.findOne({ _id: req.params.id, schoolId: a.school._id });
  if (!notice) throw notFound('Notice not found');
  if (!canManageAll(a) && String(notice.createdBy) !== String(a.user._id)) throw forbidden('Only the person who wrote this notice can change it');
  if (notice.status === 'published') throw badRequest('Already published');
  await assertAudience(a, { type: notice.audience!.type as any, ids: (notice.audience!.ids ?? []).map(String) });
  const { sendWhatsApp } = z.object({ sendWhatsApp: z.boolean().default(true) }).parse(req.body ?? {});
  notice.status = 'published';
  notice.publishedAt = new Date();
  await notice.save();
  // Parents can always read it via the bot; the broadcast is optional to save costs (blueprint §11).
  if (sendWhatsApp) await enqueue('broadcasts', 'notice', { noticeId: String(notice._id) });
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'notice.publish', entity: 'Notice', entityId: notice._id, after: { sendWhatsApp } });
  res.json(notice);
});
