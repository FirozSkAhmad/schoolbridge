import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useApi, useOnline } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { clearDraft, loadDraft, queueSubmit, saveDraft } from '../lib/offline';
import { ErrorBox, Notice, Spinner, fmtTime } from '../components/ui';

type Status = 'P' | 'A' | 'L';
interface StudentRow {
  _id: string;
  rollNo: number;
  name: string;
  photoUrl?: string;
  status: Status | null;
  recordId: string | null;
}

const LABEL: Record<Status, string> = { P: 'Present', A: 'Absent', L: 'Late' };
const CHIP: Record<Status, string> = {
  P: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  A: 'bg-red-100 text-red-700 border-red-200',
  L: 'bg-amber-100 text-amber-800 border-amber-200',
};

function initials(name: string) {
  return name
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

export function AttendancePage() {
  const { sectionId } = useParams();
  const { data, error, loading, reload } = useApi<any>(`/attendance/sections/${sectionId}`);
  if (loading && !data) return <Spinner />;
  if (!data) return <ErrorBox error={error} />;
  const submitted = data.session && data.session.status !== 'draft';
  return submitted ? <SubmittedView data={data} reload={reload} /> : <TakeAttendance data={data} onDone={reload} />;
}

function TakeAttendance({ data, onDone }: { data: any; onDone: () => void }) {
  const students: StudentRow[] = data.students;
  const sectionId = String(data.section._id);
  const online = useOnline();
  const { me } = useAuth();
  const delay = me?.school.settings?.alertDelayMinutes ?? 10;
  const [marks, setMarks] = useState<Record<string, Status>>(() => {
    const fromServer = Object.fromEntries(students.filter((s) => s.status).map((s) => [s._id, s.status!]));
    return { ...fromServer, ...loadDraft(sectionId, data.date) };
  });
  const [mode, setMode] = useState<'swipe' | 'list' | 'review'>(() => (students.length > 35 ? 'list' : 'swipe'));
  const [history, setHistory] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);

  useEffect(() => {
    saveDraft(sectionId, data.date, marks);
  }, [marks, sectionId, data.date]);

  const markedCount = students.filter((s) => marks[s._id]).length;
  const current = students.find((s) => !marks[s._id]);

  function mark(id: string, status: Status) {
    setMarks((m) => ({ ...m, [id]: status }));
    setHistory((h) => [...h, id]);
  }
  function undo() {
    const last = history[history.length - 1];
    if (!last) return;
    setHistory((h) => h.slice(0, -1));
    setMarks((m) => {
      const n = { ...m };
      delete n[last];
      return n;
    });
  }
  function startListMode() {
    // List mode: everyone present by default, tap the absentees.
    setMarks((m) => Object.fromEntries(students.map((s) => [s._id, m[s._id] ?? 'P'])));
    setMode('list');
  }

  useEffect(() => {
    if (mode === 'swipe' && students.length && !current) setMode('review');
  }, [mode, current, students.length]);

  async function submit() {
    const records = students.map((s) => ({ studentId: s._id, status: marks[s._id] ?? 'P' }));
    setBusy(true);
    setError(null);
    try {
      await api.post(`/attendance/sections/${sectionId}/submit`, { date: data.date, records });
      clearDraft(sectionId, data.date);
      onDone();
    } catch (e) {
      if (e instanceof ApiError) setError(e.message);
      else {
        // No connection: keep it on the phone and send when back online.
        queueSubmit({ sectionId, date: data.date, records });
        setQueued(true);
      }
    } finally {
      setBusy(false);
    }
  }

  const counts = useMemo(() => {
    const c = { P: 0, A: 0, L: 0 };
    students.forEach((s) => marks[s._id] && c[marks[s._id]]++);
    return c;
  }, [marks, students]);
  const absentees = students.filter((s) => marks[s._id] === 'A');

  if (queued) {
    return (
      <div className="mx-auto max-w-md text-center">
        <div className="card py-10">
          <div className="text-4xl">📶</div>
          <h2 className="mt-3 text-lg font-semibold">Saved on this phone</h2>
          <p className="mt-1 text-sm text-slate-500">There is no internet right now. Attendance for Class {data.section.label} will be sent automatically when you are back online.</p>
          <Link to="/" className="btn-primary mt-5">
            Back to today
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md select-none">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <Link to="/" className="text-sm text-slate-500">
            ← Today
          </Link>
          <h1 className="text-xl font-semibold">Class {data.section.label}</h1>
        </div>
        <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-sm">
          <button className={`rounded-md px-3 py-1 ${mode === 'swipe' ? 'bg-brand-600 text-white' : ''}`} onClick={() => setMode('swipe')}>
            Swipe
          </button>
          <button className={`rounded-md px-3 py-1 ${mode === 'list' ? 'bg-brand-600 text-white' : ''}`} onClick={startListMode}>
            List
          </button>
        </div>
      </div>
      {!online && <Notice tone="warn">You are offline. Keep marking; it will be sent when you reconnect.</Notice>}
      <ErrorBox error={error} />

      <div className="mb-4">
        <div className="mb-1 flex justify-between text-xs text-slate-500">
          <span>
            {markedCount} of {students.length}
          </span>
          <span>
            {counts.P} present · {counts.A} absent · {counts.L} late
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-slate-200">
          <div className="h-full bg-brand-500 transition-all" style={{ width: `${students.length ? (markedCount / students.length) * 100 : 0}%` }} />
        </div>
      </div>

      {mode === 'swipe' && current && (
        <SwipeCard key={current._id} student={current} onMark={(st) => mark(current._id, st)} />
      )}
      {mode === 'swipe' && (
        <div className="mt-4 flex justify-center gap-3">
          <button className="btn-secondary" onClick={undo} disabled={!history.length}>
            ↶ Undo
          </button>
          {markedCount > 0 && (
            <button className="btn-secondary" onClick={() => setMode('review')}>
              Review ({markedCount})
            </button>
          )}
        </div>
      )}

      {mode === 'list' && (
        <>
          <p className="mb-2 text-sm text-slate-500">Everyone is present. Tap a student to mark absent; tap again for late.</p>
          <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {students.map((s) => {
              const st = marks[s._id] ?? 'P';
              return (
                <button
                  key={s._id}
                  className="flex w-full items-center justify-between px-3 py-2.5 text-left active:bg-slate-50"
                  onClick={() => setMarks((m) => ({ ...m, [s._id]: st === 'P' ? 'A' : st === 'A' ? 'L' : 'P' }))}
                >
                  <span>
                    <span className="mr-2 inline-block w-6 text-right text-xs text-slate-400">{s.rollNo}</span>
                    {s.name}
                  </span>
                  <span className={`badge border ${CHIP[st]}`}>{LABEL[st]}</span>
                </button>
              );
            })}
          </div>
          <button className="btn-primary mt-4 w-full py-3" onClick={() => setMode('review')}>
            Review
          </button>
        </>
      )}

      {mode === 'review' && (
        <div className="card">
          <h2 className="font-semibold">Review</h2>
          <p className="mt-1 text-sm text-slate-600">
            {counts.P} present, {counts.A} absent{counts.L ? `, ${counts.L} late` : ''}
            {absentees.length > 0 && `: ${absentees.map((s) => s.name).join(', ')}`}
          </p>
          {markedCount < students.length && (
            <Notice tone="warn">
              {students.length - markedCount} student(s) not marked yet will be counted present.{' '}
              <button className="underline" onClick={() => setMode('swipe')}>
                Continue swiping
              </button>
            </Notice>
          )}
          <div className="mt-3 max-h-72 divide-y divide-slate-100 overflow-y-auto">
            {students.map((s) => {
              const st = marks[s._id] ?? 'P';
              return (
                <div key={s._id} className="flex items-center justify-between py-2 text-sm">
                  <span>
                    <span className="mr-2 inline-block w-6 text-right text-xs text-slate-400">{s.rollNo}</span>
                    {s.name}
                  </span>
                  <div className="flex gap-1">
                    {(['P', 'A', 'L'] as Status[]).map((x) => (
                      <button key={x} className={`badge border ${st === x ? CHIP[x] : 'border-slate-200 text-slate-400'}`} onClick={() => setMarks((m) => ({ ...m, [s._id]: x }))}>
                        {x}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <button className="btn-primary mt-4 w-full py-3 text-base" onClick={submit} disabled={busy}>
            {busy ? 'Submitting…' : 'Submit attendance'}
          </button>
          <p className="mt-2 text-center text-xs text-slate-500">
            Parents of absent students get a WhatsApp message {delay} minutes after you submit. You can still correct mistakes until then.
          </p>
        </div>
      )}
    </div>
  );
}

function SwipeCard({ student, onMark }: { student: StudentRow; onMark: (s: Status) => void }) {
  const [dx, setDx] = useState(0);
  const start = useRef<number | null>(null);
  const [leaving, setLeaving] = useState<Status | null>(null);

  function finish(st: Status) {
    setLeaving(st);
    setTimeout(() => onMark(st), 160);
  }
  const hint = dx > 40 ? 'P' : dx < -40 ? 'A' : null;

  return (
    <div>
      <div
        className="relative mx-auto touch-none rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-md transition-transform"
        style={{
          transform: leaving ? `translateX(${leaving === 'A' ? -400 : leaving === 'P' ? 400 : 0}px) scale(${leaving === 'L' ? 0.9 : 1})` : `translateX(${dx}px) rotate(${dx / 25}deg)`,
          transitionDuration: start.current !== null ? '0ms' : '160ms',
          opacity: leaving ? 0 : 1,
        }}
        onPointerDown={(e) => {
          start.current = e.clientX;
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => start.current !== null && setDx(e.clientX - start.current)}
        onPointerUp={() => {
          const d = dx;
          start.current = null;
          setDx(0);
          if (d > 90) finish('P');
          else if (d < -90) finish('A');
          else if (Math.abs(d) < 8) finish('L');
        }}
        onPointerCancel={() => {
          start.current = null;
          setDx(0);
        }}
      >
        {hint && (
          <div className={`absolute top-4 ${hint === 'P' ? 'left-4 text-emerald-600' : 'right-4 text-red-600'} rotate-[-8deg] rounded border-2 border-current px-2 text-lg font-bold`}>
            {hint === 'P' ? 'PRESENT' : 'ABSENT'}
          </div>
        )}
        {student.photoUrl ? (
          <img src={student.photoUrl} alt="" className="mx-auto h-28 w-28 rounded-full object-cover" />
        ) : (
          <div className="mx-auto flex h-28 w-28 items-center justify-center rounded-full bg-brand-100 text-3xl font-semibold text-brand-700">{initials(student.name)}</div>
        )}
        <div className="mt-4 text-2xl font-semibold">{student.name}</div>
        <div className="text-slate-500">Roll {student.rollNo}</div>
        <div className="mt-5 text-xs text-slate-400">Swipe right = present · left = absent · tap = late</div>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2">
        <button className="btn bg-red-50 py-3 text-red-700 ring-1 ring-red-200" onClick={() => finish('A')}>
          ✕ Absent
        </button>
        <button className="btn bg-amber-50 py-3 text-amber-800 ring-1 ring-amber-200" onClick={() => finish('L')}>
          ⏰ Late
        </button>
        <button className="btn bg-emerald-50 py-3 text-emerald-700 ring-1 ring-emerald-200" onClick={() => finish('P')}>
          ✓ Present
        </button>
      </div>
    </div>
  );
}

function SubmittedView({ data, reload }: { data: any; reload: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const alertsAt = data.session.alertsAt ? new Date(data.session.alertsAt) : null;
  const pending = alertsAt && alertsAt > new Date();
  const students: StudentRow[] = data.students;
  const absentees = students.filter((s) => s.status === 'A');

  async function change(s: StudentRow, status: Status) {
    if (!s.recordId) return;
    setBusy(s._id);
    setError(null);
    try {
      await api.patch(`/attendance/records/${s.recordId}`, { status });
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-md">
      <Link to="/" className="text-sm text-slate-500">
        ← Today
      </Link>
      <h1 className="text-xl font-semibold">Class {data.section.label}</h1>
      <div className={`my-3 rounded-xl p-4 ${pending ? 'bg-sky-50 text-sky-900' : 'bg-emerald-50 text-emerald-900'}`}>
        <div className="font-semibold">✓ Attendance submitted at {fmtTime(data.session.submittedAt)}</div>
        <div className="mt-1 text-sm">
          {data.session.counts.present + data.session.counts.late} present, {data.session.counts.absent} absent
          {absentees.length > 0 && `: ${absentees.map((s) => s.name).join(', ')}`}
        </div>
        {alertsAt && (
          <div className="mt-2 text-sm">
            {pending ? (
              <>
                Parent alerts go out at <b>{fmtTime(alertsAt)}</b>. You can still make changes until then.
              </>
            ) : (
              <>Parent alerts went out at {fmtTime(alertsAt)}.</>
            )}
          </div>
        )}
      </div>
      <ErrorBox error={error} />
      {data.canEdit ? <p className="mb-2 text-sm text-slate-500">Made a mistake? Change a student below.</p> : <p className="mb-2 text-sm text-slate-500">Ask the class teacher or principal to make changes now.</p>}
      <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
        {students.map((s) => (
          <div key={s._id} className="flex items-center justify-between px-3 py-2 text-sm">
            <span>
              <span className="mr-2 inline-block w-6 text-right text-xs text-slate-400">{s.rollNo}</span>
              {s.name}
            </span>
            <div className="flex gap-1">
              {(['P', 'A', 'L'] as Status[]).map((x) => (
                <button
                  key={x}
                  disabled={!data.canEdit || busy === s._id}
                  className={`badge border ${s.status === x ? CHIP[x] : 'border-slate-200 text-slate-400'} disabled:cursor-default`}
                  onClick={() => s.status !== x && change(s, x)}
                >
                  {x}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
