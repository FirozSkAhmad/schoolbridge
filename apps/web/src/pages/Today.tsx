import { Link } from 'react-router-dom';
import { useApi } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { Empty, ErrorBox, PageHeader, Spinner, StatusBadge, fmtTime } from '../components/ui';
import { pendingCount } from '../lib/offline';

export function TodayPage() {
  const { me } = useAuth();
  const { data, error, loading } = useApi<any>('/attendance/mine');
  const pending = pendingCount();
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title={`Hello, ${me!.user.name}`} subtitle={today} />
      <ErrorBox error={error} />
      {pending > 0 && (
        <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {pending} attendance submission{pending > 1 ? 's are' : ' is'} waiting for internet. They will send automatically.
        </div>
      )}
      {loading ? (
        <Spinner />
      ) : !data?.sections.length ? (
        <Empty>No sections are assigned to you. Ask the admin to assign your classes.</Empty>
      ) : (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-500">Attendance to mark</h2>
          {data.sections.map((s: any) => (
            <Link key={s.sectionId} to={`/attendance/${s.sectionId}`} className="card flex items-center justify-between transition hover:border-brand-500">
              <div>
                <div className="text-lg font-semibold">Class {s.label}</div>
                <div className="text-sm text-slate-500">
                  {s.counts ? `${s.counts.present + s.counts.late} present · ${s.counts.absent} absent` : 'Tap to start'}
                  {s.status === 'submitted' && s.alertsAt && ` · alerts at ${fmtTime(s.alertsAt)}`}
                </div>
              </div>
              <StatusBadge status={s.status} />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
