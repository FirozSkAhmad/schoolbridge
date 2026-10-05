import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useApi } from '../lib/hooks';
import { Empty, ErrorBox, Modal, Notice as Banner, PageHeader, Spinner, StatusBadge, fmtDateTime } from '../components/ui';

export function NoticesPage() {
  const { me } = useAuth();
  const notices = useApi<any[]>('/notices');
  const floors = useApi<any[]>('/floors');
  const [composing, setComposing] = useState(false);

  return (
    <div>
      <PageHeader
        title="Notices"
        subtitle="Parents get a WhatsApp message, and can reply NOTICES to the bot any time to read them."
        actions={
          <button className="btn-primary" onClick={() => setComposing(true)}>
            New notice
          </button>
        }
      />
      <ErrorBox error={notices.error} />
      {!notices.data ? (
        <Spinner />
      ) : !notices.data.length ? (
        <Empty>No notices yet.</Empty>
      ) : (
        <div className="space-y-3">
          {notices.data.map((n) => (
            <div key={n._id} className="card">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-semibold">{n.title}</div>
                  <div className="text-xs text-slate-500">
                    {n.audienceLabel} · {n.createdBy?.name} · {fmtDateTime(n.publishedAt ?? n.createdAt)}
                  </div>
                </div>
                <StatusBadge status={n.status} />
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{n.body}</p>
              {n.attachmentUrl && (
                <a className="mt-1 block text-sm text-brand-600 underline" href={n.attachmentUrl} target="_blank" rel="noreferrer">
                  Attachment
                </a>
              )}
              {n.status === 'published' && n.stats?.recipients > 0 && (
                <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-500">
                  <span>{n.stats.recipients} parents</span>
                  <span>{n.stats.sent} sent</span>
                  <span>{n.stats.delivered} delivered</span>
                  <span>{n.stats.read} read</span>
                  {n.stats.failed > 0 && <span className="text-red-600">{n.stats.failed} failed</span>}
                </div>
              )}
              {n.status === 'draft' && (
                <button
                  className="btn-primary mt-3"
                  onClick={async () => {
                    await api.post(`/notices/${n._id}/publish`, { sendWhatsApp: true });
                    notices.reload();
                  }}
                >
                  Publish
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {composing && floors.data && (
        <Compose
          me={me!}
          floors={floors.data}
          onClose={() => setComposing(false)}
          onDone={() => {
            setComposing(false);
            notices.reload();
          }}
        />
      )}
    </div>
  );
}

function Compose({ me, floors, onClose, onDone }: { me: any; floors: any[]; onClose: () => void; onDone: () => void }) {
  // The notices power decides the audience: whole school, the floors it covers, or the classes it reaches.
  const reach = me.access['notices.send'] ?? { all: false, floorIds: [], sectionIds: [] };
  const isAdmin = reach.all;
  const myFloors = isAdmin ? floors : floors.filter((f) => reach.floorIds.includes(f._id));
  const mySections = me.sections.filter((s: any) => isAdmin || reach.sectionIds.includes(s.id));
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [attachmentUrl, setAttachmentUrl] = useState('');
  const [type, setType] = useState<'school' | 'floor' | 'section'>(isAdmin ? 'school' : myFloors.length ? 'floor' : 'section');
  const [ids, setIds] = useState<string[]>(type === 'section' && mySections.length === 1 ? [mySections[0].id] : []);
  const [sendWhatsApp, setSendWhatsApp] = useState(true);
  const [preview, setPreview] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [parents, setParents] = useState<number | null>(null);
  const toggle = (id: string) => setIds((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));

  useEffect(() => {
    setParents(null);
    if (type !== 'school' && !ids.length) return;
    let live = true;
    api
      .post('/notices/audience-count', { audience: { type, ids: type === 'school' ? [] : ids } })
      .then((r) => live && setParents(r.parents))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [type, ids.join(',')]);

  async function send() {
    setBusy(true);
    setErr(null);
    try {
      const n = await api.post('/notices', { title, body, attachmentUrl, audience: { type, ids: type === 'school' ? [] : ids } });
      await api.post(`/notices/${n._id}/publish`, { sendWhatsApp });
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const waText = `Notice from ${me.school.name}: ${title}. ${body}`.replace(/\s+/g, ' ');

  return (
    <Modal title="New notice" onClose={onClose}>
      <ErrorBox error={err} />
      {!preview ? (
        <div className="space-y-3">
          <div>
            <label className="label">Title</label>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Holiday on Friday" />
          </div>
          <div>
            <label className="label">Message</label>
            <textarea className="input min-h-28" value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
          <div>
            <label className="label">Link to a PDF or image (optional)</label>
            <input className="input" value={attachmentUrl} onChange={(e) => setAttachmentUrl(e.target.value)} placeholder="https://…" />
          </div>
          <div>
            <label className="label">Send to</label>
            <div className="flex gap-3 text-sm">
              {isAdmin && (
                <label className="flex items-center gap-1">
                  <input type="radio" checked={type === 'school'} onChange={() => setType('school')} /> Whole school
                </label>
              )}
              {myFloors.length > 0 && (
                <label className="flex items-center gap-1">
                  <input type="radio" checked={type === 'floor'} onChange={() => (setType('floor'), setIds([]))} /> Floors
                </label>
              )}
              <label className="flex items-center gap-1">
                <input type="radio" checked={type === 'section'} onChange={() => (setType('section'), setIds([]))} /> Classes
              </label>
            </div>
            {type !== 'school' && (
              <div className="mt-2 flex flex-wrap gap-2">
                {(type === 'floor' ? myFloors.map((f) => ({ id: f._id, label: f.name })) : mySections.map((s: any) => ({ id: s.id, label: `${s.grade}-${s.name}` }))).map((o: any) => (
                  <button key={o.id} className={`badge border py-1 ${ids.includes(o.id) ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600'}`} onClick={() => toggle(o.id)}>
                    {o.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={sendWhatsApp} onChange={(e) => setSendWhatsApp(e.target.checked)} />
            Also send as a WhatsApp message (costs about ₹0.12 per parent)
          </label>
          {sendWhatsApp && parents !== null && (
            <p className="text-sm text-slate-500">
              Reaches <b>{parents}</b> parent{parents === 1 ? '' : 's'} on WhatsApp, about ₹{Math.ceil(parents * 0.12)}.
            </p>
          )}
          <button className="btn-primary w-full" disabled={!title || !body || (type !== 'school' && !ids.length)} onClick={() => setPreview(true)}>
            Preview
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-slate-500">Parents will see:</p>
          <div className="rounded-xl bg-[#e7ffdb] p-3 text-sm shadow-inner">{sendWhatsApp ? `${waText} Reply NOTICES to see all recent notices.` : '(No WhatsApp message; visible in the bot under Notices)'}</div>
          {waText.length > 600 && <Banner tone="warn">Long notices are shortened in the WhatsApp message. The full text is in the bot.</Banner>}
          <div className="flex gap-2">
            <button className="btn-secondary flex-1" onClick={() => setPreview(false)}>
              Edit
            </button>
            <button className="btn-primary flex-1" onClick={send} disabled={busy}>
              {busy ? 'Sending…' : sendWhatsApp && parents !== null ? `Send to ${parents} parent${parents === 1 ? '' : 's'}` : 'Publish'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
