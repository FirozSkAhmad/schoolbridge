import mongoose, { Schema, Types, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { ATTENDANCE_STATUSES, MARKS_STATUSES, MESSAGE_STATUSES, MESSAGE_TYPES, PERMISSION_KEYS, REACHES } from '@schoolbridge/shared';

const opts = { timestamps: true } as const;
const ref = (name: string) => ({ type: Schema.Types.ObjectId, ref: name });
const schoolId = { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true } as const;

// ---------- School ----------
const SchoolSchema = new Schema(
  {
    name: { type: String, required: true },
    code: { type: String, required: true, unique: true },
    address: String,
    phone: String,
    officeHours: { type: String, default: 'Mon–Sat, 8:30 AM – 3:30 PM' },
    timezone: { type: String, default: 'Asia/Kolkata' },
    academicYear: { type: String, default: '2026-27' },
    settings: {
      alertDelayMinutes: { type: Number, default: 10 },
      attendanceCutoff: { type: String, default: '10:00' },
      lowAttendanceThreshold: { type: Number, default: 75 },
      alertBothGuardians: { type: Boolean, default: false },
      // Only message parents whose WhatsApp consent is recorded (Meta policy, DPDP Act).
      requireOptIn: { type: Boolean, default: true },
      languages: { type: [String], default: ['en'] },
    },
    whatsapp: { phoneNumberId: String, wabaId: String, displayName: String },
  },
  opts,
);

// ---------- Floor / Section ----------
// Who looks after what lives on the structure: floor in-charges on the floor, the class teacher and
// subject teachers on the section. A role's powers reach those classes (see middleware/auth.ts).
const FloorSchema = new Schema(
  {
    schoolId,
    name: { type: String, required: true },
    inchargeIds: [ref('User')],
  },
  opts,
);
FloorSchema.index({ schoolId: 1, inchargeIds: 1 });

const SectionSchema = new Schema(
  {
    schoolId,
    grade: { type: String, required: true },
    name: { type: String, required: true },
    floorId: ref('Floor'),
    classTeacherId: ref('User'),
    teachers: [{ _id: false, userId: { ...ref('User'), required: true }, subject: { type: String, default: '' } }],
    academicYear: String,
  },
  opts,
);
SectionSchema.index({ schoolId: 1, grade: 1, name: 1, academicYear: 1 }, { unique: true });
SectionSchema.index({ schoolId: 1, 'teachers.userId': 1 });

// ---------- Roles / Staff ----------
const RoleSchema = new Schema(
  {
    schoolId,
    name: { type: String, required: true },
    description: { type: String, default: '' },
    // Set on the roles every school starts with (principal, floor_incharge, teacher).
    key: String,
    grants: [{ _id: false, permission: { type: String, enum: PERMISSION_KEYS, required: true }, reach: { type: String, enum: REACHES, required: true } }],
  },
  opts,
);
RoleSchema.index({ schoolId: 1, key: 1 });

const UserSchema = new Schema(
  {
    schoolId,
    name: { type: String, required: true },
    phone: { type: String, required: true },
    email: String,
    passwordHash: String,
    // Set when someone else chose the password; the app asks them to pick their own.
    mustChangePassword: { type: Boolean, default: false },
    roleId: { ...ref('Role'), required: true },
    active: { type: Boolean, default: true },
  },
  opts,
);
UserSchema.index({ schoolId: 1, phone: 1 }, { unique: true });

// ---------- Students / Guardians ----------
const StudentSchema = new Schema(
  {
    schoolId,
    admissionNo: { type: String, required: true },
    rollNo: { type: Number, required: true },
    name: { type: String, required: true },
    gender: { type: String, enum: ['M', 'F', 'O', ''], default: '' },
    dob: String,
    sectionId: { ...ref('Section'), required: true },
    guardianIds: [ref('Guardian')],
    photoUrl: String,
    active: { type: Boolean, default: true },
  },
  opts,
);
StudentSchema.index({ schoolId: 1, sectionId: 1, rollNo: 1 }, { unique: true });
StudentSchema.index({ schoolId: 1, admissionNo: 1 }, { unique: true });

const GuardianSchema = new Schema(
  {
    schoolId,
    name: { type: String, required: true },
    relation: { type: String, default: 'Parent' },
    phone: { type: String, required: true },
    studentIds: [ref('Student')],
    primary: { type: Boolean, default: true },
    whatsappOptIn: { at: Date, source: String },
    language: { type: String, default: 'en' },
  },
  opts,
);
GuardianSchema.index({ schoolId: 1, phone: 1 }, { unique: true });
GuardianSchema.index({ phone: 1 });

// ---------- Attendance ----------
const AttendanceSessionSchema = new Schema(
  {
    schoolId,
    sectionId: { ...ref('Section'), required: true },
    date: { type: String, required: true },
    takenBy: ref('User'),
    submittedAt: Date,
    alertsAt: Date,
    status: { type: String, enum: ['draft', 'submitted', 'locked'], default: 'draft' },
    counts: { present: { type: Number, default: 0 }, absent: { type: Number, default: 0 }, late: { type: Number, default: 0 } },
  },
  opts,
);
AttendanceSessionSchema.index({ schoolId: 1, sectionId: 1, date: 1 }, { unique: true });

const AttendanceRecordSchema = new Schema(
  {
    schoolId,
    sessionId: { ...ref('AttendanceSession'), required: true },
    sectionId: { ...ref('Section'), required: true },
    studentId: { ...ref('Student'), required: true },
    date: { type: String, required: true },
    status: { type: String, enum: ATTENDANCE_STATUSES, required: true },
    history: [{ _id: false, status: String, by: ref('User'), at: Date, reason: String }],
    alert: {
      jobId: String,
      scheduledFor: Date,
      sentAt: Date,
      cancelled: { type: Boolean, default: false },
    },
  },
  opts,
);
AttendanceRecordSchema.index({ schoolId: 1, studentId: 1, date: 1 }, { unique: true });
AttendanceRecordSchema.index({ schoolId: 1, sectionId: 1, date: 1 });

// ---------- Exams / Marks ----------
const ExamSchema = new Schema(
  {
    schoolId,
    name: { type: String, required: true },
    academicYear: String,
    gradeScope: [String],
    subjects: [{ _id: false, code: String, name: String, maxMarks: Number, passMarks: Number }],
    date: String,
  },
  opts,
);

const MarksUploadSchema = new Schema(
  {
    schoolId,
    examId: { ...ref('Exam'), required: true },
    sectionId: { ...ref('Section'), required: true },
    uploadedBy: ref('User'),
    fileName: String,
    status: { type: String, enum: MARKS_STATUSES, default: 'draft' },
    issues: [{ _id: false, row: Number, field: String, message: String }],
    rows: [
      {
        _id: false,
        studentId: ref('Student'),
        rollNo: Number,
        name: String,
        scores: [{ _id: false, subjectCode: String, marks: Number, absent: Boolean }],
      },
    ],
    verifiedBy: ref('User'),
    verifiedAt: Date,
    publishedAt: Date,
    publishedBy: ref('User'),
    comment: String,
  },
  opts,
);
MarksUploadSchema.index({ schoolId: 1, examId: 1, sectionId: 1 });

const MarkSchema = new Schema(
  {
    schoolId,
    examId: { ...ref('Exam'), required: true },
    sectionId: { ...ref('Section'), required: true },
    studentId: { ...ref('Student'), required: true },
    uploadId: ref('MarksUpload'),
    scores: [{ _id: false, subjectCode: String, marks: { type: Number, default: null }, absent: Boolean }],
    total: Number,
    maxTotal: Number,
    percentage: Number,
    grade: String,
    published: { type: Boolean, default: false },
  },
  opts,
);
MarkSchema.index({ schoolId: 1, examId: 1, studentId: 1 }, { unique: true });

// ---------- Notices ----------
const NoticeSchema = new Schema(
  {
    schoolId,
    title: { type: String, required: true },
    body: { type: String, required: true },
    attachmentUrl: String,
    audience: {
      type: { type: String, enum: ['school', 'floor', 'section'], required: true },
      ids: [Schema.Types.ObjectId],
    },
    createdBy: ref('User'),
    status: { type: String, enum: ['draft', 'published'], default: 'draft' },
    publishedAt: Date,
    stats: {
      recipients: { type: Number, default: 0 },
      sent: { type: Number, default: 0 },
      delivered: { type: Number, default: 0 },
      read: { type: Number, default: 0 },
      failed: { type: Number, default: 0 },
    },
  },
  opts,
);

// ---------- WhatsApp ----------
const MessageLogSchema = new Schema(
  {
    schoolId,
    guardianId: ref('Guardian'),
    studentId: ref('Student'),
    sectionId: ref('Section'),
    phone: String,
    type: { type: String, enum: MESSAGE_TYPES },
    template: String,
    preview: String,
    refId: Schema.Types.ObjectId,
    idempotencyKey: String,
    waMessageId: String,
    status: { type: String, enum: MESSAGE_STATUSES, default: 'queued' },
    error: { code: String, title: String },
    costCategory: { type: String, enum: ['utility', 'service', 'marketing', 'authentication'] },
    timestamps: { queued: Date, sent: Date, delivered: Date, read: Date, failed: Date },
  },
  opts,
);
MessageLogSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });
MessageLogSchema.index({ waMessageId: 1 });
MessageLogSchema.index({ refId: 1 });
MessageLogSchema.index({ schoolId: 1, 'timestamps.queued': -1 });

