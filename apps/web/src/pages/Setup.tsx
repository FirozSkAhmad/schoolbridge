import { useState } from 'react';
import { ROLES, ROLE_LABELS, type Role } from '@schoolbridge/shared';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useApi } from '../lib/hooks';
import { ErrorBox, Modal, Notice, PageHeader, Spinner } from '../components/ui';

export function SetupPage() {
  const [tab, setTab] = useState<'school' | 'classes' | 'staff'>('school');
  return (
    <div>
      <PageHeader title="School setup" />
      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {(
          [
            ['school', 'School & alerts'],
            ['classes', 'Floors & classes'],
            ['staff', 'Staff'],
          ] as const
        ).map(([k, v]) => (
          <button key={k} className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500'}`} onClick={() => setTab(k)}>
            {v}
          </button>
        ))}
      </div>
      {tab === 'school' && <SchoolForm />}
      {tab === 'classes' && <Classes />}
      {tab === 'staff' && <Staff />}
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
    <div className="card max-w-2xl space-y-4">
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

function Classes() {
  const floors = useApi<any[]>('/floors');
  const sections = useApi<any[]>('/sections');
  const staff = useApi<any[]>('/staff');
  const [err, setErr] = useState<string | null>(null);
  const [floorName, setFloorName] = useState('');
  const [sec, setSec] = useState({ grade: '', name: '', floorId: '' });

  const run = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      floors.reload();
      sections.reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  if (!floors.data || !sections.data || !staff.data) return <Spinner />;
  const teacherName = (id?: string) => staff.data!.find((u) => u.id === id)?.name;

  return (
    <div className="space-y-4">
      <ErrorBox error={err} />
      <div className="card">
        <h3 className="mb-2 font-semibold">Floors</h3>
        <p className="mb-3 text-sm text-slate-500">A floor groups classes for a floor in-charge, for example “Ground floor: Classes 1–3”.</p>
        <div className="mb-3 flex flex-wrap gap-2">
          {floors.data.map((f) => (
            <span key={f._id} className="badge bg-slate-100 py-1 text-sm text-slate-700">
              {f.name} · {f.sectionIds.length} classes
              <button className="ml-2 text-slate-400 hover:text-red-600" title="Delete floor" onClick={() => run(() => api.del(`/floors/${f._id}`))}>
                ×
              </button>
            </span>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => api.post('/floors', { name: floorName })).then(() => setFloorName(''));
          }}
        >
          <input className="input max-w-xs" placeholder="New floor name" value={floorName} onChange={(e) => setFloorName(e.target.value)} required />
          <button className="btn-secondary">Add floor</button>
        </form>
      </div>

      <div className="card overflow-x-auto">
        <h3 className="mb-3 font-semibold">Classes and sections</h3>
        <table className="table">
          <thead>
            <tr>
              <th>Class</th>
              <th>Floor</th>
              <th>Class teacher</th>
              <th>Students</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sections.data.map((s) => (
              <tr key={s._id}>
                <td className="font-medium">
                  {s.grade}-{s.name}
                </td>
                <td>
                  <select className="input py-1" value={s.floorId ?? ''} onChange={(e) => run(() => api.put(`/sections/${s._id}`, { floorId: e.target.value || null }))}>
                    <option value="">—</option>
                    {floors.data!.map((f) => (
                      <option key={f._id} value={f._id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td>{teacherName(s.classTeacherId) ?? <span className="text-slate-400">Not assigned (set in Staff)</span>}</td>
                <td>{s.strength}</td>
                <td>
                  {s.strength === 0 && (
                    <button className="text-sm text-red-600" onClick={() => run(() => api.del(`/sections/${s._id}`))}>
                      Delete
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => api.post('/sections', { grade: sec.grade, name: sec.name, floorId: sec.floorId || null })).then(() => setSec({ grade: '', name: '', floorId: '' }));
          }}
        >
          <input className="input w-24" placeholder="Class (5)" value={sec.grade} onChange={(e) => setSec({ ...sec, grade: e.target.value })} required />
          <input className="input w-28" placeholder="Section (B)" value={sec.name} onChange={(e) => setSec({ ...sec, name: e.target.value })} required />
          <select className="input w-auto" value={sec.floorId} onChange={(e) => setSec({ ...sec, floorId: e.target.value })}>
            <option value="">No floor</option>
            {floors.data.map((f) => (
              <option key={f._id} value={f._id}>
                {f.name}
              </option>
            ))}
          </select>
          <button className="btn-secondary">Add section</button>
        </form>
      </div>
    </div>
  );
}

const emptyStaff = { name: '', phone: '', roles: [] as Role[], floorIds: [] as string[], sectionIds: [] as string[], classSectionId: '', password: '', active: true };

function Staff() {
  const staff = useApi<any[]>('/staff');
  const floors = useApi<any[]>('/floors');
  const sections = useApi<any[]>('/sections');
  const [editing, setEditing] = useState<any | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!staff.data || !floors.data || !sections.data) return <Spinner />;
  const secLabel = (id: string) => {
    const s = sections.data!.find((x) => x._id === id);
    return s ? `${s.grade}-${s.name}` : '';
  };

  async function save() {
    setErr(null);
    const body: any = {
      name: editing.name,
      phone: editing.phone,
      roles: editing.roles,
      floorIds: editing.roles.includes('floor_incharge') ? editing.floorIds : [],
      sectionIds: editing.roles.includes('period_teacher') ? editing.sectionIds : [],
      classSectionId: editing.roles.includes('class_teacher') ? editing.classSectionId || null : null,
      active: editing.active,
    };
    if (editing.password) body.password = editing.password;
    try {
      if (editing.id) await api.put(`/staff/${editing.id}`, body);
      else await api.post('/staff', body);
      setEditing(null);
      staff.reload();
      sections.reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <div className="card overflow-x-auto">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-semibold">Staff ({staff.data.length})</h3>
        <button className="btn-primary" onClick={() => setEditing({ ...emptyStaff })}>
          Add staff
        </button>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Phone</th>
            <th>Roles</th>
            <th>Assigned</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {staff.data.map((u) => (
            <tr key={u.id} className={u.active ? '' : 'opacity-50'}>
              <td className="font-medium">{u.name}</td>
              <td>{u.phone}</td>
              <td>{u.roles.map((r: Role) => ROLE_LABELS[r]).join(', ')}</td>
              <td className="text-xs text-slate-600">
                {u.classSectionIds.length > 0 && <div>Class teacher: {u.classSectionIds.map(secLabel).join(', ')}</div>}
                {u.sectionIds.length > 0 && <div>First period: {u.sectionIds.map(secLabel).join(', ')}</div>}
                {u.floorIds.length > 0 && <div>Floors: {u.floorIds.map((f: string) => floors.data!.find((x) => x._id === f)?.name).join(', ')}</div>}
              </td>
              <td>
                <button className="text-sm text-brand-600" onClick={() => setEditing({ ...u, classSectionId: u.classSectionIds[0] ?? '', password: '' })}>
                  Edit
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editing && (
        <Modal title={editing.id ? 'Edit staff' : 'Add staff'} onClose={() => setEditing(null)}>
          <ErrorBox error={err} />
          <div className="space-y-3">
            <div>
              <label className="label">Name</label>
              <input className="input" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </div>
            <div>
              <label className="label">Mobile number (used to log in)</label>
              <input className="input" inputMode="tel" value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} />
            </div>
            <div>
              <label className="label">Roles</label>
              <div className="flex flex-wrap gap-3">
                {ROLES.map((r) => (
                  <label key={r} className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" checked={editing.roles.includes(r)} onChange={() => setEditing({ ...editing, roles: toggle(editing.roles, r) })} />
                    {ROLE_LABELS[r]}
                  </label>
                ))}
              </div>
            </div>
            {editing.roles.includes('class_teacher') && (
              <div>
                <label className="label">Class teacher of</label>
                <select className="input" value={editing.classSectionId} onChange={(e) => setEditing({ ...editing, classSectionId: e.target.value })}>
                  <option value="">—</option>
                  {sections.data!.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.grade}-{s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {editing.roles.includes('period_teacher') && (
              <div>
                <label className="label">Takes the first period in</label>
                <div className="flex flex-wrap gap-2">
                  {sections.data!.map((s) => (
                    <label key={s._id} className="flex items-center gap-1 text-sm">
                      <input type="checkbox" checked={editing.sectionIds.includes(s._id)} onChange={() => setEditing({ ...editing, sectionIds: toggle(editing.sectionIds, s._id) })} />
                      {s.grade}-{s.name}
                    </label>
                  ))}
                </div>
              </div>
            )}
            {editing.roles.includes('floor_incharge') && (
              <div>
                <label className="label">In charge of floors</label>
                <div className="flex flex-wrap gap-3">
                  {floors.data!.map((f) => (
                    <label key={f._id} className="flex items-center gap-1 text-sm">
                      <input type="checkbox" checked={editing.floorIds.includes(f._id)} onChange={() => setEditing({ ...editing, floorIds: toggle(editing.floorIds, f._id) })} />
                      {f.name}
                    </label>
                  ))}
                </div>
              </div>
            )}
            <div>
              <label className="label">Password (optional; staff can also log in with a WhatsApp code)</label>
              <input className="input" type="password" value={editing.password} onChange={(e) => setEditing({ ...editing, password: e.target.value })} placeholder={editing.id ? 'Leave blank to keep' : ''} />
            </div>
            {editing.id && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={editing.active} onChange={(e) => setEditing({ ...editing, active: e.target.checked })} />
                Active
              </label>
            )}
            <button className="btn-primary w-full" onClick={save}>
              Save
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
