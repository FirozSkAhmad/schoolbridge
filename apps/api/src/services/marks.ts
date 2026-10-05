import ExcelJS from 'exceljs';
import { gradeFor, sectionLabel } from '@schoolbridge/shared';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { pick, readTable, styleHeader } from '../lib/sheets.js';
import { Exam, Guardian, Mark, MarksUpload, School, Section, Student, audit, type ExamDoc } from '../models/index.js';
import { canAccessSection, canIn, type AuthContext } from '../middleware/auth.js';
import { enqueue } from './queue.js';
import { queueMessage } from './messaging.js';
import { template } from './whatsapp/templates.js';

type Subject = { code?: string | null; name?: string | null; maxMarks?: number | null; passMarks?: number | null };

const subjectHeader = (s: Subject) => `${s.name} (${s.maxMarks})`;
const norm = (s: string) => s.toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^a-z0-9]/g, '');

export const canUploadMarks = (a: AuthContext, sectionId: string) => canIn(a, 'marks.upload', sectionId);
export const canVerifyMarks = (a: AuthContext, sectionId: string) => canIn(a, 'marks.verify', sectionId);
export const canPublishMarks = (a: AuthContext, sectionId: string) => canIn(a, 'marks.publish', sectionId);

async function loadExamSection(a: AuthContext, examId: string, sectionId: string) {
  const [exam, section] = await Promise.all([
    Exam.findOne({ _id: examId, schoolId: a.school._id }),
    Section.findOne({ _id: sectionId, schoolId: a.school._id }).lean(),
  ]);
  if (!exam) throw notFound('Exam not found');
  if (!section) throw notFound('Section not found');
  if (exam.gradeScope?.length && !exam.gradeScope.includes(section.grade)) throw badRequest(`${exam.name} is not set up for class ${section.grade}`);
  if (!exam.subjects.length) throw badRequest('Add subjects to this exam first');
  return { exam, section };
}

/** Pre-filled template: one row per student, one column per subject, plus a hidden sheet of IDs. */
export async function marksTemplate(a: AuthContext, examId: string, sectionId: string) {
  if (!canUploadMarks(a, sectionId)) throw forbidden('Only the class teacher or the principal can upload marks for this class');
  const { exam, section } = await loadExamSection(a, examId, sectionId);
  const students = await Student.find({ schoolId: a.school._id, sectionId, active: true }).sort({ rollNo: 1 }).lean();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Marks');
  ws.columns = [
    { header: 'Roll No', key: 'roll', width: 9 },
    { header: 'Student Name', key: 'name', width: 28 },
    ...exam.subjects.map((s) => ({ header: subjectHeader(s), key: s.code!, width: Math.max(12, subjectHeader(s).length + 2) })),
  ];
  styleHeader(ws);
  students.forEach((s) => ws.addRow({ roll: s.rollNo, name: s.name }));
  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 1 }];
  // Light guard against typos; the server validates again on upload.
  exam.subjects.forEach((sub, i) => {
    const col = ws.getColumn(3 + i).letter;
    for (let r = 2; r <= students.length + 1; r++) {
      ws.getCell(`${col}${r}`).dataValidation = {
        type: 'custom',
        allowBlank: true,
        formulae: [`OR(UPPER(${col}${r})="AB",AND(ISNUMBER(${col}${r}),${col}${r}>=0,${col}${r}<=${sub.maxMarks}))`],
        showErrorMessage: true,
        errorTitle: 'Check the marks',
        error: `Enter a number from 0 to ${sub.maxMarks}, or AB if absent`,
      };
    }
  });
  const ids = wb.addWorksheet('_ids', { state: 'veryHidden' });
  ids.columns = [
    { header: 'examId', key: 'examId' },
    { header: 'sectionId', key: 'sectionId' },
    { header: 'rollNo', key: 'rollNo' },
    { header: 'studentId', key: 'studentId' },
  ];
  students.forEach((s) => ids.addRow({ examId: String(exam._id), sectionId: String(section._id), rollNo: s.rollNo, studentId: String(s._id) }));
  const filename = `marks_${exam.name}_${sectionLabel(section)}.xlsx`.replace(/[^a-z0-9_.-]+/gi, '_');
  return { wb, filename };
}

