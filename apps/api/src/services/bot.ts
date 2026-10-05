import { formatDateShort, sectionLabel, todayIn } from '@schoolbridge/shared';
import { redis } from '../lib/redis.js';
import { AttendanceRecord, Exam, Guardian, Mark, School, Section, Student, type SchoolDoc } from '../models/index.js';
import { sendNow } from './messaging.js';
import { noticesForStudents } from './notices.js';
import { reportCardPdf } from './reportCard.js';
import type { OutboundMessage } from './whatsapp/client.js';

/**
 * Parent WhatsApp bot (blueprint §6.4).
 * Inputs are free text ("hi", "1", "notices") or interactive reply IDs ("menu:attendance", "child:<id>:attendance").
 */

export interface InboundText {
  phone: string; // E.164
  text?: string;
  replyId?: string; // interactive list/button reply id or template quick-reply payload
  schoolId?: string; // resolved from the receiving phone number ID, when known
}

interface Session {
  schoolId: string;
  guardianId: string;
  studentId?: string;
}

const SESSION_TTL = 30 * 60;
const sessionKey = (phone: string) => `bot:session:${phone}`;

async function getSession(phone: string): Promise<Session | null> {
  const s = await redis().get(sessionKey(phone));
  return s ? JSON.parse(s) : null;
}
async function setSession(phone: string, s: Session) {
  await redis().set(sessionKey(phone), JSON.stringify(s), 'EX', SESSION_TTL);
}

type Action = 'menu' | 'attendance' | 'report' | 'notices' | 'talk' | 'switch' | 'optin' | 'optout';

function parseIntent(input: InboundText): { action: Action; studentId?: string; examId?: string } {
  const id = input.replyId ?? '';
  if (id) {
    const [kind, a, b] = id.split(':');
    if (kind === 'menu') return { action: (a as Action) || 'menu' };
    if (kind === 'child') return { action: (b as Action) || 'menu', studentId: a };
    if (kind === 'exam') return { action: 'report', examId: a, studentId: b };
    if (kind === 'ATTENDANCE') return { action: 'attendance', studentId: a };
    if (kind === 'RESULT') return { action: 'report', examId: a, studentId: b };
    if (kind === 'TALK') return { action: 'talk' };
  }
  const t = (input.text ?? id).trim().toLowerCase();
  if (/^(stop|unsubscribe)$/.test(t)) return { action: 'optout' };
  if (/^(yes|start|subscribe)$/.test(t)) return { action: 'optin' };
  if (/^(1|attendance)\b/.test(t) || t === 'check attendance') return { action: 'attendance' };
  if (/^(2|report|report card|result|results|marks)\b/.test(t) || t === 'view report card') return { action: 'report' };
  if (/^(3|notice|notices)\b/.test(t)) return { action: 'notices' };
  if (/^(4|talk|talk to school|contact|office)\b/.test(t)) return { action: 'talk' };
  if (/^(5|switch|change child|child)\b/.test(t)) return { action: 'switch' };
  return { action: 'menu' };
}

