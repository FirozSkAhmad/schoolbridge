import { Link } from 'react-router-dom';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { Empty, ErrorBox, Spinner, StatusBadge, fmtTime } from '../components/ui';
import { pendingCount } from '../lib/offline';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

const firstName = (name: string) => name.replace(/^(mr|mrs|ms|dr)\.?\s+/i, '').split(/\s+/)[0];

/** The principal's first-run checklist. Disappears once everything is set up. */
function GettingStarted() {
  const { data } = useApi<any>('/setup/progress');
  if (!data) return null;
  const steps = [
    { done: data.details, title: 'Add school details', hint: 'Address and office phone, shown to parents on WhatsApp.', to: '/school/settings', action: 'Open settings' },
    { done: data.floors > 0, title: 'Add your floors', hint: 'For example Ground floor, First floor.', to: '/school/structure', action: 'Add floors' },
    { done: data.sections > 0, title: 'Add classes to each floor', hint: 'Add 1-A to 5-B in one go.', to: '/school/structure', action: 'Add classes' },
    { done: data.staff > 1, title: 'Add your staff', hint: 'Floor in-charges and teachers, each with a role.', to: '/school/staff', action: 'Add staff' },
    {
      done: data.sections > 0 && data.classesWithoutClassTeacher === 0,
      title: 'Pick a class teacher for every class',
      hint: data.classesWithoutClassTeacher ? `${data.classesWithoutClassTeacher} classes still need one.` : 'Subject teachers can be added too.',
      to: '/school/structure',
      action: 'Assign teachers',
    },
    { done: data.students > 0, title: 'Add students and parents', hint: 'Upload one Excel sheet with every class.', to: '/students', action: 'Add students' },
  ];
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const next = steps.find((s) => !s.done);
  return (
    <div className="card mb-6 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Set up your school</h2>
          <p className="text-sm text-slate-500">
            {done} of {steps.length} done. Teachers can start taking attendance once their classes have students.
          </p>
        </div>
        <div className="h-2 w-40 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full rounded-full bg-brand-500" style={{ width: `${(done / steps.length) * 100}%` }} />
        </div>
      </div>
      <ol className="mt-4 divide-y divide-slate-100">
        {steps.map((s, i) => (
          <li key={s.title} className="flex items-center gap-3 py-2.5">
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${s.done ? 'bg-brand-500 text-white' : s === next ? 'border-2 border-brand-500 text-brand-700' : 'border border-slate-300 text-slate-400'}`}
            >
              {s.done ? '✓' : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <div className={`text-sm font-medium ${s.done ? 'text-slate-400 line-through' : ''}`}>{s.title}</div>
              {!s.done && <div className="text-xs text-slate-500">{s.hint}</div>}
            </div>
            {!s.done && (
              <Link to={s.to} className={s === next ? 'btn-primary px-3 py-1.5 text-xs' : 'btn-secondary px-3 py-1.5 text-xs'}>
                {s.action}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Today's numbers for people with the dashboard. */
function TodaySummary() {
  const { data } = useApi<any>('/attendance/today');
  if (!data) return <div className="card h-40 animate-pulse bg-slate-50" />;
  const t = data.totals;
  return (
    <div className="card">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-700">Today across your classes</h2>
        <Link to="/dashboard" className="text-xs font-medium text-brand-700 hover:underline">
          Dashboard →
        </Link>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-slate-50 p-2">
          <div className="text-xl font-semibold">{t.percentage ?? '–'}{t.percentage !== null && '%'}</div>
          <div className="text-[11px] text-slate-500">present</div>
        </div>
        <div className="rounded-lg bg-slate-50 p-2">
          <div className="text-xl font-semibold text-red-600">{t.absent}</div>
          <div className="text-[11px] text-slate-500">absent</div>
        </div>
        <div className="rounded-lg bg-slate-50 p-2">
          <div className="text-xl font-semibold">
            {t.sectionsSubmitted}/{t.sectionsTotal}
          </div>
          <div className="text-[11px] text-slate-500">classes marked</div>
        </div>
      </div>
      {data.unmarkedAfterCutoff.length > 0 && (
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Not marked after {data.cutoff}: {data.unmarkedAfterCutoff.join(', ')}</p>
      )}
    </div>
  );
}

function MyClasses() {
  const { can } = useAuth();
  const { data, error, loading } = useApi<any>('/attendance/mine');
  if (loading) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  if (!data?.sections.length) {
    return can('school.manage') ? (
      <Empty>
        No classes yet. <Link to="/school/structure" className="font-medium text-brand-700 underline">Add floors and classes</Link> to start.
      </Empty>
    ) : (
      <Empty>No classes are assigned to you yet. Ask your principal to add you to a class.</Empty>
    );
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {data.sections.map((s: any) => (
        <Link key={s.sectionId} to={`/attendance/${s.sectionId}`} className="card flex items-center justify-between transition hover:border-brand-500 hover:shadow">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-lg font-semibold">Class {s.label}</span>
              {s.classTeacher && <span className="badge bg-brand-50 text-brand-700">Your class</span>}
            </div>
            <div className="text-sm text-slate-500">
              {s.counts ? `${s.counts.present + s.counts.late} present · ${s.counts.absent} absent` : 'Tap to take attendance'}
              {s.status === 'submitted' && s.alertsAt && ` · alerts at ${fmtTime(s.alertsAt)}`}
            </div>
          </div>
          <StatusBadge status={s.status} />
        </Link>
      ))}
    </div>
  );
}

export function HomePage() {
  const { me, can } = useAuth();
  const own = me!.sections.filter((s) => me!.scope.ownSectionIds.includes(s.id)).map((s) => `${s.grade}-${s.name}`);
  const pending = pendingCount();
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold">
          {greeting()}, {firstName(me!.user.name)}
        </h1>
        <p className="text-sm text-slate-500">
          {today} · {me!.role.name}
          {own.length > 0 && ` · class teacher of ${own.join(', ')}`}
        </p>
      </div>
      {can('school.manage') && <GettingStarted />}
      {pending > 0 && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {pending} attendance submission{pending > 1 ? 's are' : ' is'} waiting for internet. They will send automatically.
        </div>
      )}
      <div className={can('dashboard.view') ? 'grid gap-6 lg:grid-cols-[1fr_320px]' : ''}>
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Take attendance</h2>
          <MyClasses />
        </section>
        {can('dashboard.view') && (
          <aside className="order-first lg:order-none">
            <TodaySummary />
          </aside>
        )}
      </div>
    </div>
  );
}