function computeTotals(exam: ExamDoc, scores: { subjectCode: string; marks: number | null; absent: boolean }[], scale?: any) {
  const maxTotal = exam.subjects.reduce((t, s) => t + (s.maxMarks ?? 0), 0);
  const total = scores.reduce((t, s) => t + (s.marks ?? 0), 0);
  const percentage = maxTotal ? Math.round((total / maxTotal) * 1000) / 10 : 0;
  return { total, maxTotal, percentage, grade: gradeFor(percentage, scale) };
}

/** Parse + validate an uploaded marks sheet and save it as a draft upload. */
export async function uploadMarks(a: AuthContext, examId: string, sectionId: string, buf: Buffer, fileName: string) {
  if (!canUploadMarks(a, sectionId)) throw forbidden('Only the class teacher or the principal can upload marks for this class');
  const { exam, section } = await loadExamSection(a, examId, sectionId);
  const table = await readTable(buf, fileName);
  const issues: { row: number; field: string; message: string }[] = [];

  if (table.hidden?.length) {
    const h = table.hidden[0];
    if (h.examId && h.examId !== examId) issues.push({ row: 1, field: 'file', message: 'This template was downloaded for a different exam' });
    if (h.sectionId && h.sectionId !== sectionId) issues.push({ row: 1, field: 'file', message: 'This template was downloaded for a different section' });
  }

  const rollCol = pick(table.headers, 'Roll No', 'Roll Number', 'Roll');
  if (!rollCol) issues.push({ row: 1, field: 'header', message: 'Missing the "Roll No" column' });
  const nameCol = pick(table.headers, 'Student Name', 'Name');

  const subjectCols = new Map<string, string>(); // subject code -> header
  for (const h of table.headers) {
    if (h === rollCol || h === nameCol) continue;
    const sub = exam.subjects.find((s) => norm(h) === norm(s.name ?? '') || norm(h) === norm(s.code ?? ''));
    if (sub) subjectCols.set(sub.code!, h);
    else issues.push({ row: 1, field: h, message: `"${h}" is not a subject in ${exam.name}` });
  }
  for (const s of exam.subjects) {
    if (!subjectCols.has(s.code!)) issues.push({ row: 1, field: s.name ?? s.code!, message: `Column for ${s.name} is missing` });
  }

  const students = await Student.find({ schoolId: a.school._id, sectionId, active: true }).lean();
  const byRoll = new Map(students.map((s) => [s.rollNo, s]));
  const seen = new Map<number, number>();
  const rows: any[] = [];

  if (rollCol) {
    for (const r of table.rows) {
      const rollRaw = r[rollCol];
      const roll = Number(rollRaw);
      const student = byRoll.get(roll);
      if (!Number.isInteger(roll) || !student) {
        issues.push({ row: r.__row, field: 'Roll No', message: `Roll number "${rollRaw}" is not in ${sectionLabel(section)}` });
        continue;
      }
      if (seen.has(roll)) {
        issues.push({ row: r.__row, field: 'Roll No', message: `Roll ${roll} also appears in row ${seen.get(roll)}` });
        continue;
      }
      seen.set(roll, r.__row);
      const scores = [];
      for (const sub of exam.subjects) {
        const header = subjectCols.get(sub.code!);
        if (!header) continue;
        const raw = (r[header] ?? '').trim();
        if (/^ab$/i.test(raw)) {
          scores.push({ subjectCode: sub.code!, marks: null, absent: true });
          continue;
        }
        const val = Number(raw);
        if (raw === '') issues.push({ row: r.__row, field: sub.name!, message: `Marks missing for ${student.name} (enter AB if absent)` });
        else if (!Number.isFinite(val)) issues.push({ row: r.__row, field: sub.name!, message: `"${raw}" is not a number` });
        else if (val < 0) issues.push({ row: r.__row, field: sub.name!, message: `Marks cannot be negative (${val})` });
        else if (val > (sub.maxMarks ?? Infinity)) issues.push({ row: r.__row, field: sub.name!, message: `${val} is above the maximum of ${sub.maxMarks}` });
        scores.push({ subjectCode: sub.code!, marks: Number.isFinite(val) ? val : null, absent: false });
      }
      rows.push({ studentId: student._id, rollNo: student.rollNo, name: student.name, scores });
    }
  }
  const missing = students.filter((s) => !seen.has(s.rollNo));
  missing.forEach((s) => issues.push({ row: 0, field: 'Roll No', message: `Roll ${s.rollNo} (${s.name}) is missing from the file` }));

  const upload = await MarksUpload.create({
    schoolId: a.school._id,
    examId,
    sectionId,
    uploadedBy: a.user._id,
    fileName,
    status: 'draft',
    issues,
    rows,
  });
  return { uploadId: String(upload._id), issues, preview: await previewFor(upload, exam) };
}

