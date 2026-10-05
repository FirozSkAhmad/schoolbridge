import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useApi } from '../lib/hooks';
import { useServer } from '../lib/server';
import { Empty, ErrorBox, Modal, PageHeader, Spinner } from '../components/ui';
import { initials } from '../components/Layout';

interface StaffMember {
  id: string;
  name: string;
  phone: string;
  email?: string;
  active: boolean;
  hasPassword: boolean;
  role: { id: string; name: string; key: string | null } | null;
  inchargeOf: { id: string; name: string }[];
  classTeacherOf: { id: string; label: string }[];
  teaches: { id: string; label: string; subjects: string[] }[];
}
interface RoleRow {
  _id: string;
  name: string;
  key?: string;
  assignable: boolean;
}

const ROLE_COLORS: Record<string, string> = {
  principal: 'bg-violet-100 text-violet-800',
  floor_incharge: 'bg-sky-100 text-sky-800',
  teacher: 'bg-emerald-100 text-emerald-800',
};

/** Easy to read out over the phone: two words and a number. */
function easyPassword() {
  const words = ['mango', 'river', 'lotus', 'tiger', 'pearl', 'cloud', 'maple', 'sunny', 'coral', 'eagle', 'jasmine', 'ocean'];
  const pick = () => words[Math.floor(Math.random() * words.length)];
  return `${pick()}-${pick()}-${Math.floor(10 + Math.random() * 90)}`;
}

