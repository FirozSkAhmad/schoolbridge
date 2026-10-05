/**
 * Demo data: one school, 2 floors, 6 sections, ~200 students with parents, staff for every role,
 * three weeks of attendance history, an exam with published Unit Test results, and two notices.
 *
 *   npm run seed            # wipes the database named in MONGODB_URI and reseeds
 *
 * All phone numbers are fake (+91 90000 xxxxx). With WHATSAPP_MODE=mock nothing is sent anywhere.
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { dateRange, gradeFor, todayIn } from '@schoolbridge/shared';
import { connectDb, disconnectDb } from '../lib/db.js';
import { closeRedis } from '../lib/redis.js';
import {
  AttendanceRecord,
  AttendanceSession,
  Exam,
  Floor,
  Guardian,
  Mark,
  MarksUpload,
  Notice,
  School,
  Section,
  Student,
  User,
} from '../models/index.js';

const FIRST = ['Aarav', 'Vivaan', 'Aditya', 'Vihaan', 'Arjun', 'Sai', 'Reyansh', 'Ayaan', 'Krishna', 'Ishaan', 'Ananya', 'Diya', 'Saanvi', 'Aadhya', 'Pari', 'Anika', 'Navya', 'Myra', 'Sara', 'Riya', 'Kavya', 'Meera', 'Rohan', 'Kabir', 'Farhan', 'Zoya', 'Imran', 'Sana', 'Lakshmi', 'Ravi'];
const LAST = ['Sharma', 'Reddy', 'Khan', 'Patel', 'Kumar', 'Rao', 'Naidu', 'Iyer', 'Singh', 'Ahmed', 'Gupta', 'Verma', 'Shaik', 'Das', 'Joshi'];
const PARENT_FIRST = ['Suresh', 'Ramesh', 'Mahesh', 'Anil', 'Sunil', 'Ravi', 'Salim', 'Imtiaz', 'Venkat', 'Prakash'];
const MOTHER_FIRST = ['Lakshmi', 'Sunita', 'Priya', 'Anjali', 'Fatima', 'Shabana', 'Padma', 'Kavitha', 'Rekha', 'Asha'];

let seed = 42;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pickOne = <T>(arr: T[]) => arr[Math.floor(rand() * arr.length)];

export async function seedDemo() {
  await mongoose.connection.db!.dropDatabase();
  await Promise.all(mongoose.modelNames().map((n) => mongoose.model(n).syncIndexes()));

  const school = await School.create({
    name: 'Sunrise Public School',
    code: 'SUNRISE',
    address: 'Road No. 5, Banjara Hills, Hyderabad',
    phone: '+91 40 0000 0000',
    officeHours: 'Mon–Sat, 8:30 AM – 3:30 PM',
    academicYear: '2026-27',
    settings: { alertDelayMinutes: 10, attendanceCutoff: '10:00', lowAttendanceThreshold: 75, alertBothGuardians: false, requireOptIn: true },
  });
  const sid = school._id;
  const ground = await Floor.create({ schoolId: sid, name: 'Ground floor (Classes 1–3)' });
  const first = await Floor.create({ schoolId: sid, name: 'First floor (Classes 4–5)' });

  const pwd = await bcrypt.hash('demo1234', 10);
  const staff = async (name: string, n: number, roles: string[], extra: Record<string, unknown> = {}) =>
    User.create({ schoolId: sid, name, phone: `+9190000000${String(n).padStart(2, '0')}`, roles, passwordHash: pwd, ...extra });

  const admin = await staff('Mrs. Radha Krishnan (Principal)', 1, ['admin']);
  const floorGround = await staff('Mr. Joseph Thomas', 2, ['floor_incharge'], { floorIds: [ground._id] });
  const floorFirst = await staff('Ms. Nasreen Begum', 3, ['floor_incharge'], { floorIds: [first._id] });

  const sectionDefs = [
    { grade: '1', name: 'A', floor: ground },
    { grade: '2', name: 'A', floor: ground },
    { grade: '3', name: 'A', floor: ground },
    { grade: '4', name: 'A', floor: first },
    { grade: '5', name: 'A', floor: first },
    { grade: '5', name: 'B', floor: first },
  ];
  const teacherNames = ['Ms. Anitha Rao', 'Mr. Srinivas Kumar', 'Ms. Deepa Nair', 'Mr. Faisal Ali', 'Ms. Kavya Reddy', 'Mr. Harish Gupta'];
  const sections = [];
  for (const [i, d] of sectionDefs.entries()) {
    const teacher = await staff(teacherNames[i], 10 + i, ['class_teacher', 'period_teacher']);
    const section = await Section.create({ schoolId: sid, grade: d.grade, name: d.name, floorId: d.floor._id, classTeacherId: teacher._id, academicYear: '2026-27' });
    teacher.sectionIds = [section._id];
    await teacher.save();
    sections.push({ section, teacher });
  }
  // A subject teacher who takes the first period in 5-B on days the class teacher can't.
  const periodOnly = await staff('Mr. Vikram Joshi', 20, ['period_teacher'], { sectionIds: [sections[5].section._id] });

  // Students + parents
  let adm = 1001;
  let phoneN = 10001;
  const allStudents = [];
  const sizes = [32, 34, 33, 34, 34, 33];
  for (const [i, { section }] of sections.entries()) {
    const names = new Set<string>();
    while (names.size < sizes[i]) names.add(`${pickOne(FIRST)} ${pickOne(LAST)}`);
    const sorted = [...names].sort();
    for (const [r, name] of sorted.entries()) {
      const student = await Student.create({
        schoolId: sid,
        admissionNo: `A${adm++}`,
        rollNo: r + 1,
        name,
        gender: FIRST.indexOf(name.split(' ')[0]) % 20 >= 10 ? 'F' : 'M',
        sectionId: section._id,
      });
      // ~8% of students are siblings sharing a parent with the previous student created.
      const sibling = allStudents.length && rand() < 0.08 ? allStudents[allStudents.length - 1] : null;
      let guardianIds: mongoose.Types.ObjectId[];
      if (sibling) {
        guardianIds = sibling.guardianIds as any;
        await Guardian.updateMany({ _id: { $in: guardianIds } }, { $addToSet: { studentIds: student._id } });
      } else {
        const surname = name.split(' ')[1];
        const mother = await Guardian.create({
          schoolId: sid,
          name: `${pickOne(MOTHER_FIRST)} ${surname}`,
          relation: 'Mother',
          phone: `+9190000${phoneN++}`,
          studentIds: [student._id],
          primary: true,
          // A few parents have not given consent yet, so alerts skip them.
          whatsappOptIn: rand() < 0.95 ? { at: new Date(), source: 'form' } : undefined,
        });
        guardianIds = [mother._id];
        if (rand() < 0.4) {
          const father = await Guardian.create({
            schoolId: sid,
            name: `${pickOne(PARENT_FIRST)} ${surname}`,
            relation: 'Father',
            phone: `+9190000${phoneN++}`,
            studentIds: [student._id],
            primary: false,
            whatsappOptIn: { at: new Date(), source: 'form' },
          });
          guardianIds.push(father._id);
        }
      }
      student.guardianIds = guardianIds;
      await student.save();
      allStudents.push(student);
    }
  }

  // Attendance for the last ~3 weeks of school days (Mon–Sat), not today.
  const today = todayIn('Asia/Kolkata');
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 24);
  const days = dateRange(start.toISOString().slice(0, 10), today)
    .filter((d) => d !== today && new Date(`${d}T00:00:00Z`).getUTCDay() !== 0)
    .slice(-18);
  // A couple of students with poor attendance and one long absence, so the reports show something.
  const weak = new Set([String(allStudents[5]._id), String(allStudents[40]._id), String(allStudents[120]._id)]);
  const chronic = String(allStudents[77]._id);
  const sessions = [];
  const records = [];
  for (const [di, d] of days.entries()) {
    for (const { section, teacher } of sections) {
      // 5-B missed marking twice; 3-A is often late.
      if (section.grade === '5' && section.name === 'B' && (di === 3 || di === 11)) continue;
      const late = section.grade === '3' && di % 3 === 0;
      const submittedAt = new Date(`${d}T${late ? '10:25' : '09:1' + (di % 10)}:00+05:30`);
      const sessionId = new mongoose.Types.ObjectId();
      const counts = { present: 0, absent: 0, late: 0 };
      for (const s of allStudents.filter((x) => String(x.sectionId) === String(section._id))) {
        const key = String(s._id);
        let status: 'P' | 'A' | 'L' = 'P';
        const r = rand();
        if (key === chronic && di >= days.length - 5) status = 'A';
        else if (weak.has(key)) status = r < 0.35 ? 'A' : 'P';
        else status = r < 0.05 ? 'A' : r < 0.08 ? 'L' : 'P';
        counts[status === 'P' ? 'present' : status === 'A' ? 'absent' : 'late']++;
        records.push({
          schoolId: sid,
          sessionId,
          sectionId: section._id,
          studentId: s._id,
          date: d,
          status,
          history: [{ status, by: teacher._id, at: submittedAt }],
          alert: status === 'A' ? { sentAt: new Date(submittedAt.getTime() + 10 * 60_000), cancelled: false } : { cancelled: false },
        });
      }
      sessions.push({ _id: sessionId, schoolId: sid, sectionId: section._id, date: d, takenBy: teacher._id, submittedAt, alertsAt: new Date(submittedAt.getTime() + 10 * 60_000), status: 'submitted', counts });
    }
  }
  await AttendanceSession.insertMany(sessions);
  for (let i = 0; i < records.length; i += 1000) await AttendanceRecord.insertMany(records.slice(i, i + 1000));

  // Exams
  const subjects = [
    { code: 'ENG', name: 'English', maxMarks: 25, passMarks: 9 },
    { code: 'TEL', name: 'Telugu', maxMarks: 25, passMarks: 9 },
    { code: 'MATH', name: 'Mathematics', maxMarks: 25, passMarks: 9 },
    { code: 'EVS', name: 'EVS', maxMarks: 25, passMarks: 9 },
    { code: 'HIN', name: 'Hindi', maxMarks: 25, passMarks: 9 },
  ];
  const ut1 = await Exam.create({ schoolId: sid, name: 'Unit Test 1', academicYear: '2026-27', gradeScope: [], subjects, date: '2026-07-20' });
  await Exam.create({ schoolId: sid, name: 'Half-Yearly 2026', academicYear: '2026-27', gradeScope: [], subjects: subjects.map((s) => ({ ...s, maxMarks: 80, passMarks: 28 })), date: '2026-10-20' });

  // Unit Test 1 results published for every section.
  const maxTotal = subjects.reduce((t, s) => t + s.maxMarks, 0);
  for (const { section, teacher } of sections) {
    const studs = allStudents.filter((x) => String(x.sectionId) === String(section._id));
    const rows = studs.map((s) => {
      const ability = 0.45 + rand() * 0.5;
      return {
        studentId: s._id,
        rollNo: s.rollNo,
        name: s.name,
        scores: subjects.map((sub) =>
          rand() < 0.02
            ? { subjectCode: sub.code, marks: null, absent: true }
            : { subjectCode: sub.code, marks: Math.min(sub.maxMarks, Math.max(0, Math.round(sub.maxMarks * (ability + (rand() - 0.5) * 0.2)))), absent: false },
        ),
      };
    });
    const upload = await MarksUpload.create({
      schoolId: sid,
      examId: ut1._id,
      sectionId: section._id,
      uploadedBy: teacher._id,
      fileName: 'seed.xlsx',
      status: 'published',
      issues: [],
      rows,
      verifiedBy: admin._id,
      verifiedAt: new Date(),
      publishedAt: new Date(),
      publishedBy: admin._id,
    });
    await Mark.insertMany(
      rows.map((r) => {
        const total = r.scores.reduce((t, s) => t + (s.marks ?? 0), 0);
        const percentage = Math.round((total / maxTotal) * 1000) / 10;
        return { schoolId: sid, examId: ut1._id, sectionId: section._id, studentId: r.studentId, uploadId: upload._id, scores: r.scores, total, maxTotal, percentage, grade: gradeFor(percentage), published: true };
      }),
    );
  }

  await Notice.create([
    {
      schoolId: sid,
      title: 'Dussehra holidays',
      body: 'School will remain closed from 20 Oct to 24 Oct for Dussehra. Classes resume on Saturday, 25 Oct.',
      audience: { type: 'school', ids: [] },
      createdBy: admin._id,
      status: 'published',
      publishedAt: new Date(Date.now() - 2 * 86400_000),
      stats: { recipients: 180, sent: 180, delivered: 176, read: 151, failed: 4 },
    },
    {
      schoolId: sid,
      title: 'Parent-teacher meeting',
      body: 'PTM for Classes 4 and 5 on Saturday at 10 AM in the school hall. Please bring the Unit Test 1 report card.',
      audience: { type: 'floor', ids: [first._id] },
      createdBy: floorFirst._id,
      status: 'published',
      publishedAt: new Date(Date.now() - 86400_000),
      stats: { recipients: 92, sent: 92, delivered: 90, read: 70, failed: 2 },
    },
  ]);

  return {
    school,
    admin,
    floorGround,
    floorFirst,
    teachers: sections.map((s) => s.teacher),
    periodOnly,
    sections: sections.map((s) => s.section),
    students: allStudents.length,
    days: days.length,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await connectDb();
  const out = await seedDemo();
  console.log(`
Seeded ${out.school.name} (code ${out.school.code})
  ${out.sections.length} sections, ${out.students} students, ${out.days} days of attendance history

Log in with phone + password "demo1234" (or OTP; in mock mode the code is shown on screen):
  Admin / principal          9000000001
  Floor in-charge (ground)   9000000002
  Floor in-charge (first)    9000000003
  Class teacher 1-A ... 5-B  9000000010 ... 9000000015
  First-period teacher 5-B   9000000020
`);
  await disconnectDb();
  await closeRedis();
}
