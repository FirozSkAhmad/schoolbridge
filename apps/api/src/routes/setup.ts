import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { ROLES, normalizePhone } from '@schoolbridge/shared';
import { badRequest, notFound } from '../lib/errors.js';
import { Floor, Section, Student, User, audit } from '../models/index.js';
import { ctx, requireRole } from '../middleware/auth.js';
import { publicUser } from './auth.js';

export const setupRouter = Router();

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

// ---------- School ----------
setupRouter.get('/school', (req, res) => {
  res.json(ctx(req).school);
});

const SchoolBody = z.object({
  name: z.string().min(2),
  address: z.string().optional(),
  phone: z.string().optional(),
  officeHours: z.string().optional(),
  academicYear: z.string().regex(/^\d{4}-\d{2}$/),
  settings: z.object({
    alertDelayMinutes: z.number().int().min(0).max(120),
    attendanceCutoff: z.string().regex(/^\d{2}:\d{2}$/),
    lowAttendanceThreshold: z.number().min(1).max(100),
    alertBothGuardians: z.boolean(),
    requireOptIn: z.boolean(),
  }).partial(),
});

setupRouter.put('/school', requireRole('admin'), async (req, res) => {
  const a = ctx(req);
  const body = SchoolBody.partial().parse(req.body);
  const before = a.school.toObject();
  if (body.settings) {
    body.settings = { ...(a.school.settings as any), ...body.settings };
  }
  a.school.set(body);
  await a.school.save();
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'school.update', entity: 'School', entityId: a.school._id, before, after: body });
  res.json(a.school);
});

// ---------- Floors ----------
setupRouter.get('/floors', async (req, res) => {
  const a = ctx(req);
  const floors = await Floor.find({ schoolId: a.school._id }).sort({ name: 1 }).lean();
  const sections = await Section.find({ schoolId: a.school._id }, 'floorId').lean();
  res.json(
    floors.map((f) => ({ ...f, sectionIds: sections.filter((s) => String(s.floorId) === String(f._id)).map((s) => s._id) })),
  );
});

setupRouter.post('/floors', requireRole('admin'), async (req, res) => {
  const a = ctx(req);
  const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
  res.status(201).json(await Floor.create({ schoolId: a.school._id, name }));
});

setupRouter.put('/floors/:id', requireRole('admin'), async (req, res) => {
  const a = ctx(req);
  const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
  const f = await Floor.findOneAndUpdate({ _id: req.params.id, schoolId: a.school._id }, { name }, { new: true });
  if (!f) throw notFound('Floor not found');
  res.json(f);
});

setupRouter.delete('/floors/:id', requireRole('admin'), async (req, res) => {
  const a = ctx(req);
  if (await Section.exists({ schoolId: a.school._id, floorId: req.params.id })) {
    throw badRequest('Move the sections on this floor first');
  }
  await Floor.deleteOne({ _id: req.params.id, schoolId: a.school._id });
  res.status(204).end();
});

// ---------- Sections ----------
const SectionBody = z.object({
  grade: z.string().min(1),
  name: z.string().min(1),
  floorId: objectId.nullable().optional(),
  classTeacherId: objectId.nullable().optional(),
});

setupRouter.get('/sections', async (req, res) => {
  const a = ctx(req);
  const filter = a.scope.all ? { schoolId: a.school._id } : { schoolId: a.school._id, _id: { $in: a.scope.sectionIds } };
  const sections = await Section.find(filter).lean();
  const counts = await Student.find({ schoolId: a.school._id, active: true }, 'sectionId').lean();
  const strength = new Map<string, number>();
  counts.forEach((c) => strength.set(String(c.sectionId), (strength.get(String(c.sectionId)) ?? 0) + 1));
  sections.sort((x, y) => Number(x.grade) - Number(y.grade) || x.grade.localeCompare(y.grade) || x.name.localeCompare(y.name));
  res.json(sections.map((s) => ({ ...s, strength: strength.get(String(s._id)) ?? 0 })));
});

setupRouter.post('/sections', requireRole('admin'), async (req, res) => {
  const a = ctx(req);
  const body = SectionBody.parse(req.body);
  const s = await Section.create({ ...body, schoolId: a.school._id, academicYear: a.school.academicYear });
  res.status(201).json(s);
});

