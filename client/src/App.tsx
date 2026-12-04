import React, { useEffect, useState } from 'react';
import {
  Bell,
  LogOut,
  Settings,
  ShieldCheck,
  Menu,
  X,
  GitBranch,
} from 'lucide-react';
import { apiRequest, getToken, setToken } from './lib/api';
import { AuthUser, GitHubAnalysis, NotificationItem } from './types';
import { AuthScreen } from './components/AuthScreen';
import { AccountSettingsModal } from './components/AccountSettingsModal';
import { STUDENT_NAV, StudentPortal } from './portals/StudentPortal';
import { TNP_NAV, TnpOfficerPortal } from './portals/TnpOfficerPortal';
import { COLLEGE_ADMIN_NAV, CollegeAdminPortal } from './portals/CollegeAdminPortal';
import { UNIV_ADMIN_NAV, UniversityAdminPortal } from './portals/UniversityAdminPortal';
import {
  DEPT_NAV,
  DeptCoordinatorPortal,
  MAIN_ADMIN_NAV,
  MainAdminPortal,
  MENTOR_NAV,
  MentorPortal,
  RECRUITER_NAV,
  RecruiterPortal,
} from './portals/OtherPortals';

function getNavForRole(role: string) {
  switch (role) {
    case 'student':
      return STUDENT_NAV;
    case 'tnp_officer':
      return TNP_NAV;
    case 'dept_coordinator':
      return DEPT_NAV;
    case 'college_admin':
      return COLLEGE_ADMIN_NAV;
    case 'university_admin':
      return UNIV_ADMIN_NAV;
    case 'mentor':
      return MENTOR_NAV;
    case 'recruiter':
      return RECRUITER_NAV;
    case 'main_admin':
      return MAIN_ADMIN_NAV;
    default:
      return STUDENT_NAV;
  }
}

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [booting, setBooting] = useState(true);
  const [activePage, setActivePage] = useState('dashboard');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [loginGhAnalysis, setLoginGhAnalysis] = useState<GitHubAnalysis | null>(null);

  useEffect(() => {
    const tok = getToken();
    if (!tok) {
      setBooting(false);
      return;
    }
    apiRequest<{ user: AuthUser; notifications: NotificationItem[] }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        setNotifications(res.notifications || []);
      })
      .catch(() => setToken(null))
      .finally(() => setBooting(false));
  }, []);

  const handleAuthenticated = (u: AuthUser, gh?: GitHubAnalysis | null) => {
    setUser(u);
    setActivePage('dashboard');
    if (gh) setLoginGhAnalysis(gh);
    apiRequest<{ notifications: NotificationItem[] }>('/api/auth/me')
      .then((res) => setNotifications(res.notifications || []))
      .catch(() => {});
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setLoginGhAnalysis(null);
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center text-slate-300 text-sm">
        Initializing CampusProof IQ...
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  const navItems = getNavForRole(user.role);
  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex">
      <AccountSettingsModal
        user={user}
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onUserUpdated={(u) => setUser(u)}
      />

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-slate-900 border-r border-slate-800 flex flex-col transition-transform lg:static lg:translate-x-0 ${
          mobileMenu ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="p-5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-600 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="text-sm font-extrabold text-white tracking-tight">CampusProof IQ</div>
              <div className="text-[10px] text-indigo-400 uppercase font-semibold">
                {user.role.replace('_', ' ')}
              </div>
            </div>
          </div>
          <button onClick={() => setMobileMenu(false)} className="lg:hidden text-slate-400">
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {navItems.map((item: any, idx: number) => {
            const Icon = item.icon;
            const prevGroup = idx > 0 ? (navItems[idx - 1] as any).group : null;
            const showGroup = item.group && item.group !== prevGroup;
            const isActive = activePage === item.id;
            return (
              <React.Fragment key={item.id}>
                {showGroup && (
                  <div className="px-3 pt-3 pb-1 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                    {item.group}
                  </div>
                )}
                <button
                  onClick={() => {
                    setActivePage(item.id);
                    setMobileMenu(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition cursor-pointer ${
                    isActive
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              </React.Fragment>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800 space-y-1.5">
          <button
            onClick={() => setSettingsOpen(true)}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
          >
            <Settings className="w-4 h-4 text-indigo-400" />
            Portal Settings (Password)
          </button>
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-rose-300 hover:bg-rose-950/50 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar (Common to all 8 roles) */}
        <header className="sticky top-0 z-30 h-16 px-4 lg:px-8 bg-slate-950/90 backdrop-blur border-b border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button onClick={() => setMobileMenu(true)} className="lg:hidden p-2 rounded-lg bg-slate-900 text-slate-300">
              <Menu className="w-5 h-5" />
            </button>
            <div>
              <div className="text-sm font-bold text-white capitalize">
                {navItems.find((n) => n.id === activePage)?.label || 'Dashboard'}
              </div>
              <div className="text-[11px] text-slate-400">
                {user.college ? `${user.college.code} — ${user.college.name}` : 'University / Platform Scope'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="relative">
              <button
                onClick={() => setNotifOpen(!notifOpen)}
                className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white relative cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-[10px] font-bold text-white flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl p-3 space-y-2 z-50">
                  <div className="text-xs font-bold text-white px-1">Notifications</div>
                  {notifications.length === 0 ? (
                    <div className="text-xs text-slate-400 p-2">No new alerts.</div>
                  ) : (
                    notifications.slice(0, 5).map((n) => (
                      <div key={n.id} className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs">
                        <div className="font-semibold text-white">{n.title}</div>
                        <div className="text-slate-400 text-[11px] mt-0.5">{n.message}</div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            <button
              onClick={() => setSettingsOpen(true)}
              className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200 hover:border-indigo-500 flex items-center gap-2 cursor-pointer"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span className="hidden sm:inline font-medium">{user.name}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {/* Login-time GitHub Verification Banner if Student provided link at login */}
          {loginGhAnalysis && (
            <div className="p-4 rounded-2xl bg-emerald-950/30 border border-emerald-700/60 flex flex-wrap justify-between items-center gap-3 text-xs">
              <div className="space-y-1">
                <div className="font-bold text-emerald-300 flex items-center gap-1.5">
                  <GitBranch className="w-4 h-4" />
                  Login GitHub Repo Linked & Analyzed: {loginGhAnalysis.fullName}
                </div>
                <div className="text-slate-200">
                  Contributors: <strong>{loginGhAnalysis.totalMembers}</strong> • Top Committer on{' '}
                  <code>{loginGhAnalysis.defaultBranch}</code>: <strong>@{loginGhAnalysis.topMainBranchCommitter?.username}</strong> (
                  {loginGhAnalysis.topMainBranchCommitter?.mainBranchCommits} commits) • Languages:{' '}
                  {loginGhAnalysis.studentLanguagesUsed.join(', ')}
                </div>
              </div>
              <button
                onClick={() => {
                  setActivePage('projects');
                  setLoginGhAnalysis(null);
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
              >
                Open Full GitHub Analysis
              </button>
            </div>
          )}

          {user.role === 'student' && <StudentPortal activePage={activePage} onNavigate={setActivePage} />}
          {user.role === 'tnp_officer' && <TnpOfficerPortal activePage={activePage} onNavigate={setActivePage} />}
          {user.role === 'college_admin' && <CollegeAdminPortal activePage={activePage} />}
          {user.role === 'university_admin' && <UniversityAdminPortal activePage={activePage} />}
          {user.role === 'dept_coordinator' && <DeptCoordinatorPortal activePage={activePage} />}
          {user.role === 'mentor' && <MentorPortal activePage={activePage} />}
          {user.role === 'recruiter' && <RecruiterPortal activePage={activePage} />}
          {user.role === 'main_admin' && <MainAdminPortal activePage={activePage} />}
        </main>
      </div>
    </div>
  );
}

export default App;
