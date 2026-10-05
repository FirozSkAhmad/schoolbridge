import type { RequestHandler, Request } from 'express';
import jwt from 'jsonwebtoken';
import { REACH_RANK, type Permission, type Reach } from '@schoolbridge/shared';
import { config } from '../config.js';
import { HttpError, forbidden } from '../lib/errors.js';
import { Floor, Role, Section, School, User, type SchoolDoc, type UserDoc } from '../models/index.js';

/** Where one power applies for this user. */
export interface Grant {
  reach: Reach;
  /** Whole school. */
  all: boolean;
  /** Sections the power covers (empty when `all`). */
  sectionIds: string[];
  /** Floors the power covers as a whole (floor reach only; empty when `all`). */
  floorIds: string[];
}

export interface Scope {
  /** Sees every section in the school. */
  all: boolean;
  /** Floors this person is in charge of. */
  floorIds: string[];
  /** Sections where this person is the class teacher. */
  ownSectionIds: string[];
  /** Sections this person teaches, including their own class. */
  teachingSectionIds: string[];
  /** Every section any of their powers reaches (empty when `all`). */
  sectionIds: string[];
}

export interface AuthContext {
  user: UserDoc;
  school: SchoolDoc;
  role: { id: string; name: string; key: string | null };
  access: Partial<Record<Permission, Grant>>;
  scope: Scope;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

interface AccessPayload {
  sub: string;
  sid: string;
  typ: 'access';
}

export function signTokens(user: { _id: unknown; schoolId: unknown }) {
  const sub = String(user._id);
  const sid = String(user.schoolId);
  const accessToken = jwt.sign({ sub, sid, typ: 'access' }, config.JWT_SECRET, {
    expiresIn: config.ACCESS_TOKEN_TTL as jwt.SignOptions['expiresIn'],
  });
  const refreshToken = jwt.sign({ sub, sid, typ: 'refresh' }, config.JWT_REFRESH_SECRET, {
    expiresIn: config.REFRESH_TOKEN_TTL as jwt.SignOptions['expiresIn'],
  });
  return { accessToken, refreshToken };
}

export function verifyRefresh(token: string): { sub: string; sid: string } {
  try {
    const p = jwt.verify(token, config.JWT_REFRESH_SECRET) as any;
    if (p.typ !== 'refresh') throw new Error('wrong token type');
    return p;
  } catch {
    throw new HttpError(401, 'Session expired, please log in again');
  }
}

/** Turn the user's role and their place in the school structure into per-power section lists. */
export async function computeAccess(user: UserDoc): Promise<Pick<AuthContext, 'role' | 'access' | 'scope'>> {
  const role = await Role.findOne({ _id: user.roleId, schoolId: user.schoolId }).lean();
  const grants = role?.grants ?? [];
  const floorIds = (await Floor.find({ schoolId: user.schoolId, inchargeIds: user._id }, '_id').lean()).map((f) => String(f._id));
  const sections = await Section.find(
    { schoolId: user.schoolId, $or: [{ classTeacherId: user._id }, { 'teachers.userId': user._id }, { floorId: { $in: floorIds } }] },
    'floorId classTeacherId teachers',
  ).lean();
  const me = String(user._id);
  const ownSectionIds = sections.filter((s) => String(s.classTeacherId) === me).map((s) => String(s._id));
  const teachingSectionIds = sections
    .filter((s) => String(s.classTeacherId) === me || s.teachers?.some((t) => String(t.userId) === me))
    .map((s) => String(s._id));
  const floorSectionIds = sections.filter((s) => s.floorId && floorIds.includes(String(s.floorId))).map((s) => String(s._id));
  const reachSections: Record<Reach, string[]> = {
    own: ownSectionIds,
    teaching: teachingSectionIds,
    floor: [...new Set([...floorSectionIds, ...teachingSectionIds])],
    school: [],
  };

  const access: AuthContext['access'] = {};
  for (const g of grants) {
    const reach = g.reach as Reach;
    access[g.permission as Permission] = {
      reach,
      all: reach === 'school',
      sectionIds: reachSections[reach],
      floorIds: reach === 'floor' ? floorIds : [],
    };
  }
  const all = grants.some((g) => g.reach === 'school');
  const sectionIds = all ? [] : [...new Set([...teachingSectionIds, ...Object.values(access).flatMap((g) => g!.sectionIds)])];
  return {
    role: { id: String(user.roleId), name: role?.name ?? 'No role', key: role?.key ?? null },
    access,
    scope: { all, floorIds, ownSectionIds, teachingSectionIds, sectionIds },
  };
}

export const authenticate: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  if (!token) throw new HttpError(401, 'Please log in');
  let payload: AccessPayload;
  try {
    payload = jwt.verify(token, config.JWT_SECRET) as AccessPayload;
    if (payload.typ !== 'access') throw new Error('wrong token type');
  } catch {
    throw new HttpError(401, 'Session expired, please log in again');
  }
  const [user, school] = await Promise.all([User.findById(payload.sub), School.findById(payload.sid)]);
  if (!user || !user.active || !school || String(user.schoolId) !== String(school._id)) {
    throw new HttpError(401, 'Account not active');
  }
  req.auth = { user, school, ...(await computeAccess(user)) };
  next();
};

