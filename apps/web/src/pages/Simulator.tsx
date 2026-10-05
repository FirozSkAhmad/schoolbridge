import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { ErrorBox, PageHeader, fmtTime } from '../components/ui';

/**
 * WhatsApp preview (test mode): see what parents of your classes would get, and chat with the bot as one.
 * Uses /api/v1/dev/* which only exists when WHATSAPP_MODE=mock, so nothing reaches a real phone.
 */

interface Bubble {
  id: string;
  from: 'parent' | 'school';
  at: string;
  text: string;
  kind?: string;
  rows?: { id: string; title: string; description?: string }[];
  buttons?: { id: string; title: string }[];
  quickReplies?: string[];
  template?: string;
  documentBase64?: string;
  filename?: string;
}

function dev(path: string, body?: unknown) {
  const url = `/dev${path.startsWith('/jobs') ? '' : '/whatsapp'}${path}`;
  return body === undefined ? api.get(url) : api.post(url, body);
}

/** A number no school knows, to see what a stranger gets from the bot. */
const UNREGISTERED = '+919876500099';

const QUICK_REPLY_LABELS: Record<string, string> = { TALK: 'Talk to school' };
const quickLabel = (p: string) => QUICK_REPLY_LABELS[p] ?? (p.startsWith('ATTENDANCE:') ? 'Check attendance' : p.startsWith('RESULT:') ? 'View report card' : p);

