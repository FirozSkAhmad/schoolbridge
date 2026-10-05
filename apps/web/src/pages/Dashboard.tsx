import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { download } from '../lib/api';
import { useApi } from '../lib/hooks';
import { ErrorBox, PageHeader, Spinner, Stat, StatusBadge, fmtTime } from '../components/ui';

export function DashboardPage() {
  const { data, error, loading, reload } = useApi<any>('/attendance/today');
  const msgs = useApi<any>('/messages?type=absence_alert');
  // A whole month is too few days early on, so look at the last 30 days.
  const lowFrom = new Date(Date.now() - 29 * 86400_000).toLocaleDateString('en-CA');
  const low = useApi<any>(`/reports/low-attendance?from=${lowFrom}`);
  const [dlError, setDlError] = useState<string | null>(null);

  useEffect(() => {
    const t = setInterval(() => {
      reload();
      msgs.reload();
    }, 60_000);
    return () => clearInterval(t);
  }, [reload, msgs.reload]);

  if (loading && !data) return <Spinner />;
  if (!data) return <ErrorBox error={error} />;
  const t = data.totals;
  const alerts = msgs.data?.counts ?? {};
  const sent = (alerts.sent ?? 0) + (alerts.delivered ?? 0) + (alerts.read ?? 0);
  const lowCount = low.data?.rows?.length ?? 0;
  const dl = (format: 'xlsx' | 'pdf') => {
    setDlError(null);
    download(`/reports/daily?date=${data.date}&format=${format}`, `attendance-${data.date}.${format}`).catch((e) => setDlError(e.message));
  };

  return (
    <div>
      <PageHeader
        title="Today"
        subtitle={new Date(data.date).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        actions={
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={() => dl('xlsx')}>
              ⬇ Excel
            </button>
            <button className="btn-secondary" onClick={() => dl('pdf')}>
              ⬇ PDF
            </button>
          </div>
        }
      />
      <ErrorBox error={dlError} />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Attendance" value={t.percentage === null ? '–' : `${t.percentage}%`} hint={`${t.present} present · ${t.absent} absent`} />
        <Stat label="Sections marked" value={`${t.sectionsSubmitted} / ${t.sectionsTotal}`} tone={data.pastCutoff && t.sectionsSubmitted < t.sectionsTotal ? 'bad' : undefined} hint={`Cutoff ${data.cutoff}`} />
        <Stat label="Absence alerts sent" value={sent} hint={`${alerts.read ?? 0} read · ${alerts.queued ?? 0} waiting`} />
        <Stat label="Alerts failed" value={alerts.failed ?? 0} tone={alerts.failed ? 'bad' : undefined} hint={alerts.failed ? <Link to="/messages" className="text-brand-600 underline">Call these parents</Link> : 'All good'} />
      </div>

      {lowCount > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <span>
            <b>
              {lowCount} student{lowCount === 1 ? '' : 's'}
            </b>{' '}
            {lowCount === 1 ? 'is' : 'are'} below {low.data.title.match(/\d+%/)?.[0] ?? '75%'} attendance in the last 30 days
          </span>
          <Link to={`/reports?report=low-attendance&from=${lowFrom}`} className="font-medium text-amber-900 underline">
            View report →
          </Link>
        </div>
      )}

      {data.unmarkedAfterCutoff.length > 0 && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <b>Not marked after {data.cutoff}:</b> {data.unmarkedAfterCutoff.join(', ')}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {data.tiles.map((tile: any) => {
          const done = tile.status === 'submitted' || tile.status === 'alerts_sent';
          return (
            <Link
              key={tile.sectionId}
              to={`/attendance/${tile.sectionId}`}
              className={`rounded-xl border p-3 transition hover:shadow ${done ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-slate-100'}`}
            >
              <div className="flex items-center justify-between">
                <span className="text-lg font-semibold">{tile.label}</span>
                <StatusBadge status={tile.status} />
              </div>
              <div className="mt-1 text-sm text-slate-600">
                {done ? (
                  <>
                    {tile.counts.present + tile.counts.late}/{tile.strength} present · {tile.counts.absent} absent
                  </>
                ) : (
                  <>{tile.strength} students</>
                )}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {done ? `${tile.takenBy ?? ''} · ${fmtTime(tile.submittedAt)}${tile.late ? ' (late)' : ''}` : 'Waiting'}
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
