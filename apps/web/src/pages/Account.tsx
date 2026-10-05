import { useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ErrorBox, Notice, PageHeader } from '../components/ui';
import { AuthShell } from './Login';

/** `forced`: no current password to type (first login, or an account that never had one). */
function PasswordForm({ forced, onDone }: { forced: boolean; onDone: () => void }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError('The two passwords are not the same');
      return;
    }
    setBusy(true);
    try {
      await api.put('/me/password', { password, ...(forced ? {} : { currentPassword: current }) });
      setCurrent('');
      setPassword('');
      setConfirm('');
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      <ErrorBox error={error} />
      {!forced && (
        <div>
          <label className="label">Current password</label>
          <input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </div>
      )}
      <div>
        <label className="label">New password</label>
        <input className="input" type="password" autoComplete="new-password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} required />
        <p className="mt-1 text-xs text-slate-500">At least 8 characters.</p>
      </div>
      <div>
        <label className="label">Type it again</label>
        <input className="input" type="password" autoComplete="new-password" minLength={8} value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
      </div>
      <button className="btn-primary w-full" disabled={busy}>
        Save password
      </button>
    </form>
  );
}

/** Shown right after login when the school set this person's password for them. */
export function ChooseOwnPassword() {
  const { me, reload, logout } = useAuth();
  return (
    <AuthShell>
      <div className="card space-y-4 p-6">
        <div>
          <h1 className="text-xl font-semibold">Welcome, {me!.user.name}</h1>
          <p className="text-sm text-slate-500">
            {me!.school.name} set up your account as {me!.role.name}. Choose your own password to continue.
          </p>
        </div>
        <PasswordForm forced onDone={reload} />
        <button className="w-full text-sm text-slate-500 hover:underline" onClick={logout}>
          Log out
        </button>
      </div>
    </AuthShell>
  );
}

export function AccountPage() {
  const { me, reload } = useAuth();
  const [saved, setSaved] = useState(false);
  return (
    <div className="max-w-md">
      <PageHeader title="Your account" subtitle={`${me!.user.name} · ${me!.role.name} · ${me!.user.phone}`} />
      <div className="card">
        <h2 className="mb-3 font-semibold">Change password</h2>
        {saved && <Notice tone="success">Your password is changed.</Notice>}
        <PasswordForm
          forced={!me!.user.hasPassword}
          onDone={() => {
            setSaved(true);
            reload();
          }}
        />
      </div>
    </div>
  );
}
