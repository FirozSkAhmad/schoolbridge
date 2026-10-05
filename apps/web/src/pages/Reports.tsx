import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, download } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useApi } from '../lib/hooks';
import { Empty, ErrorBox, PageHeader, Spinner } from '../components/ui';

const today = () => new Date().toLocaleDateString('en-CA');
const daysAgo = (n: number) => new Date(Date.now() - n * 86400_000).toLocaleDateString('en-CA');

const REPORTS = [
  { key: 'daily', name: 'Daily attendance', filters: ['date', 'floor', 'section'], help: 'Per class: strength, present, absent, late, who marked it and when.' },
  { key: 'monthly-register', name: 'Monthly register', filters: ['month', 'sectionRequired'], help: 'The paper register as a grid: students × days.' },
  { key: 'low-attendance', name: 'Low attendance', filters: ['from', 'to', 'threshold', 'floor', 'section'], help: 'Students below the threshold, with parent numbers.' },
  { key: 'chronic-absentees', name: 'Absent 3+ days in a row', filters: ['from', 'to', 'floor', 'section'], help: 'Students with long absences.' },
  { key: 'teacher-compliance', name: 'Teacher compliance', filters: ['from', 'to', 'floor', 'section'], help: 'Classes marked late or not at all.' },
  { key: 'marks-summary', name: 'Marks summary', filters: ['exam', 'floor', 'section'], help: 'Subject averages, pass %, toppers.' },
  { key: 'messages', name: 'WhatsApp delivery', filters: ['from', 'to'], help: 'Every alert and notice with its delivery status.' },
  { key: 'notice-reach', name: 'Notice reach', filters: ['from', 'to'], help: 'Per notice: parents reached, delivered, read.' },
];

