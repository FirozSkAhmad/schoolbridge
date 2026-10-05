import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { PERMISSION_KEYS, REACHES, compareSections, normalizeGrants, normalizePhone, sectionLabel, type Permission } from '@schoolbridge/shared';
import { otpAvailable } from '../config.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { Floor, Role, Section, Student, User, audit } from '../models/index.js';
import { can, canIn, covers, ctx, requirePermission, type AuthContext } from '../middleware/auth.js';
import { setupProgress } from '../services/school.js';
import { publicUser } from './auth.js';

export const setupRouter = Router();

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const sortSections = <T extends { grade: string; name: string }>(list: T[]) =>
  list.sort(compareSections);

// ---------- School ----------
setupRouter.get('/school', (req, res) => {
  res.json(ctx(req).school);
});

const SchoolBody = z.object({
  name: z.string().trim().min(2, 'Enter the school name'),
  address: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  officeHours: z.string().trim().optional(),
  academicYear: z.string().regex(/^\d{4}-\d{2}$/, 'Write the academic year like 2026-27'),
  settings: z
    .object({
      alertDelayMinutes: z.number().int().min(0).max(120),
      attendanceCutoff: z.string().regex(/^\d{2}:\d{2}$/),
      lowAttendanceThreshold: z.number().min(1).max(100),
      alertBothGuardians: z.boolean(),
      requireOptIn: z.boolean(),
    })
    .partial(),
});

setupRouter.put('/school', requirePermission('school.manage'), async (req, res) => {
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

/** The getting-started checklist on the principal's home page. */
setupRouter.get('/setup/progress', requirePermission('school.manage'), async (req, res) => {
  res.json(await setupProgress(ctx(req).school._id));
});

// ---------- Floors ----------
setupRouter.get('/floors', async (req, res) => {
  const a = ctx(req);
  const floors = await Floor.find({ schoolId: a.school._id }).sort({ createdAt: 1 }).populate('inchargeIds', 'name').lean();
  const sections = await Section.find({ schoolId: a.school._id }, 'floorId').lean();
  res.json(
    floors.map((f) => ({
      ...f,
      incharges: (f.inchargeIds as any[]).map((u) => ({ id: String(u._id), name: u.name })),
      inchargeIds: (f.inchargeIds as any[]).map((u) => String(u._id)),
      sectionIds: sections.filter((s) => String(s.floorId) === String(f._id)).map((s) => s._id),
    })),
  );
});

const FloorBody = z.object({
  name: z.string().trim().min(1, 'Give the floor a name').max(60),
  inchargeIds: z.array(objectId).max(5).optional(),
});

async function assertStaff(schoolId: unknown, ids: string[]) {
  const found = await User.countDocuments({ schoolId, _id: { $in: ids }, active: true });
  if (found !== new Set(ids).size) throw badRequest('Pick staff members from this school');
}

setupRouter.post('/floors', requirePermission('school.manage'), async (req, res) => {
  const a = ctx(req);
  const body = FloorBody.parse(req.body);
  if (body.inchargeIds) await assertStaff(a.school._id, body.inchargeIds);
  res.status(201).json(await Floor.create({ schoolId: a.school._id, name: body.name, inchargeIds: body.inchargeIds ?? [] }));
});

setupRouter.put('/floors/:id', requirePermission('school.manage'), async (req, res) => {
  const a = ctx(req);
  const body = FloorBody.partial().parse(req.body);
  if (body.inchargeIds) await assertStaff(a.school._id, body.inchargeIds);
  const f = await Floor.findOneAndUpdate({ _id: req.params.id, schoolId: a.school._id }, body, { new: true });
  if (!f) throw notFound('Floor not found');
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'floor.update', entity: 'Floor', entityId: f._id, after: body });
  res.json(f);
});

setupRouter.delete('/floors/:id', requirePermission('school.manage'), async (req, res) => {
  const a = ctx(req);
  if (await Section.exists({ schoolId: a.school._id, floorId: req.params.id })) {
    throw badRequest('Move the classes on this floor first');
  }
  await Floor.deleteOne({ _id: req.params.id, schoolId: a.school._id });
  res.status(204).end();
});