export async function handleInbound(input: InboundText) {
  const replies: OutboundMessage[] = [];
  const say = (m: OutboundMessage) => replies.push(m);

  const guardians = await Guardian.find({ phone: input.phone, ...(input.schoolId ? { schoolId: input.schoolId } : {}) });
  const guardian = guardians[0];
  if (!guardian) {
    const school = input.schoolId ? await School.findById(input.schoolId).lean() : null;
    say({
      kind: 'text',
      body: `This number is not registered with ${school?.name ?? 'the school'}. Please contact the school office${school?.phone ? ` on ${school.phone}` : ''}.`,
    });
    await flush(input.phone, null, replies);
    return replies;
  }
  const school = (await School.findById(guardian.schoolId))!;
  const students = await Student.find({ _id: { $in: guardian.studentIds }, schoolId: school._id, active: true }).sort({ name: 1 }).lean();
  let session = await getSession(input.phone);
  if (!session || session.schoolId !== String(school._id)) session = { schoolId: String(school._id), guardianId: String(guardian._id) };

  const intent = parseIntent(input);

  if (intent.action === 'optout') {
    guardian.whatsappOptIn = undefined as any;
    await guardian.save();
    say({ kind: 'text', body: `You will no longer get WhatsApp alerts from ${school.name}. Reply YES any time to turn them back on.` });
    await flush(input.phone, guardian, replies);
    return replies;
  }
  if (intent.action === 'optin') {
    guardian.whatsappOptIn = { at: new Date(), source: 'whatsapp' };
    await guardian.save();
    say({ kind: 'text', body: `Thank you. You will now get attendance alerts, results and notices from ${school.name} on WhatsApp. Reply STOP any time to opt out.` });
  }

  if (!students.length) {
    say({ kind: 'text', body: `We could not find an active student linked to this number. Please contact ${school.name}.` });
    await flush(input.phone, guardian, replies);
    return replies;
  }

  // Resolve which child the parent means.
  if (intent.studentId && students.some((s) => String(s._id) === intent.studentId)) session.studentId = intent.studentId;
  if (students.length === 1) session.studentId = String(students[0]._id);
  const needsChild = ['attendance', 'report'].includes(intent.action);
  if ((needsChild && !session.studentId) || intent.action === 'switch') {
    const next = intent.action === 'switch' ? 'menu' : intent.action;
    say({
      kind: 'list',
      body: 'Which child?',
      button: 'Choose child',
      rows: students.map((s) => ({ id: `child:${s._id}:${next}`, title: s.name, description: `Roll ${s.rollNo}` })),
    });
    await setSession(input.phone, session);
    await flush(input.phone, guardian, replies);
    return replies;
  }
  const student = students.find((s) => String(s._id) === session!.studentId);

  switch (intent.action) {
    case 'optin':
    case 'menu':
      say(menu(guardian.name, students.length > 1 ? student?.name : undefined, students.length > 1));
      break;
    case 'attendance':
      say({ kind: 'text', body: await attendanceSummary(school, student!) });
      say(backToMenu());
      break;
    case 'report': {
      const exams = await publishedExamsFor(String(school._id), student!._id);
      if (!exams.length) {
        say({ kind: 'text', body: `No results have been published for ${student!.name} yet.` });
        say(backToMenu());
        break;
      }
      const examId = intent.examId && exams.some((e) => String(e._id) === intent.examId) ? intent.examId : exams.length === 1 ? String(exams[0]._id) : null;
      if (!examId) {
        say({
          kind: 'list',
          body: `Published results for ${student!.name}. Choose an exam:`,
          button: 'Choose exam',
          rows: exams.slice(0, 10).map((e) => ({ id: `exam:${e._id}:${student!._id}`, title: e.name, description: e.academicYear ?? '' })),
        });
        break;
      }
      const card = await reportCardPdf(school._id, String(student!._id), examId);
      if (!card) {
        say({ kind: 'text', body: 'That report card is not available.' });
        break;
      }
      say({ kind: 'document', file: card.buf, filename: card.filename, mimeType: 'application/pdf', caption: `${student!.name} · ${card.exam.name}` });
      say({
        kind: 'text',
        body: `${student!.name} · ${card.exam.name}\nTotal: ${card.mark.total} / ${card.mark.maxTotal}\nPercentage: ${card.mark.percentage}%\nGrade: ${card.mark.grade}`,
      });
      say(backToMenu());
      break;
    }
    case 'notices': {
      const notices = await noticesForStudents(school._id, [...new Set(students.map((s) => String(s.sectionId)))], 5);
      say({
        kind: 'text',
        body: notices.length
          ? `📢 Recent notices from ${school.name}\n\n` +
            notices
              .map((n) => `*${n.title}* (${formatDateShort(todayIn(school.timezone ?? 'Asia/Kolkata', n.publishedAt ?? new Date()))})\n${n.body}${n.attachmentUrl ? `\n${n.attachmentUrl}` : ''}`)
              .join('\n\n')
          : 'There are no notices right now.',
      });
      say(backToMenu());
      break;
    }
    case 'talk':
      say({
        kind: 'text',
        body: `📞 ${school.name} office\n${school.phone ?? 'Please visit the school office.'}\nHours: ${school.officeHours ?? ''}\n\nFor anything about attendance, please contact the class teacher.`,
      });
      say(backToMenu());
      break;
  }
  await setSession(input.phone, session);
  await flush(input.phone, guardian, replies);
  return replies;
}

