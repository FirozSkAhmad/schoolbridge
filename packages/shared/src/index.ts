// Types and helpers shared by the API, worker and web app.

// ---------- Roles and permissions ----------
// A school defines its own roles. Each role switches powers on, and says how far each one reaches:
// the class someone is class teacher of, the classes they teach, the floors they are in charge of,
// or the whole school. Class teacher, subject teacher and floor in-charge are set on the school
// structure (classes and floors), not on the role.

export const REACHES = ['own', 'teaching', 'floor', 'school'] as const;
export type Reach = (typeof REACHES)[number];

export const REACH_LABELS: Record<Reach, string> = {
  own: 'Their own class',
  teaching: 'Classes they teach',
  floor: 'Their floor',
  school: 'Whole school',
};

/** A wider reach covers every narrower one: own ⊂ teaching ⊂ floor ⊂ school. */
export const REACH_RANK: Record<Reach, number> = { own: 1, teaching: 2, floor: 3, school: 4 };

export interface PermissionDef {
  label: string;
  hint?: string;
  group: string;
  /** false = the power is whole-school or nothing. */
  scoped: boolean;
}

const PERMISSION_DEFS = {
  'attendance.take': { group: 'Attendance', scoped: true, label: 'Take attendance', hint: 'They can change it until the absence alerts go out.' },
  'attendance.correct': { group: 'Attendance', scoped: true, label: 'Correct attendance after alerts go out', hint: 'With whole school, also past days.' },
  'dashboard.view': { group: 'Attendance', scoped: true, label: 'See the attendance dashboard' },
  'students.manage': { group: 'Students', scoped: false, label: 'Add, edit and import students' },
  'exams.manage': { group: 'Marks', scoped: false, label: 'Create exams and subjects' },
  'marks.upload': { group: 'Marks', scoped: true, label: 'Upload marks' },
  'marks.verify': { group: 'Marks', scoped: true, label: 'Check and verify marks' },
  'marks.publish': { group: 'Marks', scoped: true, label: 'Publish results to parents' },
  'notices.send': { group: 'Parents', scoped: true, label: 'Send notices to parents' },
  'messages.view': { group: 'Parents', scoped: true, label: 'See WhatsApp messages to parents' },
  'reports.view': { group: 'Reports', scoped: true, label: 'See and download reports' },
  'teachers.assign': { group: 'School', scoped: true, label: 'Pick class teachers and subject teachers' },
  'staff.manage': { group: 'School', scoped: false, label: 'Add staff and give them roles' },
  'roles.manage': { group: 'School', scoped: false, label: 'Create roles and change their powers' },
  'school.manage': { group: 'School', scoped: false, label: 'Change school details, floors and classes' },
} satisfies Record<string, PermissionDef>;

export type Permission = keyof typeof PERMISSION_DEFS;
export const PERMISSIONS: Record<Permission, PermissionDef> = PERMISSION_DEFS;
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as Permission[];

export interface RoleGrant {
  permission: Permission;
  reach: Reach;
}

export type SystemRoleKey = 'principal' | 'floor_incharge' | 'teacher';

/** Roles every new school starts with. The principal role always has every power. */
export const SYSTEM_ROLES: Record<SystemRoleKey, { name: string; description: string; grants: RoleGrant[] }> = {
  principal: {
    name: 'Principal',
    description: 'Runs the school and has every power.',
    grants: PERMISSION_KEYS.map((permission) => ({ permission, reach: 'school' as Reach })),
  },
  floor_incharge: {
    name: 'Floor in-charge',
    description: 'Looks after the classes and teachers on their floor.',
    grants: [
      { permission: 'attendance.take', reach: 'floor' },
      { permission: 'attendance.correct', reach: 'floor' },
      { permission: 'dashboard.view', reach: 'floor' },
      { permission: 'marks.upload', reach: 'own' },
      { permission: 'marks.verify', reach: 'floor' },
      { permission: 'marks.publish', reach: 'floor' },
      { permission: 'notices.send', reach: 'floor' },
      { permission: 'messages.view', reach: 'floor' },
      { permission: 'reports.view', reach: 'floor' },
      { permission: 'teachers.assign', reach: 'floor' },
    ],
  },
  teacher: {
    name: 'Teacher',
    description: 'Takes attendance in the classes they teach. As a class teacher, also handles marks and notices for their class.',
    grants: [
      { permission: 'attendance.take', reach: 'teaching' },
      { permission: 'attendance.correct', reach: 'own' },
      { permission: 'marks.upload', reach: 'own' },
      { permission: 'notices.send', reach: 'own' },
      { permission: 'messages.view', reach: 'own' },
      { permission: 'reports.view', reach: 'teaching' },
    ],
  },
};

