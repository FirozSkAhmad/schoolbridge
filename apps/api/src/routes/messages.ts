import { Router } from 'express';
import { z } from 'zod';
import { todayIn } from '@schoolbridge/shared';
import { forbidden } from '../lib/errors.js';
import { MessageLog } from '../models/index.js';
import { ctx } from '../middleware/auth.js';

export const messagesRouter = Router();

/** WhatsApp message log (admin, floor in-charge, class teacher; blueprint §4). */
messagesRouter.get('/', async (req, res) => {
  const a = ctx(req);
  if (!a.roles.some((r) => r !== 'period_teacher')) throw forbidden();
  const q = z
    .object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      status: z.string().optional(),
      type: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(500).default(200),
    })
    .parse(req.query);
  const d = q.date ?? todayIn(a.school.timezone ?? 'Asia/Kolkata');
  const filter: Record<string, unknown> = {
    schoolId: a.school._id,
    'timestamps.queued': { $gte: new Date(`${d}T00:00:00+05:30`), $lte: new Date(`${d}T23:59:59.999+05:30`) },
  };
  if (!a.scope.all) filter.sectionId = { $in: a.scope.sectionIds };
  if (q.status) filter.status = q.status;
  filter.type = q.type ?? { $nin: ['otp'] };
  const logs = await MessageLog.find(filter)
    .sort({ 'timestamps.queued': -1 })
    .limit(q.limit)
    .populate('studentId', 'name rollNo')
    .populate('guardianId', 'name relation')
    .populate('sectionId', 'grade name')
    .lean();
  const counts: Record<string, number> = { queued: 0, sent: 0, delivered: 0, read: 0, failed: 0 };
  logs.forEach((l) => counts[l.status ?? 'queued']++);
  res.json({
    date: d,
    counts,
    messages: logs,
    // Parents whose alert failed: the office should phone them.
    callList: logs
      .filter((l) => l.status === 'failed' && l.type !== 'bot_reply')
      .map((l) => ({ phone: l.phone, parent: (l.guardianId as any)?.name, student: (l.studentId as any)?.name, reason: l.error?.title, type: l.type })),
  });
});
