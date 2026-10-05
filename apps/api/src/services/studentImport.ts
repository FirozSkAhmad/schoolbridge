import ExcelJS from 'exceljs';
import type { Types } from 'mongoose';
import { normalizePhone, sectionLabel } from '@schoolbridge/shared';
import { pick, readTable, styleHeader } from '../lib/sheets.js';
import { Guardian, ImportBatch, Section, Student } from '../models/index.js';

export const STUDENT_COLUMNS = [
  { header: 'Admission No', key: 'admissionNo', width: 14, note: 'Required. Unique per student. Existing admission numbers are updated.' },
  { header: 'Roll No', key: 'rollNo', width: 9, note: 'Required. Whole number, unique inside the section.' },
  { header: 'Student Name', key: 'name', width: 26, note: 'Required.' },
  { header: 'Gender', key: 'gender', width: 8, note: 'M, F or O. Optional.' },
  { header: 'Date of Birth', key: 'dob', width: 14, note: 'YYYY-MM-DD. Optional.' },
  { header: 'Class', key: 'grade', width: 8, note: 'Required, e.g. 5. Must match a class set up in SchoolBridge.' },
  { header: 'Section', key: 'section', width: 9, note: 'Required, e.g. B.' },
  { header: 'Parent Name', key: 'parentName', width: 24, note: 'Required.' },
  { header: 'Relation', key: 'relation', width: 10, note: 'Mother, Father, Guardian. Optional.' },
  { header: 'Parent Phone', key: 'parentPhone', width: 16, note: 'Required. 10-digit mobile number with WhatsApp.' },
  { header: 'Second Parent Name', key: 'parent2Name', width: 24, note: 'Optional.' },
  { header: 'Second Parent Phone', key: 'parent2Phone', width: 18, note: 'Optional.' },
  { header: 'WhatsApp Consent', key: 'consent', width: 16, note: 'Y if the parent signed the WhatsApp consent form. Parents can also reply YES to the school number.' },
] as const;

