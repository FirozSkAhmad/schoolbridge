import { useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useApi } from '../lib/hooks';
import { useServer } from '../lib/server';
import { ErrorBox, Notice, PageHeader, Spinner } from '../components/ui';

export function SettingsPage() {
  const { me } = useAuth();
  const server = useServer();
  return (
    <div className="grid max-w-5xl gap-6 lg:grid-cols-[1fr_300px]">
      <div>
        <PageHeader title="School settings" subtitle="Details parents see on WhatsApp, and how attendance alerts work." />
        <SchoolForm />
      </div>
      <aside className="space-y-4 lg:pt-14">
        <div className="card">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">School code</div>
          <div className="mt-1 font-mono text-2xl font-semibold">{me!.school.code}</div>
          <p className="mt-1 text-xs text-slate-500">Staff only need this if their mobile number is registered at two schools.</p>
        </div>
        <div className="card">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">WhatsApp</div>
          <div className="mt-1 font-semibold">{server.whatsapp === 'cloud' ? 'Connected' : 'Test mode'}</div>
          <p className="mt-1 text-xs text-slate-500">
            {server.whatsapp === 'cloud'
              ? 'Alerts, results and notices go to parents on WhatsApp.'
              : 'Nothing reaches parents yet. Messages show in WhatsApp preview until the school\'s WhatsApp number is connected.'}
          </p>
        </div>
        <div className="card">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Database</div>
          <div className={`mt-1 font-semibold ${server.database === 'built-in' ? 'text-red-700' : ''}`}>{server.database === 'built-in' ? 'Not connected' : 'Connected'}</div>
          <p className="mt-1 text-xs text-slate-500">
            {server.database === 'built-in' ? 'Everything is cleared when the server restarts. Connect a database before adding real data.' : 'Your data is saved.'}
          </p>
        </div>
      </aside>
    </div>
  );
}

function SchoolForm() {
  const { reload: reloadMe } = useAuth();
  const { data, error, loading, setData } = useApi<any>('/school');
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (loading || !data) return error ? <ErrorBox error={error} /> : <Spinner />;
  const s = data.settings;
  const set = (patch: any) => setData({ ...data, ...patch });
  const setS = (patch: any) => setData({ ...data, settings: { ...s, ...patch } });

  async function save() {
    setErr(null);
    setSaved(false);
    try {
      await api.put('/school', {
        name: data.name,
        address: data.address,
        phone: data.phone,
        officeHours: data.officeHours,
        academicYear: data.academicYear,
        settings: {
          alertDelayMinutes: Number(s.alertDelayMinutes),
          attendanceCutoff: s.attendanceCutoff,
          lowAttendanceThreshold: Number(s.lowAttendanceThreshold),
          alertBothGuardians: Boolean(s.alertBothGuardians),
          requireOptIn: Boolean(s.requireOptIn),
        },
      });
      setSaved(true);
      reloadMe();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <div className="card space-y-4">
      <ErrorBox error={err} />
      {saved && <Notice tone="success">Saved.</Notice>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label">School name</label>
          <input className="input" value={data.name} onChange={(e) => set({ name: e.target.value })} />
        </div>
        <div>
          <label className="label">Academic year</label>
          <input className="input" value={data.academicYear} onChange={(e) => set({ academicYear: e.target.value })} placeholder="2026-27" />
        </div>
        <div className="sm:col-span-2">
          <label className="label">Address</label>
          <input className="input" value={data.address ?? ''} onChange={(e) => set({ address: e.target.value })} />
        </div>
        <div>
          <label className="label">Office phone (shown to parents)</label>
          <input className="input" value={data.phone ?? ''} onChange={(e) => set({ phone: e.target.value })} />
        </div>
        <div>
          <label className="label">Office hours</label>
          <input className="input" value={data.officeHours ?? ''} onChange={(e) => set({ officeHours: e.target.value })} />
        </div>
      </div>
      <h3 className="pt-2 font-semibold">Attendance and alerts</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label">Alert delay (minutes)</label>
          <input className="input" type="number" min={0} max={120} value={s.alertDelayMinutes} onChange={(e) => setS({ alertDelayMinutes: e.target.value })} />
        </div>
        <div>
          <label className="label">Attendance cutoff</label>
          <input className="input" type="time" value={s.attendanceCutoff} onChange={(e) => setS({ attendanceCutoff: e.target.value })} />
        </div>
        <div>
          <label className="label">Low attendance below (%)</label>
          <input className="input" type="number" min={1} max={100} value={s.lowAttendanceThreshold} onChange={(e) => setS({ lowAttendanceThreshold: e.target.value })} />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={Boolean(s.alertBothGuardians)} onChange={(e) => setS({ alertBothGuardians: e.target.checked })} />
        Send alerts to both parents (doubles WhatsApp cost)
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={s.requireOptIn !== false} onChange={(e) => setS({ requireOptIn: e.target.checked })} />
        Only message parents who have given WhatsApp consent (recommended)
      </label>
      <button className="btn-primary" onClick={save}>
        Save
      </button>
    </div>
  );
}

