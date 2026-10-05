# SchoolBridge MVP Blueprint

*WhatsApp-first attendance and parent communication for small Indian schools. Version 1, 5 Oct 2026.*

---

## 1. What the MVP does

A teacher swipes through the class list in the first period. Parents of absent students get a WhatsApp alert a few minutes later. Parents can message the school's WhatsApp number any time to check attendance, report cards and notices. The school uploads marks from Excel or CSV, previews them and publishes. Admins see daily and monthly reports and download them as Excel or PDF.

**In the MVP**
- Four staff roles: admin, floor in-charge, class teacher, first-period teacher.
- Swipe attendance on a phone, with a grace window before alerts go out.
- WhatsApp absence alerts to parents (Meta WhatsApp Cloud API).
- Parent WhatsApp bot with a menu: Attendance, Report Card, Notices.
- Notice broadcast to the whole school, a floor, or a class.
- Marks upload from Excel or CSV with validation, preview and publish.
- Admin reports with Excel and PDF downloads.

**Not in the MVP (Phase 2 and later)**
- Reading marks or attendance from a photo of the paper register (AI with teacher verification).
- Fees, homework, timetable, transport.
- Hindi and regional-language bot replies (templates can still be in Hindi or Telugu from day one if the school wants).
- Native mobile apps. The staff app is a mobile-friendly web app (PWA).

**Pilot target:** one small private school, around 300 to 600 students, 10 to 20 sections.

---

## 2. Tech stack

The stack is **Node.js, MongoDB, Redis and React**, because Firoz already works with these and it fits the job.

| Layer | Choice | Why |
|---|---|---|
| API server | Node.js 20+ with Express (or Fastify), TypeScript | Familiar, fast to build, good WhatsApp/Excel libraries |
| Database | MongoDB (Atlas free/M10 tier for the pilot) | Flexible documents for marks and report layouts |
| Queue and cache | Redis with BullMQ | Delayed alert jobs, retries, rate limiting, bot session state |
| Staff web app | React + Vite, installable PWA, Tailwind | One codebase for teacher phones and admin desktops |
| WhatsApp | Meta WhatsApp Cloud API (direct, no BSP) | Official, no middleman markup, free test number |
| Excel | `exceljs` for reading and writing .xlsx, `papaparse` for CSV | |
| PDF | `pdfmake` (or Puppeteer rendering HTML) | Report cards and report exports |
| File storage | S3-compatible bucket (AWS S3, Cloudflare R2) | Uploaded sheets, generated PDFs |
| Hosting | Render or Railway for the API and worker; Vercel/Netlify for the React app | Cheap, simple deploys |
| Auth | Phone + OTP or password, JWT access + refresh tokens | |

---

## 3. Architecture

```
 Teacher / Admin (React PWA)
          │  HTTPS (JWT)
          ▼
 ┌─────────────────────┐        ┌───────────────┐
 │   API server        │◄──────►│   MongoDB     │
 │   (Node/Express)    │        └───────────────┘
 │  - auth, RBAC       │        ┌───────────────┐
 │  - attendance       │◄──────►│   Redis       │
 │  - marks import     │        │ (BullMQ, bot  │
 │  - reports/exports  │        │  sessions)    │
 │  - WhatsApp webhook │        └──────┬────────┘
 └─────────┬───────────┘               │
           │ enqueue jobs              ▼
           │                 ┌─────────────────────┐
           └────────────────►│  Worker process     │
                             │ - absence alerts    │
                             │ - notice broadcasts │
                             │ - result publishing │
                             │ - export generation │
                             └─────────┬───────────┘
                                       │ Graph API
                                       ▼
                             Meta WhatsApp Cloud API ◄──► Parents' WhatsApp
                                       │
                         status + inbound webhooks
                                       ▼
                             API server /webhooks/whatsapp
```

**Key design decisions**
1. **Multi-tenant from day one.** Every document carries `schoolId`. One deployment can serve many schools later.
2. **The API never calls WhatsApp directly during a user request.** It writes to MongoDB and enqueues a BullMQ job. The worker sends, retries and records the result. This keeps the teacher's swipe instant and makes retries safe.
3. **Grace window on absence alerts.** When attendance is submitted, alert jobs are scheduled with a delay (default 10 minutes, configurable per school). If the teacher corrects a student to present inside that window, the job is cancelled.
4. **Idempotency.** Each alert has a unique key `schoolId:date:studentId:absence`. A student never gets two alerts for the same day.
5. **Draft, verified, published.** Marks and notices go through statuses. Parents only ever see `published` data.
6. **Role-scoped queries.** Every query is filtered by the user's scope (whole school, assigned floors, or assigned sections) in one middleware, not in each route.