export async function studentTemplate(schoolId: Types.ObjectId | string) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Students');
  ws.columns = STUDENT_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  styleHeader(ws);
  ws.addRow({
    admissionNo: 'A1001',
    rollNo: 1,
    name: 'Example Student (delete this row)',
    gender: 'F',
    dob: '2016-04-12',
    grade: '5',
    section: 'B',
    parentName: 'Example Parent',
    relation: 'Mother',
    parentPhone: '9000000001',
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  const help = wb.addWorksheet('How to fill');
  help.columns = [
    { header: 'Column', key: 'h', width: 22 },
    { header: 'What to enter', key: 'n', width: 80 },
  ];
  styleHeader(help);
  STUDENT_COLUMNS.forEach((c) => help.addRow({ h: c.header, n: c.note }));
  help.addRow({});
  help.addRow({ h: 'Siblings', n: 'Use the same parent phone for siblings. They will be linked to one parent.' });

  const secs = wb.addWorksheet('Valid classes');
  secs.columns = [
    { header: 'Class', key: 'g', width: 10 },
    { header: 'Section', key: 's', width: 10 },
  ];
  styleHeader(secs);
  const sections = await Section.find({ schoolId }).lean();
  sections.forEach((s) => secs.addRow({ g: s.grade, s: s.name }));
  return wb;
}

export interface ImportRow {
  row: number;
  admissionNo: string;
  rollNo: number;
  name: string;
  gender: string;
  dob?: string;
  sectionId: string;
  sectionLabel: string;
  guardians: { name: string; relation: string; phone: string }[];
  consent: boolean;
  action: 'create' | 'update';
}

export interface ImportIssue {
  row: number;
  field: string;
  message: string;
}

/** Parse and validate a student/parent sheet. Nothing is written except the ImportBatch. */
export async function validateStudentImport(schoolId: Types.ObjectId | string, userId: unknown, buf: Buffer, fileName: string) {
  const table = await readTable(buf, fileName);
  const col = {
    admissionNo: pick(table.headers, 'Admission No', 'Admission Number', 'Adm No'),
    rollNo: pick(table.headers, 'Roll No', 'Roll Number', 'Roll'),
    name: pick(table.headers, 'Student Name', 'Name'),
    gender: pick(table.headers, 'Gender', 'Sex'),
    dob: pick(table.headers, 'Date of Birth', 'DOB'),
    grade: pick(table.headers, 'Class', 'Grade', 'Standard'),
    section: pick(table.headers, 'Section', 'Div', 'Division'),
    parentName: pick(table.headers, 'Parent Name', 'Father Name', 'Mother Name', 'Guardian Name'),
    relation: pick(table.headers, 'Relation', 'Relationship'),
    parentPhone: pick(table.headers, 'Parent Phone', 'Phone', 'Mobile', 'Parent Mobile', 'WhatsApp Number'),
    parent2Name: pick(table.headers, 'Second Parent Name', 'Parent 2 Name'),
    parent2Phone: pick(table.headers, 'Second Parent Phone', 'Parent 2 Phone', 'Alternate Mobile'),
    consent: pick(table.headers, 'WhatsApp Consent', 'Consent', 'Opt In'),
  };

  const issues: ImportIssue[] = [];
  const missingCols = (['admissionNo', 'rollNo', 'name', 'grade', 'section', 'parentName', 'parentPhone'] as const).filter((k) => !col[k]);
  if (missingCols.length) {
    const names = missingCols.map((k) => STUDENT_COLUMNS.find((c) => c.key === k)!.header);
    issues.push({ row: 1, field: 'header', message: `Missing column(s): ${names.join(', ')}. Download the template to see the expected columns.` });
  }

  const sections = await Section.find({ schoolId }).lean();
  const sectionByKey = new Map(sections.map((s) => [`${s.grade}`.toLowerCase() + '|' + s.name.toLowerCase(), s]));
  const existing = await Student.find({ schoolId }, 'admissionNo rollNo sectionId').lean();
  const existingByAdm = new Map(existing.map((s) => [s.admissionNo.toLowerCase(), s]));
  const rollOwner = new Map(existing.map((s) => [`${s.sectionId}|${s.rollNo}`, s.admissionNo.toLowerCase()]));

  const seenAdm = new Map<string, number>();
  const seenRoll = new Map<string, number>();
  const rows: ImportRow[] = [];

  if (!missingCols.length) {
    for (const r of table.rows) {
      const get = (k: keyof typeof col) => (col[k] ? (r[col[k]!] ?? '').trim() : '');
      const rowIssues: ImportIssue[] = [];
      const err = (field: string, message: string) => rowIssues.push({ row: r.__row, field, message });

      const admissionNo = get('admissionNo');
      const rollRaw = get('rollNo');
      const name = get('name').replace(/\s+/g, ' ');
      const grade = get('grade').replace(/^class\s*/i, '');
      const sectionName = get('section');
      if (name.toLowerCase().includes('delete this row')) continue;

      if (!admissionNo) err('Admission No', 'Admission number is missing');
      const rollNo = Number(rollRaw);
      if (!rollRaw || !Number.isInteger(rollNo) || rollNo <= 0) err('Roll No', `Roll number "${rollRaw}" must be a whole number above 0`);
      if (!name) err('Student Name', 'Student name is missing');

      const section = sectionByKey.get(`${grade.toLowerCase()}|${sectionName.toLowerCase()}`);
      if (!section) err('Class', `Class ${grade || '?'}-${sectionName || '?'} is not set up. Add it in School setup or fix the spelling.`);

      let gender = get('gender').toUpperCase();
      gender = gender.startsWith('M') || gender === 'BOY' ? 'M' : gender.startsWith('F') || gender === 'GIRL' ? 'F' : gender ? 'O' : '';
      const dob = get('dob');
      if (dob && !/^\d{4}-\d{2}-\d{2}$/.test(dob)) err('Date of Birth', `Date "${dob}" should look like 2016-04-12`);

      const guardians: ImportRow['guardians'] = [];
      const p1 = normalizePhone(get('parentPhone'));
      if (!get('parentName')) err('Parent Name', 'Parent name is missing');
      if (!p1) err('Parent Phone', `"${get('parentPhone')}" is not a valid 10-digit mobile number`);
      else guardians.push({ name: get('parentName'), relation: get('relation') || 'Parent', phone: p1 });
      if (get('parent2Phone')) {
        const p2 = normalizePhone(get('parent2Phone'));
        if (!p2) err('Second Parent Phone', `"${get('parent2Phone')}" is not a valid 10-digit mobile number`);
        else if (p2 !== p1) guardians.push({ name: get('parent2Name') || 'Parent', relation: 'Parent', phone: p2 });
      }

      const admKey = admissionNo.toLowerCase();
      if (admissionNo) {
        if (seenAdm.has(admKey)) err('Admission No', `Admission number ${admissionNo} also appears in row ${seenAdm.get(admKey)}`);
        else seenAdm.set(admKey, r.__row);
      }
      if (section && Number.isInteger(rollNo)) {
        const rk = `${section._id}|${rollNo}`;
        if (seenRoll.has(rk)) err('Roll No', `Roll ${rollNo} in ${sectionLabel(section)} also appears in row ${seenRoll.get(rk)}`);
        else seenRoll.set(rk, r.__row);
        const owner = rollOwner.get(rk);
        if (owner && owner !== admKey) {
          // Allowed only if that existing student is also in this file (being moved).
          const ownerInFile = table.rows.some((o) => (col.admissionNo ? o[col.admissionNo] : '').toLowerCase() === owner);
          if (!ownerInFile) err('Roll No', `Roll ${rollNo} in ${sectionLabel(section)} already belongs to admission no ${owner.toUpperCase()}`);
        }
      }

      if (rowIssues.length) {
        issues.push(...rowIssues);
        continue;
      }
      rows.push({
        row: r.__row,
        admissionNo,
        rollNo,
        name,
        gender,
        dob: dob || undefined,
        sectionId: String(section!._id),
        sectionLabel: sectionLabel(section!),
        guardians,
        consent: /^(y|yes|true|1)$/i.test(get('consent')),
        action: existingByAdm.has(admKey) ? 'update' : 'create',
      });
    }
    if (!table.rows.length) issues.push({ row: 1, field: 'file', message: 'The sheet has no student rows' });
  }

  const summary = {
    totalRows: table.rows.length,
    valid: rows.length,
    create: rows.filter((r) => r.action === 'create').length,
    update: rows.filter((r) => r.action === 'update').length,
    parents: new Set(rows.flatMap((r) => r.guardians.map((g) => g.phone))).size,
    errorRows: new Set(issues.map((i) => i.row)).size,
  };

  const batch = await ImportBatch.create({
    schoolId,
    kind: 'students',
    uploadedBy: userId,
    fileName,
    status: issues.length ? 'failed' : 'validated',
    issues,
    rows,
    summary,
  });
  return { importId: String(batch._id), status: batch.status, issues, summary, preview: rows.slice(0, 50) };
}

/** Write a validated import. Students are matched by admission number, parents by phone. */
export async function commitStudentImport(schoolId: Types.ObjectId | string, importId: string) {
  const batch = await ImportBatch.findOne({ _id: importId, schoolId });
  if (!batch) return null;
  if (batch.status !== 'validated') return { error: batch.status === 'committed' ? 'Already imported' : 'Fix the errors and upload again' };
  const rows = batch.rows as ImportRow[];

  // Park rolls of students being updated so swaps inside a section don't collide on the unique index.
  const updating = await Student.find({ schoolId, admissionNo: { $in: rows.filter((r) => r.action === 'update').map((r) => r.admissionNo) } });
  let tmp = -1;
  for (const s of updating) {
    s.rollNo = tmp--;
    await s.save();
  }
  const byAdm = new Map(updating.map((s) => [s.admissionNo, s]));

  for (const r of rows) {
    const student =
      byAdm.get(r.admissionNo) ??
      new Student({ schoolId, admissionNo: r.admissionNo });
    student.set({ rollNo: r.rollNo, name: r.name, gender: r.gender, dob: r.dob, sectionId: r.sectionId, active: true });
    await student.save();
    for (const [i, g] of r.guardians.entries()) {
      const guardian = await Guardian.findOneAndUpdate(
        { schoolId, phone: g.phone },
        {
          $setOnInsert: { schoolId, phone: g.phone, name: g.name, relation: g.relation, primary: i === 0 },
          $addToSet: { studentIds: student._id },
        },
        { upsert: true, new: true },
      );
      if (r.consent && !guardian!.whatsappOptIn?.at) {
        guardian!.whatsappOptIn = { at: new Date(), source: 'import' };
        await guardian!.save();
      }
      if (!student.guardianIds.some((id) => String(id) === String(guardian!._id))) {
        student.guardianIds.push(guardian!._id);
      }
    }
    await student.save();
  }
  batch.status = 'committed';
  await batch.save();
  return { ok: true, summary: batch.summary };
}
