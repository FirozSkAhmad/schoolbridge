import { useEffect, useState } from 'react';
import { PERMISSIONS, PERMISSION_KEYS, REACHES, REACH_LABELS, REACH_RANK, type Permission, type Reach, type RoleGrant } from '@schoolbridge/shared';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useApi } from '../lib/hooks';
import { ErrorBox, Notice, PageHeader, Spinner } from '../components/ui';

interface RoleRow {
  _id: string;
  name: string;
  description: string;
  key?: string;
  grants: RoleGrant[];
  staffCount: number;
  locked: boolean;
}

const GROUPS = [...new Set(PERMISSION_KEYS.map((p) => PERMISSIONS[p].group))];
const SHORT_REACH: Record<Reach, string> = { own: 'Own class', teaching: 'Classes they teach', floor: 'Their floor', school: 'Whole school' };

export function RolesPage() {
  const roles = useApi<RoleRow[]>('/roles');
  const [selected, setSelected] = useState<string | 'new' | null>(null);

  useEffect(() => {
    if (!selected && roles.data?.length) setSelected(roles.data.find((r) => r.key === 'teacher')?._id ?? roles.data[0]._id);
  }, [roles.data, selected]);

  if (!roles.data) return roles.error ? <ErrorBox error={roles.error} /> : <Spinner />;
  const role = selected === 'new' ? null : roles.data?.find((r) => r._id === selected);

  return (
    <div>
      <PageHeader
        title="Roles and powers"
        subtitle="A role is a set of powers. Each power reaches the person's own class, the classes they teach, their floor, or the whole school."
        actions={
          <button className="btn-primary" onClick={() => setSelected('new')}>
            New role
          </button>
        }
      />
      <ErrorBox error={roles.error} />
      <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
        <div className="space-y-2">
          {(roles.data ?? []).map((r) => (
            <button
              key={r._id}
              onClick={() => setSelected(r._id)}
              className={`w-full rounded-xl border p-3 text-left transition ${selected === r._id ? 'border-brand-500 bg-brand-50' : 'border-slate-200 bg-white hover:border-slate-300'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{r.name}</span>
                <span className="text-xs text-slate-500">{r.staffCount} staff</span>
              </div>
              <div className="mt-0.5 text-xs text-slate-500">{r.locked ? 'Every power' : `${r.grants.length} powers`}{r.key ? ' · built in' : ''}</div>
            </button>
          ))}
          {selected === 'new' && <div className="rounded-xl border border-dashed border-brand-500 bg-brand-50 p-3 text-sm font-medium text-brand-700">New role</div>}
        </div>
        {(role || selected === 'new') && (
          <RoleEditor
            key={selected}
            role={role ?? null}
            onSaved={(id) => {
              roles.reload();
              if (id) setSelected(id);
            }}
            onDeleted={() => {
              setSelected(null);
              roles.reload();
            }}
          />
        )}
      </div>
    </div>
  );
}

function RoleEditor({ role, onSaved, onDeleted }: { role: RoleRow | null; onSaved: (id?: string) => void; onDeleted: () => void }) {
  const { me, reload: reloadMe } = useAuth();
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [grants, setGrants] = useState<Partial<Record<Permission, Reach>>>(Object.fromEntries((role?.grants ?? []).map((g) => [g.permission, g.reach])));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const locked = Boolean(role?.locked);

  /** Nobody can hand out a power wider than their own. */
  const allowed = (p: Permission, reach: Reach) => {
    const mine = me!.access[p];
    return Boolean(mine && REACH_RANK[mine.reach] >= REACH_RANK[reach]);
  };

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const body = { name, description, grants: Object.entries(grants).map(([permission, reach]) => ({ permission, reach })) };
      const r = role ? await api.put(`/roles/${role._id}`, body) : await api.post('/roles', body);
      setSaved(true);
      reloadMe();
      onSaved(role ? undefined : r._id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!role || !confirm(`Delete the ${role.name} role?`)) return;
    try {
      await api.del(`/roles/${role._id}`);
      onDeleted();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="card p-0">
      <div className="space-y-3 border-b border-slate-100 p-4">
        <ErrorBox error={error} />
        {saved && <Notice tone="success">Saved. Staff with this role get the new powers the next time a page loads.</Notice>}
        {locked ? (
          <div>
            <h2 className="text-lg font-semibold">{role!.name}</h2>
            <p className="text-sm text-slate-500">The principal always has every power over the whole school, so nobody can be locked out.</p>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Role name</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Office staff" />
            </div>
            <div>
              <label className="label">What this role is for</label>
              <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Front office: students and reports" />
            </div>
          </div>
        )}
      </div>
      <div className="divide-y divide-slate-100">
        {GROUPS.map((group) => (
          <div key={group} className="p-4">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">{group}</h3>
            <div className="space-y-3">
              {PERMISSION_KEYS.filter((p) => PERMISSIONS[p].group === group).map((p) => {
                const def = PERMISSIONS[p];
                const value = locked ? 'school' : grants[p];
                const options: (Reach | null)[] = def.scoped ? [null, ...REACHES] : [null, 'school'];
                return (
                  <div key={p} className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-[12rem] flex-1">
                      <div className="text-sm font-medium">{def.label}</div>
                      {def.hint && <div className="text-xs text-slate-500">{def.hint}</div>}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {options.map((o) => {
                        const active = (value ?? null) === o;
                        const disabled = locked || (o !== null && !allowed(p, o));
                        return (
                          <button
                            key={o ?? 'off'}
                            type="button"
                            disabled={disabled}
                            title={disabled && !locked ? 'Wider than your own power' : undefined}
                            onClick={() => setGrants({ ...grants, [p]: o ?? undefined })}
                            className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                              active
                                ? o
                                  ? 'border-brand-600 bg-brand-600 text-white'
                                  : 'border-slate-400 bg-slate-100 text-slate-700'
                                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                            } disabled:cursor-not-allowed disabled:opacity-40`}
                          >
                            {o === null ? 'Off' : def.scoped ? SHORT_REACH[o] : 'On'}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {!locked && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 p-4">
          {role && !role.key ? (
            <button className="text-sm text-red-600 hover:underline" onClick={remove}>
              Delete role
            </button>
          ) : (
            <span className="text-xs text-slate-500">{role ? 'Built-in roles cannot be deleted.' : `"${REACH_LABELS.own}" means the class they are class teacher of.`}</span>
          )}
          <button className="btn-primary" onClick={save} disabled={busy || name.trim().length < 2}>
            {role ? 'Save role' : 'Create role'}
          </button>
        </div>
      )}
    </div>
  );
}
