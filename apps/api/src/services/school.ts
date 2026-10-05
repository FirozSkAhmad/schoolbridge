import bcrypt from 'bcryptjs';
import type { Types } from 'mongoose';
import { SYSTEM_ROLES, type SystemRoleKey } from '@schoolbridge/shared';
import { Floor, Role, School, Section, Student, User, type RoleDoc } from '../models/index.js';

type Id = Types.ObjectId | string;

/** Add the built-in roles to a school if they are missing, and return them by key. */
export async function ensureSystemRoles(schoolId: Id) {
  const out = {} as Record<SystemRoleKey, RoleDoc>;
  for (const [key, def] of Object.entries(SYSTEM_ROLES) as [SystemRoleKey, (typeof SYSTEM_ROLES)[SystemRoleKey]][]) {
    out[key] = (await Role.findOneAndUpdate(
      { schoolId, key },
      { $setOnInsert: { schoolId, key, name: def.name, description: def.description, grants: def.grants } },
      { upsert: true, new: true },
    ))!;
  }
  // The principal always has every power, including ones added after the school signed up.
  out.principal.grants = SYSTEM_ROLES.principal.grants as any;
  await out.principal.save();
  return out;
}

/** "Sunrise Public School" → "SUNRISE", or "SUNRISE2" when that is taken. Used to log in at a second school. */
export async function uniqueSchoolCode(name: string) {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, '').split(/\s+/).filter(Boolean);
  const generic = new Set(['THE', 'SCHOOL', 'PUBLIC', 'HIGH', 'ENGLISH', 'MEDIUM', 'INTERNATIONAL', 'CONVENT', 'ACADEMY']);
  const base = (words.find((w) => !generic.has(w) && w.length >= 3) ?? words[0] ?? 'SCHOOL').slice(0, 10);
  for (let n = 1; ; n++) {
    const code = n === 1 ? base : `${base}${n}`;
    if (!(await School.exists({ code }))) return code;
  }
}

export async function createSchool(input: { name: string; address?: string; principalName: string; phone: string; password: string; code?: string }) {
  const school = await School.create({ name: input.name, address: input.address, code: input.code ?? (await uniqueSchoolCode(input.name)) });
  const roles = await ensureSystemRoles(school._id);
  const principal = await User.create({
    schoolId: school._id,
    name: input.principalName,
    phone: input.phone,
    roleId: roles.principal._id,
    passwordHash: await bcrypt.hash(input.password, 10),
  });
  return { school, principal, roles };
}

/** What the principal still has to set up; drives the getting-started checklist. */
export async function setupProgress(schoolId: Id) {
  const school = await School.findById(schoolId).lean();
  const [floors, sections, staff, students, noClassTeacher] = await Promise.all([
    Floor.countDocuments({ schoolId }),
    Section.countDocuments({ schoolId }),
    User.countDocuments({ schoolId, active: true }),
    Student.countDocuments({ schoolId, active: true }),
    Section.countDocuments({ schoolId, classTeacherId: null }),
  ]);
  const floorsWithoutIncharge = await Floor.countDocuments({ schoolId, $or: [{ inchargeIds: { $size: 0 } }, { inchargeIds: { $exists: false } }] });
  return {
    details: Boolean(school?.address && school?.phone),
    floors,
    sections,
    staff,
    students,
    classesWithoutClassTeacher: noClassTeacher,
    floorsWithoutIncharge,
  };
}

/** On boot: give every school the built-in roles, and the principal any newly added powers. */
export async function syncAllSchools() {
  for (const s of await School.find({}, '_id').lean()) await ensureSystemRoles(s._id);
}
