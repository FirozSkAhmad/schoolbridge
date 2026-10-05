import { Router } from 'express';
import { z } from 'zod';
import { ATTENDANCE_STATUSES, sectionLabel } from '@schoolbridge/shared';
import { AttendanceSession, Section } from '../models/index.js';
import { ctx } from '../middleware/auth.js';
import {
  assertCanTake,
  attendanceOverview,
  canEditSubmitted,
  correctRecord,
  loadSectionAttendance,
  resolveDate,
  saveDraft,
  submitAttendance,
} from '../services/attendance.js';

export const attendanceRouter = Router();

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const Records = z.array(z.object({ studentId: objectId, status: z.enum(ATTENDANCE_STATUSES) })).max(200);

/** "Today" home: sections this user marks, with their status. */
attendanceRouter.get('/mine', async (req, res) => {
  const a = ctx(req);
  const { date } = resolveDate(a.school, req.query.date as string | undefined);
  // Teachers see the sections they take attendance for: their class and first-period sections.
  // Admins and floor in-charges see everything in scope (they also have the dashboard).
  const ids = a.scope.all
    ? undefined
    : a.scope.classSectionIds.length || a.scope.periodSectionIds.length
      ? [...new Set([...a.scope.classSectionIds, ...a.scope.periodSectionIds])]
      : a.scope.sectionIds;
  const sections = await Section.find({ schoolId: a.school._id, ...(ids ? { _id: { $in: ids } } : {}) }).lean();
  const sessions = await AttendanceSession.find({ schoolId: a.school._id, sectionId: { $in: sections.map((s) => s._id) }, date }).lean();
  const byId = new Map(sessions.map((s) => [String(s.sectionId), s]));
  const now = new Date();
  res.json({
    date,
    sections: sections
      .sort((x, y) => Number(x.grade) - Number(y.grade) || x.name.localeCompare(y.name))
      .map((s) => {
        const sess = byId.get(String(s._id));
        return {
          sectionId: s._id,
          label: sectionLabel(s),
          status: !sess ? 'not_started' : sess.status === 'draft' ? 'in_progress' : sess.alertsAt && sess.alertsAt <= now ? 'alerts_sent' : 'submitted',
          counts: sess?.counts ?? null,
          alertsAt: sess?.alertsAt ?? null,
        };
      }),
  });
});

attendanceRouter.get('/today', async (req, res) => {
  res.json(await attendanceOverview(ctx(req), req.query.date as string | undefined));
});

attendanceRouter.get('/sections/:sectionId', async (req, res) => {
  const a = ctx(req);
  const sectionId = objectId.parse(req.params.sectionId);
  const { date, isToday } = resolveDate(a.school, req.query.date as string | undefined);
  assertCanTake(a, sectionId, isToday);
  const data = await loadSectionAttendance(a, sectionId, date);
  res.json({
    ...data,
    canEdit: !data.session || data.session.status === 'draft' || canEditSubmitted(a, sectionId, isToday, data.session.alertsAt),
  });
});

attendanceRouter.put('/sections/:sectionId', async (req, res) => {
  const a = ctx(req);
  const sectionId = objectId.parse(req.params.sectionId);
  const body = z.object({ date: z.string().optional(), records: Records }).parse(req.body);
  res.json(await saveDraft(a, sectionId, body.date, body.records));
});

attendanceRouter.post('/sections/:sectionId/submit', async (req, res) => {
  const a = ctx(req);
  const sectionId = objectId.parse(req.params.sectionId);
  const body = z.object({ date: z.string().optional(), records: Records.optional() }).parse(req.body ?? {});
  res.json(await submitAttendance(a, sectionId, body.date, body.records));
});

attendanceRouter.patch('/records/:id', async (req, res) => {
  const a = ctx(req);
  const body = z.object({ status: z.enum(ATTENDANCE_STATUSES), reason: z.string().max(200).optional() }).parse(req.body);
  const rec = await correctRecord(a, objectId.parse(req.params.id), body.status, body.reason);
  res.json(rec);
});