const InboundMessageSchema = new Schema(
  {
    schoolId: ref('School'),
    waMessageId: { type: String, required: true, unique: true },
    from: String,
    type: String,
    text: String,
    payload: Schema.Types.Mixed,
    receivedAt: Date,
  },
  opts,
);

// ---------- Imports / Audit ----------
const ImportBatchSchema = new Schema(
  {
    schoolId,
    kind: { type: String, default: 'students' },
    uploadedBy: ref('User'),
    fileName: String,
    status: { type: String, enum: ['validated', 'committed', 'failed'], default: 'validated' },
    issues: [{ _id: false, row: Number, field: String, message: String }],
    rows: [Schema.Types.Mixed],
    summary: Schema.Types.Mixed,
  },
  opts,
);

const AuditLogSchema = new Schema(
  {
    schoolId,
    userId: ref('User'),
    action: String,
    entity: String,
    entityId: Schema.Types.ObjectId,
    before: Schema.Types.Mixed,
    after: Schema.Types.Mixed,
    at: { type: Date, default: Date.now },
  },
  { timestamps: false },
);

export const School = mongoose.model('School', SchoolSchema);
export const Floor = mongoose.model('Floor', FloorSchema);
export const Section = mongoose.model('Section', SectionSchema);
export const Role = mongoose.model('Role', RoleSchema);
export const User = mongoose.model('User', UserSchema);
export const Student = mongoose.model('Student', StudentSchema);
export const Guardian = mongoose.model('Guardian', GuardianSchema);
export const AttendanceSession = mongoose.model('AttendanceSession', AttendanceSessionSchema);
export const AttendanceRecord = mongoose.model('AttendanceRecord', AttendanceRecordSchema);
export const Exam = mongoose.model('Exam', ExamSchema);
export const MarksUpload = mongoose.model('MarksUpload', MarksUploadSchema);
export const Mark = mongoose.model('Mark', MarkSchema);
export const Notice = mongoose.model('Notice', NoticeSchema);
export const MessageLog = mongoose.model('MessageLog', MessageLogSchema);
export const InboundMessage = mongoose.model('InboundMessage', InboundMessageSchema);
export const ImportBatch = mongoose.model('ImportBatch', ImportBatchSchema);
export const AuditLog = mongoose.model('AuditLog', AuditLogSchema);

export type SchoolDoc = HydratedDocument<InferSchemaType<typeof SchoolSchema>>;
export type UserDoc = HydratedDocument<InferSchemaType<typeof UserSchema>>;
export type RoleDoc = HydratedDocument<InferSchemaType<typeof RoleSchema>>;
export type SectionDoc = HydratedDocument<InferSchemaType<typeof SectionSchema>>;
export type StudentDoc = HydratedDocument<InferSchemaType<typeof StudentSchema>>;
export type GuardianDoc = HydratedDocument<InferSchemaType<typeof GuardianSchema>>;
export type ExamDoc = HydratedDocument<InferSchemaType<typeof ExamSchema>>;

export { Types };

export async function audit(entry: {
  schoolId: Types.ObjectId | string;
  userId?: Types.ObjectId | string;
  action: string;
  entity: string;
  entityId?: Types.ObjectId | string;
  before?: unknown;
  after?: unknown;
}) {
  await AuditLog.create({ ...entry, at: new Date() });
}
