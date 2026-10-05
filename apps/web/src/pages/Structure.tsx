import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useApi } from '../lib/hooks';
import { Empty, ErrorBox, Modal, PageHeader, Spinner } from '../components/ui';
import { initials } from '../components/Layout';

interface Staff {
  id: string;
  name: string;
  active: boolean;
  role: { name: string } | null;
}
interface Floor {
  _id: string;
  name: string;
  inchargeIds: string[];
  incharges: { id: string; name: string }[];
}
interface Section {
  _id: string;
  grade: string;
  name: string;
  label: string;
  floorId: string | null;
  strength: number;
  classTeacherId: string | null;
  classTeacher: { id: string; name: string } | null;
  teachers: { userId: string; name: string; subject: string }[];
  canAssign: boolean;
}

/** "1-5" → 1,2,3,4,5; "LKG, UKG, 1" → LKG, UKG, 1. */
export function parseList(text: string) {
  const out: string[] = [];
  for (const part of text.split(/[,\s]+/).filter(Boolean)) {
    const m = /^(\d+)-(\d+)$/.exec(part);
    if (m && Number(m[2]) >= Number(m[1]) && Number(m[2]) - Number(m[1]) < 20) {
      for (let n = Number(m[1]); n <= Number(m[2]); n++) out.push(String(n));
    } else out.push(part.toUpperCase());
  }
  return [...new Set(out)];
}

function Person({ name, muted }: { name: string; muted?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full py-0.5 pl-0.5 pr-2.5 text-xs font-medium ${muted ? 'bg-slate-100 text-slate-600' : 'bg-brand-50 text-brand-700'}`}>
      <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${muted ? 'bg-slate-200' : 'bg-brand-100'}`}>{initials(name)}</span>
      {name}
    </span>
  );
}

export function StructurePage() {
  const { can, reload: reloadMe } = useAuth();
  const manage = can('school.manage');
  const floors = useApi<Floor[]>('/floors');
  const sections = useApi<Section[]>('/sections');
  const staff = useApi<Staff[]>('/staff');
  const [modal, setModal] = useState<null | { kind: 'floor'; floor?: Floor } | { kind: 'classes'; floorId?: string } | { kind: 'class'; section: Section }>(null);

  const reload = () => {
    floors.reload();
    sections.reload();
    staff.reload();
    reloadMe();
  };

  const error = floors.error || sections.error || staff.error;
  // Only the first load shows a spinner; reloads after a save keep the page (and any open dialog) in place.
  if (!floors.data || !sections.data || !staff.data) return error ? <ErrorBox error={error} /> : <Spinner />;
  const allSections = sections.data ?? [];
  const activeStaff = (staff.data ?? []).filter((s) => s.active);
  // People who only assign teachers see the floors that hold their classes.
  const visibleFloors = (floors.data ?? []).filter((f) => manage || allSections.some((s) => s.floorId === f._id));
  const noFloor = allSections.filter((s) => !s.floorId || !(floors.data ?? []).some((f) => f._id === s.floorId));

  return (
    <div>
      <PageHeader
        title="Floors and classes"
        subtitle="Who is in charge of each floor, and who teaches each class. Staff only see the classes they are given here."
        actions={
          manage && (
            <>
              <button className="btn-secondary" onClick={() => setModal({ kind: 'floor' })}>
                Add floor
              </button>
              <button className="btn-primary" onClick={() => setModal({ kind: 'classes' })} disabled={!floors.data?.length}>
                Add classes
              </button>
            </>
          )
        }
      />
      <ErrorBox error={error} />
      {!visibleFloors.length && !noFloor.length ? (
        <Empty>
          {manage ? (
            <>
              Start by adding your floors, for example <b>Ground floor</b> and <b>First floor</b>. Then add the classes on each.
              <div className="mt-3">
                <button className="btn-primary" onClick={() => setModal({ kind: 'floor' })}>
                  Add your first floor
                </button>
              </div>
            </>
          ) : (
            'No classes are given to you yet.'
          )}
        </Empty>
      ) : (
        <div className="space-y-5">
          {visibleFloors.map((f) => (
            <FloorCard
              key={f._id}
              floor={f}
              sections={allSections.filter((s) => s.floorId === f._id)}
              manage={manage}
              onEdit={() => setModal({ kind: 'floor', floor: f })}
              onAddClasses={() => setModal({ kind: 'classes', floorId: f._id })}
              onOpen={(section) => setModal({ kind: 'class', section })}
            />
          ))}
          {noFloor.length > 0 && (
            <FloorCard
              floor={{ _id: '', name: 'Not on a floor yet', inchargeIds: [], incharges: [] }}
              sections={noFloor}
              manage={false}
              onOpen={(section) => setModal({ kind: 'class', section })}
            />
          )}
        </div>
      )}

      {modal?.kind === 'floor' && <FloorModal floor={modal.floor} staff={activeStaff} onClose={() => setModal(null)} onSaved={reload} />}
      {modal?.kind === 'classes' && <ClassesModal floors={floors.data ?? []} floorId={modal.floorId} onClose={() => setModal(null)} onSaved={reload} />}
      {modal?.kind === 'class' && (
        <ClassModal section={modal.section} floors={floors.data ?? []} staff={activeStaff} manage={manage} onClose={() => setModal(null)} onSaved={reload} />
      )}
    </div>
  );
}

