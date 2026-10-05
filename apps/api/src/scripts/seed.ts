/**
 * Load the sample school for local development.
 *
 *   npm run seed            # wipes the database named in MONGODB_URI and reseeds
 */
import { connectDb, disconnectDb } from '../lib/db.js';
import { closeRedis } from '../lib/redis.js';
import { seedSampleSchool } from '../services/sampleSchool.js';

await connectDb();
const out = await seedSampleSchool();
console.log(`
Seeded ${out.school.name} (code ${out.school.code})
  ${out.sections.length} sections, ${out.students} students, ${out.days} days of attendance history

Log in with phone + password "demo1234" (or OTP; in mock mode the code is shown on screen):
  Principal                  9000000001
  Floor in-charge (ground)   9000000002
  Floor in-charge (first)    9000000003
  Class teacher 1-A ... 5-B  9000000010 ... 9000000015
  Maths teacher in 5-B       9000000020
`);
await disconnectDb();
await closeRedis();