---

## 4. Roles and permissions

| Capability | Admin | Floor in-charge | Class teacher | First-period teacher |
|---|---|---|---|---|
| Manage school setup, classes, staff, students | ✅ | ❌ | ❌ | ❌ |
| Bulk import students/parents (Excel) | ✅ | ❌ | ❌ | ❌ |
| Take attendance | ✅ any | ✅ own floors | ✅ own section | ✅ assigned sections |
| Edit attendance after submit | ✅ any day | ✅ same day, own floors | ✅ same day, own section | ✅ inside grace window only |
| Upload marks | ✅ | ❌ | ✅ own section | ❌ |
| Verify and publish marks | ✅ | ✅ own floors (optional) | ❌ (submits for verification) | ❌ |
| Send notices | ✅ school/floor/class | ✅ own floors | ✅ own section | ❌ |
| View reports | ✅ all | ✅ own floors | ✅ own section | ✅ own sections, today only |
| WhatsApp message log | ✅ | ✅ own floors | ✅ own section | ❌ |

A **floor** is a group of sections (for example, "Ground floor: Classes 1–3"). A staff member can hold more than one role (a class teacher is often also a first-period teacher).

---

## 5. MVP screens

### Staff app (mobile-first PWA)
1. **Login** with phone number and OTP, or password.
2. **Today** home: the sections this teacher must mark, with status (not started / submitted / alerts sent).
3. **Swipe attendance**: one student card at a time with photo (optional), name and roll number. Swipe right = present, left = absent, tap = late. Undo button. A progress bar shows "18 of 42". There is also a **list mode** where everyone is present by default and the teacher taps only the absentees, which is faster for large classes.
4. **Review and submit**: summary ("40 present, 2 absent: Ravi K, Sana M") and a submit button. After submit, a banner shows "Parent alerts go out at 9:22 AM. You can still make changes until then."
5. **Notices**: compose (title, text, optional PDF/image), choose audience, preview, send.
6. **Marks upload** (class teacher, admin): pick exam, download template, upload file, see validation errors, preview, submit for verification.

### Admin dashboard (desktop)
1. **Dashboard**: today's attendance percentage for the school, a tile per section (green submitted, grey pending), sections not yet marked after the cutoff time, alerts sent and failed today.
2. **School setup**: academic year, floors, classes and sections, subjects, exams, grading scale, alert delay, school timings.
3. **Students and parents**: list, add, edit, bulk import from Excel template. Each student links to one or more parent phone numbers.
4. **Staff**: add staff, assign roles, floors and sections.
5. **Marks**: list uploads by exam and section with status, verify and publish screen with side-by-side preview.
6. **Notices**: history with delivery counts.
7. **Reports** (see section 8).
8. **WhatsApp log**: every outbound message with status (queued, sent, delivered, read, failed), the failure reason, and a "call parent" list of failures.

---

## 6. WhatsApp flows

All messaging uses the **official Meta WhatsApp Cloud API**.

### 6.1 Demo setup (free, no business verification)
1. Create an app at developers.facebook.com, choose the Business type, add the **WhatsApp** product.
2. Meta gives a **test phone number**, a phone number ID, a WhatsApp Business Account ID and a temporary access token (24 hours). Create a **System User** token in Business Manager for a permanent one.
3. Add up to **5 recipient numbers** that the test number may message (Firoz, the principal, a few teachers).
4. Create message templates in WhatsApp Manager and wait for approval (usually minutes to a few hours).
5. Set the webhook URL to `https://<api>/webhooks/whatsapp`, set a verify token, and subscribe to the `messages` field. Use ngrok for local development or deploy to Render.

For the real pilot: verify the business in Meta Business Manager, register a dedicated school phone number (one not already on WhatsApp), set a display name, and the 5-recipient limit goes away. New numbers start with a messaging limit tier that rises with good quality.

### 6.2 Templates to submit (category: Utility)

**absence_alert** (sent by the school, needs a template)
> Dear Parent, {{1}} of Class {{2}} was marked absent today, {{3}}. If this is a mistake, please contact the class teacher. – {{4}}

Quick-reply buttons: `Check attendance`, `Talk to school`.

