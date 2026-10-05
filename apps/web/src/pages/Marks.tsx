import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, download } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useApi } from '../lib/hooks';
import { Empty, ErrorBox, Modal, Notice, PageHeader, Spinner, StatusBadge, fmtDateTime } from '../components/ui';

export function MarksPage() {
  const { can, sectionsFor } = useAuth();
  const exams = useApi<any[]>('/exams');
  const uploads = useApi<any[]>('/marks/uploads');
  const [creating, setCreating] = useState(false);
  const uploadSections = sectionsFor('marks.upload');

  return (
    <div>
      <PageHeader
        title="Marks"
        subtitle="Upload from Excel, check, then publish. Parents only see published results."
        actions={
          can('exams.manage') && (
            <button className="btn-secondary" onClick={() => setCreating(true)}>
              New exam
            </button>
          )
        }
      />
      {uploadSections.length > 0 && exams.data && <UploadPanel exams={exams.data} sections={uploadSections} />}
      <h2 className="mb-2 mt-6 font-semibold">Uploads</h2>
      <ErrorBox error={uploads.error} />
      {!uploads.data ? (
        <Spinner />
      ) : !uploads.data.length ? (
        <Empty>No marks uploaded yet.</Empty>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead>
              <tr>
                <th>Exam</th>
                <th>Class</th>
                <th>Uploaded by</th>
                <th>When</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {uploads.data.map((u) => (
                <tr key={u._id}>
                  <td>{u.examId?.name}</td>
                  <td>
                    {u.sectionId?.grade}-{u.sectionId?.name}
                  </td>
                  <td>{u.uploadedBy?.name}</td>
                  <td>{fmtDateTime(u.createdAt)}</td>
                  <td>
                    <StatusBadge status={u.status} />
                    {u.issueCount > 0 && <span className="ml-1 text-xs text-red-600">{u.issueCount} errors</span>}
                  </td>
                  <td>
                    <Link className="text-sm text-brand-600" to={`/marks/${u._id}`}>
                      Open
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {creating && (
        <ExamForm
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            exams.reload();
          }}
        />
      )}
    </div>
  );
}

function UploadPanel({ exams, sections }: { exams: any[]; sections: any[] }) {
  const nav = useNavigate();
  const [examId, setExamId] = useState(exams[0]?._id ?? '');
  const [sectionId, setSectionId] = useState(sections[0]?.id ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function upload(file: File) {
    setErr(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('examId', examId);
      fd.append('sectionId', sectionId);
      fd.append('file', file);
      const r = await api.upload('/marks/uploads', fd);
      nav(`/marks/${r.uploadId}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!exams.length) return <Notice>Ask your principal to create an exam first.</Notice>;
  return (
    <div className="card">
      <h2 className="mb-3 font-semibold">Upload marks</h2>
      <ErrorBox error={err} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label">Exam</label>
          <select className="input" value={examId} onChange={(e) => setExamId(e.target.value)}>
            {exams.map((x) => (
              <option key={x._id} value={x._id}>
                {x.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Class</label>
          <select className="input" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.grade}-{s.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-slate-600">
        <li>
          <button className="text-brand-600 underline" onClick={() => download(`/marks/template?examId=${examId}&sectionId=${sectionId}`, 'marks.xlsx').catch((e) => setErr(e.message))}>
            Download the template
          </button>{' '}
          (your class list is already filled in). Type <b>AB</b> for a student who missed the exam.
        </li>
        <li>
          Upload the filled file:{' '}
          <input type="file" accept=".xlsx,.csv" disabled={busy} className="text-sm" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        </li>
      </ol>
    </div>
  );
}

function ExamForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const [subjects, setSubjects] = useState([
    { code: 'ENG', name: 'English', maxMarks: 100, passMarks: 35 },
    { code: 'MATH', name: 'Mathematics', maxMarks: 100, passMarks: 35 },
  ]);
  const [err, setErr] = useState<string | null>(null);
  const setSub = (i: number, patch: any) => setSubjects(subjects.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  async function save() {
    setErr(null);
    try {
      await api.post('/exams', { name, date: date || undefined, subjects: subjects.map((s) => ({ ...s, maxMarks: Number(s.maxMarks), passMarks: Number(s.passMarks) })) });
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  return (
    <Modal title="New exam" onClose={onClose}>
      <ErrorBox error={err} />
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label">Name</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Unit Test 2" />
        </div>
        <div>
          <label className="label">Date</label>
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>
      <div className="mt-3 space-y-2">
        <div className="grid grid-cols-[70px_1fr_70px_70px_20px] gap-2 text-xs text-slate-500">
          <span>Code</span>
          <span>Subject</span>
          <span>Max</span>
          <span>Pass</span>
          <span />
        </div>
        {subjects.map((s, i) => (
          <div key={i} className="grid grid-cols-[70px_1fr_70px_70px_20px] gap-2">
            <input className="input" value={s.code} onChange={(e) => setSub(i, { code: e.target.value.toUpperCase() })} />
            <input className="input" value={s.name} onChange={(e) => setSub(i, { name: e.target.value })} />
            <input className="input" type="number" value={s.maxMarks} onChange={(e) => setSub(i, { maxMarks: e.target.value })} />
            <input className="input" type="number" value={s.passMarks} onChange={(e) => setSub(i, { passMarks: e.target.value })} />
            <button className="text-slate-400" onClick={() => setSubjects(subjects.filter((_, j) => j !== i))}>
              ×
            </button>
          </div>
        ))}
        <button className="text-sm text-brand-600" onClick={() => setSubjects([...subjects, { code: '', name: '', maxMarks: 100, passMarks: 35 }])}>
          + Add subject
        </button>
      </div>
      <button className="btn-primary mt-4 w-full" onClick={save} disabled={!name}>
        Create exam
      </button>
    </Modal>
  );
}

export function MarksUploadDetail() {
  const { id } = useParams();
  const { canIn } = useAuth();
  const { data, error, loading, reload } = useApi<any>(`/marks/uploads/${id}`);
  const [err, setErr] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState('');
  if (loading && !data) return <Spinner />;
  if (!data) return <ErrorBox error={error} />;
  const u = data.upload;
  const p = data.preview;
  const sectionId = u.sectionId._id;
  const canVerify = canIn('marks.verify', sectionId);
  const canPublish = canIn('marks.publish', sectionId);
  const canUpload = canIn('marks.upload', sectionId);

  const act = async (path: string, body?: any) => {
    setErr(null);
    try {
      await api.post(`/marks/uploads/${id}/${path}`, body);
      setRejecting(false);
      reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div>
      <Link to="/marks" className="text-sm text-slate-500">
        ← Marks
      </Link>
      <PageHeader
        title={`${p?.exam.name} · Class ${u.sectionId.grade}-${u.sectionId.name}`}
        subtitle={
          <>
            <StatusBadge status={u.status} /> Uploaded by {u.uploadedBy?.name} · {fmtDateTime(u.createdAt)}
            {u.verifiedBy && ` · verified by ${u.verifiedBy.name}`}
          </>
        }
        actions={
          <>
            {canUpload && ['draft', 'rejected'].includes(u.status) && !u.issues.length && (
              <button className="btn-primary" onClick={() => act('submit')}>
                Submit for verification
              </button>
            )}
            {canVerify && u.status === 'submitted' && (
              <button className="btn-secondary" onClick={() => act('verify')}>
                Mark verified
              </button>
            )}
            {(canVerify || canPublish) && ['submitted', 'verified'].includes(u.status) && (
              <button className="btn-secondary" onClick={() => setRejecting(true)}>
                Send back
              </button>
            )}
            {canPublish && ['submitted', 'verified'].includes(u.status) && (
              <button className="btn-primary" onClick={() => confirm('Publish these results? Parents will get a WhatsApp message.') && act('publish')}>
                Publish to parents
              </button>
            )}
            {canPublish && u.status === 'published' && (
              <button className="btn-danger" onClick={() => confirm('Hide these results from parents?') && act('unpublish', { comment: 'Unpublished from dashboard' })}>
                Unpublish
              </button>
            )}
          </>
        }
      />
      <ErrorBox error={err} />
      {u.comment && <Notice tone="warn">Note: {u.comment}</Notice>}
      {u.issues.length > 0 && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <div className="mb-1 font-semibold">Fix these in the file and upload again ({u.issues.length}):</div>
          <div className="max-h-60 overflow-y-auto">
            {u.issues.map((i: any, k: number) => (
              <div key={k}>
                {i.row > 1 ? `Row ${i.row}` : 'File'} · {i.field}: {i.message}
              </div>
            ))}
          </div>
        </div>
      )}
      {u.status === 'draft' && !u.issues.length && <Notice tone="success">No errors. Check the preview, then submit for verification.</Notice>}
      {p && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
            {p.subjects.map((s: any) => (
              <div key={s.code} className="card">
                <div className="text-xs font-medium text-slate-500">
                  {s.name} (/{s.maxMarks})
                </div>
                <div className="text-lg font-semibold">avg {s.average ?? '–'}</div>
                <div className="text-xs text-slate-500">
                  high {s.highest ?? '–'} · low {s.lowest ?? '–'}
                  {s.belowPass > 0 && <span className="text-red-600"> · {s.belowPass} below pass</span>}
                </div>
              </div>
            ))}
          </div>
          <div className="card overflow-x-auto p-0">
            <table className="table">
              <thead>
                <tr>
                  <th>Roll</th>
                  <th>Name</th>
                  {p.subjects.map((s: any) => (
                    <th key={s.code}>{s.name}</th>
                  ))}
                  <th>Total</th>
                  <th>%</th>
                  <th>Grade</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {p.rows.map((r: any) => (
                  <tr key={r.rollNo}>
                    <td>{r.rollNo}</td>
                    <td>{r.name}</td>
                    {p.subjects.map((s: any) => {
                      const sc = r.scores.find((x: any) => x.subjectCode === s.code);
                      const below = sc && !sc.absent && sc.marks < s.passMarks;
                      return (
                        <td key={s.code} className={below ? 'text-red-600' : ''}>
                          {sc?.absent ? 'AB' : (sc?.marks ?? '')}
                        </td>
                      );
                    })}
                    <td>
                      {r.total}/{r.maxTotal}
                    </td>
                    <td>{r.percentage}</td>
                    <td>{r.grade}</td>
                    <td>
                      {u.status === 'published' ? (
                        <button className="text-xs text-brand-600" onClick={() => download(`/students/${r.studentId}/report-card?examId=${p.exam._id}`, 'report-card.pdf').catch((e) => setErr(e.message))}>
                          Report card
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {rejecting && (
        <Modal title="Send back to the teacher" onClose={() => setRejecting(false)}>
          <label className="label">What needs fixing?</label>
          <textarea className="input min-h-24" value={comment} onChange={(e) => setComment(e.target.value)} />
          <button className="btn-danger mt-3 w-full" disabled={!comment} onClick={() => act('reject', { comment })}>
            Send back
          </button>
        </Modal>
      )}
    </div>
  );
}