export function ctx(req: Request): AuthContext {
  if (!req.auth) throw new HttpError(401, 'Please log in');
  return req.auth;
}

/** Does the user hold this power anywhere? */
export function can(a: AuthContext, permission: Permission) {
  return Boolean(a.access[permission]);
}

/** Does the power reach this section? */
export function canIn(a: AuthContext, permission: Permission, sectionId: unknown) {
  const g = a.access[permission];
  return Boolean(g && (g.all || g.sectionIds.includes(String(sectionId))));
}

const NO_POWER = 'Your role does not allow this. Ask your principal.';

export function assertCan(a: AuthContext, permission: Permission, sectionId?: unknown, message = NO_POWER) {
  if (sectionId === undefined ? !can(a, permission) : !canIn(a, permission, sectionId)) throw forbidden(message);
}

/** Allow the request when the user holds any of these powers. */
export const requirePermission =
  (...permissions: Permission[]): RequestHandler =>
  (req, _res, next) => {
    const a = ctx(req);
    if (!permissions.some((p) => can(a, p))) throw forbidden(NO_POWER);
    next();
  };

/** Mongo filter limiting a query to the sections a power reaches. Refuses when the user lacks it. */
export function grantFilter(a: AuthContext, permission: Permission, field = 'sectionId'): Record<string, unknown> {
  const g = a.access[permission];
  if (!g) throw forbidden(NO_POWER);
  return g.all ? {} : { [field]: { $in: g.sectionIds } };
}

/** Can this user hand out these powers? Nobody can give a power wider than their own. */
export function covers(a: AuthContext, grants: { permission: string; reach: string }[]) {
  return grants.every((g) => {
    const mine = a.access[g.permission as Permission];
    return mine && REACH_RANK[mine.reach] >= REACH_RANK[g.reach as Reach];
  });
}

export function canAccessSection(a: AuthContext, sectionId: string) {
  return a.scope.all || a.scope.sectionIds.includes(String(sectionId));
}

export function assertSection(a: AuthContext, sectionId: string) {
  if (!canAccessSection(a, String(sectionId))) throw forbidden('This class is not assigned to you');
}

/** Mongo filter limiting a query to the sections in scope. */
export function sectionFilter(a: AuthContext, field = 'sectionId'): Record<string, unknown> {
  return a.scope.all ? {} : { [field]: { $in: a.scope.sectionIds } };
}

/** Floors the user may target (notices, reports). */
export async function floorsInScope(a: AuthContext): Promise<string[]> {
  if (a.scope.all) return (await Floor.find({ schoolId: a.school._id }, '_id').lean()).map((f) => String(f._id));
  return a.scope.floorIds;
}
