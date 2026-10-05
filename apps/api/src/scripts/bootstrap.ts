/**
 * Create a real school and its first admin on an empty (or existing) database, without demo data.
 *
 *   npm run bootstrap -w @schoolbridge/api -- \
 *     --school "Sunrise Public School" --code SUNRISE \
 *     --admin "Radha Krishnan" --phone 9876543210 --password 'a-long-password'
 *
 * Safe to run twice: an existing school code or admin phone is left as it is.
 * Everything else (floors, classes, staff, students) is done from the admin screens.
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { normalizePhone } from '@schoolbridge/shared';
import { connectDb, disconnectDb } from '../lib/db.js';
import { School, User } from '../models/index.js';

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

const name = arg('school');
const code = arg('code')?.toUpperCase();
const adminName = arg('admin');
const phone = normalizePhone(arg('phone'));
const password = arg('password');

if (!name || !code || !adminName || !phone || !password || password.length < 8) {
  console.error('Usage: --school "Name" --code CODE --admin "Admin name" --phone 98XXXXXXXX --password <8+ chars>');
  process.exit(1);
}

await connectDb();
await Promise.all(mongoose.modelNames().map((n) => mongoose.model(n).syncIndexes()));

let school = await School.findOne({ code });
if (school) console.log(`School ${code} already exists: ${school.name}`);
else {
  school = await School.create({ name, code });
  console.log(`✓ Created school ${name} (${code})`);
}

const existing = await User.findOne({ schoolId: school._id, phone });
if (existing) console.log(`A staff member with ${phone} already exists: ${existing.name}`);
else {
  await User.create({ schoolId: school._id, name: adminName, phone, roles: ['admin'], passwordHash: await bcrypt.hash(password, 10) });
  console.log(`✓ Created admin ${adminName} (${phone})`);
}
console.log('\nLog in to the staff app with that phone and password, then: Setup → floors and classes → staff → Students → Import.');
await disconnectDb();
