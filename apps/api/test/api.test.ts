import { createHmac } from 'node:crypto';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizePhone, todayIn } from '@schoolbridge/shared';
import { AttendanceRecord, Guardian, MessageLog, Student } from '../src/models/index.js';
import { queue } from '../src/services/queue.js';
import { redis } from '../src/lib/redis.js';
import { MOCK_OUTBOX_KEY } from '../src/services/whatsapp/client.js';
import { api, app, binary, login, setup, teardown, waitFor, type Seed } from './helpers.js';

let seed: Seed;
let adminT: string, teacher5BT: string, teacher1AT: string, periodT: string, floorFirstT: string, floorGroundT: string;
const sec = (label: string) => seed.sections.find((s) => `${s.grade}-${s.name}` === label)!;

beforeAll(async () => {
  seed = await setup();
  [adminT, teacher5BT, teacher1AT, periodT, floorFirstT, floorGroundT] = await Promise.all(
    ['9000000001', '9000000015', '9000000010', '9000000020', '9000000003', '9000000002'].map(login),
  );
});
afterAll(teardown);

describe('auth', () => {
  it('logs in with OTP over (mock) WhatsApp', async () => {
    const r1 = await request(app).post('/api/v1/auth/otp/request').send({ phone: '90000 00001' });
    expect(r1.status).toBe(200);
    expect(r1.body.devCode).toMatch(/^\d{6}$/);
    const bad = await request(app).post('/api/v1/auth/otp/verify').send({ phone: '9000000001', code: '000000' });
    expect(bad.status).toBe(401);
    const ok = await request(app).post('/api/v1/auth/otp/verify').send({ phone: '+919000000001', code: r1.body.devCode });
    expect(ok.status).toBe(200);
    expect(ok.body.user.roles).toContain('admin');
    const refreshed = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: ok.body.refreshToken });
    expect(refreshed.body.accessToken).toBeTruthy();
  });

  it('does not reveal whether a number is staff', async () => {
    const r = await request(app).post('/api/v1/auth/otp/request').send({ phone: '9876500000' });
    expect(r.status).toBe(200);
    expect(r.body.devCode).toBeUndefined();
  });

  it('rejects requests without a token', async () => {
    expect((await request(app).get('/api/v1/me')).status).toBe(401);
  });

  it('scopes a class teacher to their own section', async () => {
    const me = await api(teacher5BT).get('/me');
    expect(me.body.sections.map((s: any) => `${s.grade}-${s.name}`)).toEqual(['5-B']);
    const floor = await api(floorFirstT).get('/me');
    expect(floor.body.sections.map((s: any) => `${s.grade}-${s.name}`)).toEqual(['4-A', '5-A', '5-B']);
  });

  it('only lets admins change setup', async () => {
    expect((await api(teacher5BT).post('/floors', { name: 'Roof' })).status).toBe(403);
    expect((await api(adminT).post('/floors', { name: 'Second floor' })).status).toBe(201);
  });
});

