import type { Types } from 'mongoose';
import { compareSections, formatDateLong, sectionLabel, todayIn, type AttendanceStatus } from '@schoolbridge/shared';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { AttendanceRecord, AttendanceSession, Guardian, School, Section, Student, audit, type SchoolDoc } from '../models/index.js';
import { canIn, grantFilter, type AuthContext } from '../middleware/auth.js';
import { queueMessage } from './messaging.js';
import { enqueue, jobIdFor, queue } from './queue.js';
import { template } from './whatsapp/templates.js';

export const absenceKey = (schoolId: unknown, date: string, studentId: unknown) => `${schoolId}:${date}:${studentId}:absence`;

export function nowHHMM(tz: string, now = new Date()) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
}

export function resolveDate(school: SchoolDoc, date?: string) {
  const today = todayIn(school.timezone ?? 'Asia/Kolkata');
  const d = date || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw badRequest('Date must be YYYY-MM-DD');
  if (d > today) throw badRequest('Attendance cannot be taken for a future date');
  return { date: d, today, isToday: d === today };
}

/** Section + active students + any saved statuses. */
export async function loadSectionAttendance(a: AuthContext, sectionId: string, date: string) {
  const section = await Section.findOne({ _id: sectionId, schoolId: a.school._id }).lean();
  if (!section) throw notFound('Section not found');
  const [students, session, records] = await Promise.all([
    Student.find({ schoolId: a.school._id, sectionId, active: true }).sort({ rollNo: 1 }).lean(),
    AttendanceSession.findOne({ schoolId: a.school._id, sectionId, date }).lean(),
    AttendanceRecord.find({ schoolId: a.school._id, sectionId, date }).lean(),
  ]);
  const byStudent = new Map(records.map((r) => [String(r.studentId), r]));
  return {
    section: { _id: section._id, grade: section.grade, name: section.name, label: sectionLabel(section) },
    date,
    session,
    students: students.map((s) => {
      const r = byStudent.get(String(s._id));
      return {
        _id: s._id,
        rollNo: s.rollNo,
        name: s.name,
        gender: s.gender,
        photoUrl: s.photoUrl,
        status: (r?.status ?? null) as AttendanceStatus | null,
        recordId: r?._id ?? null,
        alert: r?.alert ?? null,
      };
    }),
  };
}

export function assertCanTake(a: AuthContext, sectionId: string, isToday: boolean) {
  const take = canIn(a, 'attendance.take', sectionId);
  const correct = canIn(a, 'attendance.correct', sectionId);
  if (!take && !correct) throw forbidden('This class is not assigned to you');
  if (!isToday && !a.access['attendance.correct']?.all) throw forbidden('Only someone who can correct attendance for the whole school can change another day');
}

/** Can this user change a submitted record? (blueprint §4) */
export function canEditSubmitted(a: AuthContext, sectionId: string, isToday: boolean, alertsAt?: Date | null, now = new Date()) {
  if (canIn(a, 'attendance.correct', sectionId) && (isToday || a.access['attendance.correct']!.all)) return true;
  // Whoever took it can still fix a mistake before the alerts go out.
  return canIn(a, 'attendance.take', sectionId) && isToday && Boolean(alertsAt && now < alertsAt);
}

interface RecordInput {
  studentId: string;
  status: AttendanceStatus;
}

async function upsertRecords(a: AuthContext, sessionId: Types.ObjectId, sectionId: string, date: string, records: RecordInput[]) {
  const studentIds = new Set(
    (await Student.find({ schoolId: a.school._id, sectionId, active: true }, '_id').lean()).map((s) => String(s._id)),
  );
  for (const r of records) {
    if (!studentIds.has(r.studentId)) throw badRequest(`Student ${r.studentId} is not in this section`);
  }
  const existing = new Map(
    (await AttendanceRecord.find({ schoolId: a.school._id, sectionId, date }, 'studentId status').lean()).map((r) => [String(r.studentId), r]),
  );
  const now = new Date();
  const ops: any[] = [];
  for (const r of records) {
    const prev = existing.get(r.studentId);
    if (prev && prev.status === r.status) continue;
    const entry = { status: r.status, by: a.user._id, at: now };
    if (prev) {
      ops.push({ updateOne: { filter: { _id: prev._id }, update: { $set: { status: r.status, sessionId }, $push: { history: entry } } } });
    } else {
      ops.push({
        insertOne: {
          document: { schoolId: a.school._id, sessionId, sectionId, studentId: r.studentId, date, status: r.status, history: [entry], alert: { cancelled: false } },
        },
      });
    }
  }
  if (ops.length) await AttendanceRecord.bulkWrite(ops, { ordered: false });
}