**late_arrival** (optional)
> Dear Parent, {{1}} reached school late today at {{2}}. – {{3}}

**result_published**
> Dear Parent, {{1}}'s {{2}} results are now available. Tap below to view the report card. – {{3}}

Button: `View report card`.

**school_notice**
> Notice from {{1}}: {{2}}. Reply NOTICES to see all recent notices.

Note: Meta decides the category. A plain announcement may be reclassified as **Marketing**, which costs more. Keep notices factual and tied to the student's schooling (holiday, exam schedule, PTM) to stay in Utility.

### 6.3 Absence alert flow
```
Teacher submits attendance (9:12)
  → API saves AttendanceSession + records
  → For each absent student: enqueue job "absence-alert" delay=10 min, jobId = idempotency key
Teacher changes Ravi to present at 9:15
  → API removes Ravi's delayed job
9:22 job runs
  → Worker re-reads the record (still absent?) → yes
  → Send template absence_alert to each linked parent number
  → Save MessageLog {status: sent, waMessageId}
Meta webhook statuses → delivered / read / failed
  → Update MessageLog. Failures show on the admin "call parent" list.
```

### 6.4 Parent bot flow
The bot only answers numbers registered as parents. Unknown numbers get a polite "This number is not registered with {School}. Please contact the school office."

```
Parent: Hi
Bot (interactive list): Hello Mrs. Sharma 👋  Choose an option:
   1. Attendance
   2. Report Card
   3. Notices
   4. Talk to school
(If the parent has 2 children, the bot asks which child first and remembers it for 30 minutes in Redis.)

Parent taps Attendance
Bot: Ravi K, Class 5-B
     This month (Oct): 18 of 20 days present (90%)
     Absent on: 3 Oct, 11 Oct
     This year: 94%

Parent taps Report Card
Bot: list of published exams → parent picks "Half-Yearly 2026"
Bot: sends the report card PDF as a document, plus a short text summary (total, percentage, grade)

Parent taps Notices
Bot: last 5 published notices for the parent's child's class, floor or whole school, with attachments

Parent taps Talk to school
Bot: shares the school office number and hours (live chat inbox is Phase 2)
```

Replies to a parent's own message are free service messages inside the 24-hour customer service window, so the bot costs almost nothing to run.

### 6.5 Webhook handling rules
- Verify the `X-Hub-Signature-256` header with the app secret on every POST.
- Respond `200` immediately, then process the event on the queue.
- De-duplicate on the inbound message ID (Meta retries).
- Store `waMessageId` on outbound messages so status updates can be matched.

---

## 7. Marks upload: validate, preview, publish

1. Admin sets up exams and subjects per class (for example, "Unit Test 1", max marks 25 per subject).
2. The teacher downloads a **pre-filled template** for their section: roll number, student name, one column per subject, plus a hidden sheet with IDs. Pre-filling removes most name-matching errors.
3. The teacher uploads .xlsx or .csv.
4. **Validation** (shown row by row, upload blocked until fixed):
   - Unknown or duplicate roll numbers, missing students.
   - Marks above max marks, negative, or non-numeric. `AB` is accepted as absent for that exam.
   - Unknown subject columns.
5. **Preview**: the table as parents would see it, class average per subject, highest and lowest, and a sample report card PDF.
6. **Submit for verification** → status `submitted`.
7. **Verify and publish** (admin or floor in-charge): status becomes `published`, and a `result_published` alert is queued for each parent. Unpublishing is allowed and is logged.

Statuses: `draft → submitted → verified → published` (and `rejected` back to draft with a comment).

---

## 8. Admin reports

Every report has date range, floor, class and section filters, respects the viewer's scope, and downloads as **Excel (.xlsx)** and **PDF**. Large exports run as background jobs and show a download link when ready.

| Report | What it shows |
|---|---|
| **Daily attendance summary** | Per section: strength, present, absent, late, percentage, who marked it and when. Sections not marked yet are listed at the top. |
| **Monthly register** | The classic register grid: students × days, P/A/L, with totals and percentage per student. Matches what schools already keep on paper. |
| **Low attendance list** | Students below a threshold (default 75%) for a chosen period, with parent phone numbers. |
| **Chronic absentees** | Students absent 3 or more days in a row. |
| **Teacher compliance** | Which sections were marked late or not at all, by teacher, per day. |
| **Marks summary** | Per exam and section: subject averages, pass percentage, toppers, students below pass mark. |
| **WhatsApp delivery log** | Sent, delivered, read, failed per day, with failed numbers to call. |
| **Notice reach** | Per notice: recipients, delivered, read. |