export async function previewFor(upload: InstanceType<typeof MarksUpload>, examIn?: ExamDoc | null) {
  const exam = examIn ?? (await Exam.findById(upload.examId));
  if (!exam) return null;
  const rows = (upload.rows ?? []).map((r: any) => ({
    studentId: r.studentId,
    rollNo: r.rollNo,
    name: r.name,
    scores: r.scores,
    ...computeTotals(exam, r.scores),
  }));
  const subjects = exam.subjects.map((s) => {
    const vals = rows.map((r) => r.scores.find((x: any) => x.subjectCode === s.code)).filter((x: any) => x && !x.absent && x.marks !== null).map((x: any) => x.marks as number);
    return {
      code: s.code,
      name: s.name,
      maxMarks: s.maxMarks,
      passMarks: s.passMarks,
      average: vals.length ? Math.round((vals.reduce((t, v) => t + v, 0) / vals.length) * 10) / 10 : null,
      highest: vals.length ? Math.max(...vals) : null,
      lowest: vals.length ? Math.min(...vals) : null,
      belowPass: vals.filter((v) => v < (s.passMarks ?? 0)).length,
    };
  });
  return { exam: { _id: exam._id, name: exam.name }, subjects, rows: rows.sort((x, y) => x.rollNo - y.rollNo) };
}

async function getUpload(a: AuthContext, id: string) {
  const u = await MarksUpload.findOne({ _id: id, schoolId: a.school._id });
  if (!u) throw notFound('Upload not found');
  if (!canAccessSection(a, String(u.sectionId))) throw forbidden('This class is not assigned to you');
  return u;
}

export async function submitUpload(a: AuthContext, id: string) {
  const u = await getUpload(a, id);
  if (!canUploadMarks(a, String(u.sectionId))) throw forbidden();
  if (!['draft', 'rejected'].includes(u.status)) throw badRequest(`This upload is already ${u.status}`);
  if (u.issues.length) throw badRequest('Fix the errors in the file and upload it again');
  u.status = 'submitted';
  await u.save();
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'marks.submit', entity: 'MarksUpload', entityId: u._id });
  return u;
}

export async function verifyUpload(a: AuthContext, id: string) {
  const u = await getUpload(a, id);
  if (!canVerifyMarks(a, String(u.sectionId))) throw forbidden('Your role cannot verify marks for this class');
  if (u.status !== 'submitted') throw badRequest('Only submitted uploads can be verified');
  u.status = 'verified';
  u.verifiedBy = a.user._id;
  u.verifiedAt = new Date();
  await u.save();
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'marks.verify', entity: 'MarksUpload', entityId: u._id });
  return u;
}

