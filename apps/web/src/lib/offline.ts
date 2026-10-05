// Offline-tolerant attendance: marks are kept on the phone while the teacher swipes,
// and a submit made without internet is queued and retried when the connection returns.
import { api, ApiError } from './api';

type Status = 'P' | 'A' | 'L';
const draftKey = (sectionId: string, date: string) => `sb.att.${sectionId}.${date}`;
const QUEUE_KEY = 'sb.att.queue';

function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

export const loadDraft = (sectionId: string, date: string) => read<Record<string, Status>>(draftKey(sectionId, date), {});
export const saveDraft = (sectionId: string, date: string, marks: Record<string, Status>) => write(draftKey(sectionId, date), marks);
export const clearDraft = (sectionId: string, date: string) => write(draftKey(sectionId, date), null);

interface QueuedSubmit {
  sectionId: string;
  date: string;
  records: { studentId: string; status: Status }[];
}

export const pendingCount = () => read<QueuedSubmit[]>(QUEUE_KEY, []).length;

export function queueSubmit(item: QueuedSubmit) {
  const q = read<QueuedSubmit[]>(QUEUE_KEY, []).filter((x) => !(x.sectionId === item.sectionId && x.date === item.date));
  write(QUEUE_KEY, [...q, item]);
}

export async function flushQueue() {
  const q = read<QueuedSubmit[]>(QUEUE_KEY, []);
  const left: QueuedSubmit[] = [];
  for (const item of q) {
    try {
      await api.post(`/attendance/sections/${item.sectionId}/submit`, { date: item.date, records: item.records });
      clearDraft(item.sectionId, item.date);
    } catch (e) {
      // Keep it only if the failure was the network; a server "no" will not change on retry.
      if (!(e instanceof ApiError)) left.push(item);
    }
  }
  write(QUEUE_KEY, left);
  return q.length - left.length;
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushQueue());
  if (navigator.onLine) setTimeout(() => void flushQueue(), 2000);
}
