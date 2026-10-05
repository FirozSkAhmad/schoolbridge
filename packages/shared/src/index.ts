// Types and helpers shared by the API, worker and web app.

export const ROLES = ['admin', 'floor_incharge', 'class_teacher', 'period_teacher'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Admin',
  floor_incharge: 'Floor in-charge',
  class_teacher: 'Class teacher',
  period_teacher: 'First-period teacher',
};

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