setupRouter.put('/sections/:id', requireRole('admin'), async (req, res) => {
  const a = ctx(req);
  const body = SectionBody.partial().parse(req.body);
  const s = await Section.findOneAndUpdate({ _id: req.params.id, schoolId: a.school._id }, body, { new: true });
  if (!s) throw notFound('Section not found');
  res.json(s);
});

setupRouter.delete('/sections/:id', requireRole('admin'), async (req, res) => {
  const a = ctx(req);
  if (await Student.exists({ schoolId: a.school._id, sectionId: req.params.id })) {
    throw badRequest('This section has students. Move them first.');
  }
  await Section.deleteOne({ _id: req.params.id, schoolId: a.school._id });
  res.status(204).end();
});

// ---------- Staff ----------
const StaffBody = z.object({
  name: z.string().min(2),
  phone: z.string(),
  email: z.string().email().optional().or(z.literal('')),
  roles: z.array(z.enum(ROLES)).min(1),
  floorIds: z.array(objectId).default([]),
  sectionIds: z.array(objectId).default([]),
  classSectionId: objectId.nullable().optional(),
  password: z.string().min(8).optional(),
  active: z.boolean().optional(),
});

async function withClassSections(users: any[], schoolId: unknown) {
  const sections = await Section.find({ schoolId, classTeacherId: { $ne: null } }, 'classTeacherId').lean();
  return users.map((u) => ({
    ...publicUser(u),
    classSectionIds: sections.filter((s) => String(s.classTeacherId) === String(u._id)).map((s) => String(s._id)),
  }));
}

setupRouter.get('/staff', requireRole('admin', 'floor_incharge'), async (req, res) => {
  const a = ctx(req);
  const users = await User.find({ schoolId: a.school._id }).sort({ name: 1 });
  res.json(await withClassSections(users, a.school._id));
});

async function applyClassSection(schoolId: unknown, userId: unknown, classSectionId: string | null | undefined) {
  if (classSectionId === undefined) return;
  await Section.updateMany({ schoolId, classTeacherId: userId }, { $unset: { classTeacherId: 1 } });
  if (classSectionId) await Section.updateOne({ _id: classSectionId, schoolId }, { classTeacherId: userId });
}

setupRouter.post('/staff', requireRole('admin'), async (req, res) => {
  const a = ctx(req);
  const body = StaffBody.parse(req.body);
  const phone = normalizePhone(body.phone);
  if (!phone) throw badRequest('Enter a valid mobile number');
  const user = await User.create({
    schoolId: a.school._id,
    name: body.name,
    phone,
    email: body.email || undefined,
    roles: body.roles,
    floorIds: body.floorIds,
    sectionIds: body.sectionIds,
    passwordHash: body.password ? await bcrypt.hash(body.password, 10) : undefined,
  });
  await applyClassSection(a.school._id, user._id, body.classSectionId);
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'staff.create', entity: 'User', entityId: user._id, after: publicUser(user) });
  res.status(201).json((await withClassSections([user], a.school._id))[0]);
});

setupRouter.put('/staff/:id', requireRole('admin'), async (req, res) => {
  const a = ctx(req);
  const body = StaffBody.partial().parse(req.body);
  const user = await User.findOne({ _id: req.params.id, schoolId: a.school._id });
  if (!user) throw notFound('Staff member not found');
  const before = publicUser(user);
  if (body.phone !== undefined) {
    const phone = normalizePhone(body.phone);
    if (!phone) throw badRequest('Enter a valid mobile number');
    user.phone = phone;
  }
  if (String(user._id) === String(a.user._id) && body.roles && !body.roles.includes('admin')) {
    throw badRequest('You cannot remove your own admin role');
  }
  for (const k of ['name', 'email', 'roles', 'floorIds', 'sectionIds', 'active'] as const) {
    if (body[k] !== undefined) user.set(k, body[k]);
  }
  if (body.password) user.passwordHash = await bcrypt.hash(body.password, 10);
  await user.save();
  await applyClassSection(a.school._id, user._id, body.classSectionId);
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'staff.update', entity: 'User', entityId: user._id, before, after: publicUser(user) });
  res.json((await withClassSections([user], a.school._id))[0]);
});