// ---------- Classes (sections) ----------
setupRouter.get('/sections', async (req, res) => {
  const a = ctx(req);
  const filter = a.scope.all ? { schoolId: a.school._id } : { schoolId: a.school._id, _id: { $in: a.scope.sectionIds } };
  const sections = await Section.find(filter).populate('classTeacherId', 'name').populate('teachers.userId', 'name').lean();
  const counts = await Student.find({ schoolId: a.school._id, active: true }, 'sectionId').lean();
  const strength = new Map<string, number>();
  counts.forEach((c) => strength.set(String(c.sectionId), (strength.get(String(c.sectionId)) ?? 0) + 1));
  res.json(
    sortSections(sections).map((s) => {
      const ct = s.classTeacherId as any;
      return {
        ...s,
        label: sectionLabel(s),
        strength: strength.get(String(s._id)) ?? 0,
        classTeacherId: ct ? String(ct._id) : null,
        classTeacher: ct ? { id: String(ct._id), name: ct.name } : null,
        teachers: (s.teachers ?? [])
          .filter((t: any) => t.userId)
          .map((t: any) => ({ userId: String(t.userId._id), name: t.userId.name, subject: t.subject ?? '' })),
        canAssign: canIn(a, 'teachers.assign', s._id),
      };
    }),
  );
});

const SectionBody = z.object({
  grade: z.string().trim().min(1, 'Enter the class, like 5 or LKG').max(12),
  name: z.string().trim().min(1, 'Enter the section, like A').max(12),
  floorId: objectId.nullable().optional(),
  classTeacherId: objectId.nullable().optional(),
  teachers: z.array(z.object({ userId: objectId, subject: z.string().trim().max(40).default('') })).max(30).optional(),
});

async function checkFloor(schoolId: unknown, floorId?: string | null) {
  if (floorId && !(await Floor.exists({ _id: floorId, schoolId }))) throw badRequest('Pick a floor from this school');
}

async function checkAssignments(schoolId: unknown, body: { classTeacherId?: string | null; teachers?: { userId: string }[] }) {
  const ids = [...(body.classTeacherId ? [body.classTeacherId] : []), ...(body.teachers ?? []).map((t) => t.userId)];
  if (ids.length) await assertStaff(schoolId, ids);
}

setupRouter.post('/sections', requirePermission('school.manage'), async (req, res) => {
  const a = ctx(req);
  const body = SectionBody.parse(req.body);
  await checkFloor(a.school._id, body.floorId);
  await checkAssignments(a.school._id, body);
  const s = await Section.create({ ...body, schoolId: a.school._id, academicYear: a.school.academicYear });
  res.status(201).json(s);
});

/** "1-5" and "A, B" → classes 1-A … 5-B in one go. Existing ones are left alone. */
setupRouter.post('/sections/bulk', requirePermission('school.manage'), async (req, res) => {
  const a = ctx(req);
  const body = z
    .object({
      grades: z.array(z.string().trim().min(1).max(12)).min(1, 'Enter at least one class').max(20),
      names: z.array(z.string().trim().min(1).max(12)).min(1, 'Enter at least one section').max(12),
      floorId: objectId.nullable().optional(),
    })
    .parse(req.body);
  await checkFloor(a.school._id, body.floorId);
  const existing = new Set(
    (await Section.find({ schoolId: a.school._id, academicYear: a.school.academicYear }, 'grade name').lean()).map((s) => `${s.grade}-${s.name}`.toUpperCase()),
  );
  const docs = body.grades
    .flatMap((grade) => body.names.map((name) => ({ grade, name: name.toUpperCase() })))
    .filter((d) => !existing.has(`${d.grade}-${d.name}`.toUpperCase()))
    .map((d) => ({ ...d, schoolId: a.school._id, floorId: body.floorId ?? undefined, academicYear: a.school.academicYear }));
  if (docs.length) await Section.insertMany(docs);
  res.status(201).json({ created: docs.length, skipped: body.grades.length * body.names.length - docs.length });
});