---

## 9. Database schema (MongoDB)

All collections include `schoolId`, `createdAt`, `updatedAt`. Index notes are below each.

```js
School {
  _id, name, code, address, phone, timezone: "Asia/Kolkata",
  academicYear: "2026-27",
  settings: { alertDelayMinutes: 10, attendanceCutoff: "10:00",
              lowAttendanceThreshold: 75, languages: ["en"] },
  whatsapp: { phoneNumberId, wabaId, displayName }   // token kept in env/secret store, not DB
}

Floor { _id, schoolId, name, sectionIds: [ObjectId] }

Section {                       // "Class 5 - B"
  _id, schoolId, grade: "5", name: "B", floorId,
  classTeacherId, academicYear
}

User {                          // staff only
  _id, schoolId, name, phone, email, passwordHash,
  roles: ["admin" | "floor_incharge" | "class_teacher" | "period_teacher"],
  floorIds: [ObjectId], sectionIds: [ObjectId],   // scope
  active: true
}
// index: { schoolId: 1, phone: 1 } unique

Student {
  _id, schoolId, admissionNo, rollNo, name, gender, dob,
  sectionId, guardianIds: [ObjectId], photoUrl, active: true
}
// index: { schoolId: 1, sectionId: 1, rollNo: 1 } unique

Guardian {
  _id, schoolId, name, relation, phone /* E.164, +91... */,
  studentIds: [ObjectId], whatsappOptIn: { at, source }, language: "en"
}
// index: { schoolId: 1, phone: 1 } unique

AttendanceSession {             // one per section per day
  _id, schoolId, sectionId, date: "2026-10-05",
  takenBy, submittedAt, status: "draft" | "submitted" | "locked",
  counts: { present, absent, late }
}
// index: { schoolId: 1, sectionId: 1, date: 1 } unique

AttendanceRecord {
  _id, schoolId, sessionId, sectionId, studentId, date,
  status: "P" | "A" | "L",
  history: [{ status, by, at }],       // audit trail of corrections
  alert: { jobId, scheduledFor, sentAt, cancelled: false }
}
// index: { schoolId: 1, studentId: 1, date: 1 } unique
// index: { schoolId: 1, sectionId: 1, date: 1 }

Exam { _id, schoolId, name, academicYear, gradeScope: ["5","6"],
       subjects: [{ code, name, maxMarks, passMarks }], date }

MarksUpload {
  _id, schoolId, examId, sectionId, uploadedBy, fileUrl,
  status: "draft" | "submitted" | "verified" | "published" | "rejected",
  errors: [{ row, field, message }],
  verifiedBy, publishedAt, comment
}

Mark {
  _id, schoolId, examId, sectionId, studentId, uploadId,
  scores: [{ subjectCode, marks: Number | null, absent: Boolean }],
  total, percentage, grade, published: false
}
// index: { schoolId: 1, examId: 1, studentId: 1 } unique

Notice {
  _id, schoolId, title, body, attachmentUrl,
  audience: { type: "school" | "floor" | "section", ids: [ObjectId] },
  createdBy, status: "draft" | "published", publishedAt,
  stats: { recipients, sent, delivered, read, failed }
}

MessageLog {
  _id, schoolId, guardianId, studentId, phone,
  type: "absence_alert" | "result_published" | "notice" | "bot_reply",
  template, refId, idempotencyKey, waMessageId,
  status: "queued" | "sent" | "delivered" | "read" | "failed",
  error: { code, title }, costCategory: "utility" | "service" | "marketing",
  timestamps: { queued, sent, delivered, read, failed }
}
// index: { idempotencyKey: 1 } unique sparse
// index: { waMessageId: 1 }
// index: { schoolId: 1, "timestamps.queued": -1 }

InboundMessage { _id, schoolId, waMessageId (unique), from, type, text, payload, receivedAt }

AuditLog { _id, schoolId, userId, action, entity, entityId, before, after, at }
```

Redis keys:
- `bull:*` for BullMQ queues: `alerts`, `broadcasts`, `exports`, `webhooks`.
- `bot:session:{phone}` → `{ selectedStudentId, step }`, TTL 30 min.
- `otp:{phone}` → code, TTL 5 min.
- `ratelimit:*` for login and webhook protection.

---

## 10. API design (REST, JSON)

