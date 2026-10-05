import { useState } from 'react';
import { useApi } from '../lib/hooks';
import { Empty, ErrorBox, PageHeader, Spinner, Stat, StatusBadge, fmtTime } from '../components/ui';

const TYPES: Record<string, string> = { absence_alert: 'Absence alert', result_published: 'Result', notice: 'Notice', bot_reply: 'Bot reply' };

export function MessagesPage() {
  const [date, setDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const qs = new URLSearchParams({ date, ...(status ? { status } : {}), ...(type ? { type } : {}) }).toString();
  const { data, error, loading } = useApi<any>(`/messages?${qs}`, [qs]);

  return (
    <div>
      <PageHeader
        title="WhatsApp log"
        subtitle="Every message sent to parents, with its delivery status"
        actions={
          <>
            <input type="date" className="input w-auto" value={date} onChange={(e) => setDate(e.target.value)} />
            <select className="input w-auto" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All types</option>
              {Object.entries(TYPES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Any status</option>
              {['queued', 'sent', 'delivered', 'read', 'failed'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </>
        }
      />
      <ErrorBox error={error} />
      {loading && !data ? (
        <Spinner />
      ) : data ? (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
            {['queued', 'sent', 'delivered', 'read', 'failed'].map((s) => (
              <Stat key={s} label={s} value={data.counts[s] ?? 0} tone={s === 'failed' && data.counts[s] ? 'bad' : undefined} />
            ))}
          </div>
          {data.callList.length > 0 && (
            <div className="card mb-4 border-red-200">
              <h2 className="mb-2 font-semibold text-red-700">📞 Call these parents ({data.callList.length})</h2>
              <p className="mb-2 text-sm text-slate-500">Their WhatsApp message did not go through.</p>
              <table className="table">
                <thead>
                  <tr>
                    <th>Parent</th>
                    <th>Phone</th>
                    <th>Student</th>
                    <th>About</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {data.callList.map((c: any, i: number) => (
                    <tr key={i}>
                      <td>{c.parent}</td>
                      <td>
                        <a href={`tel:${c.phone}`} className="text-brand-600 underline">
                          {c.phone}
                        </a>
                      </td>
                      <td>{c.student}</td>
                      <td>{TYPES[c.type] ?? c.type}</td>
                      <td className="text-red-700">{c.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!data.messages.length ? (
            <Empty>No messages on this day.</Empty>
          ) : (
            <div className="card overflow-x-auto p-0">
              <table className="table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Type</th>
                    <th>Student</th>
                    <th>Parent</th>
                    <th>Message</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.messages.map((m: any) => (
                    <tr key={m._id}>
                      <td className="whitespace-nowrap">{fmtTime(m.timestamps?.queued)}</td>
                      <td className="whitespace-nowrap">{TYPES[m.type] ?? m.type}</td>
                      <td className="whitespace-nowrap">
                        {m.studentId?.name}
                        {m.sectionId && <span className="text-xs text-slate-400"> {m.sectionId.grade}-{m.sectionId.name}</span>}
                      </td>
                      <td className="whitespace-nowrap">
                        {m.guardianId?.name}
                        <div className="text-xs text-slate-400">{m.phone}</div>
                      </td>
                      <td className="max-w-md truncate text-slate-600" title={m.preview}>
                        {m.preview}
                      </td>
                      <td>
                        <StatusBadge status={m.status} />
                        {m.error?.title && <div className="text-xs text-red-600">{m.error.title}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