setupRouter.put('/sections/:id', async (req, res) => {
  const a = ctx(req);
  const sectionId = objectId.parse(req.params.id);
  const body = SectionBody.partial().parse(req.body);
  const structural = body.grade !== undefined || body.name !== undefined || body.floorId !== undefined;
  const assigning = body.classTeacherId !== undefined || body.teachers !== undefined;
  if (structural && !can(a, 'school.manage')) throw forbidden('Only someone who manages the school can rename or move classes');
  if (assigning && !can(a, 'school.manage') && !canIn(a, 'teachers.assign', sectionId)) {
    throw forbidden('You can only pick teachers for classes on your own floor');
  }
  await checkFloor(a.school._id, body.floorId);
  await checkAssignments(a.school._id, body);
  if (body.teachers) {
    // One row per teacher per subject; drop exact repeats.
    const seen = new Set<string>();
    body.teachers = body.teachers.filter((t) => !seen.has(`${t.userId}:${t.subject.toLowerCase()}`) && seen.add(`${t.userId}:${t.subject.toLowerCase()}`));
  }
  const s = await Section.findOneAndUpdate({ _id: sectionId, schoolId: a.school._id }, body, { new: true });
  if (!s) throw notFound('Class not found');
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'section.update', entity: 'Section', entityId: s._id, after: body });
  res.json(s);
});

setupRouter.delete('/sections/:id', requirePermission('school.manage'), async (req, res) => {
  const a = ctx(req);
  if (await Student.exists({ schoolId: a.school._id, sectionId: req.params.id })) {
    throw badRequest('This class has students. Move them first.');
  }
  await Section.deleteOne({ _id: req.params.id, schoolId: a.school._id });
  res.status(204).end();
});

// ---------- Roles ----------
const GrantBody = z.object({ permission: z.enum(PERMISSION_KEYS as [Permission, ...Permission[]]), reach: z.enum(REACHES) });
const RoleBody = z.object({
  name: z.string().trim().min(2, 'Give the role a name').max(40),
  description: z.string().trim().max(200).default(''),
  grants: z.array(GrantBody).max(PERMISSION_KEYS.length * 2),
});

setupRouter.get('/roles', requirePermission('staff.manage', 'roles.manage'), async (req, res) => {
  const a = ctx(req);
  const [roles, users] = await Promise.all([
    Role.find({ schoolId: a.school._id }).sort({ createdAt: 1 }).lean(),
    User.find({ schoolId: a.school._id, active: true }, 'roleId').lean(),
  ]);
  res.json(
    roles.map((r) => ({
      ...r,
      staffCount: users.filter((u) => String(u.roleId) === String(r._id)).length,
      locked: r.key === 'principal',
      // Roles this person can hand out: none wider than their own powers.
      assignable: covers(a, r.grants),
    })),
  );
});

async function assertRoleName(schoolId: unknown, name: string, exceptId?: string) {
  const rx = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  if (await Role.exists({ schoolId, name: rx, ...(exceptId ? { _id: { $ne: exceptId } } : {}) })) {
    throw badRequest('A role with this name already exists');
  }
}

setupRouter.post('/roles', requirePermission('roles.manage'), async (req, res) => {
  const a = ctx(req);
  const body = RoleBody.parse(req.body);
  const grants = normalizeGrants(body.grants);
  if (!covers(a, grants)) throw forbidden('You cannot give a role more powers than you have');
  await assertRoleName(a.school._id, body.name);
  const role = await Role.create({ schoolId: a.school._id, name: body.name, description: body.description, grants });
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'role.create', entity: 'Role', entityId: role._id, after: role.toObject() });
  res.status(201).json(role);
});

setupRouter.put('/roles/:id', requirePermission('roles.manage'), async (req, res) => {
  const a = ctx(req);
  const body = RoleBody.partial().parse(req.body);
  const role = await Role.findOne({ _id: req.params.id, schoolId: a.school._id });
  if (!role) throw notFound('Role not found');
  if (role.key === 'principal') throw badRequest('The principal role always has every power');
  if (!covers(a, role.grants)) throw forbidden('This role has powers you do not have, so you cannot change it');
  const before = role.toObject();
  if (body.name !== undefined) {
    await assertRoleName(a.school._id, body.name, String(role._id));
    role.name = body.name;
  }
  if (body.description !== undefined) role.description = body.description;
  if (body.grants !== undefined) {
    const grants = normalizeGrants(body.grants);
    if (!covers(a, grants)) throw forbidden('You cannot give a role more powers than you have');
    role.set('grants', grants);
  }
  await role.save();
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'role.update', entity: 'Role', entityId: role._id, before, after: role.toObject() });
  res.json(role);
});