/** Unscoped powers always reach the whole school. */
export function normalizeGrants(grants: RoleGrant[]): RoleGrant[] {
  const seen = new Map<Permission, Reach>();
  for (const g of grants) {
    if (!(g.permission in PERMISSIONS)) continue;
    seen.set(g.permission, PERMISSIONS[g.permission].scoped ? g.reach : 'school');
  }
  return PERMISSION_KEYS.filter((p) => seen.has(p)).map((permission) => ({ permission, reach: seen.get(permission)! }));
}

export const ATTENDANCE_STATUSES = ['P', 'A', 'L'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const MARKS_STATUSES = ['draft', 'submitted', 'verified', 'published', 'rejected'] as const;
export type MarksStatus = (typeof MARKS_STATUSES)[number];

export const MESSAGE_STATUSES = ['queued', 'sent', 'delivered', 'read', 'failed'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const MESSAGE_TYPES = ['absence_alert', 'result_published', 'notice', 'bot_reply', 'otp'] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

export type NoticeAudienceType = 'school' | 'floor' | 'section';

/**
 * Normalise an Indian phone number to E.164 (+91XXXXXXXXXX).
 * Accepts "98765 43210", "098765-43210", "919876543210", "+91 98765 43210".
 * Returns null when the input is not a plausible number.
 */
export function normalizePhone(input: unknown, defaultCountry = '91'): string | null {
  if (input === null || input === undefined) return null;
  let s = String(input).trim();
  if (!s) return null;
  const hasPlus = s.startsWith('+');
  s = s.replace(/\D/g, '');
  if (hasPlus) return s.length >= 8 && s.length <= 15 ? `+${s}` : null;
  if (s.length === 11 && s.startsWith('0')) s = s.slice(1);
  if (s.length === 10) return /^[6-9]/.test(s) || defaultCountry !== '91' ? `+${defaultCountry}${s}` : null;
  if (s.length === 12 && s.startsWith(defaultCountry)) return `+${s}`;
  return null;
}

/** "+919876543210" → "919876543210" (the format WhatsApp uses in webhooks). */
export function phoneToWa(phone: string): string {
  return phone.replace(/^\+/, '');
}

/** Today's date as YYYY-MM-DD in the given IANA time zone. */
export function todayIn(timeZone = 'Asia/Kolkata', now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** "2026-10-05" → "5 Oct 2026" */
export function formatDateLong(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const month = new Date(Date.UTC(y, m - 1, d)).toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' });
  return `${d} ${month} ${y}`;
}

/** "2026-10-05" → "5 Oct" */
export function formatDateShort(date: string): string {
  return formatDateLong(date).split(' ').slice(0, 2).join(' ');
}

/** Clock time like "9:22 AM" in the given zone. */
export function formatTime(at: Date | string, timeZone = 'Asia/Kolkata'): string {
  return new Date(at).toLocaleTimeString('en-IN', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
}

/** All dates (YYYY-MM-DD) in a month string "2026-10". */
export function daysInMonth(month: string): string[] {
  const [y, m] = month.split('-').map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

/** Inclusive list of dates between two YYYY-MM-DD strings. */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end && out.length < 400) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const PRE_PRIMARY = ['PLAYGROUP', 'PRE-KG', 'PREKG', 'NURSERY', 'LKG', 'UKG'];

/** Nursery, LKG and UKG come before class 1; numbered classes in number order; anything else last. */
export function gradeRank(grade: string): number {
  const g = grade.trim().toUpperCase();
  const pre = PRE_PRIMARY.indexOf(g);
  if (pre >= 0) return pre - PRE_PRIMARY.length;
  const n = Number(g);
  return Number.isFinite(n) ? n : 1000;
}

export function compareSections(x: { grade: string; name: string }, y: { grade: string; name: string }): number {
  return gradeRank(x.grade) - gradeRank(y.grade) || x.grade.localeCompare(y.grade) || x.name.localeCompare(y.name);
}

export function sectionLabel(s: { grade: string; name: string }): string {
  return `${s.grade}-${s.name}`;
}

export function percent(part: number, whole: number): number {
  return whole ? Math.round((part / whole) * 1000) / 10 : 0;
}

export interface GradeBand {
  min: number;
  grade: string;
}

export const DEFAULT_GRADE_SCALE: GradeBand[] = [
  { min: 91, grade: 'A1' },
  { min: 81, grade: 'A2' },
  { min: 71, grade: 'B1' },
  { min: 61, grade: 'B2' },
  { min: 51, grade: 'C1' },
  { min: 41, grade: 'C2' },
  { min: 33, grade: 'D' },
  { min: 0, grade: 'E' },
];

export function gradeFor(percentage: number, scale: GradeBand[] = DEFAULT_GRADE_SCALE): string {
  const sorted = [...scale].sort((a, b) => b.min - a.min);
  return sorted.find((b) => percentage >= b.min)?.grade ?? sorted[sorted.length - 1]?.grade ?? '';
}