describe('student import', () => {
  it('downloads a template', async () => {
    const res = await api(adminT).get('/students/import/template').buffer(true).parse(binary);
    expect(res.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    expect(wb.getWorksheet('Students')!.getRow(1).getCell(1).value).toBe('Admission No');
  });

  it('reports row errors and blocks the import', async () => {
    const csv = [
      'Admission No,Roll No,Student Name,Class,Section,Parent Name,Parent Phone',
      'N1,40,New Kid,5,B,Parent One,98765 43210',
      'N1,41,Dup Adm,5,B,Parent Two,9876543211',
      'N3,1,Roll Clash,5,B,Parent Three,9876543212',
      'N4,42,Bad Class,9,Z,Parent Four,12345',
    ].join('\n');
    const res = await api(adminT).upload('/students/import', {}, Buffer.from(csv), 'students.csv');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('failed');
    const msgs = res.body.issues.map((i: any) => i.message).join(' | ');
    expect(msgs).toMatch(/also appears in row 2/);
    expect(msgs).toMatch(/Roll 1 in 5-B already belongs/);
    expect(msgs).toMatch(/Class 9-Z is not set up/);
    expect(msgs).toMatch(/not a valid 10-digit/);
    const commit = await api(adminT).post(`/students/import/${res.body.importId}/commit`);
    expect(commit.status).toBe(400);
  });

  it('imports students and links siblings to one parent', async () => {
    const csv = [
      'Admission No,Roll No,Student Name,Gender,Class,Section,Parent Name,Relation,Parent Phone,WhatsApp Consent',
      'N10,40,Asha Varma,F,5,B,Geeta Varma,Mother,9876543299,Y',
      'N11,35,Kiran Varma,M,4,A,Geeta Varma,Mother,+91 98765 43299,Y',
    ].join('\n');
    const res = await api(adminT).upload('/students/import', {}, Buffer.from(csv), 'students.csv');
    expect(res.body.status).toBe('validated');
    expect(res.body.summary).toMatchObject({ valid: 2, create: 2, parents: 1 });
    const commit = await api(adminT).post(`/students/import/${res.body.importId}/commit`);
    expect(commit.status).toBe(200);
    const g = await Guardian.findOne({ phone: '+919876543299' });
    expect(g!.studentIds).toHaveLength(2);
    expect(g!.whatsappOptIn?.source).toBe('import');
  });
});

describe('attendance and absence alerts', () => {
  let students: any[];

  it('lets the teacher swipe and submit, scheduling delayed alerts', async () => {
    const s5b = sec('5-B');
    const get = await api(teacher5BT).get(`/attendance/sections/${s5b._id}`);
    expect(get.status).toBe(200);
    students = get.body.students;
    expect(students.length).toBeGreaterThan(30);
    const records = students.map((s, i) => ({ studentId: s._id, status: i < 2 ? 'A' : i === 2 ? 'L' : 'P' }));

    // Partial draft, then submit with the full set (offline sync style).
    const draft = await api(teacher5BT).put(`/attendance/sections/${s5b._id}`, { records: records.slice(0, 5) });
    expect(draft.status).toBe(200);
    const early = await api(teacher5BT).post(`/attendance/sections/${s5b._id}/submit`, {});
    expect(early.status).toBe(400);
    const sub = await api(teacher5BT).post(`/attendance/sections/${s5b._id}/submit`, { records });
    expect(sub.status).toBe(200);
    expect(new Date(sub.body.alertsAt).getTime()).toBeGreaterThan(Date.now() + 9 * 60_000);

    const delayed = await queue('alerts').getDelayed();
    expect(delayed.length).toBe(2);
  });

  it('cancels the alert when a student is corrected to present inside the window', async () => {
    const rec = await AttendanceRecord.findOne({ studentId: students[0]._id, date: todayIn() });
    const res = await api(teacher5BT).patch(`/attendance/records/${rec!._id}`, { status: 'P', reason: 'Came in late from the bus' });
    expect(res.status).toBe(200);
    expect(await queue('alerts').getDelayed()).toHaveLength(1);
    const after = await AttendanceRecord.findById(rec!._id);
    expect(after!.alert?.cancelled).toBe(true);
    expect(after!.history.at(-1)!.reason).toBe('Came in late from the bus');
  });

  it('blocks teachers from sections that are not theirs', async () => {
    const res = await api(teacher1AT).get(`/attendance/sections/${sec('5-B')._id}`);
    expect(res.status).toBe(403);
  });

  it('sends the alert to the primary parent when the window ends, once', async () => {
    const jobs = await queue('alerts').getDelayed();
    await Promise.all(jobs.map((j) => j.promote()));
    const student = await Student.findById(students[1]._id);
    const log = await waitFor(() => MessageLog.findOne({ studentId: student!._id, type: 'absence_alert', status: 'sent' }));
    expect(log.template).toBe('absence_alert');
    expect(log.preview).toContain(student!.name);
    expect(log.preview).toContain('Class 5-B');
    expect(await MessageLog.countDocuments({ studentId: student!._id, type: 'absence_alert' })).toBe(1);
    // Corrected student got nothing.
    expect(await MessageLog.countDocuments({ studentId: students[0]._id, type: 'absence_alert' })).toBe(0);

    // Marking absent again after the window sends right away but never twice to the same parent.
    const rec = await AttendanceRecord.findOne({ studentId: students[1]._id, date: todayIn() });
    await api(adminT).patch(`/attendance/records/${rec!._id}`, { status: 'P' });
    await api(adminT).patch(`/attendance/records/${rec!._id}`, { status: 'A' });
    await new Promise((r) => setTimeout(r, 500));
    expect(await MessageLog.countDocuments({ studentId: student!._id, type: 'absence_alert' })).toBe(1);
  });

  it('lets a first-period teacher edit only inside the grace window', async () => {
    const rec = await AttendanceRecord.findOne({ studentId: students[3]._id, date: todayIn() });
    const ok = await api(periodT).patch(`/attendance/records/${rec!._id}`, { status: 'L' });
    expect(ok.status).toBe(200);
    await AttendanceRecord.db.collection('attendancesessions').updateOne({ _id: rec!.sessionId }, { $set: { alertsAt: new Date(Date.now() - 1000) } });
    const late = await api(periodT).patch(`/attendance/records/${rec!._id}`, { status: 'P' });
    expect(late.status).toBe(403);
    const teacher = await api(teacher5BT).patch(`/attendance/records/${rec!._id}`, { status: 'P' });
    expect(teacher.status).toBe(200);
  });

  it('shows the dashboard overview', async () => {
    const res = await api(adminT).get('/attendance/today');
    expect(res.status).toBe(200);
    expect(res.body.tiles).toHaveLength(6);
    expect(res.body.totals.sectionsSubmitted).toBe(1);
    const mine = await api(teacher5BT).get('/attendance/mine');
    expect(mine.body.sections).toHaveLength(1);
  });
});

describe('WhatsApp webhook', () => {
  const sign = (body: string) => `sha256=${createHmac('sha256', 'test-app-secret').update(body).digest('hex')}`;

  it('answers the verification handshake', async () => {
    const res = await request(app).get('/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=dev-verify-token&hub.challenge=abc');
    expect(res.text).toBe('abc');
  });

  it('rejects unsigned posts and applies delivery statuses', async () => {
    const log = await MessageLog.findOne({ type: 'absence_alert', status: 'sent' });
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ value: { statuses: [{ id: log!.waMessageId, status: 'read', timestamp: String(Math.floor(Date.now() / 1000)) }] } }] }],
    });
    const bad = await request(app).post('/webhooks/whatsapp').set('Content-Type', 'application/json').set('X-Hub-Signature-256', 'sha256=00').send(body);
    expect(bad.status).toBe(401);
    const ok = await request(app).post('/webhooks/whatsapp').set('Content-Type', 'application/json').set('X-Hub-Signature-256', sign(body)).send(body);
    expect(ok.status).toBe(200);
    const updated = await waitFor(async () => {
      const l = await MessageLog.findById(log!._id);
      return l?.status === 'read' ? l : null;
    });
    expect(updated.timestamps?.read).toBeTruthy();
  });
});

