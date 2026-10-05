import { useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { health } from './lib/api';
import { reloadIfOutdated } from './lib/refresh';
import { ServerContext, type ServerInfo } from './lib/server';
import { Spinner } from './components/ui';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/Login';
import { RegisterPage } from './pages/Register';
import { AccountPage, ChooseOwnPassword } from './pages/Account';
import { HomePage } from './pages/Home';
import { AttendancePage } from './pages/Attendance';
import { DashboardPage } from './pages/Dashboard';
import { StructurePage } from './pages/Structure';
import { StaffPage } from './pages/Staff';
import { RolesPage } from './pages/Roles';
import { SettingsPage } from './pages/Settings';
import { StudentsPage } from './pages/Students';
import { NoticesPage } from './pages/Notices';
import { MarksPage, MarksUploadDetail } from './pages/Marks';
import { ReportsPage } from './pages/Reports';
import { MessagesPage } from './pages/Messages';
import { SimulatorPage } from './pages/Simulator';

export function App() {
  const { me, loading, can } = useAuth();
  const [server, setServer] = useState<ServerInfo | null>(null);

  useEffect(() => {
    health()
      .then((h) => !reloadIfOutdated(h.web) && setServer({ whatsapp: h.whatsapp, preview: Boolean(h.preview), database: h.database ?? 'connected', otp: Boolean(h.otp), signup: Boolean(h.signup) }))
      .catch(() => setServer({ whatsapp: 'mock', preview: false, database: 'connected', otp: false, signup: false }));
  }, []);

  if (loading || !server) return <Spinner />;

  if (!me) {
    return (
      <ServerContext.Provider value={server}>
        <Routes>
          {server.signup && <Route path="/register" element={<RegisterPage />} />}
          <Route path="*" element={<LoginPage />} />
        </Routes>
      </ServerContext.Provider>
    );
  }

  if (me.user.mustChangePassword) {
    return (
      <ServerContext.Provider value={server}>
        <ChooseOwnPassword />
      </ServerContext.Provider>
    );
  }

  return (
    <ServerContext.Provider value={server}>
      <Layout>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/attendance/:sectionId" element={<AttendancePage />} />
          <Route path="/account" element={<AccountPage />} />
          {can('dashboard.view') && <Route path="/dashboard" element={<DashboardPage />} />}
          {can('students.manage') && <Route path="/students" element={<StudentsPage />} />}
          <Route path="/marks" element={<MarksPage />} />
          <Route path="/marks/:id" element={<MarksUploadDetail />} />
          {can('notices.send') && <Route path="/notices" element={<NoticesPage />} />}
          {can('reports.view') && <Route path="/reports" element={<ReportsPage />} />}
          {can('messages.view') && <Route path="/messages" element={<MessagesPage />} />}
          {can('messages.view') && server.preview && <Route path="/whatsapp-preview" element={<SimulatorPage />} />}
          {can('school.manage', 'teachers.assign') && <Route path="/school/structure" element={<StructurePage />} />}
          {can('staff.manage') && <Route path="/school/staff" element={<StaffPage />} />}
          {can('roles.manage') && <Route path="/school/roles" element={<RolesPage />} />}
          {can('school.manage') && <Route path="/school/settings" element={<SettingsPage />} />}
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </Layout>
    </ServerContext.Provider>
  );
}
