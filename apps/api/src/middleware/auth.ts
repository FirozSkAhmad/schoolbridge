import type { RequestHandler, Request } from 'express';
import jwt from 'jsonwebtoken';
import type { Role } from '@schoolbridge/shared';
import { config } from '../config.js';
import { HttpError, forbidden } from '../lib/errors.js';
import { Floor, Section, School, User, type SchoolDoc, type UserDoc } from '../models/index.js';

export interface Scope {
  /** Admins see everything in their school. */
  all: boolean;
  floorIds: string[];
  /** Sections on the user's floors (floor in-charge). */
  floorSectionIds: string[];
  /** Sections where the user is the class teacher. */
  classSectionIds: string[];
  /** Sections the user takes the first period for. */
  periodSectionIds: string[];
  /** Union of the above. */
  sectionIds: string[];
}

export interface AuthContext {
  user: UserDoc;
  school: SchoolDoc;
  roles: Role[];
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

export async function computeScope(user: UserDoc): Promise<Scope> {
  const roles = user.roles as Role[];
  if (roles.includes('admin')) {
    return { all: true, floorIds: [], floorSectionIds: [], classSectionIds: [], periodSectionIds: [], sectionIds: [] };
  }
  const floorIds = roles.includes('floor_incharge') ? user.floorIds.map(String) : [];
  const [floorSections, classSections] = await Promise.all([
    floorIds.length ? Section.find({ schoolId: user.schoolId, floorId: { $in: floorIds } }, '_id').lean() : [],
    roles.includes('class_teacher') ? Section.find({ schoolId: user.schoolId, classTeacherId: user._id }, '_id').lean() : [],
  ]);
  const floorSectionIds = floorSections.map((s) => String(s._id));
  const classSectionIds = classSections.map((s) => String(s._id));
  const periodSectionIds = roles.includes('period_teacher') ? user.sectionIds.map(String) : [];
  const sectionIds = [...new Set([...floorSectionIds, ...classSectionIds, ...periodSectionIds])];
  return { all: false, floorIds, floorSectionIds, classSectionIds, periodSectionIds, sectionIds };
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
  req.auth = { user, school, roles: user.roles as Role[], scope: await computeScope(user) };
  next();
};

export function ctx(req: Request): AuthContext {
  if (!req.auth) throw new HttpError(401, 'Please log in');
  return req.auth;
}

export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (req, _res, next) => {
    const a = ctx(req);
    if (!a.roles.some((r) => roles.includes(r))) throw forbidden();
    next();
  };

/** Which of the user's roles apply to a given section. */
export function rolesForSection(a: AuthContext, sectionId: string): Set<Role> {
  const s = new Set<Role>();
  if (a.scope.all) s.add('admin');
  if (a.scope.floorSectionIds.includes(sectionId)) s.add('floor_incharge');
  if (a.scope.classSectionIds.includes(sectionId)) s.add('class_teacher');
  if (a.scope.periodSectionIds.includes(sectionId)) s.add('period_teacher');
  return s;
}

export function canAccessSection(a: AuthContext, sectionId: string) {
  return a.scope.all || a.scope.sectionIds.includes(String(sectionId));
}

export function assertSection(a: AuthContext, sectionId: string) {
  if (!canAccessSection(a, String(sectionId))) throw forbidden('This section is not assigned to you');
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