function FloorCard(props: { floor: Floor; sections: Section[]; manage: boolean; onEdit?: () => void; onAddClasses?: () => void; onOpen: (s: Section) => void }) {
  const { floor, sections, manage } = props;
  const students = sections.reduce((t, s) => t + s.strength, 0);
  return (
    <div className="card p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <h2 className="font-semibold">{floor.name}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
            {floor._id && (
              <>
                <span>In-charge:</span>
                {floor.incharges.length ? floor.incharges.map((p) => <Person key={p.id} name={p.name} />) : <span className="font-medium text-amber-700">nobody yet</span>}
                <span className="mx-1">·</span>
              </>
            )}
            <span>
              {sections.length} classes · {students} students
            </span>
          </div>
        </div>
        {manage && floor._id && (
          <div className="flex gap-2">
            <button className="btn-secondary px-3 py-1.5 text-xs" onClick={props.onEdit}>
              Edit floor
            </button>
            <button className="btn-secondary px-3 py-1.5 text-xs" onClick={props.onAddClasses}>
              Add classes
            </button>
          </div>
        )}
      </div>
      {sections.length ? (
        <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
          {sections.map((s) => (
            <button
              key={s._id}
              onClick={() => props.onOpen(s)}
              disabled={!manage && !s.canAssign}
              className="rounded-xl border border-slate-200 p-3 text-left transition hover:border-brand-500 hover:shadow-sm disabled:cursor-default disabled:hover:border-slate-200 disabled:hover:shadow-none"
            >
              <div className="flex items-center justify-between">
                <span className="text-lg font-semibold">{s.label}</span>
                <span className="text-xs text-slate-500">{s.strength} students</span>
              </div>
              <div className="mt-2 text-xs text-slate-500">Class teacher</div>
              <div className="mt-0.5">{s.classTeacher ? <Person name={s.classTeacher.name} /> : <span className="text-xs font-medium text-amber-700">Not picked yet</span>}</div>
              {s.teachers.length > 0 && (
                <div className="mt-2 text-xs text-slate-500">
                  {s.teachers.length} subject teacher{s.teachers.length > 1 ? 's' : ''}: {s.teachers.map((t) => (t.subject ? `${t.name} (${t.subject})` : t.name)).join(', ')}
                </div>
              )}
            </button>
          ))}
        </div>
      ) : (
        <p className="px-4 py-6 text-center text-sm text-slate-500">No classes on this floor yet.</p>
      )}
    </div>
  );
}

function useSave(onSaved: () => void, onClose: () => void) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, close = true) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onSaved();
      if (close) onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, run };
}