Base path `/api/v1`. All routes except auth and webhooks need `Authorization: Bearer <jwt>`. The scope middleware adds the user's allowed floors and sections to every query.

**Auth**
- `POST /auth/otp/request` `{ phone }`
- `POST /auth/otp/verify` `{ phone, code }` → `{ accessToken, refreshToken, user }`
- `POST /auth/refresh`
- `GET /me` → user, roles, scope, today's assigned sections

**School setup (admin)**
- `GET|PUT /school`
- `GET|POST /floors`, `PUT|DELETE /floors/:id`
- `GET|POST /sections`, `PUT|DELETE /sections/:id`
- `GET|POST /staff`, `PUT /staff/:id`
- `GET|POST /students`, `PUT /students/:id`
- `GET /students/import/template` → .xlsx
- `POST /students/import` (multipart) → validation result; `POST /students/import/:id/commit`

**Attendance**
- `GET /attendance/sections/:sectionId?date=` → session + student list with statuses
- `PUT /attendance/sections/:sectionId` `{ date, records: [{ studentId, status }] }` → saves draft
- `POST /attendance/sections/:sectionId/submit` `{ date }` → schedules alerts, returns `alertsAt`
- `PATCH /attendance/records/:id` `{ status, reason }` → correction; cancels or schedules alert job
- `GET /attendance/today` → school/floor overview for dashboard

**Marks**
- `GET|POST /exams`, `PUT /exams/:id`
- `GET /marks/template?examId=&sectionId=` → pre-filled .xlsx
- `POST /marks/uploads` (multipart: file, examId, sectionId) → `{ uploadId, errors[], preview }`
- `GET /marks/uploads/:id`
- `POST /marks/uploads/:id/submit`
- `POST /marks/uploads/:id/verify` | `/reject` `{ comment }`
- `POST /marks/uploads/:id/publish` → queues parent notifications
- `GET /students/:id/report-card?examId=` → PDF

**Notices**
- `GET|POST /notices`, `PUT /notices/:id`
- `POST /notices/:id/publish` → queues broadcast

**Reports**
- `GET /reports/daily?date=&floorId=&sectionId=`
- `GET /reports/monthly-register?month=2026-10&sectionId=`
- `GET /reports/low-attendance?from=&to=&threshold=75`
- `GET /reports/teacher-compliance?from=&to=`
- `GET /reports/marks-summary?examId=&sectionId=`
- `GET /reports/messages?from=&to=&status=`
- Any report: add `format=xlsx|pdf`. Small exports stream directly; large ones return `{ exportId }` and `GET /exports/:id` returns the file link when ready.

**WhatsApp**
- `GET /webhooks/whatsapp` → verification handshake (`hub.challenge`)
- `POST /webhooks/whatsapp` → inbound messages and statuses (signature checked)

---

## 11. WhatsApp unit economics