export function ReportsPage() {
  const { me } = useAuth();
  const onlyPeriod = me!.user.roles.every((r) => r === 'period_teacher');
  const available = onlyPeriod ? REPORTS.filter((r) => r.key === 'daily') : REPORTS;
  const [params] = useSearchParams();
  const requested = available.find((r) => r.key === params.get('report'))?.key;
  const [key, setKey] = useState(requested ?? available[0].key);
  const def = REPORTS.find((r) => r.key === key)!;
  const floors = useApi<any[]>('/floors');
  const exams = useApi<any[]>(def.filters.includes('exam') ? '/exams' : null, [key]);
  const [f, setF] = useState<Record<string, string>>({ date: today(), from: params.get('from') ?? daysAgo(30), to: today(), month: today().slice(0, 7), threshold: String(me!.school.settings?.lowAttendanceThreshold ?? 75) });
  const [report, setReport] = useState<any | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function query() {
    const q: Record<string, string> = {};
    for (const k of def.filters) {
      if (k === 'floor' && f.floorId) q.floorId = f.floorId;
      else if ((k === 'section' || k === 'sectionRequired') && f.sectionId) q.sectionId = f.sectionId;
      else if (k === 'exam' && (f.examId || exams.data?.[0]?._id)) q.examId = f.examId || exams.data![0]._id;
      else if (f[k] && !['floor', 'section', 'sectionRequired', 'exam'].includes(k)) q[k] = f[k];
    }
    return new URLSearchParams(q).toString();
  }
  async function run() {
    setErr(null);
    setBusy(true);
    try {
      setReport(await api.get(`/reports/${key}?${query()}`));
    } catch (e) {
      setErr((e as Error).message);
      setReport(null);
    } finally {
      setBusy(false);
    }
  }
  const dl = (format: 'xlsx' | 'pdf') => download(`/reports/${key}?${query()}&format=${format}`, `${key}.${format}`).catch((e) => setErr(e.message));
  const set = (k: string, v: string) => setF({ ...f, [k]: v });

  // Opened from a dashboard link: show that report straight away.
  useEffect(() => {
    if (requested) run();
  }, []);

  return (
    <div>
      <PageHeader title="Reports" />
      <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
        <div className="flex gap-1 overflow-x-auto lg:flex-col">
          {available.map((r) => (
            <button
              key={r.key}
              className={`whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm ${r.key === key ? 'bg-brand-600 text-white' : 'bg-white text-slate-700 hover:bg-slate-100'}`}
              onClick={() => {
                setKey(r.key);
                setReport(null);
              }}
            >
              {r.name}
            </button>
          ))}
        </div>
        <div>
          <div className="card mb-4">
            <p className="mb-3 text-sm text-slate-500">{def.help}</p>
            <div className="flex flex-wrap items-end gap-3">
              {def.filters.includes('date') && !onlyPeriod && (
                <div>
                  <label className="label">Date</label>
                  <input type="date" className="input" value={f.date} onChange={(e) => set('date', e.target.value)} />
                </div>
              )}
              {def.filters.includes('month') && (
                <div>
                  <label className="label">Month</label>
                  <input type="month" className="input" value={f.month} onChange={(e) => set('month', e.target.value)} />
                </div>
              )}
              {def.filters.includes('from') && (
                <>
                  <div>
                    <label className="label">From</label>
                    <input type="date" className="input" value={f.from} onChange={(e) => set('from', e.target.value)} />
                  </div>
                  <div>
                    <label className="label">To</label>
                    <input type="date" className="input" value={f.to} onChange={(e) => set('to', e.target.value)} />
                  </div>
                </>
              )}
              {def.filters.includes('threshold') && (
                <div>
                  <label className="label">Below %</label>
                  <input type="number" className="input w-20" value={f.threshold} onChange={(e) => set('threshold', e.target.value)} />
                </div>
              )}
              {def.filters.includes('exam') && (
                <div>
                  <label className="label">Exam</label>
                  <select className="input" value={f.examId ?? ''} onChange={(e) => set('examId', e.target.value)}>
                    {exams.data?.map((x) => (
                      <option key={x._id} value={x._id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {def.filters.includes('floor') && me!.scope.all && (
                <div>
                  <label className="label">Floor</label>
                  <select className="input" value={f.floorId ?? ''} onChange={(e) => set('floorId', e.target.value)}>
                    <option value="">All</option>
                    {floors.data?.map((x) => (
                      <option key={x._id} value={x._id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {(def.filters.includes('section') || def.filters.includes('sectionRequired')) && (
                <div>
                  <label className="label">Class</label>
                  <select className="input" value={f.sectionId ?? ''} onChange={(e) => set('sectionId', e.target.value)}>
                    {def.filters.includes('section') ? <option value="">All</option> : <option value="">Choose…</option>}
                    {me!.sections.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.grade}-{s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <button className="btn-primary" onClick={run} disabled={busy || (def.filters.includes('sectionRequired') && !f.sectionId)}>
                Show
              </button>
              <button className="btn-secondary" onClick={() => dl('xlsx')} disabled={def.filters.includes('sectionRequired') && !f.sectionId}>
                Excel
              </button>
              <button className="btn-secondary" onClick={() => dl('pdf')} disabled={def.filters.includes('sectionRequired') && !f.sectionId}>
                PDF
              </button>
            </div>
          </div>
          <ErrorBox error={err} />
          {busy ? (
            <Spinner />
          ) : report ? (
            <div className="card overflow-x-auto p-0">
              <div className="border-b border-slate-100 p-4">
                <div className="font-semibold">{report.title}</div>
                <div className="text-sm text-slate-500">{report.subtitle}</div>
              </div>
              {report.rows.length ? (
                <table className="table">
                  <thead>
                    <tr>
                      {report.headers.map((h: string, i: number) => (
                        <th key={i}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {report.rows.map((r: any[], i: number) => (
                      <tr key={i}>
                        {r.map((c, j) => (
                          <td key={j} className={c === 'A' || c === 'NOT MARKED' || c === 'Not marked' ? 'font-medium text-red-600' : c === 'Late' || c === 'L' ? 'text-amber-700' : ''}>
                            {c}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="p-4">
                  <Empty>Nothing to show for these filters.</Empty>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