describe('parent bot', () => {
  const say = async (phone: string, msg: { text?: string; replyId?: string }) =>
    (await request(app).post('/api/v1/dev/whatsapp/inbound').send({ phone, ...msg })).body.replies as any[];

  it('turns away unknown numbers', async () => {
    const r = await say('9876511111', { text: 'Hi' });
    expect(r[0].preview).toMatch(/not registered/);
  });

  it('shows the menu, attendance, report card and notices', async () => {
    const student = await Student.findOne({ sectionId: sec('5-A')._id, rollNo: 3 }).lean();
    const g = await Guardian.findOne({ studentIds: student!._id }).lean();
    // Use a parent with one child for a predictable flow.
    const solo = (await Guardian.find({ studentIds: { $size: 1 } }).lean())[0];
    const menu = await say(solo.phone, { text: 'Hi' });
    expect(menu[0].kind).toBe('list');
    expect(menu[0].rows.map((r: any) => r.title)).toEqual(['Attendance', 'Report Card', 'Notices', 'Talk to school']);
    expect(menu[0].preview).toContain(`Namaste ${solo.name}`);

    const att = await say(solo.phone, { replyId: 'menu:attendance' });
    expect(att[0].preview).toMatch(/This month/);
    expect(att[0].preview).toMatch(/This year: \d+%/);

    const rc = await say(solo.phone, { replyId: 'menu:report' });
    expect(rc[0].kind).toBe('document');
    expect(rc[0].filename).toMatch(/Unit_Test_1\.pdf$/);
    expect(Buffer.from(rc[0].documentBase64, 'base64').subarray(0, 4).toString()).toBe('%PDF');
    expect(rc[1].preview).toMatch(/Percentage: [\d.]+%/);

    const notices = await say(solo.phone, { text: 'notices' });
    expect(notices[0].preview).toMatch(/Dussehra holidays/);
    expect(g).toBeTruthy();
  });

  it('asks which child when a parent has two', async () => {
    const r1 = await say('9876543299', { text: '1' });
    expect(r1[0].kind).toBe('list');
    expect(r1[0].rows).toHaveLength(2);
    const r2 = await say('9876543299', { replyId: r1[0].rows[1].id });
    expect(r2[0].preview).toMatch(/Varma/);
  });

  it('handles STOP and YES for consent', async () => {
    await say('9876543299', { text: 'STOP' });
    expect((await Guardian.findOne({ phone: '+919876543299' }))!.whatsappOptIn?.at).toBeFalsy();
    await say('9876543299', { text: 'yes' });
    expect((await Guardian.findOne({ phone: '+919876543299' }))!.whatsappOptIn?.source).toBe('whatsapp');
  });

  it('answers the "Check attendance" button on an absence alert', async () => {
    const log = await MessageLog.findOne({ type: 'absence_alert' });
    const r = await say(log!.phone!, { replyId: `ATTENDANCE:${log!.studentId}` });
    expect(r[0].preview).toMatch(/Today: Absent/);
  });
});

