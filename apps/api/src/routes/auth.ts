import { Router } from 'express';
import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { normalizePhone } from '@schoolbridge/shared';
import { config } from '../config.js';
import { HttpError, badRequest } from '../lib/errors.js';
import { redis } from '../lib/redis.js';
import { School, Section, User } from '../models/index.js';
import { authenticate, ctx, signTokens, verifyRefresh } from '../middleware/auth.js';
import { sendNow } from '../services/messaging.js';
import { template } from '../services/whatsapp/templates.js';

export const authRouter = Router();

const PhoneBody = z.object({ phone: z.string(), schoolCode: z.string().optional() });

async function findStaff(phoneRaw: string, schoolCode?: string) {
  const phone = normalizePhone(phoneRaw);
  if (!phone) throw badRequest('Enter a valid mobile number');
  const filter: Record<string, unknown> = { phone, active: true };
  if (schoolCode) {
    const school = await School.findOne({ code: schoolCode.toUpperCase() });
    if (!school) throw badRequest('Unknown school code');
    filter.schoolId = school._id;
  }
  const users = await User.find(filter).limit(2);
  if (users.length > 1) throw badRequest('This number is registered at more than one school. Enter the school code.');
  return { phone, user: users[0] ?? null };
}

/** Simple fixed-window limiter in Redis. */
async function limit(key: string, max: number, windowSec: number) {
  const k = `ratelimit:${key}`;
  const n = await redis().incr(k);
  if (n === 1) await redis().expire(k, windowSec);
  if (n > max) throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
}

authRouter.post('/otp/request', async (req, res) => {
  const body = PhoneBody.parse(req.body);
  const { phone, user } = await findStaff(body.phone, body.schoolCode);
  await limit(`otp:${phone}`, 5, 15 * 60);
  // Same response whether or not the number exists, so the endpoint can't be used to probe staff numbers.
  const out: Record<string, unknown> = { ok: true, expiresInSeconds: 300 };
  if (user) {
    const code = String(randomInt(100000, 1000000));
    await redis().set(`otp:${phone}`, JSON.stringify({ code, userId: String(user._id), tries: 0 }), 'EX', 300);
    await sendNow({
      schoolId: user.schoolId,
      phone,
      type: 'otp',
      costCategory: 'authentication',
      message: template('login_otp', [code], { copyCode: code }),
    });
    if (config.WHATSAPP_MODE === 'mock') out.devCode = code;
  }
  res.json(out);
});

authRouter.post('/otp/verify', async (req, res) => {
  const { phone: raw, code } = z.object({ phone: z.string(), code: z.string() }).parse(req.body);
  const phone = normalizePhone(raw);
  if (!phone) throw badRequest('Enter a valid mobile number');
  const key = `otp:${phone}`;
  const stored = await redis().get(key);
  if (!stored) throw new HttpError(401, 'Code expired. Request a new one.');
  const data = JSON.parse(stored) as { code: string; userId: string; tries: number };
  if (data.code !== code.trim()) {
    data.tries += 1;
    if (data.tries >= 5) await redis().del(key);
    else await redis().set(key, JSON.stringify(data), 'KEEPTTL');
    throw new HttpError(401, 'Wrong code');
  }
  await redis().del(key);
  const user = await User.findById(data.userId);
  if (!user || !user.active) throw new HttpError(401, 'Account not active');
  res.json({ ...signTokens(user), user: publicUser(user) });
});

authRouter.post('/password', async (req, res) => {
  const body = PhoneBody.extend({ password: z.string() }).parse(req.body);
  const { phone, user } = await findStaff(body.phone, body.schoolCode);
  await limit(`pwd:${phone}`, 10, 15 * 60);
  if (!user?.passwordHash || !(await bcrypt.compare(body.password, user.passwordHash))) {
    throw new HttpError(401, 'Wrong phone number or password');
  }
  res.json({ ...signTokens(user), user: publicUser(user) });
});

authRouter.post('/refresh', async (req, res) => {
  const { refreshToken } = z.object({ refreshToken: z.string() }).parse(req.body);
  const p = verifyRefresh(refreshToken);
  const user = await User.findById(p.sub);
  if (!user || !user.active) throw new HttpError(401, 'Account not active');
  res.json(signTokens(user));
});

export function publicUser(u: any) {
  return {
    id: String(u._id),
    schoolId: String(u.schoolId),
    name: u.name,
    phone: u.phone,
    email: u.email,
    roles: u.roles,
    floorIds: (u.floorIds ?? []).map(String),
    sectionIds: (u.sectionIds ?? []).map(String),
    active: u.active,
    hasPassword: Boolean(u.passwordHash),
  };
}

export const meRouter = Router();

meRouter.get('/', authenticate, async (req, res) => {
  const a = ctx(req);
  const sections = await Section.find(a.scope.all ? { schoolId: a.school._id } : { _id: { $in: a.scope.sectionIds } })
    .sort({ grade: 1, name: 1 })
    .lean();
  res.json({
    user: publicUser(a.user),
    school: {
      id: String(a.school._id),
      name: a.school.name,
      code: a.school.code,
      timezone: a.school.timezone,
      settings: a.school.settings,
    },
    scope: a.scope,
    sections: sections.map((s) => ({ id: String(s._id), grade: s.grade, name: s.name, floorId: s.floorId ? String(s.floorId) : null })),
  });
});

meRouter.put('/password', authenticate, async (req, res) => {
  const { password } = z.object({ password: z.string().min(8, 'Use at least 8 characters') }).parse(req.body);
  const a = ctx(req);
  a.user.passwordHash = await bcrypt.hash(password, 10);
  await a.user.save();
  res.json({ ok: true });
});