export function StaffPage() {
  const { me } = useAuth();
  const staff = useApi<StaffMember[]>('/staff');
  const roles = useApi<RoleRow[]>('/roles');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [editing, setEditing] = useState<StaffMember | 'new' | null>(null);
  const [shared, setShared] = useState<{ name: string; phone: string; password: string } | null>(null);

  if (!staff.data || !roles.data) return staff.error || roles.error ? <ErrorBox error={staff.error || roles.error} /> : <Spinner />;
  const list = (staff.data ?? []).filter(
    (s) => (!roleFilter || s.role?.id === roleFilter) && (!search || `${s.name} ${s.phone}`.toLowerCase().includes(search.toLowerCase())),
  );

  return (
    <div>
      <PageHeader
        title="Staff"
        subtitle="Everyone who logs in. Their role decides what they can do; Floors and classes decides where."
        actions={
          <button className="btn-primary" onClick={() => setEditing('new')}>
            Add staff
          </button>
        }
      />
      <ErrorBox error={staff.error || roles.error} />
      {shared && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <div className="font-semibold">Share these login details with {shared.name}</div>
          <div className="mt-1">
            Open the SchoolBridge link, log in with mobile <b>{shared.phone}</b> and password <b className="font-mono">{shared.password}</b>. They choose their own
            password the first time.
          </div>
          <div className="mt-2 flex gap-2">
            <button
              className="btn-secondary px-3 py-1 text-xs"
              onClick={() =>
                navigator.clipboard?.writeText(
                  `Your SchoolBridge login for ${me!.school.name}: ${window.location.origin} , mobile ${shared.phone}, password ${shared.password}. You will choose your own password when you log in.`,
                )
              }
            >
              Copy message
            </button>
            <button className="px-2 text-xs text-emerald-800 hover:underline" onClick={() => setShared(null)}>
              Close
            </button>
          </div>
        </div>
      )}
      <div className="mb-4 flex flex-wrap gap-2">
        <input className="input max-w-xs" placeholder="Search by name or number" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="flex flex-wrap gap-1">
          <button className={`badge px-3 py-1.5 ${!roleFilter ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600'}`} onClick={() => setRoleFilter('')}>
            All ({staff.data?.length ?? 0})
          </button>
          {(roles.data ?? []).map((r) => {
            const n = (staff.data ?? []).filter((s) => s.role?.id === r._id).length;
            return (
              n > 0 && (
                <button key={r._id} className={`badge px-3 py-1.5 ${roleFilter === r._id ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600'}`} onClick={() => setRoleFilter(r._id)}>
                  {r.name} ({n})
                </button>
              )
            );
          })}
        </div>
      </div>
      {!list.length ? (
        <Empty>{staff.data?.length ? 'Nobody matches.' : 'Add your floor in-charges and teachers.'}</Empty>
      ) : (
        <div className="card overflow-hidden p-0">
          <div className="divide-y divide-slate-100">
            {list.map((s) => (
              <button key={s.id} className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left hover:bg-slate-50" onClick={() => setEditing(s)}>
                <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${s.active ? 'bg-brand-100 text-brand-700' : 'bg-slate-100 text-slate-400'}`}>
                  {initials(s.name)}
                </div>
                <div className="min-w-[10rem] flex-1">
                  <div className={`font-medium ${s.active ? '' : 'text-slate-400 line-through'}`}>
                    {s.name}
                    {s.id === me!.user.id && <span className="ml-2 text-xs font-normal text-slate-400">(you)</span>}
                  </div>
                  <div className="text-xs text-slate-500">{s.phone}</div>
                </div>
                <div className="w-full text-xs text-slate-600 sm:w-auto sm:flex-[2]">
                  {[
                    ...s.inchargeOf.map((f) => `In-charge of ${f.name}`),
                    ...s.classTeacherOf.map((c) => `Class teacher of ${c.label}`),
                    ...(s.teaches.filter((t) => !s.classTeacherOf.some((c) => c.id === t.id)).length
                      ? [
                          `Teaches ${s.teaches
                            .filter((t) => !s.classTeacherOf.some((c) => c.id === t.id))
                            .map((t) => (t.subjects.length ? `${t.label} (${t.subjects.join(', ')})` : t.label))
                            .join(', ')}`,
                        ]
                      : []),
                  ].join(' · ') || (s.role?.key === 'principal' ? 'Whole school' : <span className="text-amber-700">No classes yet</span>)}
                </div>
                <span className={`badge ${ROLE_COLORS[s.role?.key ?? ''] ?? 'bg-amber-100 text-amber-800'}`}>{s.role?.name ?? 'No role'}</span>
                {!s.active && <span className="badge bg-slate-100 text-slate-500">Switched off</span>}
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">
        To make someone class teacher, subject teacher or floor in-charge, use{' '}
        <Link to="/school/structure" className="text-brand-700 underline">
          Floors and classes
        </Link>{' '}
        or pick it here when you add them.
      </p>
      {editing && (
        <StaffModal
          member={editing === 'new' ? null : editing}
          roles={roles.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={(info) => {
            staff.reload();
            if (info) setShared(info);
          }}
        />
      )}
    </div>
  );
}

function StaffModal({ member, roles, onClose, onSaved }: { member: StaffMember | null; roles: RoleRow[]; onClose: () => void; onSaved: (shared?: { name: string; phone: string; password: string }) => void }) {
  const { me } = useAuth();
  const server = useServer();
  const floors = useApi<any[]>('/floors');
  const sections = useApi<any[]>('/sections');
  const isSelf = member?.id === me!.user.id;
  const [f, setF] = useState({
    name: member?.name ?? '',
    phone: member?.phone.replace(/^\+91/, '') ?? '',
    email: member?.email ?? '',
    roleId: member?.role?.id ?? roles.find((r) => r.key === 'teacher')?._id ?? '',
    password: member ? '' : easyPassword(),
    active: member?.active ?? true,
    inchargeOf: member?.inchargeOf.map((x) => x.id) ?? [],
    classTeacherOf: member?.classTeacherOf[0]?.id ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const role = roles.find((r) => r._id === f.roleId);
  const assignable = roles.filter((r) => r.assignable || r._id === member?.role?.id);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const body: any = {
        name: f.name,
        phone: f.phone,
        email: f.email,
        // Only send assignments that changed, so a second class set in Floors and classes is kept.
        ...(String([...f.inchargeOf].sort()) !== String((member?.inchargeOf.map((x) => x.id) ?? []).sort()) ? { inchargeOf: f.inchargeOf } : {}),
        ...(f.classTeacherOf !== (member?.classTeacherOf[0]?.id ?? '') ? { classTeacherOf: f.classTeacherOf || null } : {}),
        ...(isSelf ? {} : { roleId: f.roleId, active: f.active }),
        ...(f.password ? { password: f.password } : {}),
      };
      if (member) await api.put(`/staff/${member.id}`, body);
      else await api.post('/staff', body);
      onSaved(f.password && !isSelf ? { name: f.name, phone: f.phone, password: f.password } : undefined);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={member ? `Edit ${member.name}` : 'Add a staff member'} onClose={onClose}>
      <form className="space-y-4" onSubmit={save}>
        <ErrorBox error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label">Name</label>
            <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ms. Anitha Rao" autoFocus required />
          </div>
          <div>
            <label className="label">Mobile number</label>
            <input className="input" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="98765 43210" required />
          </div>
        </div>
        <div>
          <label className="label">Role</label>
          <select className="input" value={f.roleId} onChange={(e) => setF({ ...f, roleId: e.target.value })} disabled={isSelf} required>
            {assignable.map((r) => (
              <option key={r._id} value={r._id}>
                {r.name}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-slate-500">
            {isSelf ? 'You cannot change your own role.' : 'Change what each role can do in '}
            {!isSelf && (
              <Link to="/school/roles" className="text-brand-700 underline">
                Roles and powers
              </Link>
            )}
          </p>
        </div>
        {role?.key !== 'principal' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Class teacher of</label>
              <select className="input" value={f.classTeacherOf} onChange={(e) => setF({ ...f, classTeacherOf: e.target.value })}>
                <option value="">No class</option>
                {(sections.data ?? []).map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.label}
                    {s.classTeacher && s.classTeacher.id !== member?.id ? ` (now ${s.classTeacher.name})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Floor in-charge of</label>
              <div className="space-y-1 rounded-lg border border-slate-200 p-2">
                {(floors.data ?? []).length === 0 && <div className="text-xs text-slate-400">No floors yet</div>}
                {(floors.data ?? []).map((fl) => (
                  <label key={fl._id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={f.inchargeOf.includes(fl._id)}
                      onChange={(e) => setF({ ...f, inchargeOf: e.target.checked ? [...f.inchargeOf, fl._id] : f.inchargeOf.filter((x) => x !== fl._id) })}
                    />
                    {fl.name}
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}
        <div>
          <label className="label">{member ? 'Set a new password (leave empty to keep it)' : server.otp ? 'First password (optional)' : 'First password'}</label>
          <div className="flex gap-2">
            <input className="input font-mono" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} minLength={8} required={!member && !server.otp} />
            <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => setF({ ...f, password: easyPassword() })}>
              New one
            </button>
          </div>
          <p className="mt-1 text-xs text-slate-500">Share it with them. They choose their own password the first time they log in.</p>
        </div>
        {member && !isSelf && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
            Can log in (untick when someone leaves the school)
          </label>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy}>
            {member ? 'Save' : 'Add staff member'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