setupRouter.delete('/roles/:id', requirePermission('roles.manage'), async (req, res) => {
  const a = ctx(req);
  const role = await Role.findOne({ _id: req.params.id, schoolId: a.school._id });
  if (!role) throw notFound('Role not found');
  if (role.key) throw badRequest('Built-in roles cannot be deleted. You can change their powers instead.');
  const using = await User.countDocuments({ schoolId: a.school._id, roleId: role._id });
  if (using) throw badRequest(`${using} staff ${using === 1 ? 'member has' : 'members have'} this role. Give them another role first.`);
  await role.deleteOne();
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'role.delete', entity: 'Role', entityId: role._id, before: role.toObject() });
  res.status(204).end();
});

// ---------- Staff ----------
const StaffBody = z.object({
  name: z.string().trim().min(2, 'Enter their name'),
  phone: z.string(),
  email: z.string().trim().email('Enter a valid email or leave it empty').optional().or(z.literal('')),
  roleId: objectId,
  password: z.string().min(8, 'Use at least 8 characters for the password').optional().or(z.literal('')),
  active: z.boolean().optional(),
  /** Floors this person is in charge of. */
  inchargeOf: z.array(objectId).optional(),
  /** The class this person is class teacher of. */
  classTeacherOf: objectId.nullable().optional(),
});

/** Staff with their role and where they sit in the school structure. */
async function staffView(a: AuthContext, users: any[]) {
  const [roles, floors, sections] = await Promise.all([
    Role.find({ schoolId: a.school._id }, 'name key').lean(),
    Floor.find({ schoolId: a.school._id }, 'name inchargeIds').lean(),
    Section.find({ schoolId: a.school._id }, 'grade name classTeacherId teachers').lean(),
  ]);
  const roleById = new Map(roles.map((r) => [String(r._id), r]));
  return users.map((u) => {
    const id = String(u._id);
    const role = roleById.get(String(u.roleId));
    return {
      ...publicUser(u),
      role: role ? { id: String(role._id), name: role.name, key: role.key ?? null } : null,
      inchargeOf: floors.filter((f) => f.inchargeIds.some((x) => String(x) === id)).map((f) => ({ id: String(f._id), name: f.name })),
      classTeacherOf: sortSections(sections.filter((s) => String(s.classTeacherId) === id)).map((s) => ({ id: String(s._id), label: sectionLabel(s) })),
      teaches: sortSections(sections.filter((s) => s.teachers?.some((t) => String(t.userId) === id))).map((s) => ({
        id: String(s._id),
        label: sectionLabel(s),
        subjects: s.teachers.filter((t) => String(t.userId) === id).map((t) => t.subject).filter(Boolean),
      })),
    };
  });
}

setupRouter.get('/staff', requirePermission('staff.manage', 'teachers.assign', 'school.manage'), async (req, res) => {
  const a = ctx(req);
  const users = await User.find({ schoolId: a.school._id }).sort({ active: -1, name: 1 }).lean();
  res.json(await staffView(a, users));
});

async function applyAssignments(a: AuthContext, userId: unknown, body: { inchargeOf?: string[]; classTeacherOf?: string | null }) {
  const schoolId = a.school._id;
  if (body.inchargeOf !== undefined) {
    if (body.inchargeOf.length && (await Floor.countDocuments({ schoolId, _id: { $in: body.inchargeOf } })) !== new Set(body.inchargeOf).size) {
      throw badRequest('Pick floors from this school');
    }
    await Floor.updateMany({ schoolId, inchargeIds: userId, _id: { $nin: body.inchargeOf } }, { $pull: { inchargeIds: userId } });
    await Floor.updateMany({ schoolId, _id: { $in: body.inchargeOf } }, { $addToSet: { inchargeIds: userId } });
  }
  if (body.classTeacherOf !== undefined) {
    if (body.classTeacherOf && !(await Section.exists({ schoolId, _id: body.classTeacherOf }))) throw badRequest('Pick a class from this school');
    await Section.updateMany({ schoolId, classTeacherId: userId, _id: { $ne: body.classTeacherOf } }, { $unset: { classTeacherId: 1 } });
    if (body.classTeacherOf) await Section.updateOne({ schoolId, _id: body.classTeacherOf }, { classTeacherId: userId });
  }
}

