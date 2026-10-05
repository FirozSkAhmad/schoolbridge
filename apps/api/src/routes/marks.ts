import { Router } from 'express';
import { z } from 'zod';
import { badRequest, notFound } from '../lib/errors.js';
import { sendPdf } from '../lib/pdf.js';
import { sendWorkbook } from '../lib/sheets.js';
import { Exam, MarksUpload, Student } from '../models/index.js';
import { assertSection, ctx, requirePermission, sectionFilter } from '../middleware/auth.js';
import {
  marksTemplate,
  previewFor,
  publishUpload,
  rejectUpload,
  submitUpload,
  unpublishUpload,
  uploadMarks,
  verifyUpload,
} from '../services/marks.js';
import { reportCardPdf } from '../services/reportCard.js';
import { upload } from './students.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

// ---------- Exams ----------
export const examsRouter = Router();

const ExamBody = z.object({
  name: z.string().min(2),
  academicYear: z.string().optional(),
  gradeScope: z.array(z.string()).default([]),
  date: z.string().optional(),
  subjects: z
    .array(
      z.object({
        code: z.string().min(1).max(12),
        name: z.string().min(1),
        maxMarks: z.number().positive(),
        passMarks: z.number().min(0),
      }),
    )
    .min(1),
});

examsRouter.get('/', async (req, res) => {
  const a = ctx(req);
  res.json(await Exam.find({ schoolId: a.school._id }).sort({ date: -1, createdAt: -1 }).lean());
});

examsRouter.post('/', requirePermission('exams.manage'), async (req, res) => {
  const a = ctx(req);
  const body = ExamBody.parse(req.body);
  const codes = body.subjects.map((s) => s.code.toUpperCase());
  if (new Set(codes).size !== codes.length) throw badRequest('Subject codes must be unique');
  if (body.subjects.some((s) => s.passMarks > s.maxMarks)) throw badRequest('Pass marks cannot be above max marks');
  const exam = await Exam.create({
    ...body,
    subjects: body.subjects.map((s) => ({ ...s, code: s.code.toUpperCase() })),
    academicYear: body.academicYear ?? a.school.academicYear,
    schoolId: a.school._id,
  });
  res.status(201).json(exam);
});

examsRouter.put('/:id', requirePermission('exams.manage'), async (req, res) => {
  const a = ctx(req);
  const body = ExamBody.partial().parse(req.body);
  if (body.subjects && (await MarksUpload.exists({ examId: req.params.id, status: 'published' }))) {
    throw badRequest('Results for this exam are already published; subjects cannot be changed');
  }
  const exam = await Exam.findOneAndUpdate({ _id: req.params.id, schoolId: a.school._id }, body, { new: true });
  if (!exam) throw notFound('Exam not found');
  res.json(exam);
});

// ---------- Marks uploads ----------
export const marksRouter = Router();

marksRouter.get('/template', async (req, res) => {
  const q = z.object({ examId: objectId, sectionId: objectId }).parse(req.query);
  const { wb, filename } = await marksTemplate(ctx(req), q.examId, q.sectionId);
  await sendWorkbook(res, wb, filename);
});

marksRouter.get('/uploads', async (req, res) => {
  const a = ctx(req);
  const q = z.object({ examId: objectId.optional(), sectionId: objectId.optional(), status: z.string().optional() }).parse(req.query);
  const filter: Record<string, unknown> = { schoolId: a.school._id, ...sectionFilter(a) };
  if (q.examId) filter.examId = q.examId;
  if (q.sectionId) {
    assertSection(a, q.sectionId);
    filter.sectionId = q.sectionId;
  }
  if (q.status) filter.status = q.status;
  const uploads = await MarksUpload.find(filter, '-rows')
    .sort({ createdAt: -1 })
    .limit(200)
    .populate('uploadedBy', 'name')
    .populate('examId', 'name')
    .populate('sectionId', 'grade name')
    .lean();
  res.json(uploads.map((u: any) => ({ ...u, issueCount: u.issues?.length ?? 0, issues: undefined })));
});

marksRouter.post('/uploads', upload.single('file'), async (req, res) => {
  const a = ctx(req);
  const body = z.object({ examId: objectId, sectionId: objectId }).parse(req.body);
  if (!req.file) throw badRequest('Attach a file');
  res.status(201).json(await uploadMarks(a, body.examId, body.sectionId, req.file.buffer, req.file.originalname));
});

marksRouter.get('/uploads/:id', async (req, res) => {
  const a = ctx(req);
  const u = await MarksUpload.findOne({ _id: req.params.id, schoolId: a.school._id })
    .populate('uploadedBy', 'name')
    .populate('verifiedBy', 'name')
    .populate('sectionId', 'grade name');
  if (!u) throw notFound('Upload not found');
  assertSection(a, String((u.sectionId as any)._id));
  res.json({ upload: { ...u.toObject(), rows: undefined }, preview: await previewFor(u) });
});

marksRouter.post('/uploads/:id/submit', async (req, res) => res.json(await submitUpload(ctx(req), String(req.params.id))));
marksRouter.post('/uploads/:id/verify', async (req, res) => res.json(await verifyUpload(ctx(req), String(req.params.id))));
marksRouter.post('/uploads/:id/reject', async (req, res) => {
  const { comment } = z.object({ comment: z.string().min(1, 'Say what needs fixing') }).parse(req.body);
  res.json(await rejectUpload(ctx(req), String(req.params.id), comment));
});
marksRouter.post('/uploads/:id/publish', async (req, res) => res.json(await publishUpload(ctx(req), String(req.params.id))));
marksRouter.post('/uploads/:id/unpublish', async (req, res) => {
  const { comment } = z.object({ comment: z.string().optional() }).parse(req.body ?? {});
  res.json(await unpublishUpload(ctx(req), String(req.params.id), comment));
});

// ---------- Report card (staff preview) ----------
export const reportCardRouter = Router();

reportCardRouter.get('/:id/report-card', async (req, res) => {
  const a = ctx(req);
  const { examId } = z.object({ examId: objectId }).parse(req.query);
  const student = await Student.findOne({ _id: req.params.id, schoolId: a.school._id }).lean();
  if (!student) throw notFound('Student not found');
  assertSection(a, String(student.sectionId));
  const card = await reportCardPdf(a.school._id, String(student._id), examId, true);
  if (!card) throw notFound('No marks for this student in this exam');
  sendPdf(res, card.buf, card.filename);
});
