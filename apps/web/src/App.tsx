import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { ROLE_LABELS } from '@schoolbridge/shared';
import { useAuth } from './lib/auth';
import { health } from './lib/api';
import { Spinner } from './components/ui';
import { LoginPage } from './pages/Login';
import { TodayPage } from './pages/Today';
import { AttendancePage } from './pages/Attendance';
import { DashboardPage } from './pages/Dashboard';
import { SetupPage } from './pages/Setup';
import { StudentsPage } from './pages/Students';
import { NoticesPage } from './pages/Notices';
import { MarksPage, MarksUploadDetail } from './pages/Marks';
import { ReportsPage } from './pages/Reports';
import { MessagesPage } from './pages/Messages';
import { SimulatorPage } from './pages/Simulator';

export function App() {
  const { me, loading, logout, has } = useAuth();
  // `mock` = the parent simulator is available. null until /health answers, so /simulator
  // isn't redirected away before we know.
  const [mock, setMock] = useState<boolean | null>(null);
  const [testMode, setTestMode] = useState(false);
  const [demo, setDemo] = useState(false);

  useEffect(() => {
    health()
      .then((h) => {
        setMock(Boolean(h.simulator));
        setTestMode(h.whatsapp === 'mock');
        setDemo(Boolean(h.demo));
      })
      .catch(() => setMock(false));
  }, []);

  if (loading || mock === null) return <Spinner />;
  if (!me) {
    return (
      <Routes>
        <Route
          path="/simulator"
          element={
            mock ? (
              <div className="px-4 py-5">
                <SimulatorPage />
              </div>
            ) : (
              <Navigate to="/" />
            )
          }
        />
        <Route path="*" element={<LoginPage mock={mock} demo={demo} />} />
      </Routes>
    );
  }

  const isAdmin = has('admin');
  const canDashboard = has('admin', 'floor_incharge');
  const canNotices = has('admin', 'floor_incharge', 'class_teacher');
  const nav = [
    { to: '/', label: 'Today', show: true },
    { to: '/dashboard', label: 'Dashboard', show: canDashboard },
    { to: '/notices', label: 'Notices', show: canNotices },
    { to: '/marks', label: 'Marks', show: has('admin', 'floor_incharge', 'class_teacher') },
    { to: '/reports', label: 'Reports', show: true },
    { to: '/messages', label: 'WhatsApp log', show: canNotices },
    { to: '/students', label: 'Students', show: isAdmin },
    { to: '/setup', label: 'Setup', show: isAdmin },
    { to: '/simulator', label: 'Parent simulator', show: mock },
  ].filter((n) => n.show);

  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <img src="/icon.svg" alt="" className="h-7 w-7" />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{me.school.name}</div>
              <div className="truncate text-xs text-slate-500">
                {me.user.name} · {me.user.roles.map((r) => ROLE_LABELS[r]).join(', ')}
              </div>
            </div>
          </div>
          <button className="text-sm text-slate-500 hover:text-slate-800" onClick={logout}>
            Log out
          </button>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-3 pb-2">
          {nav.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              className={({ isActive }) =>
                `whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium ${isActive ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100'}`
              }
            >
              {n.label}
            </NavLink>
          ))}
        </nav>
      </header>
      {testMode && (
        <div className="bg-amber-50 py-1 text-center text-xs text-amber-800">
          {demo ? 'Demo school with made-up data. It resets when the server restarts. ' : ''}WhatsApp is in test mode: no real messages are sent.{mock && ' See them in the parent simulator.'}
        </div>
      )}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5">
        <Routes>
          <Route path="/" element={<TodayPage />} />
          <Route path="/attendance/:sectionId" element={<AttendancePage />} />
          {canDashboard && <Route path="/dashboard" element={<DashboardPage />} />}
          {canNotices && <Route path="/notices" element={<NoticesPage />} />}
          <Route path="/marks" element={<MarksPage />} />
          <Route path="/marks/:id" element={<MarksUploadDetail />} />
          <Route path="/reports" element={<ReportsPage />} />
          {canNotices && <Route path="/messages" element={<MessagesPage />} />}
          {isAdmin && <Route path="/students" element={<StudentsPage />} />}
          {isAdmin && <Route path="/setup" element={<SetupPage />} />}
          {mock && <Route path="/simulator" element={<SimulatorPage />} />}
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}
