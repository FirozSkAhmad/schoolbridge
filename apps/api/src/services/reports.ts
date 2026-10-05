import { z } from 'zod';
import { dateRange, daysInMonth, formatDateShort, percent, sectionLabel, todayIn } from '@schoolbridge/shared';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { AttendanceRecord, AttendanceSession, Exam, Guardian, Mark, MessageLog, Notice, Section, Student } from '../models/index.js';
import type { AuthContext } from '../middleware/auth.js';
import { nowHHMM } from './attendance.js';
import { audienceSectionIds, withLiveStats } from './notices.js';

export interface Report {
  title: string;
  subtitle: string;
  headers: string[];
  rows: (string | number)[][];
  /** Extra structured data for the dashboard UI. */
  meta?: Record<string, unknown>;
}

const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Filters = z.object({ floorId: objectId.optional(), sectionId: objectId.optional() });

const fmtTime = (d: Date | null | undefined, tz: string) =>
  d ? new Date(d).toLocaleTimeString('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase() : '';

async function scopedSections(a: AuthContext, f: z.infer<typeof Filters>) {
  const q: Record<string, unknown> = { schoolId: a.school._id };
  if (!a.scope.all) q._id = { $in: a.scope.sectionIds };
  if (f.floorId) q.floorId = f.floorId;
  if (f.sectionId) {
    if (!a.scope.all && !a.scope.sectionIds.includes(f.sectionId)) throw forbidden('This section is not assigned to you');
    q._id = f.sectionId;
  }
  const sections = await Section.find(q).lean();
  return sections.sort((x, y) => Number(x.grade) - Number(y.grade) || x.name.localeCompare(y.name));
}

async function primaryPhones(studentIds: unknown[]) {
  const guardians = await Guardian.find({ studentIds: { $in: studentIds } }).lean();
  const map = new Map<string, string>();
  for (const g of guardians.sort((x, y) => Number(x.primary) - Number(y.primary))) {
    for (const sid of g.studentIds) map.set(String(sid), g.phone);
  }
  return map;
}

/** Period teachers only see today's daily summary for their sections (blueprint §4). */
export function assertReportAllowed(a: AuthContext, name: string, q: Record<string, unknown>) {
  const onlyPeriod = a.roles.every((r) => r === 'period_teacher');
  if (!onlyPeriod) return;
  const today = todayIn(a.school.timezone ?? 'Asia/Kolkata');
  if (name !== 'daily' || (q.date && q.date !== today)) throw forbidden('You can see today’s attendance summary for your sections only');
}

// ---------- Daily attendance summary ----------
export async function dailyReport(a: AuthContext, query: unknown): Promise<Report> {
  const tz = a.school.timezone ?? 'Asia/Kolkata';
  const q = Filters.extend({ date: date.optional() }).parse(query);
  const d = q.date ?? todayIn(tz);
  const sections = await scopedSections(a, q);
  const ids = sections.map((s) => s._id);
  const [students, sessions] = await Promise.all([
    Student.find({ schoolId: a.school._id, sectionId: { $in: ids }, active: true }, 'sectionId').lean(),
    AttendanceSession.find({ schoolId: a.school._id, sectionId: { $in: ids }, date: d }).populate('takenBy', 'name').lean(),
  ]);
  const strength = new Map<string, number>();
  students.forEach((s) => strength.set(String(s.sectionId), (strength.get(String(s.sectionId)) ?? 0) + 1));
  const bySection = new Map(sessions.map((s) => [String(s.sectionId), s]));
  const rows = sections.map((s) => {
    const sess = bySection.get(String(s._id));
    const submitted = sess && sess.status !== 'draft';
    const c = sess?.counts ?? { present: 0, absent: 0, late: 0 };
    const marked = c.present + c.absent + c.late;
    return {
      submitted: Boolean(submitted),
      row: [
        sectionLabel(s),
        strength.get(String(s._id)) ?? 0,
        submitted ? c.present : '',
        submitted ? c.absent : '',
        submitted ? c.late : '',
        submitted ? percent(c.present + c.late, marked) : '',
        submitted ? ((sess!.takenBy as any)?.name ?? '') : 'NOT MARKED',
        submitted ? fmtTime(sess!.submittedAt, tz) : '',
      ],
    };
  });
  // Sections not marked yet go to the top.
  rows.sort((x, y) => Number(x.submitted) - Number(y.submitted));
  const done = sessions.filter((s) => s.status !== 'draft');
  const tot = done.reduce((t, s) => ({ p: t.p + (s.counts?.present ?? 0) + (s.counts?.late ?? 0), a: t.a + (s.counts?.absent ?? 0) }), { p: 0, a: 0 });
  return {
    title: 'Daily attendance summary',
    subtitle: `${a.school.name} · ${formatDateShort(d)} ${d.slice(0, 4)} · ${done.length} of ${sections.length} sections marked · ${percent(tot.p, tot.p + tot.a)}% present`,
    headers: ['Class', 'Strength', 'Present', 'Absent', 'Late', '%', 'Marked by', 'Submitted at'],
    rows: rows.map((r) => r.row),
    meta: { date: d, present: tot.p, absent: tot.a, sectionsMarked: done.length, sectionsTotal: sections.length },
  };
}

// ---------- Monthly register ----------
export async function monthlyRegister(a: AuthContext, query: unknown): Promise<Report> {
  const q = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), sectionId: objectId }).parse(query);
  const [section] = await scopedSections(a, { sectionId: q.sectionId });
  if (!section) throw notFound('Section not found');
  const days = daysInMonth(q.month);
  const [students, records, sessions] = await Promise.all([
    Student.find({ schoolId: a.school._id, sectionId: section._id, active: true }).sort({ rollNo: 1 }).lean(),
    AttendanceRecord.find({ schoolId: a.school._id, sectionId: section._id, date: { $gte: days[0], $lte: days[days.length - 1] } }, 'studentId date status').lean(),
    AttendanceSession.find({ schoolId: a.school._id, sectionId: section._id, date: { $gte: days[0], $lte: days[days.length - 1] }, status: { $ne: 'draft' } }, 'date').lean(),
  ]);
  const workingDays = new Set(sessions.map((s) => s.date));
  const grid = new Map(records.map((r) => [`${r.studentId}|${r.date}`, r.status]));
  const rows = students.map((s) => {
    let p = 0,
      ab = 0,
      l = 0;
    const cells = days.map((d) => {
      const st = grid.get(`${s._id}|${d}`) ?? '';
      if (st === 'P') p++;
      else if (st === 'A') ab++;
      else if (st === 'L') l++;
      return st;
    });
    return [s.rollNo, s.name, ...cells, p, ab, l, percent(p + l, p + ab + l)];
  });
  return {
    title: `Attendance register · Class ${sectionLabel(section)}`,
    subtitle: `${a.school.name} · ${new Date(`${q.month}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })} · ${workingDays.size} working days`,
    headers: ['Roll', 'Name', ...days.map((d) => String(Number(d.slice(8)))), 'P', 'A', 'L', '%'],
    rows,
    meta: { workingDays: [...workingDays].sort() },
  };
}

// ---------- Low attendance ----------
async function studentRates(a: AuthContext, from: string, to: string, f: z.infer<typeof Filters>) {
  const sections = await scopedSections(a, f);
  const secById = new Map(sections.map((s) => [String(s._id), s]));
  const students = await Student.find({ schoolId: a.school._id, sectionId: { $in: sections.map((s) => s._id) }, active: true }).lean();
  const records = await AttendanceRecord.find(
    { schoolId: a.school._id, sectionId: { $in: sections.map((s) => s._id) }, date: { $gte: from, $lte: to } },
    'studentId date status',
  ).lean();
  const byStudent = new Map<string, { date: string; status: string }[]>();
  records.forEach((r) => {
    const k = String(r.studentId);
    if (!byStudent.has(k)) byStudent.set(k, []);
    byStudent.get(k)!.push({ date: r.date, status: r.status });
  });
  return { students, secById, byStudent };
}

export async function lowAttendance(a: AuthContext, query: unknown): Promise<Report> {
  const tz = a.school.timezone ?? 'Asia/Kolkata';
  const q = Filters.extend({ from: date.optional(), to: date.optional(), threshold: z.coerce.number().min(1).max(100).optional() }).parse(query);
  const to = q.to ?? todayIn(tz);
  const from = q.from ?? `${to.slice(0, 7)}-01`;
  const threshold = q.threshold ?? a.school.settings?.lowAttendanceThreshold ?? 75;
  const { students, secById, byStudent } = await studentRates(a, from, to, q);
  const phones = await primaryPhones(students.map((s) => s._id));
  const rows = students
    .map((s) => {
      const recs = byStudent.get(String(s._id)) ?? [];
      const present = recs.filter((r) => r.status !== 'A').length;
      return { s, days: recs.length, present, pct: percent(present, recs.length) };
    })
    .filter((x) => x.days > 0 && x.pct < threshold)
    .sort((x, y) => x.pct - y.pct)
    .map((x) => [sectionLabel(secById.get(String(x.s.sectionId))!), x.s.rollNo, x.s.name, x.days, x.present, x.days - x.present, x.pct, phones.get(String(x.s._id)) ?? '']);
  return {
    title: `Students below ${threshold}% attendance`,
    subtitle: `${a.school.name} · ${formatDateShort(from)} to ${formatDateShort(to)} ${to.slice(0, 4)} · ${rows.length} students`,
    headers: ['Class', 'Roll', 'Name', 'Days', 'Present', 'Absent', '%', 'Parent phone'],
    rows,
  };
}

// ---------- Chronic absentees ----------
export async function chronicAbsentees(a: AuthContext, query: unknown): Promise<Report> {
  const tz = a.school.timezone ?? 'Asia/Kolkata';
  const q = Filters.extend({ from: date.optional(), to: date.optional(), minDays: z.coerce.number().int().min(2).optional() }).parse(query);
  const to = q.to ?? todayIn(tz);
  const from = q.from ?? `${to.slice(0, 7)}-01`;
  const minDays = q.minDays ?? 3;
  const { students, secById, byStudent } = await studentRates(a, from, to, q);
  const phones = await primaryPhones(students.map((s) => s._id));
  const rows: (string | number)[][] = [];
  for (const s of students) {
    // Consecutive = consecutive marked school days for that student (holidays and Sundays have no record).
    const recs = (byStudent.get(String(s._id)) ?? []).sort((x, y) => x.date.localeCompare(y.date));
    let best = { len: 0, from: '', to: '' };
    let cur = { len: 0, from: '', to: '' };
    for (const r of recs) {
      if (r.status === 'A') {
        cur = cur.len ? { ...cur, len: cur.len + 1, to: r.date } : { len: 1, from: r.date, to: r.date };
        if (cur.len > best.len) best = { ...cur };
      } else cur = { len: 0, from: '', to: '' };
    }
    const ongoing = recs.length > 0 && recs[recs.length - 1].status === 'A' && best.to === recs[recs.length - 1].date;
    if (best.len >= minDays) {
      rows.push([sectionLabel(secById.get(String(s.sectionId))!), s.rollNo, s.name, best.len, formatDateShort(best.from), formatDateShort(best.to), ongoing ? 'Yes' : 'No', phones.get(String(s._id)) ?? '']);
    }
  }
  rows.sort((x, y) => Number(y[3]) - Number(x[3]));
  return {
    title: `Absent ${minDays}+ days in a row`,
    subtitle: `${a.school.name} · ${formatDateShort(from)} to ${formatDateShort(to)} ${to.slice(0, 4)}`,
    headers: ['Class', 'Roll', 'Name', 'Days in a row', 'From', 'To', 'Still absent', 'Parent phone'],
    rows,
  };
}

// ---------- Teacher compliance ----------
export async function teacherCompliance(a: AuthContext, query: unknown): Promise<Report> {
  const tz = a.school.timezone ?? 'Asia/Kolkata';
  const q = Filters.extend({ from: date.optional(), to: date.optional() }).parse(query);
  const to = q.to ?? todayIn(tz);
  const from = q.from ?? `${to.slice(0, 7)}-01`;
  if (dateRange(from, to).length > 92) throw badRequest('Choose a range of 3 months or less');
  const cutoff = a.school.settings?.attendanceCutoff ?? '10:00';
  const sections = await scopedSections(a, q);
  // School days = days on which any section in the school submitted attendance.
  const allSessions = await AttendanceSession.find({ schoolId: a.school._id, date: { $gte: from, $lte: to }, status: { $ne: 'draft' } })
    .populate('takenBy', 'name')
    .lean();
  const schoolDays = [...new Set(allSessions.map((s) => s.date))].sort();
  const byKey = new Map(allSessions.map((s) => [`${s.sectionId}|${s.date}`, s]));
  const rows: (string | number)[][] = [];
  let late = 0,
    missed = 0;
  for (const d of schoolDays) {
    for (const s of sections) {
      const sess = byKey.get(`${s._id}|${d}`);
      if (!sess) {
        missed++;
        rows.push([formatDateShort(d), sectionLabel(s), '', '', 'Not marked']);
        continue;
      }
      const isLate = sess.submittedAt && nowHHMM(tz, sess.submittedAt) > cutoff;
      if (isLate) late++;
      rows.push([formatDateShort(d), sectionLabel(s), (sess.takenBy as any)?.name ?? '', fmtTime(sess.submittedAt, tz), isLate ? 'Late' : 'On time']);
    }
  }
  // Problems first.
  const rank = (st: unknown) => (st === 'Not marked' ? 0 : st === 'Late' ? 1 : 2);
  rows.sort((x, y) => rank(x[4]) - rank(y[4]));
  return {
    title: 'Teacher compliance',
    subtitle: `${a.school.name} · ${formatDateShort(from)} to ${formatDateShort(to)} ${to.slice(0, 4)} · cutoff ${cutoff} · ${late} late, ${missed} not marked`,
    headers: ['Date', 'Class', 'Marked by', 'Submitted at', 'Status'],
    rows,
    meta: { late, missed, schoolDays: schoolDays.length },
  };
}

// ---------- Marks summary ----------
export async function marksSummary(a: AuthContext, query: unknown): Promise<Report> {
  const q = Filters.extend({ examId: objectId }).parse(query);
  const exam = await Exam.findOne({ _id: q.examId, schoolId: a.school._id }).lean();
  if (!exam) throw notFound('Exam not found');
  const sections = await scopedSections(a, q);
  const marks = await Mark.find({ schoolId: a.school._id, examId: exam._id, sectionId: { $in: sections.map((s) => s._id) }, published: true }).lean();
  const students = new Map((await Student.find({ _id: { $in: marks.map((m) => m.studentId) } }, 'name rollNo').lean()).map((s) => [String(s._id), s]));
  const rows: (string | number)[][] = [];
  for (const s of sections) {
    const ms = marks.filter((m) => String(m.sectionId) === String(s._id));
    if (!ms.length) continue;
    for (const sub of exam.subjects) {
      const vals = ms
        .map((m) => ({ m, sc: m.scores.find((x) => x.subjectCode === sub.code) }))
        .filter((x) => x.sc && !x.sc.absent && x.sc.marks !== null && x.sc.marks !== undefined) as { m: (typeof ms)[number]; sc: { marks: number } }[];
      if (!vals.length) continue;
      const avg = Math.round((vals.reduce((t, v) => t + v.sc.marks, 0) / vals.length) * 10) / 10;
      const passed = vals.filter((v) => v.sc.marks >= (sub.passMarks ?? 0)).length;
      const top = vals.reduce((b, v) => (v.sc.marks > b.sc.marks ? v : b));
      rows.push([sectionLabel(s), sub.name ?? sub.code ?? '', sub.maxMarks ?? '', avg, percent(passed, vals.length), top.sc.marks, students.get(String(top.m.studentId))?.name ?? '', vals.length - passed]);
    }
    const best = [...ms].sort((x, y) => (y.percentage ?? 0) - (x.percentage ?? 0))[0];
    rows.push([sectionLabel(s), 'OVERALL', '', Math.round((ms.reduce((t, m) => t + (m.percentage ?? 0), 0) / ms.length) * 10) / 10 + '%', '', `${best.percentage}%`, students.get(String(best.studentId))?.name ?? '', '']);
  }
  return {
    title: `Marks summary · ${exam.name}`,
    subtitle: `${a.school.name} · published results only`,
    headers: ['Class', 'Subject', 'Max', 'Average', 'Pass %', 'Highest', 'Topper', 'Below pass'],
    rows,
  };
}

// ---------- WhatsApp delivery log ----------
export async function messageReport(a: AuthContext, query: unknown): Promise<Report> {
  const tz = a.school.timezone ?? 'Asia/Kolkata';
  const q = z.object({ from: date.optional(), to: date.optional(), status: z.string().optional(), type: z.string().optional() }).parse(query);
  const to = q.to ?? todayIn(tz);
  const from = q.from ?? to;
  const start = new Date(`${from}T00:00:00+05:30`);
  const end = new Date(`${to}T23:59:59.999+05:30`);
  const filter: Record<string, unknown> = { schoolId: a.school._id, 'timestamps.queued': { $gte: start, $lte: end } };
  if (!a.scope.all) filter.sectionId = { $in: a.scope.sectionIds };
  if (q.status) filter.status = q.status;
  if (q.type) filter.type = q.type;
  else filter.type = { $nin: ['bot_reply', 'otp'] };
  const logs = await MessageLog.find(filter).sort({ 'timestamps.queued': -1 }).limit(5000).populate('studentId', 'name').lean();
  const counts = { queued: 0, sent: 0, delivered: 0, read: 0, failed: 0 } as Record<string, number>;
  logs.forEach((l) => (counts[l.status ?? 'queued'] = (counts[l.status ?? 'queued'] ?? 0) + 1));
  const typeLabel: Record<string, string> = { absence_alert: 'Absence alert', result_published: 'Result', notice: 'Notice' };
  return {
    title: 'WhatsApp delivery log',
    subtitle: `${a.school.name} · ${formatDateShort(from)} to ${formatDateShort(to)} · ${logs.length} messages · ${counts.delivered + counts.read} delivered · ${counts.read} read · ${counts.failed} failed`,
    headers: ['Time', 'Type', 'Student', 'Parent phone', 'Status', 'Problem'],
    rows: logs.map((l) => [
      `${formatDateShort(todayIn(tz, l.timestamps!.queued!))} ${fmtTime(l.timestamps?.queued, tz)}`,
      typeLabel[l.type ?? ''] ?? l.type ?? '',
      (l.studentId as any)?.name ?? '',
      l.phone ?? '',
      l.status ?? '',
      l.error?.title ?? '',
    ]),
    meta: { counts },
  };
}

// ---------- Notice reach ----------
export async function noticeReach(a: AuthContext, query: unknown): Promise<Report> {
  const q = z.object({ from: date.optional(), to: date.optional() }).parse(query);
  const filter: Record<string, unknown> = { schoolId: a.school._id, status: 'published' };
  if (q.from || q.to) {
    filter.publishedAt = {
      ...(q.from ? { $gte: new Date(`${q.from}T00:00:00+05:30`) } : {}),
      ...(q.to ? { $lte: new Date(`${q.to}T23:59:59.999+05:30`) } : {}),
    };
  }
  let notices = await Notice.find(filter).sort({ publishedAt: -1 }).limit(500).lean();
  if (!a.scope.all) {
    const mine = new Set(a.scope.sectionIds);
    const visible = [];
    for (const n of notices) {
      const secs = await audienceSectionIds(a.school._id, n.audience as any);
      if (secs.some((s) => mine.has(s))) visible.push(n);
    }
    notices = visible;
  }
  notices = await withLiveStats(notices);
  const tz = a.school.timezone ?? 'Asia/Kolkata';
  return {
    title: 'Notice reach',
    subtitle: `${a.school.name} · ${notices.length} notices`,
    headers: ['Published', 'Title', 'Audience', 'Recipients', 'Sent', 'Delivered', 'Read', 'Failed'],
    rows: notices.map((n) => [
      n.publishedAt ? formatDateShort(todayIn(tz, n.publishedAt)) : '',
      n.title,
      n.audience?.type === 'school' ? 'Whole school' : `${n.audience?.ids?.length ?? 0} ${n.audience?.type}(s)`,
      n.stats?.recipients ?? 0,
      n.stats?.sent ?? 0,
      n.stats?.delivered ?? 0,
      n.stats?.read ?? 0,
      n.stats?.failed ?? 0,
    ]),
  };
}

export const REPORTS: Record<string, (a: AuthContext, q: unknown) => Promise<Report>> = {
  daily: dailyReport,
  'monthly-register': monthlyRegister,
  'low-attendance': lowAttendance,
  'chronic-absentees': chronicAbsentees,
  'teacher-compliance': teacherCompliance,
  'marks-summary': marksSummary,
  messages: messageReport,
  'notice-reach': noticeReach,
};
