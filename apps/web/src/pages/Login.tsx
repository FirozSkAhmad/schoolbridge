import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ErrorBox, Notice } from '../components/ui';

const DEMO_ACCOUNTS = [
  { phone: '9000000001', label: 'Principal', hint: 'Dashboard, notices, reports, setup' },
  { phone: '9000000003', label: 'Floor in-charge', hint: 'First floor, Classes 4 and 5' },
  { phone: '9000000015', label: 'Class teacher, 5-B', hint: 'Marks, notices to the class' },
  { phone: '9000000020', label: 'First-period teacher, 5-B', hint: 'Swipe attendance' },
];

export function LoginPage({ mock, demo = false }: { mock: boolean; demo?: boolean }) {
  const { login } = useAuth();
  const [phone, setPhone] = useState('');
  const [mode, setMode] = useState<'otp' | 'password'>('otp');
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const requestOtp = () =>
    run(async () => {
      const r = await api.post('/auth/otp/request', { phone });
      setDevCode(r.devCode ?? null);
      setStep('code');
    });
  const verifyOtp = () => run(async () => login(await api.post('/auth/otp/verify', { phone, code })));
  const passwordLogin = () => run(async () => login(await api.post('/auth/password', { phone, password })));
  const demoLogin = (demoPhone: string) => run(async () => login(await api.post('/auth/password', { phone: demoPhone, password: 'demo1234' })));

  return (
    <div className="flex min-h-full items-center justify-center bg-gradient-to-b from-brand-50 to-white px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <img src="/icon.svg" alt="" className="mx-auto h-14 w-14" />
          <h1 className="mt-3 text-2xl font-semibold">SchoolBridge</h1>
          <p className="text-sm text-slate-500">Attendance and parent messages on WhatsApp</p>
        </div>
        {demo && (
          <div className="card mb-4 space-y-2 p-4">
            <p className="text-sm font-medium text-slate-700">Try the demo school as</p>
            {DEMO_ACCOUNTS.map((d) => (
              <button key={d.phone} className="btn-secondary w-full justify-between text-left" disabled={busy} onClick={() => demoLogin(d.phone)}>
                <span className="font-medium">{d.label}</span>
                <span className="text-xs text-slate-500">{d.hint}</span>
              </button>
            ))}
            <Link to="/simulator" className="btn-secondary w-full justify-between">
              <span className="font-medium">A parent on WhatsApp</span>
              <span className="text-xs text-slate-500">Alerts, report card, notices</span>
            </Link>
          </div>
        )}
        <div className="card space-y-4 p-6">
          <ErrorBox error={error} />
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (mode === 'password') passwordLogin();
              else if (step === 'phone') requestOtp();
              else verifyOtp();
            }}
          >
            <div>
              <label className="label">Mobile number</label>
              <input className="input text-base" inputMode="tel" autoComplete="tel" placeholder="98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} disabled={mode === 'otp' && step === 'code'} required />
            </div>
            {mode === 'otp' && step === 'code' && (
              <div>
                <label className="label">Code sent to your WhatsApp</label>
                <input className="input text-center text-lg tracking-[0.4em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} autoFocus required />
                {devCode && <Notice tone="warn">Test mode: your code is {devCode}</Notice>}
              </div>
            )}
            {mode === 'password' && (
              <div>
                <label className="label">Password</label>
                <input className="input text-base" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
            )}
            <button className="btn-primary w-full py-2.5" disabled={busy}>
              {mode === 'password' ? 'Log in' : step === 'phone' ? 'Send code on WhatsApp' : 'Verify and log in'}
            </button>
          </form>
          <div className="flex justify-between text-sm">
            <button
              className="text-brand-600 hover:underline"
              onClick={() => {
                setMode(mode === 'otp' ? 'password' : 'otp');
                setStep('phone');
                setError(null);
              }}
            >
              {mode === 'otp' ? 'Use password instead' : 'Use WhatsApp code instead'}
            </button>
            {mode === 'otp' && step === 'code' && (
              <button className="text-slate-500 hover:underline" onClick={() => setStep('phone')}>
                Change number
              </button>
            )}
          </div>
        </div>
        {mock && !demo && (
          <div className="mt-4 rounded-lg bg-white/70 p-3 text-xs text-slate-500">
            Demo logins (password <b>demo1234</b>): admin 9000000001, floor in-charge 9000000003, class teacher 5-B 9000000015, first-period teacher 9000000020.{' '}
            <Link to="/simulator" className="text-brand-600 underline">
              Try the parent WhatsApp bot
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