async function refreshCounts(schoolId: unknown, sectionId: string, date: string) {
  const recs = await AttendanceRecord.find({ schoolId, sectionId, date }, 'status').lean();
  const counts = { present: 0, absent: 0, late: 0 };
  recs.forEach((r) => (r.status === 'P' ? counts.present++ : r.status === 'A' ? counts.absent++ : counts.late++));
  await AttendanceSession.updateOne({ schoolId, sectionId, date }, { counts });
  return counts;
}

export async function saveDraft(a: AuthContext, sectionId: string, dateIn: string | undefined, records: RecordInput[]) {
  const { date, isToday } = resolveDate(a.school, dateIn);
  assertCanTake(a, sectionId, isToday);
  const session = await AttendanceSession.findOneAndUpdate(
    { schoolId: a.school._id, sectionId, date },
    { $setOnInsert: { schoolId: a.school._id, sectionId, date, status: 'draft', takenBy: a.user._id } },
    { upsert: true, new: true },
  );
  if (session!.status !== 'draft') throw badRequest('Attendance is already submitted. Use corrections to change it.');
  await upsertRecords(a, session!._id, sectionId, date, records);
  await refreshCounts(a.school._id, sectionId, date);
  return loadSectionAttendance(a, sectionId, date);
}

export async function submitAttendance(a: AuthContext, sectionId: string, dateIn: string | undefined, records?: RecordInput[]) {
  const { date, isToday } = resolveDate(a.school, dateIn);
  assertCanTake(a, sectionId, isToday);
  let session = await AttendanceSession.findOne({ schoolId: a.school._id, sectionId, date });
  if (session && session.status !== 'draft') {
    // Re-submitting (e.g. an offline device syncing late) applies the differences as corrections.
    if (records?.length) {
      for (const r of records) {
        const rec = await AttendanceRecord.findOne({ schoolId: a.school._id, studentId: r.studentId, date });
        if (rec && rec.status !== r.status) await correctRecord(a, String(rec._id), r.status, 'Re-submitted');
      }
    }
    return { ...(await loadSectionAttendance(a, sectionId, date)), alertsAt: session.alertsAt };
  }
  if (!session) {
    session = await AttendanceSession.create({ schoolId: a.school._id, sectionId, date, status: 'draft', takenBy: a.user._id });
  }
  if (records?.length) await upsertRecords(a, session._id, sectionId, date, records);

  const students = await Student.find({ schoolId: a.school._id, sectionId, active: true }, '_id').lean();
  const marked = await AttendanceRecord.find({ schoolId: a.school._id, sectionId, date }, 'studentId').lean();
  const markedIds = new Set(marked.map((m) => String(m.studentId)));
  const unmarked = students.filter((s) => !markedIds.has(String(s._id)));
  if (unmarked.length) throw badRequest(`${unmarked.length} student(s) are not marked yet`, { unmarked: unmarked.map((s) => s._id) });

  const delayMin = a.school.settings?.alertDelayMinutes ?? 10;
  const now = new Date();
  const alertsAt = new Date(now.getTime() + delayMin * 60_000);
  session.status = 'submitted';
  session.submittedAt = now;
  session.takenBy = a.user._id;
  session.alertsAt = alertsAt;
  await session.save();
  await refreshCounts(a.school._id, sectionId, date);

  // Alerts only go out for today's attendance, never for back-filled days.
  if (isToday) {
    const absent = await AttendanceRecord.find({ schoolId: a.school._id, sectionId, date, status: 'A' });
    for (const rec of absent) await scheduleAlert(rec, alertsAt);
  }
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'attendance.submit', entity: 'AttendanceSession', entityId: session._id, after: { date, sectionId } });
  return { ...(await loadSectionAttendance(a, sectionId, date)), alertsAt: isToday ? alertsAt : null };
}

