import { useState } from 'react';
import { api, download } from '../lib/api';
import { useApi } from '../lib/hooks';
import { Empty, ErrorBox, Modal, Notice, PageHeader, Spinner } from '../components/ui';

export function StudentsPage() {
  const sections = useApi<any[]>('/sections');
  const [sectionId, setSectionId] = useState('');
  const [search, setSearch] = useState('');
  const qs = new URLSearchParams({ ...(sectionId ? { sectionId } : {}), ...(search ? { search } : {}) }).toString();
  const students = useApi<any[]>(`/students?${qs}`, [qs]);
  const [editing, setEditing] = useState<any | null>(null);
  const [importing, setImporting] = useState(false);
  const label = (id: string) => {
    const s = sections.data?.find((x) => x._id === id);
    return s ? `${s.grade}-${s.name}` : '';
  };

  return (
    <div>
      <PageHeader
        title="Students and parents"
        subtitle={students.data ? `${students.data.length} students` : undefined}
        actions={
          <>
            <button className="btn-secondary" onClick={() => setImporting(true)}>
              Import from Excel
            </button>
            <button
              className="btn-primary"
              onClick={() => setEditing({ admissionNo: '', rollNo: '', name: '', gender: '', sectionId: sectionId || sections.data?.[0]?._id, guardians: [{ name: '', relation: 'Mother', phone: '' }] })}
            >
              Add student
            </button>
          </>
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <select className="input w-auto" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
          <option value="">All classes</option>
          {sections.data?.map((s) => (
            <option key={s._id} value={s._id}>
              {s.grade}-{s.name} ({s.strength})
            </option>
          ))}
        </select>
        <input className="input max-w-xs" placeholder="Search name or admission no" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <ErrorBox error={students.error} />
      {!students.data ? (
        <Spinner />
      ) : !students.data.length ? (
        <Empty>No students yet. Import them from Excel to get started.</Empty>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead>
              <tr>
                <th>Class</th>
                <th>Roll</th>
                <th>Name</th>
                <th>Adm no</th>
                <th>Parents</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {students.data.map((s) => (
                <tr key={s._id}>
                  <td>{label(s.sectionId)}</td>
                  <td>{s.rollNo}</td>
                  <td className="font-medium">{s.name}</td>
                  <td>{s.admissionNo}</td>
                  <td className="text-xs">
                    {s.guardians.map((g: any) => (
                      <div key={g._id} className="flex items-center gap-2">
                        <span>
                          {g.name} ({g.relation}) {g.phone}
                        </span>
                        {g.optedIn ? (
                          <span className="badge bg-emerald-100 text-emerald-800">WhatsApp ✓</span>
                        ) : (
                          <button
                            className="badge bg-amber-100 text-amber-800 hover:bg-amber-200"
                            title="Record that this parent gave WhatsApp consent"
                            onClick={async () => {
                              await api.post(`/students/guardians/${g._id}/opt-in`, { source: 'form' });
                              students.reload();
                            }}
                          >
                            No consent · record
                          </button>
                        )}
                      </div>
                    ))}
                  </td>
                  <td>
                    <button className="text-sm text-brand-600" onClick={() => setEditing({ ...s, guardians: s.guardians.map((g: any) => ({ name: g.name, relation: g.relation, phone: g.phone })) })}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && sections.data && (
        <StudentForm
          student={editing}
          sections={sections.data}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            students.reload();
            sections.reload();
          }}
        />
      )}
      {importing && (
        <ImportModal
          onClose={() => setImporting(false)}
          onDone={() => {
            students.reload();
            sections.reload();
          }}
        />
      )}
    </div>
  );
}

function StudentForm({ student, sections, onClose, onSaved }: { student: any; sections: any[]; onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState(student);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setErr(null);
    const body = {
      admissionNo: s.admissionNo,
      rollNo: Number(s.rollNo),
      name: s.name,
      gender: s.gender ?? '',
      sectionId: s.sectionId,
      guardians: s.guardians.filter((g: any) => g.phone),
    };
    try {
      if (s._id) await api.put(`/students/${s._id}`, body);
      else await api.post('/students', body);
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  const setG = (i: number, patch: any) => setS({ ...s, guardians: s.guardians.map((g: any, j: number) => (j === i ? { ...g, ...patch } : g)) });
  return (
    <Modal title={s._id ? 'Edit student' : 'Add student'} onClose={onClose}>
      <ErrorBox error={err} />
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <label className="label">Name</label>
          <input className="input" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} />
        </div>
        <div>
          <label className="label">Class</label>
          <select className="input" value={s.sectionId} onChange={(e) => setS({ ...s, sectionId: e.target.value })}>
            {sections.map((x) => (
              <option key={x._id} value={x._id}>
                {x.grade}-{x.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Roll no</label>
          <input className="input" type="number" value={s.rollNo} onChange={(e) => setS({ ...s, rollNo: e.target.value })} />
        </div>
        <div>
          <label className="label">Admission no</label>
          <input className="input" value={s.admissionNo} onChange={(e) => setS({ ...s, admissionNo: e.target.value })} />
        </div>
        <div>
          <label className="label">Gender</label>
          <select className="input" value={s.gender ?? ''} onChange={(e) => setS({ ...s, gender: e.target.value })}>
            <option value="">—</option>
            <option value="F">Girl</option>
            <option value="M">Boy</option>
            <option value="O">Other</option>
          </select>
        </div>
      </div>
      <h3 className="mt-4 mb-2 text-sm font-semibold">Parents (first one gets the alerts)</h3>
      {s.guardians.map((g: any, i: number) => (
        <div key={i} className="mb-2 grid grid-cols-3 gap-2">
          <input className="input" placeholder="Name" value={g.name} onChange={(e) => setG(i, { name: e.target.value })} />
          <input className="input" placeholder="Relation" value={g.relation} onChange={(e) => setG(i, { relation: e.target.value })} />
          <input className="input" placeholder="WhatsApp number" inputMode="tel" value={g.phone} onChange={(e) => setG(i, { phone: e.target.value })} />
        </div>
      ))}
      {s.guardians.length < 2 && (
        <button className="text-sm text-brand-600" onClick={() => setS({ ...s, guardians: [...s.guardians, { name: '', relation: 'Father', phone: '' }] })}>
          + Add second parent
        </button>
      )}
      <button className="btn-primary mt-4 w-full" onClick={save}>
        Save
      </button>
    </Modal>
  );
}

function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [result, setResult] = useState<any | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [committed, setCommitted] = useState<any | null>(null);

  async function upload(file: File) {
    setErr(null);
    setResult(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      setResult(await api.upload('/students/import', fd));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function commit() {
    setBusy(true);
    try {
      setCommitted(await api.post(`/students/import/${result.importId}/commit`));
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Import students from Excel" onClose={onClose}>
      <ErrorBox error={err} />
      {committed ? (
        <>
          <Notice tone="success">
            Imported: {committed.summary.create} new, {committed.summary.update} updated, {committed.summary.parents} parent numbers.
          </Notice>
          <button className="btn-primary w-full" onClick={onClose}>
            Done
          </button>
        </>
      ) : (
        <div className="space-y-4">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
            <li>
              <button className="text-brand-600 underline" onClick={() => download('/students/import/template', 'students-template.xlsx')}>
                Download the template
              </button>{' '}
              and fill one row per student. Existing admission numbers are updated.
            </li>
            <li>Upload it below. Nothing is saved until you confirm.</li>
          </ol>
          <input type="file" accept=".xlsx,.csv" className="block w-full text-sm" disabled={busy} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          {busy && <p className="text-sm text-slate-500">Checking the file…</p>}
          {result && (
            <>
              <div className="text-sm">
                {result.summary.totalRows} rows: <b>{result.summary.create}</b> new, <b>{result.summary.update}</b> updates, {result.summary.parents} parent numbers.
              </div>
              {result.issues.length > 0 ? (
                <div className="max-h-64 overflow-y-auto rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                  <div className="mb-1 font-semibold">Fix these and upload again ({result.issues.length}):</div>
                  {result.issues.map((i: any, k: number) => (
                    <div key={k}>
                      {i.row > 1 ? `Row ${i.row}` : 'File'} · {i.field}: {i.message}
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <div className="max-h-48 overflow-y-auto text-xs">
                    <table className="table">
                      <tbody>
                        {result.preview.map((r: any) => (
                          <tr key={r.row}>
                            <td>{r.sectionLabel}</td>
                            <td>{r.rollNo}</td>
                            <td>{r.name}</td>
                            <td>{r.guardians.map((g: any) => g.phone).join(', ')}</td>
                            <td>{r.action === 'create' ? 'New' : 'Update'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <button className="btn-primary w-full" onClick={commit} disabled={busy}>
                    Import {result.summary.valid} students
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