async function loadAssignableRole(a: AuthContext, roleId: string) {
  const role = await Role.findOne({ _id: roleId, schoolId: a.school._id }).lean();
  if (!role) throw badRequest('Pick a role from this school');
  if (!covers(a, role.grants)) throw forbidden('You cannot give someone a role with more powers than you have');
  return role;
}

/** Keep at least one active principal so nobody locks the school out. */
async function assertPrincipalRemains(a: AuthContext, userId: unknown) {
  const principal = await Role.findOne({ schoolId: a.school._id, key: 'principal' }, '_id').lean();
  const others = await User.countDocuments({ schoolId: a.school._id, roleId: principal?._id, active: true, _id: { $ne: userId } });
  if (!others) throw badRequest('The school needs at least one active principal');
}

setupRouter.post('/staff', requirePermission('staff.manage'), async (req, res) => {
  const a = ctx(req);
  const body = StaffBody.parse(req.body);
  const phone = normalizePhone(body.phone);
  if (!phone) throw badRequest('Enter a valid 10-digit mobile number');
  await loadAssignableRole(a, body.roleId);
  if (!body.password && !otpAvailable) {
    throw badRequest('Set a first password for them. Login codes need WhatsApp, which is not connected yet.');
  }
  const user = await User.create({
    schoolId: a.school._id,
    name: body.name,
    phone,
    email: body.email || undefined,
    roleId: body.roleId,
    passwordHash: body.password ? await bcrypt.hash(body.password, 10) : undefined,
    mustChangePassword: Boolean(body.password),
  });
  await applyAssignments(a, user._id, body);
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'staff.create', entity: 'User', entityId: user._id, after: publicUser(user) });
  res.status(201).json((await staffView(a, [user]))[0]);
});

setupRouter.put('/staff/:id', requirePermission('staff.manage'), async (req, res) => {
  const a = ctx(req);
  const body = StaffBody.partial().parse(req.body);
  const user = await User.findOne({ _id: req.params.id, schoolId: a.school._id });
  if (!user) throw notFound('Staff member not found');
  const self = String(user._id) === String(a.user._id);
  const current = await Role.findById(user.roleId).lean();
  if (current && !self && !covers(a, current.grants)) throw forbidden('This person has powers you do not have, so you cannot change them');
  if (body.roleId !== undefined && String(body.roleId) !== String(user.roleId)) {
    if (self) throw badRequest('You cannot change your own role');
    await loadAssignableRole(a, body.roleId);
    if (current?.key === 'principal') await assertPrincipalRemains(a, user._id);
  }
  if (body.active === false && user.active) {
    if (self) throw badRequest('You cannot switch off your own account');
    if (current?.key === 'principal') await assertPrincipalRemains(a, user._id);
  }
  const before = publicUser(user);
  if (body.phone !== undefined) {
    const phone = normalizePhone(body.phone);
    if (!phone) throw badRequest('Enter a valid 10-digit mobile number');
    user.phone = phone;
  }
  for (const k of ['name', 'roleId', 'active'] as const) {
    if (body[k] !== undefined) user.set(k, body[k]);
  }
  if (body.email !== undefined) user.email = body.email || undefined;
  if (body.password) {
    user.passwordHash = await bcrypt.hash(body.password, 10);
    user.mustChangePassword = !self;
  }
  await user.save();
  await applyAssignments(a, user._id, body);
  await audit({ schoolId: a.school._id, userId: a.user._id, action: 'staff.update', entity: 'User', entityId: user._id, before, after: publicUser(user) });
  res.json((await staffView(a, [user]))[0]);
});