async function scheduleAlert(rec: InstanceType<typeof AttendanceRecord>, at: Date) {
  const key = absenceKey(rec.schoolId, rec.date, rec.studentId);
  const jobId = jobIdFor(key);
  const delay = Math.max(0, at.getTime() - Date.now());
  // A finished job with the same ID would make add() a no-op; drop it so a fresh schedule wins.
  // MessageLog idempotency still stops a second alert to the same parent on the same day.
  const old = await queue('alerts').getJob(jobId);
  if (old && !(await old.isDelayed())) await old.remove().catch(() => undefined);
  await enqueue('alerts', 'absence-alert', { recordId: String(rec._id) }, { jobId, delay });
  rec.alert = { jobId, scheduledFor: at, cancelled: false, sentAt: rec.alert?.sentAt };
  await rec.save();
}

async function cancelAlert(rec: InstanceType<typeof AttendanceRecord>) {
  if (!rec.alert?.jobId) return false;
  const job = await queue('alerts').getJob(rec.alert.jobId);
  let removed = false;
  if (job && (await job.isDelayed())) {
    await job.remove();
    removed = true;
  }
  if (!rec.alert.sentAt) {
    rec.set('alert.cancelled', true);
    await rec.save();
  }
  return removed;
}

export async function correctRecord(a: AuthContext, recordId: string, status: AttendanceStatus, reason?: string) {
  const rec = await AttendanceRecord.findOne({ _id: recordId, schoolId: a.school._id });
  if (!rec) throw notFound('Attendance record not found');
  const session = await AttendanceSession.findById(rec.sessionId);
  const { isToday } = resolveDate(a.school, rec.date);
  if (session?.status === 'draft') {
    assertCanTake(a, String(rec.sectionId), isToday);
  } else if (!canEditSubmitted(a, String(rec.sectionId), isToday, session?.alertsAt)) {
    throw forbidden('You can no longer change this attendance. Ask the class teacher or principal.');
  }
  if (rec.status === status) return rec;
  const before = rec.status;
  rec.status = status;
  rec.history.push({ status, by: a.user._id, at: new Date(), reason });
  await rec.save();
  await refreshCounts(a.school._id, String(rec.sectionId), rec.date);

  if (session?.status === 'submitted' && isToday) {
    if (status === 'A') {
      // Marked absent after submit: alert at the end of the grace window, or now if it has passed.
      const at = session.alertsAt && session.alertsAt > new Date() ? session.alertsAt : new Date();
      if (!rec.alert?.sentAt) await scheduleAlert(rec, at);
    } else if (before === 'A') {
      const cancelled = await cancelAlert(rec);
      logger.info({ recordId, cancelled }, 'absence corrected');
    }
  }
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'attendance.correct', entity: 'AttendanceRecord', entityId: rec._id, before: { status: before }, after: { status, reason } });
  return rec;
}

