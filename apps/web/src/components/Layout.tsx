import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import type { Permission } from '@schoolbridge/shared';
import { useAuth } from '../lib/auth';
import { useServer } from '../lib/server';
import { ErrorBoundary } from './ErrorBoundary';

const ICONS = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1v-9.5Z',
  chart: 'M4 20V10m6 10V4m6 16v-7m4 7H2',
  students: 'M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1m18 0v-1a4 4 0 0 0-3-3.87M15 3.13a4 4 0 0 1 0 7.75M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  marks: 'M9 12h6m-6 4h6M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm7 0v5h5',
  notices: 'M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1Zm13-3a5 5 0 0 1 0 8m3-11a9 9 0 0 1 0 14',
  reports: 'M4 4h16v16H4zM8 16v-4m4 4V8m4 8v-6',
  whatsapp: 'M4 20l1.3-3.9A8 8 0 1 1 8 19.6L4 20Zm5-11c0 3 2 5 5 5l1-1.5-2-1-1 1c-1 0-2-1-2-2l1-1-1-2L9 9Z',
  preview: 'M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Zm4 17h2',
  structure: 'M12 3v4m0 0H6a1 1 0 0 0-1 1v3m7-4h6a1 1 0 0 1 1 1v3M3 11h4v4H3zm7 0h4v4h-4zm7 0h4v4h-4zM5 15v3m7-3v3m7-3v3',
  staff: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0',
  roles: 'M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Zm-3 9 2 2 4-4',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2-1.2L14.5 2h-4l-.4 2.6a7.6 7.6 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1c.6.5 1.3.9 2 1.2l.4 2.6h4l.4-2.6c.7-.3 1.4-.7 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M6 6l12 12M18 6 6 18',
  key: 'M15 7a4 4 0 1 1-3.9 5H9v2H7v2H4v-3l5.1-5.1A4 4 0 0 1 15 7Z',
  logout: 'M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4m-4 4h12',
} as const;

export function Icon({ name, className = 'h-5 w-5' }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

interface NavItem {
  to: string;
  label: string;
  icon: keyof typeof ICONS;
  needs?: Permission[];
  show?: boolean;
}

function useNav(): { title: string; items: NavItem[] }[] {
  const { can } = useAuth();
  const server = useServer();
  const groups: { title: string; items: NavItem[] }[] = [
    {
      title: '',
      items: [
        { to: '/', label: 'Home', icon: 'home' },
        { to: '/dashboard', label: 'Attendance dashboard', icon: 'chart', needs: ['dashboard.view'] },
        { to: '/students', label: 'Students', icon: 'students', needs: ['students.manage'] },
        { to: '/marks', label: 'Marks and results', icon: 'marks', needs: ['marks.upload', 'marks.verify', 'marks.publish', 'exams.manage'] },
        { to: '/notices', label: 'Notices', icon: 'notices', needs: ['notices.send'] },
        { to: '/reports', label: 'Reports', icon: 'reports', needs: ['reports.view'] },
      ],
    },
    {
      title: 'WhatsApp',
      items: [
        { to: '/messages', label: 'Messages to parents', icon: 'whatsapp', needs: ['messages.view'] },
        { to: '/whatsapp-preview', label: 'WhatsApp preview', icon: 'preview', needs: ['messages.view'], show: server.preview },
      ],
    },
    {
      title: 'School',
      items: [
        { to: '/school/structure', label: 'Floors and classes', icon: 'structure', needs: ['school.manage', 'teachers.assign'] },
        { to: '/school/staff', label: 'Staff', icon: 'staff', needs: ['staff.manage'] },
        { to: '/school/roles', label: 'Roles and powers', icon: 'roles', needs: ['roles.manage'] },
        { to: '/school/settings', label: 'School settings', icon: 'settings', needs: ['school.manage'] },
      ],
    },
  ];
  return groups
    .map((g) => ({ ...g, items: g.items.filter((i) => i.show !== false && (!i.needs || can(...i.needs))) }))
    .filter((g) => g.items.length);
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { me, logout } = useAuth();
  const nav = useNav();
  return (
    <div className="flex h-full flex-col">
      <div className={`flex items-center gap-2.5 py-4 pl-4 ${onNavigate ? 'pr-12' : 'pr-4'}`}>
        <img src="/icon.svg" alt="" className="h-9 w-9 shrink-0 rounded-lg" />
        <div className="min-w-0">
          <div className="line-clamp-2 text-sm font-semibold leading-tight text-slate-900">{me!.school.name}</div>
          <div className="text-xs text-slate-500">SchoolBridge</div>
        </div>
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-2">
        {nav.map((g) => (
          <div key={g.title}>
            {g.title && <div className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.title}</div>}
            <div className="space-y-0.5">
              {g.items.map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  end={n.to === '/'}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${isActive ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`
                  }
                >
                  <Icon name={n.icon} />
                  {n.label}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="border-t border-slate-200 p-3">
        <div className="flex items-center gap-3 px-2 py-1.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-700">
            {initials(me!.user.name)}
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{me!.user.name}</div>
            <div className="truncate text-xs text-slate-500">{me!.role.name}</div>
          </div>
        </div>
        <div className="mt-1 grid grid-cols-2 gap-1">
          <Link to="/account" onClick={onNavigate} className="flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-100">
            <Icon name="key" className="h-4 w-4" /> Password
          </Link>
          <button onClick={logout} className="flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-100">
            <Icon name="logout" className="h-4 w-4" /> Log out
          </button>
        </div>
      </div>
    </div>
  );
}

export function initials(name: string) {
  const words = name.replace(/^(mr|mrs|ms|dr)\.?\s+/i, '').split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
}

function Banners() {
  const { can } = useAuth();
  const server = useServer();
  return (
    <>
      {server.database === 'built-in' && can('school.manage') && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
          <b>Your data is not being kept yet.</b> This server has no permanent database, so everything is cleared when it restarts. Connect a database before
          adding real students.
        </div>
      )}
      {server.whatsapp === 'mock' && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs text-amber-800">
          WhatsApp is in test mode: nothing is sent to real phones.
          {server.preview && can('messages.view') && (
            <>
              {' '}
              See what parents would get in{' '}
              <Link to="/whatsapp-preview" className="font-medium underline">
                WhatsApp preview
              </Link>
              .
            </>
          )}
        </div>
      )}
    </>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { me } = useAuth();
  const location = useLocation();
  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);
  return (
    <div className="flex min-h-full">
      <aside className="fixed inset-y-0 left-0 hidden w-64 border-r border-slate-200 bg-white lg:block">
        <Sidebar />
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85%] bg-white shadow-xl">
            <button className="absolute right-2 top-3 rounded-lg p-2 text-slate-500 hover:bg-slate-100" onClick={() => setOpen(false)} aria-label="Close menu">
              <Icon name="close" />
            </button>
            <Sidebar onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur lg:hidden">
          <button className="-ml-2 rounded-lg p-2 text-slate-600 hover:bg-slate-100" onClick={() => setOpen(true)} aria-label="Open menu">
            <Icon name="menu" />
          </button>
          <div className="min-w-0 flex-1 truncate text-sm font-semibold">{me!.school.name}</div>
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">{initials(me!.user.name)}</div>
        </header>
        <Banners />
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 sm:px-6 lg:py-8">
          <ErrorBoundary key={location.pathname}>{children}</ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
