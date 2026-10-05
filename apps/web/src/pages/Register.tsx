import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ErrorBox } from '../components/ui';
import { AuthShell } from './Login';

/** A principal registers their school and becomes its first user. */
export function RegisterPage() {
  const { login } = useAuth();
  const [f, setF] = useState({ schoolName: '', city: '', principalName: '', phone: '', password: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (f.password !== f.confirm) {
      setError('The two passwords are not the same');
      return;
    }
    setBusy(true);
    try {
      const { confirm: _, ...body } = f;
      await login(await api.post('/auth/register', body));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <AuthShell>
      <form className="card space-y-4 p-6" onSubmit={submit}>
        <div>
          <h1 className="text-xl font-semibold">Register your school</h1>
          <p className="text-sm text-slate-500">You will be the principal. You add your floors, classes and staff next.</p>
        </div>
        <ErrorBox error={error} />
        <div>
          <label className="label">School name</label>
          <input className="input" value={f.schoolName} onChange={set('schoolName')} placeholder="Sunrise Public School" required />
        </div>
        <div>
          <label className="label">Area and city</label>
          <input className="input" value={f.city} onChange={set('city')} placeholder="Banjara Hills, Hyderabad" />
        </div>
        <div>
          <label className="label">Your name</label>
          <input className="input" value={f.principalName} onChange={set('principalName')} placeholder="Mrs. Radha Krishnan" required />
        </div>
        <div>
          <label className="label">Your mobile number</label>
          <input className="input" inputMode="tel" autoComplete="tel" value={f.phone} onChange={set('phone')} placeholder="98765 43210" required />
          <p className="mt-1 text-xs text-slate-500">You log in with this number.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Password</label>
            <input className="input" type="password" autoComplete="new-password" value={f.password} onChange={set('password')} minLength={8} required />
          </div>
          <div>
            <label className="label">Type it again</label>
            <input className="input" type="password" autoComplete="new-password" value={f.confirm} onChange={set('confirm')} minLength={8} required />
          </div>
        </div>
        <button className="btn-primary w-full py-2.5" disabled={busy}>
          {busy ? 'Creating your school…' : 'Create school'}
        </button>
      </form>
      <p className="mt-5 text-center text-sm text-slate-600">
        Already registered?{' '}
        <Link to="/" className="font-medium text-brand-700 hover:underline">
          Log in
        </Link>
      </p>
    </AuthShell>
  );
}