/** Worker: runs when the grace window ends. */
export async function processAbsenceAlert(recordId: string) {
  const rec = await AttendanceRecord.findById(recordId);
  if (!rec || rec.status !== 'A' || rec.alert?.cancelled || rec.alert?.sentAt) return { skipped: true };
  const [student, school] = await Promise.all([Student.findById(rec.studentId).lean(), School.findById(rec.schoolId)]);
  if (!student || !school) return { skipped: true };
  const section = await Section.findById(rec.sectionId).lean();
  let guardians = await Guardian.find({ _id: { $in: student.guardianIds }, schoolId: school._id }).lean();
  if (school.settings?.requireOptIn) guardians = guardians.filter((g) => g.whatsappOptIn?.at);
  if (!school.settings?.alertBothGuardians) {
    guardians = guardians.sort((x, y) => Number(y.primary) - Number(x.primary)).slice(0, 1);
  }
  const key = absenceKey(rec.schoolId, rec.date, rec.studentId);
  let queued = 0;
  for (const g of guardians) {
    const log = await queueMessage({
      schoolId: school._id,
      guardianId: g._id,
      studentId: student._id,
      sectionId: rec.sectionId,
      phone: g.phone,
      type: 'absence_alert',
      refId: rec._id,
      idempotencyKey: `${key}:${g.phone}`,
      message: template(
        'absence_alert',
        [student.name, section ? sectionLabel(section) : '', formatDateLong(rec.date), school.name],
        { quickReplyPayloads: [`ATTENDANCE:${student._id}`, 'TALK'] },
      ),
    });
    if (log) queued++;
  }
  rec.set('alert.sentAt', new Date());
  await rec.save();
  return { queued };
}

/** Dashboard tiles for the sections in scope. */
export async function attendanceOverview(a: AuthContext, dateIn?: string) {
  const { date, isToday } = resolveDate(a.school, dateIn);
  const sections = await Section.find({ schoolId: a.school._id, ...grantFilter(a, 'dashboard.view', '_id') }).lean();
  const ids = sections.map((s) => s._id);
  const [students, sessions] = await Promise.all([
    Student.find({ schoolId: a.school._id, sectionId: { $in: ids }, active: true }, 'sectionId').lean(),
    AttendanceSession.find({ schoolId: a.school._id, sectionId: { $in: ids }, date }).populate('takenBy', 'name').lean(),
  ]);
  const strength = new Map<string, number>();
  students.forEach((s) => strength.set(String(s.sectionId), (strength.get(String(s.sectionId)) ?? 0) + 1));
  const bySection = new Map(sessions.map((s) => [String(s.sectionId), s]));
  const cutoff = a.school.settings?.attendanceCutoff ?? '10:00';
  const pastCutoff = !isToday || nowHHMM(a.school.timezone ?? 'Asia/Kolkata') >= cutoff;

  const tiles = sections
    .sort(compareSections)
    .map((s) => {
      const sess = bySection.get(String(s._id));
      const submitted = sess && sess.status !== 'draft';
      const counts = sess?.counts ?? { present: 0, absent: 0, late: 0 };
      const now = new Date();
      return {
        sectionId: s._id,
        label: sectionLabel(s),
        floorId: s.floorId,
        strength: strength.get(String(s._id)) ?? 0,
        status: submitted ? (sess!.alertsAt && sess!.alertsAt <= now ? 'alerts_sent' : 'submitted') : sess ? 'in_progress' : 'not_started',
        counts,
        takenBy: (sess?.takenBy as any)?.name ?? null,
        submittedAt: sess?.submittedAt ?? null,
        alertsAt: sess?.alertsAt ?? null,
        late: Boolean(submitted && sess!.submittedAt && nowHHMM(a.school.timezone ?? 'Asia/Kolkata', sess!.submittedAt) > cutoff),
      };
    });
  const done = tiles.filter((t) => t.status === 'submitted' || t.status === 'alerts_sent');
  const totals = done.reduce(
    (acc, t) => ({ present: acc.present + t.counts.present + t.counts.late, absent: acc.absent + t.counts.absent, strength: acc.strength + t.strength }),
    { present: 0, absent: 0, strength: 0 },
  );
  return {
    date,
    isToday,
    cutoff,
    pastCutoff,
    tiles,
    totals: {
      ...totals,
      percentage: totals.present + totals.absent ? Math.round((totals.present / (totals.present + totals.absent)) * 1000) / 10 : null,
      sectionsSubmitted: done.length,
      sectionsTotal: tiles.length,
    },
    unmarkedAfterCutoff: pastCutoff ? tiles.filter((t) => t.status === 'not_started' || t.status === 'in_progress').map((t) => t.label) : [],
  };
}