function StaffPicker({ staff, value, onChange, placeholder = 'Pick a staff member' }: { staff: Staff[]; value: string; onChange: (id: string) => void; placeholder?: string }) {
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {staff.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
          {s.role ? ` (${s.role.name})` : ''}
        </option>
      ))}
    </select>
  );
}

function FloorModal({ floor, staff, onClose, onSaved }: { floor?: Floor; staff: Staff[]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(floor?.name ?? '');
  const [incharges, setIncharges] = useState<string[]>(floor?.inchargeIds ?? []);
  const { error, busy, run } = useSave(onSaved, onClose);
  const save = () => run(() => (floor ? api.put(`/floors/${floor._id}`, { name, inchargeIds: incharges }) : api.post('/floors', { name, inchargeIds: incharges })));
  return (
    <Modal title={floor ? `Edit ${floor.name}` : 'Add a floor'} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <ErrorBox error={error} />
        <div>
          <label className="label">Floor name</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ground floor" autoFocus required />
        </div>
        <div>
          <label className="label">Floor in-charge</label>
          {incharges.map((id, i) => (
            <div key={i} className="mb-2 flex gap-2">
              <StaffPicker staff={staff} value={id} onChange={(v) => setIncharges(incharges.map((x, j) => (j === i ? v : x)).filter(Boolean))} />
              <button type="button" className="btn-secondary px-3" onClick={() => setIncharges(incharges.filter((_, j) => j !== i))} aria-label="Remove">
                ×
              </button>
            </div>
          ))}
          {incharges.length < 3 && (
            <StaffPicker staff={staff.filter((s) => !incharges.includes(s.id))} value="" onChange={(v) => v && setIncharges([...incharges, v])} placeholder={incharges.length ? 'Add another in-charge' : 'Pick the in-charge'} />
          )}
          <p className="mt-1 text-xs text-slate-500">They look after every class on this floor, as far as their role allows. Add staff first in Staff.</p>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          {floor ? (
            <button
              type="button"
              className="text-sm text-red-600 hover:underline"
              disabled={busy}
              onClick={() => confirm(`Delete ${floor.name}?`) && run(() => api.del(`/floors/${floor._id}`))}
            >
              Delete floor
            </button>
          ) : (
            <span />
          )}
          <button className="btn-primary" disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ClassesModal({ floors, floorId, onClose, onSaved }: { floors: Floor[]; floorId?: string; onClose: () => void; onSaved: () => void }) {
  const [floor, setFloor] = useState(floorId ?? floors[0]?._id ?? '');
  const [grades, setGrades] = useState('');
  const [names, setNames] = useState('A');
  const [result, setResult] = useState<string | null>(null);
  const { error, busy, run } = useSave(onSaved, onClose);
  const g = parseList(grades);
  const n = parseList(names);
  const preview = g.flatMap((x) => n.map((y) => `${x}-${y}`));
  return (
    <Modal title="Add classes" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const r = await api.post('/sections/bulk', { grades: g, names: n, floorId: floor || null });
            setResult(`${r.created} classes added${r.skipped ? `, ${r.skipped} already existed` : ''}.`);
          }, false);
        }}
      >
        <ErrorBox error={error} />
        {result && <div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{result}</div>}
        <div>
          <label className="label">Floor</label>
          <select className="input" value={floor} onChange={(e) => setFloor(e.target.value)}>
            {floors.map((f) => (
              <option key={f._id} value={f._id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Classes</label>
            <input className="input" value={grades} onChange={(e) => setGrades(e.target.value)} placeholder="1-5 or LKG, UKG" autoFocus required />
          </div>
          <div>
            <label className="label">Sections</label>
            <input className="input" value={names} onChange={(e) => setNames(e.target.value)} placeholder="A, B" required />
          </div>
        </div>
        {preview.length > 0 && (
          <div>
            <div className="label">This adds {preview.length} classes</div>
            <div className="flex flex-wrap gap-1">
              {preview.slice(0, 60).map((p) => (
                <span key={p} className="badge bg-slate-100 text-slate-700">
                  {p}
                </span>
              ))}
            </div>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            {result ? 'Done' : 'Cancel'}
          </button>
          <button className="btn-primary" disabled={busy || !preview.length}>
            Add {preview.length || ''} classes
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ClassModal(props: { section: Section; floors: Floor[]; staff: Staff[]; manage: boolean; onClose: () => void; onSaved: () => void }) {
  const { section, staff, manage } = props;
  const [grade, setGrade] = useState(section.grade);
  const [name, setName] = useState(section.name);
  const [floorId, setFloorId] = useState(section.floorId ?? '');
  const [classTeacherId, setClassTeacherId] = useState(section.classTeacherId ?? '');
  const [teachers, setTeachers] = useState(section.teachers.map((t) => ({ userId: t.userId, subject: t.subject })));
  const { error, busy, run } = useSave(props.onSaved, props.onClose);
  const canAssign = manage || section.canAssign;
  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);

  const save = () =>
    run(() =>
      api.put(`/sections/${section._id}`, {
        ...(manage ? { grade, name, floorId: floorId || null } : {}),
        ...(canAssign ? { classTeacherId: classTeacherId || null, teachers: teachers.filter((t) => t.userId) } : {}),
      }),
    );

  return (
    <Modal title={`Class ${section.label}`} onClose={props.onClose}>
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <ErrorBox error={error} />
        {manage && (
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label">Class</label>
              <input className="input" value={grade} onChange={(e) => setGrade(e.target.value)} />
            </div>
            <div>
              <label className="label">Section</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <label className="label">Floor</label>
              <select className="input" value={floorId} onChange={(e) => setFloorId(e.target.value)}>
                <option value="">No floor</option>
                {props.floors.map((f) => (
                  <option key={f._id} value={f._id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
        <div>
          <label className="label">Class teacher</label>
          <StaffPicker staff={staff} value={classTeacherId} onChange={setClassTeacherId} placeholder="No class teacher" />
          <p className="mt-1 text-xs text-slate-500">Takes attendance, uploads marks and sends notices for this class, as their role allows.</p>
          {classTeacherId && staffById.get(classTeacherId)?.role?.name === 'Principal' && (
            <p className="mt-1 text-xs text-amber-700">The principal already sees every class.</p>
          )}
        </div>
        <div>
          <label className="label">Subject teachers</label>
          <div className="space-y-2">
            {teachers.map((t, i) => (
              <div key={i} className="flex gap-2">
                <div className="flex-1">
                  <StaffPicker staff={staff} value={t.userId} onChange={(v) => setTeachers(teachers.map((x, j) => (j === i ? { ...x, userId: v } : x)))} />
                </div>
                <input
                  className="input w-32"
                  placeholder="Subject"
                  value={t.subject}
                  onChange={(e) => setTeachers(teachers.map((x, j) => (j === i ? { ...x, subject: e.target.value } : x)))}
                />
                <button type="button" className="btn-secondary px-3" onClick={() => setTeachers(teachers.filter((_, j) => j !== i))} aria-label="Remove">
                  ×
                </button>
              </div>
            ))}
          </div>
          <button type="button" className="mt-2 text-sm font-medium text-brand-700 hover:underline" onClick={() => setTeachers([...teachers, { userId: '', subject: '' }])}>
            + Add a subject teacher
          </button>
          <p className="mt-1 text-xs text-slate-500">They can take attendance in this class, for example in the first period.</p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {manage ? (
            <button
              type="button"
              className="text-sm text-red-600 hover:underline"
              disabled={busy}
              onClick={() => confirm(`Delete class ${section.label}?`) && run(() => api.del(`/sections/${section._id}`))}
            >
              Delete class
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={props.onClose}>
              Cancel
            </button>
            <button className="btn-primary" disabled={busy}>
              Save
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