function menu(parentName: string, childName?: string, multipleChildren = false): OutboundMessage {
  const rows = [
    { id: 'menu:attendance', title: 'Attendance', description: 'This month and this year' },
    { id: 'menu:report', title: 'Report Card', description: 'Published exam results' },
    { id: 'menu:notices', title: 'Notices', description: 'Latest notices from school' },
    { id: 'menu:talk', title: 'Talk to school', description: 'Office number and hours' },
  ];
  if (multipleChildren) rows.push({ id: 'menu:switch', title: 'Switch child', description: childName ? `Now: ${childName}` : 'Choose a child' });
  return { kind: 'list', header: 'SchoolBridge', body: `Namaste ${parentName} 🙏\nWhat would you like to see?`, button: 'Menu', rows };
}

function backToMenu(): OutboundMessage {
  return { kind: 'buttons', body: 'Anything else?', buttons: [{ id: 'menu:menu', title: 'Menu' }] };
}

async function flush(phone: string, guardian: { _id: unknown; schoolId: unknown } | null, replies: OutboundMessage[]) {
  for (const message of replies) {
    if (!guardian) {
      // Unregistered numbers: reply without a school-scoped log.
      const { whatsapp } = await import('./whatsapp/client.js');
      await whatsapp().send(phone, message).catch(() => undefined);
      continue;
    }
    await sendNow({ schoolId: guardian.schoolId as any, guardianId: guardian._id as any, phone, message });
  }
}

export function academicYearStart(academicYear?: string | null) {
  const y = Number(academicYear?.slice(0, 4)) || new Date().getFullYear();
  return `${y}-04-01`;
}

export async function attendanceSummary(school: SchoolDoc, student: { _id: unknown; name: string; sectionId: unknown }) {
  const tz = school.timezone ?? 'Asia/Kolkata';
  const today = todayIn(tz);
  const month = today.slice(0, 7);
  const section = await Section.findById(student.sectionId).lean();
  const recs = await AttendanceRecord.find(
    { schoolId: school._id, studentId: student._id, date: { $gte: academicYearStart(school.academicYear), $lte: today } },
    'date status',
  ).lean();
  const monthRecs = recs.filter((r) => r.date.startsWith(month));
  const present = (rs: typeof recs) => rs.filter((r) => r.status !== 'A').length;
  const pct = (rs: typeof recs) => (rs.length ? Math.round((present(rs) / rs.length) * 100) : 0);
  const absent = monthRecs.filter((r) => r.status === 'A').map((r) => formatDateShort(r.date));
  const late = monthRecs.filter((r) => r.status === 'L').length;
  const monthName = new Date(`${month}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' });
  const todayRec = recs.find((r) => r.date === today);
  const lines = [
    `${student.name}, Class ${section ? sectionLabel(section) : ''}`,
    todayRec ? `Today: ${todayRec.status === 'P' ? 'Present ✅' : todayRec.status === 'L' ? 'Late ⏰' : 'Absent ❌'}` : 'Today: not marked yet',
    monthRecs.length
      ? `This month (${monthName}): ${present(monthRecs)} of ${monthRecs.length} days present (${pct(monthRecs)}%)`
      : `This month (${monthName}): no attendance recorded yet`,
  ];
  if (absent.length) lines.push(`Absent on: ${absent.join(', ')}`);
  if (late) lines.push(`Late: ${late} day${late > 1 ? 's' : ''}`);
  if (recs.length) lines.push(`This year: ${pct(recs)}%`);
  return lines.join('\n');
}

async function publishedExamsFor(schoolId: string, studentId: unknown) {
  const marks = await Mark.find({ schoolId, studentId, published: true }, 'examId').lean();
  return Exam.find({ _id: { $in: marks.map((m) => m.examId) } }).sort({ date: -1, createdAt: -1 }).lean();
}