export function SimulatorPage() {
  const [parents, setParents] = useState<{ phone: string; name: string; children: string[] }[]>([]);
  const [phone, setPhone] = useState('');
  const [chat, setChat] = useState<Bubble[]>([]);
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inbox, setInbox] = useState<Set<string>>(new Set());
  const [info, setInfo] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dev('/parents')
      .then((p) => {
        setParents(p);
        setPhone(p[0]?.phone ?? UNREGISTERED);
      })
      .catch((e) => setErr(e.message));
  }, []);

  // Load messages the school already sent this parent (absence alerts, results, notices),
  // then keep checking so an alert shows up the moment the grace window ends.
  useEffect(() => {
    if (!phone) return;
    let first = true;
    const load = () =>
      dev(`/outbox?phone=${encodeURIComponent(phone)}`)
        .then((entries: any[]) => {
          const school = entries.reverse().map((e) => ({ ...e, from: 'school' as const, text: e.preview }));
          if (first) setChat(school);
          else setChat((c) => [...c, ...school.filter((e) => !c.some((b) => b.id === e.id))]);
          first = false;
        })
        .catch(() => undefined);
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [phone]);

  // Which parents have messages from school, so they can be listed first.
  useEffect(() => {
    const load = () =>
      dev('/outbox')
        .then((entries: any[]) => setInbox(new Set(entries.map((e) => e.to))))
        .catch(() => undefined);
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, []);

  /** Skip the grace window, then open the chat of the parent who got the newest absence alert. */
  async function sendAlertsNow() {
    setErr(null);
    setInfo(null);
    try {
      const { promoted } = await dev('/jobs/run-alerts-now', {});
      if (!promoted) {
        setInfo('No alerts are waiting. Mark a student absent first.');
        return;
      }
      setInfo(`Sending ${promoted} alert${promoted === 1 ? '' : 's'}…`);
      await new Promise((r) => setTimeout(r, 2500));
      const entries: any[] = await dev('/outbox');
      setInbox(new Set(entries.map((e) => e.to)));
      const latest = entries.find((e) => e.template === 'absence_alert');
      if (latest) setPhone(latest.to);
      setInfo(`Sent ${promoted} alert${promoted === 1 ? '' : 's'}. Showing the newest one.`);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  // Keep the newest message in view without scrolling the whole page.
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' });
  }, [chat]);

  async function send(msg: { text?: string; replyId?: string; replyTitle?: string }) {
    setErr(null);
    setBusy(true);
    setChat((c) => [...c, { id: `p${Date.now()}`, from: 'parent', at: new Date().toISOString(), text: msg.replyTitle ?? msg.text ?? '' }]);
    try {
      const r = await dev('/inbound', { phone, ...msg });
      setChat((c) => [...c, ...r.replies.map((e: any) => ({ ...e, from: 'school', text: e.preview }))]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const parent = parents.find((p) => p.phone === phone);

  return (
    <div className="mx-auto max-w-md">
      <PageHeader title="WhatsApp preview" subtitle="What parents of your classes would see. Test mode: nothing is sent to real phones." />
      <ErrorBox error={err} />
      <div className="mb-3 rounded-lg border border-slate-200 bg-white p-3 text-sm">
        <p className="text-slate-600">Absence alerts wait out the grace window before they go. To see one now:</p>
        <button className="btn-secondary mt-2 w-full" onClick={sendAlertsNow}>
          Send waiting absence alerts now
        </button>
        {info && <p className="mt-2 text-xs text-slate-500">{info}</p>}
      </div>
      <label className="label">Chat as parent</label>
      <select className="input mb-3" value={phone} onChange={(e) => setPhone(e.target.value)}>
        {[...parents].sort((a, b) => Number(inbox.has(b.phone)) - Number(inbox.has(a.phone))).map((p) => (
          <option key={p.phone} value={p.phone}>
            {inbox.has(p.phone) ? '● ' : ''}
            {p.name} ({p.children.join(', ')}) {p.phone}
          </option>
        ))}
        <option value={UNREGISTERED}>Unregistered number {UNREGISTERED}</option>
      </select>

      <div className="overflow-hidden rounded-2xl border border-slate-300 shadow-lg">
        <div className="flex items-center gap-2 bg-[#075e54] px-4 py-3 text-white">
          <img src="/icon.svg" className="h-8 w-8 rounded-full bg-white" alt="" />
          <div>
            <div className="text-sm font-semibold">School (SchoolBridge)</div>
            <div className="text-xs opacity-80">{parent ? `You are ${parent.name}` : 'Unregistered parent'}</div>
          </div>
        </div>
        <div ref={box} className="h-[28rem] space-y-2 overflow-y-auto bg-[#efe7dd] p-3">
          {chat.length === 0 && (
            <div className="mt-20 text-center text-xs text-slate-500">
              {parents.length ? 'Say “Hi” to start. Absence alerts sent to this parent will also show here.' : 'No parents added yet. Say “Hi” to see what an unknown number gets, or add students and parents to chat as one of them.'}
            </div>
          )}
          {chat.map((b) => (
            <div key={b.id} className={`flex ${b.from === 'parent' ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm shadow-sm ${b.from === 'parent' ? 'bg-[#dcf8c6]' : 'bg-white'}`}>
                {b.template && <div className="mb-1 text-[10px] uppercase tracking-wide text-slate-400">Template: {b.template}</div>}
                {b.kind === 'document' ? (
                  <div>
                    <div className="flex items-center gap-2 rounded bg-slate-100 p-2">
                      <span className="shrink-0 text-2xl">📄</span>
                      {/* File names have no spaces, so let them break anywhere rather than spill out of the bubble. */}
                      {b.documentBase64 ? (
                        <a className="min-w-0 break-all text-brand-700 underline" download={b.filename} href={`data:application/pdf;base64,${b.documentBase64}`}>
                          {b.filename}
                        </a>
                      ) : (
                        <span className="min-w-0 break-all">{b.filename}</span>
                      )}
                    </div>
                    {/* The caption parents see under the file, like "Aarav Sharma · Unit Test 1". */}
                    {b.text?.includes('\n') && <div className="mt-1 whitespace-pre-wrap">{b.text.split('\n').slice(1).join('\n')}</div>}
                  </div>
                ) : (
                  <div className="whitespace-pre-wrap">{(b.rows || b.buttons ? b.text.split('\n').filter((l) => !/^\d+\. |^\[/.test(l)).join('\n') : b.text.replace(/\n\[.*\]$/, ''))}</div>
                )}
                <div className="mt-1 text-right text-[10px] text-slate-400">{fmtTime(b.at)}</div>
                {b.rows && (
                  <div className="mt-2 space-y-1 border-t border-slate-100 pt-2">
                    {b.rows.map((r) => (
                      <button key={r.id} disabled={busy} className="block w-full rounded px-2 py-1 text-left text-[#00a5f4] hover:bg-slate-50" onClick={() => send({ replyId: r.id, replyTitle: r.title })}>
                        {r.title}
                        {r.description && <span className="block text-xs text-slate-400">{r.description}</span>}
                      </button>
                    ))}
                  </div>
                )}
                {b.buttons && (
                  <div className="mt-2 flex gap-1 border-t border-slate-100 pt-2">
                    {b.buttons.map((x) => (
                      <button key={x.id} disabled={busy} className="flex-1 rounded px-2 py-1 text-[#00a5f4] hover:bg-slate-50" onClick={() => send({ replyId: x.id, replyTitle: x.title })}>
                        {x.title}
                      </button>
                    ))}
                  </div>
                )}
                {b.quickReplies && (
                  <div className="mt-2 flex gap-1 border-t border-slate-100 pt-2">
                    {b.quickReplies.map((q) => (
                      <button key={q} disabled={busy} className="flex-1 rounded px-2 py-1 text-[#00a5f4] hover:bg-slate-50" onClick={() => send({ replyId: q, replyTitle: quickLabel(q) })}>
                        {quickLabel(q)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
        <form
          className="flex gap-2 bg-[#f0f0f0] p-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            send({ text });
            setText('');
          }}
        >
          <input className="input rounded-full" placeholder="Type a message (try Hi, 1, notices, STOP)" value={text} onChange={(e) => setText(e.target.value)} />
          <button className="btn-primary rounded-full" disabled={busy || !phone}>
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