export async function rejectUpload(a: AuthContext, id: string, comment: string) {
  const u = await getUpload(a, id);
  if (!canVerifyMarks(a, String(u.sectionId)) && !canPublishMarks(a, String(u.sectionId))) throw forbidden('Your role cannot send marks back for this class');
  if (!['submitted', 'verified'].includes(u.status)) throw badRequest(`Cannot reject an upload that is ${u.status}`);
  u.status = 'rejected';
  u.comment = comment;
  await u.save();
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'marks.reject', entity: 'MarksUpload', entityId: u._id, after: { comment } });
  return u;
}

export async function publishUpload(a: AuthContext, id: string) {
  const u = await getUpload(a, id);
  if (!canPublishMarks(a, String(u.sectionId))) throw forbidden('Your role cannot publish results for this class');
  if (!['submitted', 'verified'].includes(u.status)) throw badRequest(`Cannot publish an upload that is ${u.status}`);
  const exam = await Exam.findById(u.examId);
  if (!exam) throw notFound('Exam not found');
  const school = await School.findById(a.school._id).lean();
  for (const r of u.rows as any[]) {
    const totals = computeTotals(exam, r.scores, (school as any)?.settings?.gradeScale);
    await Mark.findOneAndUpdate(
      { schoolId: a.school._id, examId: u.examId, studentId: r.studentId },
      { $set: { sectionId: u.sectionId, uploadId: u._id, scores: r.scores, ...totals, published: true } },
      { upsert: true },
    );
  }
  await MarksUpload.updateMany(
    { schoolId: a.school._id, examId: u.examId, sectionId: u.sectionId, status: 'published', _id: { $ne: u._id } },
    { status: 'verified', comment: 'Replaced by a newer upload' },
  );
  if (!u.verifiedBy) {
    u.verifiedBy = a.user._id;
    u.verifiedAt = new Date();
  }
  u.status = 'published';
  u.publishedAt = new Date();
  u.publishedBy = a.user._id;
  await u.save();
  await enqueue('broadcasts', 'results', { uploadId: String(u._id) });
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'marks.publish', entity: 'MarksUpload', entityId: u._id });
  return u;
}

export async function unpublishUpload(a: AuthContext, id: string, comment?: string) {
  const u = await getUpload(a, id);
  if (!canPublishMarks(a, String(u.sectionId))) throw forbidden('Your role cannot unpublish results for this class');
  if (u.status !== 'published') throw badRequest('This upload is not published');
  await Mark.updateMany({ schoolId: a.school._id, uploadId: u._id }, { published: false });
  u.status = 'verified';
  u.comment = comment ?? 'Unpublished';
  await u.save();
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'marks.unpublish', entity: 'MarksUpload', entityId: u._id, after: { comment } });
  return u;
}

/** Worker: tell each student's parent that results are out (one message per student per exam). */
export async function broadcastResults(uploadId: string) {
  const u = await MarksUpload.findById(uploadId);
  if (!u || u.status !== 'published') return { skipped: true };
  const [exam, school] = await Promise.all([Exam.findById(u.examId).lean(), School.findById(u.schoolId).lean()]);
  if (!exam || !school) return { skipped: true };
  const students = await Student.find({ _id: { $in: (u.rows as any[]).map((r) => r.studentId) } }).lean();
  let queued = 0;
  for (const s of students) {
    let guardians = await Guardian.find({ _id: { $in: s.guardianIds } }).lean();
    if (school.settings?.requireOptIn) guardians = guardians.filter((g) => g.whatsappOptIn?.at);
    if (!school.settings?.alertBothGuardians) guardians = guardians.sort((x, y) => Number(y.primary) - Number(x.primary)).slice(0, 1);
    for (const g of guardians) {
      const log = await queueMessage({
        schoolId: u.schoolId,
        guardianId: g._id,
        studentId: s._id,
        sectionId: u.sectionId,
        phone: g.phone,
        type: 'result_published',
        refId: u._id,
        idempotencyKey: `${u.schoolId}:result:${exam._id}:${s._id}:${g.phone}`,
        message: template('result_published', [s.name, exam.name, school.name], { quickReplyPayloads: [`RESULT:${exam._id}:${s._id}`] }),
      });
      if (log) queued++;
    }
  }
  return { queued };
}

