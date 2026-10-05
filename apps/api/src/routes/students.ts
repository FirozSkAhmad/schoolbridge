import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { normalizePhone } from '@schoolbridge/shared';
import { badRequest, notFound } from '../lib/errors.js';
import { sendWorkbook } from '../lib/sheets.js';
import { Guardian, Section, Student, audit } from '../models/index.js';
import { assertSection, ctx, requirePermission, sectionFilter } from '../middleware/auth.js';
import { commitStudentImport, studentTemplate, validateStudentImport } from '../services/studentImport.js';

export const studentsRouter = Router();
export const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

studentsRouter.get('/', async (req, res) => {
  const a = ctx(req);
  const q = z.object({ sectionId: objectId.optional(), search: z.string().optional(), includeInactive: z.string().optional() }).parse(req.query);
  const filter: Record<string, unknown> = { schoolId: a.school._id, ...sectionFilter(a) };
  if (q.sectionId) {
    assertSection(a, q.sectionId);
    filter.sectionId = q.sectionId;
  }
  if (!q.includeInactive) filter.active = true;
  if (q.search) {
    const rx = new RegExp(q.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: rx }, { admissionNo: rx }];
  }
  const students = await Student.find(filter).sort({ sectionId: 1, rollNo: 1 }).limit(2000).lean();
  const guardians = await Guardian.find({ _id: { $in: students.flatMap((s) => s.guardianIds) } }).lean();
  const gById = new Map(guardians.map((g) => [String(g._id), g]));
  res.json(
    students.map((s) => ({
      ...s,
      guardians: s.guardianIds.map((id) => gById.get(String(id))).filter(Boolean).map((g) => ({ _id: g!._id, name: g!.name, relation: g!.relation, phone: g!.phone, optedIn: Boolean(g!.whatsappOptIn?.at) })),
    })),
  );
});

const GuardianInput = z.object({ name: z.string().min(1), relation: z.string().default('Parent'), phone: z.string() });
const StudentBody = z.object({
  admissionNo: z.string().min(1),
  rollNo: z.number().int().positive(),
  name: z.string().min(1),
  gender: z.enum(['M', 'F', 'O', '']).default(''),
  dob: z.string().optional(),
  sectionId: objectId,
  guardians: z.array(GuardianInput).min(1).max(3),
  active: z.boolean().optional(),
});

async function linkGuardians(schoolId: unknown, student: any, guardians: z.infer<typeof GuardianInput>[]) {
  const ids = [];
  for (const [i, g] of guardians.entries()) {
    const phone = normalizePhone(g.phone);
    if (!phone) throw badRequest(`"${g.phone}" is not a valid mobile number`);
    const guardian = await Guardian.findOneAndUpdate(
      { schoolId, phone },
      { $set: { name: g.name, relation: g.relation }, $setOnInsert: { schoolId, phone, primary: i === 0 }, $addToSet: { studentIds: student._id } },
      { upsert: true, new: true },
    );
    ids.push(guardian!._id);
  }
  // Unlink guardians that were removed from this student.
  await Guardian.updateMany({ schoolId, studentIds: student._id, _id: { $nin: ids } }, { $pull: { studentIds: student._id } });
  student.guardianIds = ids;
}

studentsRouter.post('/', requirePermission('students.manage'), async (req, res) => {
  const a = ctx(req);
  const body = StudentBody.parse(req.body);
  if (!(await Section.exists({ _id: body.sectionId, schoolId: a.school._id }))) throw badRequest('Unknown section');
  const student = new Student({ ...body, guardians: undefined, schoolId: a.school._id });
  await student.validate();
  await student.save();
  await linkGuardians(a.school._id, student, body.guardians);
  await student.save();
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'student.create', entity: 'Student', entityId: student._id, after: body });
  res.status(201).json(student);
});

studentsRouter.put('/:id', requirePermission('students.manage'), async (req, res) => {
  const a = ctx(req);
  const body = StudentBody.partial().parse(req.body);
  const student = await Student.findOne({ _id: req.params.id, schoolId: a.school._id });
  if (!student) throw notFound('Student not found');
  const before = student.toObject();
  const { guardians, ...rest } = body;
  student.set(rest);
  if (guardians) await linkGuardians(a.school._id, student, guardians);
  await student.save();
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'student.update', entity: 'Student', entityId: student._id, before, after: body });
  res.json(student);
});

// Record WhatsApp consent (blueprint §12). source: "form" | "whatsapp" | "admission".
studentsRouter.post('/guardians/:id/opt-in', requirePermission('students.manage'), async (req, res) => {
  const a = ctx(req);
  const { source } = z.object({ source: z.string().default('form') }).parse(req.body ?? {});
  const g = await Guardian.findOneAndUpdate({ _id: req.params.id, schoolId: a.school._id }, { whatsappOptIn: { at: new Date(), source } }, { new: true });
  if (!g) throw notFound('Parent not found');
  res.json(g);
});

// ---------- Bulk import ----------
studentsRouter.get('/import/template', requirePermission('students.manage'), async (req, res) => {
  const wb = await studentTemplate(ctx(req).school._id);
  await sendWorkbook(res, wb, 'schoolbridge-students-template.xlsx');
});

studentsRouter.post('/import', requirePermission('students.manage'), upload.single('file'), async (req, res) => {
  const a = ctx(req);
  if (!req.file) throw badRequest('Attach a file');
  res.json(await validateStudentImport(a.school._id, a.user._id, req.file.buffer, req.file.originalname));
});

studentsRouter.post('/import/:id/commit', requirePermission('students.manage'), async (req, res) => {
  const a = ctx(req);
  const result = await commitStudentImport(a.school._id, String(req.params.id));
  if (!result) throw notFound('Import not found');
  if ('error' in result) throw badRequest(result.error!);
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'students.import', entity: 'ImportBatch', entityId: String(req.params.id), after: result.summary });
  res.json(result);
});
