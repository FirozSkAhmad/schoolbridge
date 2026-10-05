import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useServer } from '../lib/server';
import { ErrorBox, Notice } from '../components/ui';

/** Brand panel beside the login and register forms. */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full">
      <div className="hidden w-[44%] flex-col justify-between bg-gradient-to-br from-brand-700 via-brand-600 to-emerald-500 p-10 text-white lg:flex">
        <div className="flex items-center gap-2 text-lg font-semibold">
          <img src="/icon.svg" alt="" className="h-9 w-9 rounded-lg bg-white p-1" />
          SchoolBridge
        </div>
        <div>
          <h2 className="text-3xl font-semibold leading-tight">Attendance, results and notices, straight to parents on WhatsApp.</h2>
          <ul className="mt-6 space-y-3 text-sm text-emerald-50">
            <li>✓ Teachers swipe to mark attendance in under a minute</li>
            <li>✓ Parents of absent students hear about it on WhatsApp</li>
            <li>✓ Results and notices reach every parent in one click</li>
            <li>✓ Each staff member sees only the classes they handle</li>
          </ul>
        </div>
        <p className="text-xs text-emerald-100">Made for Indian schools.</p>
      </div>
      <div className="flex flex-1 items-center justify-center bg-slate-50 px-4 py-10">
        <div className="w-full max-w-sm">
          <div className="mb-6 text-center lg:hidden">
            <img src="/icon.svg" alt="" className="mx-auto h-12 w-12" />
            <h1 className="mt-2 text-xl font-semibold">SchoolBridge</h1>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

export function LoginPage() {
  const { login } = useAuth();
  const server = useServer();
  const [phone, setPhone] = useState('');
  const [mode, setMode] = useState<'otp' | 'password'>('password');
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [schoolCode, setSchoolCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      const msg = (e as Error).message;
      if (/school code/i.test(msg)) setNeedsCode(true);
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  const who = { phone, ...(schoolCode ? { schoolCode } : {}) };
  const requestOtp = () =>
    run(async () => {
      const r = await api.post('/auth/otp/request', who);
      setDevCode(r.devCode ?? null);
      setStep('code');
    });
  const verifyOtp = () => run(async () => login(await api.post('/auth/otp/verify', { phone, code })));
  const passwordLogin = () => run(async () => login(await api.post('/auth/password', { ...who, password })));

  return (
    <AuthShell>
      <div className="card space-y-4 p-6">
        <div>
          <h1 className="text-xl font-semibold">Log in</h1>
          <p className="text-sm text-slate-500">For principals, floor in-charges and teachers.</p>
        </div>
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
          {needsCode && (
            <div>
              <label className="label">School code</label>
              <input className="input uppercase" value={schoolCode} onChange={(e) => setSchoolCode(e.target.value)} placeholder="Ask your principal" />
            </div>
          )}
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
        {server.otp && (
          <div className="flex justify-between text-sm">
            <button
              className="text-brand-600 hover:underline"
              onClick={() => {
                setMode(mode === 'otp' ? 'password' : 'otp');
                setStep('phone');
                setError(null);
              }}
            >
              {mode === 'otp' ? 'Use password instead' : 'Get a code on WhatsApp instead'}
            </button>
            {mode === 'otp' && step === 'code' && (
              <button className="text-slate-500 hover:underline" onClick={() => setStep('phone')}>
                Change number
              </button>
            )}
          </div>
        )}
        <p className="text-xs text-slate-500">Forgot your password? Ask your principal to set a new one for you.</p>
      </div>
      {server.signup && (
        <p className="mt-5 text-center text-sm text-slate-600">
          New to SchoolBridge?{' '}
          <Link to="/register" className="font-medium text-brand-700 hover:underline">
            Register your school
          </Link>
        </p>
      )}
    </AuthShell>
  );
}