describe('marks upload', () => {
  let examId: string;
  let uploadId: string;

  async function filledTemplate(token: string, sectionId: string, fill: (row: ExcelJS.Row, i: number) => void) {
    const res = await api(token).get(`/marks/template?examId=${examId}&sectionId=${sectionId}`).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const ws = wb.getWorksheet('Marks')!;
    ws.eachRow((row, n) => n > 1 && fill(row, n));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  it('validates the filled template', async () => {
    const exams = await api(adminT).get('/exams');
    examId = exams.body.find((e: any) => e.name === 'Half-Yearly 2026')._id;
    const file = await filledTemplate(teacher5BT, String(sec('5-B')._id), (row, n) => {
      for (let c = 3; c <= 7; c++) row.getCell(c).value = n === 2 && c === 3 ? 95 : n === 3 && c === 4 ? 'AB' : n === 4 && c === 5 ? 'abc' : 40 + ((n + c) % 30);
    });
    const res = await api(teacher5BT).upload('/marks/uploads', { examId, sectionId: String(sec('5-B')._id) }, file, 'marks.xlsx');
    expect(res.status).toBe(201);
    const msgs = res.body.issues.map((i: any) => i.message);
    expect(msgs).toContain('95 is above the maximum of 80');
    expect(msgs).toContain('"abc" is not a number');
    expect(msgs.some((m: string) => m.includes('AB'))).toBe(false);
    const sub = await api(teacher5BT).post(`/marks/uploads/${res.body.uploadId}/submit`);
    expect(sub.status).toBe(400);
  });

  it('refuses another section’s teacher', async () => {
    const res = await api(teacher1AT).get(`/marks/template?examId=${examId}&sectionId=${sec('5-B')._id}`);
    expect(res.status).toBe(403);
  });

  it('goes draft → submitted → published and notifies parents', async () => {
    const file = await filledTemplate(teacher5BT, String(sec('5-B')._id), (row, n) => {
      for (let c = 3; c <= 7; c++) row.getCell(c).value = n === 3 && c === 4 ? 'AB' : 30 + ((n * c) % 50);
    });
    const res = await api(teacher5BT).upload('/marks/uploads', { examId, sectionId: String(sec('5-B')._id) }, file, 'marks.xlsx');
    expect(res.body.issues).toEqual([]);
    uploadId = res.body.uploadId;
    expect(res.body.preview.subjects[0].average).toBeGreaterThan(0);
    expect((await api(teacher5BT).post(`/marks/uploads/${uploadId}/submit`)).status).toBe(200);
    expect((await api(teacher5BT).post(`/marks/uploads/${uploadId}/publish`)).status).toBe(403);
    expect((await api(floorGroundT).post(`/marks/uploads/${uploadId}/publish`)).status).toBe(403);
    expect((await api(floorFirstT).post(`/marks/uploads/${uploadId}/verify`)).status).toBe(200);
    expect((await api(adminT).post(`/marks/uploads/${uploadId}/publish`)).status).toBe(200);
    const n = await waitFor(async () => {
      const c = await MessageLog.countDocuments({ type: 'result_published', refId: uploadId, status: 'sent' });
      return c > 25 ? c : null;
    });
    expect(n).toBeGreaterThan(25);
  });

  it('serves a report card PDF to staff', async () => {
    const st = await Student.findOne({ sectionId: sec('5-B')._id, rollNo: 2 });
    const res = await api(teacher5BT).get(`/students/${st!._id}/report-card?examId=${examId}`).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    expect(res.body.subarray(0, 4).toString()).toBe('%PDF');
  });
});

describe('notices', () => {
  it('limits audiences by role', async () => {
    const body = { title: 'Sports day', body: 'Sports day on Friday.', audience: { type: 'school', ids: [] } };
    expect((await api(teacher5BT).post('/notices', body)).status).toBe(403);
    expect((await api(periodT).post('/notices', { ...body, audience: { type: 'section', ids: [String(sec('5-B')._id)] } })).status).toBe(403);
    expect((await api(teacher5BT).post('/notices', { ...body, audience: { type: 'section', ids: [String(sec('5-A')._id)] } })).status).toBe(403);
  });

  it('counts the parents a notice would reach, within the sender\'s scope', async () => {
    const audience = { type: 'section', ids: [String(sec('5-B')._id)] };
    const count = await api(teacher5BT).post('/notices/audience-count', { audience });
    expect(count.status).toBe(200);
    const students = await Student.find({ sectionId: sec('5-B')._id, active: true }).lean();
    const phones = new Set(
      (await Guardian.find({ _id: { $in: students.flatMap((s) => s.guardianIds) }, 'whatsappOptIn.at': { $ne: null } }).lean()).map((g) => g.phone),
    );
    expect(count.body.parents).toBe(phones.size);
    expect((await api(teacher5BT).post('/notices/audience-count', { audience: { type: 'school', ids: [] } })).status).toBe(403);
  });

  it('broadcasts a class notice once per parent phone', async () => {
    const created = await api(teacher5BT).post('/notices', {
      title: 'Science project',
      body: 'Bring chart paper on Monday.',
      audience: { type: 'section', ids: [String(sec('5-B')._id)] },
    });
    expect(created.status).toBe(201);
    expect((await api(teacher5BT).post(`/notices/${created.body._id}/publish`)).status).toBe(200);
    const notice = await waitFor(async () => {
      const list = await api(teacher5BT).get('/notices');
      const n = list.body.find((x: any) => x._id === created.body._id);
      return n && n.stats.recipients > 0 && n.stats.sent === n.stats.recipients ? n : null;
    }, 20_000);
    const logs = await MessageLog.find({ refId: notice._id });
    expect(new Set(logs.map((l) => l.phone)).size).toBe(logs.length);
    expect(logs[0].preview).toContain('Notice from Sunrise Public School: Science project');
  });
});

describe('reports', () => {
  const names = ['daily', 'low-attendance', 'chronic-absentees', 'teacher-compliance', 'messages', 'notice-reach'];

  it.each(names)('%s returns json, xlsx and pdf', async (name) => {
    const json = await api(adminT).get(`/reports/${name}`);
    expect(json.status).toBe(200);
    expect(json.body.headers.length).toBeGreaterThan(3);
    const xlsx = await api(adminT).get(`/reports/${name}?format=xlsx`).buffer(true).parse(binary);
    expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
    const pdf = await api(adminT).get(`/reports/${name}?format=pdf`).buffer(true).parse(binary);
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('builds the monthly register grid and finds problem students', async () => {
    const month = todayIn().slice(0, 7);
    const reg = await api(adminT).get(`/reports/monthly-register?month=${month}&sectionId=${sec('1-A')._id}`);
    expect(reg.status).toBe(200);
    expect(reg.body.rows[0].length).toBe(reg.body.headers.length);
    const from = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
    const low = await api(adminT).get(`/reports/low-attendance?from=${from}`);
    expect(low.body.rows.length).toBeGreaterThan(0);
    const chronic = await api(adminT).get(`/reports/chronic-absentees?from=${from}`);
    expect(chronic.body.rows.length).toBeGreaterThan(0);
    const compliance = await api(adminT).get(`/reports/teacher-compliance?from=${from}`);
    expect(compliance.body.rows[0][4]).toBe('Not marked');
  });

  it('summarises marks', async () => {
    const exams = await api(adminT).get('/exams');
    const ut1 = exams.body.find((e: any) => e.name === 'Unit Test 1')._id;
    const res = await api(adminT).get(`/reports/marks-summary?examId=${ut1}`);
    expect(res.body.rows.length).toBe(6 * 6);
  });

  it('scopes reports to the viewer', async () => {
    const daily = await api(floorGroundT).get('/reports/daily');
    expect(daily.body.rows.map((r: any) => r[0]).sort()).toEqual(['1-A', '2-A', '3-A']);
    expect((await api(periodT).get('/reports/low-attendance')).status).toBe(403);
    expect((await api(periodT).get('/reports/daily')).status).toBe(200);
    expect((await api(periodT).get('/messages')).status).toBe(403);
  });

  it('lists failures to call', async () => {
    const log = await MessageLog.findOne({ type: 'notice' });
    await request(app).post('/api/v1/dev/whatsapp/status').send({ waMessageId: log!.waMessageId, status: 'failed' });
    const res = await api(adminT).get('/messages');
    expect(res.body.callList.length).toBeGreaterThan(0);
    expect(res.body.callList[0].reason).toBe('Message undeliverable');
  });
});

describe('mock WhatsApp safety', () => {
  it('records sends in the outbox instead of calling Meta', async () => {
    expect(await redis().llen(MOCK_OUTBOX_KEY)).toBeGreaterThan(0);
    expect(normalizePhone('09000010001')).toBe('+919000010001');
  });
});