**How Meta charges (India, as of mid-2025 onward):** Meta bills **per delivered template message**, by category. Rough India rates:
- **Utility** (absence alerts, results, factual notices): about **₹0.12 per message**. Free if sent while the parent's 24-hour service window is open.
- **Marketing**: about **₹0.80 to ₹0.90 per message**.
- **Service replies** (the bot answering a parent's message): **free**.
- Add 18% GST. Using the Cloud API directly avoids BSP markups.

*These are approximate. Check Meta's current India rate card before quoting a school.*

**Example: a 400-student school, per month (22 school days)**

| Item | Assumption | Messages | Cost |
|---|---|---|---|
| Absence alerts | 6% absent daily = 24/day, 1 parent each | ~530 | ~₹64 |
| Notices (utility) | 6 notices × 400 parents | 2,400 | ~₹290 |
| Results published | 1 exam per month on average × 400 | 400 | ~₹48 |
| Bot replies | parent-initiated | any | ₹0 |
| **Total (utility)** | | ~3,330 | **~₹400 + GST ≈ ₹470** |
| If notices are classed Marketing | 2,400 × ₹0.85 | | +₹1,750 |

That is about **₹1.20 per student per month** in WhatsApp costs, or about ₹5 per student if notices end up as Marketing.

**Other running costs for the pilot:** MongoDB Atlas free or M10 tier (₹0 to ~₹5,000/month), Render/Railway API + worker + Redis (~₹1,500 to ₹3,000/month), storage (negligible). One school costs roughly **₹2,000 to ₹4,000 per month** all-in, and much of that is fixed and shared once there are more schools.

**Pricing idea:** ₹15 to ₹25 per student per month (₹6,000 to ₹10,000 for a 400-student school), or a flat yearly plan. WhatsApp costs stay under 10% of revenue even in the Marketing case. Offer the pilot school a free term in exchange for feedback and a testimonial.

**Cost-control levers**
- One alert per student per day, sent to the primary guardian only (setting for both parents).
- Push parents to the bot ("Reply NOTICES") instead of broadcasting every small notice.
- Batch multiple daily notices into one message.
- Alerts sent while a parent's service window is open are free.

---

## 12. Compliance and trust

- **Parent consent:** collect WhatsApp opt-in during admission or at the pilot launch (a signed form or a "Reply YES" message). Record when and how in `Guardian.whatsappOptIn`. This is required by Meta's policy and India's DPDP Act 2023, which treats children's data with extra care.
- Store data in an India region where possible (MongoDB Atlas Mumbai, AWS ap-south-1).
- Only the minimum student data: no Aadhaar numbers.
- Audit log on every attendance correction and marks publish.
- Access tokens and app secret in environment secrets, never in the database or code.
- Daily MongoDB backups.

---

## 13. 30-day build plan

One developer (Firoz) working full time. Each week ends with something demoable.

### Week 1: Foundations (days 1–7)
- Repo setup: monorepo (`apps/api`, `apps/web`, `apps/worker`, `packages/shared`), TypeScript, ESLint, CI on GitHub Actions.
- MongoDB models, seed script with a fake school (2 floors, 6 sections, 200 students).
- Auth (OTP via WhatsApp or SMS, plus password fallback), JWT, RBAC and scope middleware.
- Admin setup screens: school, floors, sections, staff.
- Student and parent Excel import with validation.
- Meta developer app, test number, 5 recipients, submit all 4 templates (approval can take time, so do this on day 1).
- **Demo:** admin logs in, imports students, assigns teachers.

### Week 2: Attendance and alerts (days 8–14)
- Swipe attendance screen and list mode, offline-tolerant (save locally, sync on reconnect).
- Submit, edit and correction audit trail.
- BullMQ worker, delayed absence alerts, cancellation on correction, idempotency.
- Webhook endpoint, signature check, status updates into MessageLog.
- Dashboard: today's tiles, unmarked sections.
- Deploy to Render with a real HTTPS URL.
- **Demo:** swipe a student absent, the principal's phone gets the WhatsApp alert.

### Week 3: Parent bot, notices, marks (days 15–21)
- Bot: registration check, interactive menu, child picker, attendance summary.
- Notices: compose, audience picker, publish, broadcast job, bot "Notices" option.
- Exams and subjects setup, pre-filled marks template, upload, validation, preview.
- Verify and publish flow, report card PDF, bot "Report Card" option, result alert.
- **Demo:** parent types "Hi", checks attendance, opens report card PDF.

### Week 4: Reports, hardening, pilot (days 22–30)
- Reports: daily, monthly register, low attendance, teacher compliance, marks summary, WhatsApp log.
- Excel and PDF exports, background export jobs for large ones.
- Floor in-charge and class-teacher scoped views tested end to end.
- Error tracking (Sentry), uptime monitoring, backups, rate limits.
- Business verification and the school's own number (start this in week 2 because Meta can take days).
- Pilot onboarding: import the school's real data, train teachers in a 30-minute session, collect parent opt-ins.
- **Day 30:** go live with the pilot school for real attendance.

**Biggest schedule risks:** Meta business verification and template approval delays (start early), messy school data in the student import (build good validation), and teacher adoption (keep the swipe screen dead simple and fast on cheap Android phones).

---

## 14. Phase 2 and beyond

1. **Photo register reading:** teacher photographs the paper register or marks sheet, a vision model extracts names and marks, the teacher verifies on a side-by-side screen before saving. This is the key differentiator.
2. Hindi, Telugu and other regional-language bot replies.
3. Live chat inbox for the "Talk to school" option.
4. Fee reminders and payment links (UPI).
5. Homework and timetable via the bot.
6. Multi-school admin and self-serve onboarding.

---

## 15. Success metrics for the pilot

- 95% of sections marked before the cutoff time each day.
- Absence alerts delivered to 90%+ of parents within 15 minutes of submission.
- 50%+ of parents use the bot at least once in the first month.
- Marks for one full exam published through the upload flow without manual fixes in the database.
- Principal says they'd pay for it.
