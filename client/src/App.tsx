import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  LogOut,
  Settings,
  ShieldCheck,
  Menu,
  Moon,
  Sun,
  X,
  GitBranch,
  LifeBuoy,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  CalendarClock,
  User,
  ChevronRight,
} from 'lucide-react';
import { apiRequest, getToken, setToken } from './lib/api';
import { BRANDING_EVENT, applyBrandToDocument } from './lib/brand';
import { installTelemetry } from './lib/telemetry';
import { AuthUser, GitHubAnalysis, NotificationItem } from './types';
import { AuthScreen } from './components/AuthScreen';
import { LandingPage } from './components/LandingPage';
import { AccountSettingsModal } from './components/AccountSettingsModal';
import { profileSetupPending } from './components/PrivacyPanels';
import { STUDENT_NAV, STUDENT_HIDDEN_PAGES, StudentPortal } from './portals/StudentPortal';
import { TNP_NAV, TnpOfficerPortal } from './portals/TnpOfficerPortal';
import { COLLEGE_ADMIN_NAV, CollegeAdminPortal } from './portals/CollegeAdminPortal';
import { UNIV_ADMIN_NAV, UniversityAdminPortal } from './portals/UniversityAdminPortal';
import { RECRUITER_NAV, RecruiterPortal } from './portals/OtherPortals';
import { DEPT_NAV, DeptCoordinatorPortal } from './portals/dept/DeptPortal';
import { MENTOR_NAV, MentorPortal, mentorNavFor } from './portals/mentor/MentorPortal';
import { MAIN_ADMIN_NAV, MainAdminPortal } from './portals/MainAdminPortal';
import { SupportCenter } from './components/support/SupportCenter';
import { VoiceCommandWidget } from './components/VoiceCommandWidget';
import { SharedLoading } from './components/SharedUi';

type Branding = { collegeId: number; name: string; code: string; primaryColor: string; accentColor: string; logoUrl: string | null };

const BRANDING_CACHE = 'campusproof_branding:';
const SIDEBAR_PREFERENCE_PREFIX = 'cp_sidebar_collapsed:';

function readSidebarPreference(userId: number): boolean {
  try {
    return localStorage.getItem(`${SIDEBAR_PREFERENCE_PREFIX}${userId}`) === 'true';
  } catch (error) {
    console.warn('Unable to read the sidebar preference.', error);
    return false;
  }
}

function saveSidebarPreference(userId: number, collapsed: boolean) {
  try {
    localStorage.setItem(`${SIDEBAR_PREFERENCE_PREFIX}${userId}`, String(collapsed));
  } catch (error) {
    console.warn('Unable to save the sidebar preference.', error);
  }
}

function readCachedBranding(collegeId: number): Branding | null {
  try {
    const cached = JSON.parse(localStorage.getItem(BRANDING_CACHE + collegeId) || 'null');
    return cached?.collegeId === collegeId ? cached : null;
  } catch {
    return null;
  }
}

function cacheBranding(b: Branding) {
  try {
    localStorage.setItem(BRANDING_CACHE + b.collegeId, JSON.stringify(b));
  } catch {
    /* storage full or disabled: the portal just fetches it next time */
  }
}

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

function ThemeToggle({
  darkMode,
  onToggle,
  className = '',
}: {
  darkMode: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
      title={darkMode ? 'Dark theme is on. Switch to light theme.' : 'Light theme is on. Switch to dark theme.'}
      className={`min-h-11 min-w-11 p-2 rounded-xl glass-option text-[var(--text-secondary)] hover:text-[var(--text-main)] cursor-pointer flex items-center justify-center gap-1.5 text-xs font-medium ${className}`}
    >
      {darkMode ? <Sun aria-hidden="true" className="w-4 h-4 text-brand" /> : <Moon aria-hidden="true" className="w-4 h-4 text-brand" />}
      <span className="hidden sm:inline">{darkMode ? 'Light' : 'Dark'}</span>
    </button>
  );
}

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [booting, setBooting] = useState(true);
  const [activePage, setActivePage] = useState('dashboard');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mentorCaps, setMentorCaps] = useState<string[] | null>(null);
  const openSettings = useCallback(() => setSettingsOpen(true), []);
  useEffect(() => setMentorCaps(null), [user?.id]); // a different sign-in starts from that mentor's own capabilities
  const [notifOpen, setNotifOpen] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [loginGhAnalysis, setLoginGhAnalysis] = useState<GitHubAnalysis | null>(null);
  const [showIntro, setShowIntro] = useState(true);
  const [supportOpen, setSupportOpen] = useState(false);
  const [branding, setBranding] = useState<Branding | null>(null);
  const [examLocked, setExamLocked] = useState(false);
  const [darkMode, setDarkMode] = useState(true);
  const [themeReady, setThemeReady] = useState(false);
  const [mobileViewport, setMobileViewport] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [closedGroups, setClosedGroups] = useState<Record<string, boolean>>({});
  const [sidebarTooltip, setSidebarTooltip] = useState<{ id: string; label: string; left: number; top: number } | null>(null);
  const sidebarTooltipTimeoutRef = useRef<number | null>(null);
  const mobileMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const mobileMenuCloseRef = useRef<HTMLButtonElement>(null);
  const mobileMenuWasOpen = useRef(false);
  const supportTriggerRef = useRef<HTMLButtonElement>(null);
  const supportWasOpen = useRef(false);
  const settingsTriggerRef = useRef<HTMLButtonElement>(null);
  const settingsWasOpen = useRef(false);
  const isSidebarCollapsed = sidebarCollapsed && !mobileViewport;

  const showSidebarTooltip = (
    event: React.MouseEvent<HTMLButtonElement> | React.FocusEvent<HTMLButtonElement>,
    id: string,
    label: string
  ) => {
    if (!isSidebarCollapsed || (event.type === 'focus' && !event.currentTarget.matches(':focus-visible'))) return;
    if (sidebarTooltipTimeoutRef.current !== null) {
      window.clearTimeout(sidebarTooltipTimeoutRef.current);
      sidebarTooltipTimeoutRef.current = null;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    setSidebarTooltip({ id, label, left: bounds.right + 8, top: bounds.top + bounds.height / 2 });
  };

  const hideSidebarTooltip = (event: React.MouseEvent<HTMLButtonElement> | React.FocusEvent<HTMLButtonElement>, id: string) => {
    if (event.currentTarget.matches(':hover, :focus-visible')) return;
    if (sidebarTooltipTimeoutRef.current !== null) window.clearTimeout(sidebarTooltipTimeoutRef.current);
    sidebarTooltipTimeoutRef.current = window.setTimeout(() => {
      setSidebarTooltip((current) => (current?.id === id ? null : current));
      sidebarTooltipTimeoutRef.current = null;
    }, 120);
  };

  const toggleSidebar = () => {
    if (!user) return;
    const collapsed = !sidebarCollapsed;
    setSidebarCollapsed(collapsed);
    saveSidebarPreference(user.id, collapsed);
    setSidebarTooltip(null);
    if (sidebarTooltipTimeoutRef.current !== null) {
      window.clearTimeout(sidebarTooltipTimeoutRef.current);
      sidebarTooltipTimeoutRef.current = null;
    }
  };

  useEffect(() => {
    let savedTheme: string | null = null;
    try {
      savedTheme = localStorage.getItem('cp_dark_mode');
    } catch {
      // The inline bootstrap already applied the safe dark default.
    }
    if (savedTheme === 'true' || savedTheme === 'false') {
      setDarkMode(savedTheme === 'true');
    }
    setThemeReady(true);
  }, []);

  useEffect(() => {
    if (!themeReady) return;
    const root = document.documentElement;
    root.classList.toggle('dark', darkMode);
    root.dataset.theme = darkMode ? 'dark' : 'light';
    try {
      localStorage.setItem('cp_dark_mode', String(darkMode));
    } catch {
      // The current selection still applies until the page is closed.
    }
  }, [darkMode, themeReady]);

  useEffect(() => {
    const breakpoint = window.matchMedia('(max-width: 1023px)');
    const updateViewport = () => setMobileViewport(breakpoint.matches);
    updateViewport();
    breakpoint.addEventListener('change', updateViewport);
    return () => breakpoint.removeEventListener('change', updateViewport);
  }, []);

  useEffect(() => () => {
    if (sidebarTooltipTimeoutRef.current !== null) window.clearTimeout(sidebarTooltipTimeoutRef.current);
  }, []);

  useEffect(() => {
    if (!mobileViewport) {
      mobileMenuWasOpen.current = false;
      return;
    }
    if (mobileMenu) {
      mobileMenuWasOpen.current = true;
      mobileMenuCloseRef.current?.focus();
    } else if (mobileMenuWasOpen.current) {
      mobileMenuWasOpen.current = false;
      if (!supportOpen && !settingsOpen) mobileMenuTriggerRef.current?.focus();
    }
  }, [mobileMenu, mobileViewport, settingsOpen, supportOpen]);

  useEffect(() => {
    if (supportOpen) {
      supportWasOpen.current = true;
    } else if (supportWasOpen.current) {
      supportWasOpen.current = false;
      (mobileViewport ? mobileMenuTriggerRef.current : supportTriggerRef.current)?.focus();
    }
  }, [supportOpen, mobileViewport]);

  useEffect(() => {
    if (settingsOpen) {
      settingsWasOpen.current = true;
    } else if (settingsWasOpen.current) {
      settingsWasOpen.current = false;
      (mobileViewport ? mobileMenuTriggerRef.current : settingsTriggerRef.current)?.focus();
    }
  }, [settingsOpen, mobileViewport]);

  useEffect(() => {
    if (!mobileMenu && !notifOpen) return;
    const closeTransientUi = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMobileMenu(false);
      setNotifOpen(false);
    };
    window.addEventListener('keydown', closeTransientUi);
    return () => window.removeEventListener('keydown', closeTransientUi);
  }, [mobileMenu, notifOpen]);

  useEffect(() => {
    const onLock = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      setExamLocked(Boolean(detail));
    };
    window.addEventListener('cp-exam-lock', onLock);
    return () => window.removeEventListener('cp-exam-lock', onLock);
  }, []);

  useEffect(() => {
    const labelCharts = () => {
      document.querySelectorAll<SVGElement>('svg.recharts-surface').forEach((chart, index) => {
        if (!chart.hasAttribute('role')) chart.setAttribute('role', 'img');
        if (!chart.hasAttribute('aria-label')) chart.setAttribute('aria-label', `Data chart ${index + 1}`);
      });
      document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea').forEach((control) => {
        if (control.getAttribute('aria-label') || control.getAttribute('aria-labelledby')) return;
        if (control.id) {
          const linkedLabel = document.querySelector(`label[for="${CSS.escape(control.id)}"]`);
          if (linkedLabel?.textContent?.trim()) return;
        }
        if (control.closest('label')?.textContent?.trim()) return;

        const placeholder = control.getAttribute('placeholder')?.trim();
        if (placeholder) {
          control.setAttribute('aria-label', placeholder);
          return;
        }
        if (control instanceof HTMLSelectElement) {
          const selected = control.options[control.selectedIndex]?.textContent?.trim();
          if (selected) control.setAttribute('aria-label', selected);
          return;
        }

        const parentLabel = control.closest('.cp-panel, section, div')?.querySelector('label')?.textContent?.trim();
        if (parentLabel) control.setAttribute('aria-label', parentLabel);
        else if (control instanceof HTMLInputElement && control.type === 'checkbox') control.setAttribute('aria-label', 'Checkbox');
        else if (control instanceof HTMLInputElement && control.type === 'radio') control.setAttribute('aria-label', 'Radio option');
        else control.setAttribute('aria-label', 'Form control');
      });
    };
    labelCharts();
    const observer = new MutationObserver(labelCharts);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [user?.id, activePage]);

  // Browser and error reporting for the Main Admin's Browser Compatibility page. Production builds only: the dev
  // server's own warnings are not real users' problems.
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') installTelemetry();
  }, []);

  // College branding (name, logo, colours) for every user attached to a college. The colours are applied to the whole
  // document as CSS variables, so every page of the portal follows them. Failure just keeps the platform look.
  useEffect(() => {
    // Start from the last copy seen on this device, so the portal opens in the college colours instead of flashing
    // the platform colours until the request returns. Colours and logo URL are public brand data.
    setBranding(user?.collegeId ? readCachedBranding(user.collegeId) : null);
    if (!user?.collegeId) return;
    let current = true; // a response for a previous sign-in must not re-theme the next user's portal
    apiRequest<Branding>(`/api/colleges/${user.collegeId}/branding`)
      .then((b) => {
        if (!current) return;
        setBranding(b);
        cacheBranding(b);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [user?.id, user?.collegeId]);

  useEffect(() => {
    applyBrandToDocument(branding);
  }, [branding]);

  // A College Admin saving their branding re-themes their open portal at once.
  useEffect(() => {
    const onSaved = (e: Event) => {
      const saved = (e as CustomEvent<Branding>).detail;
      if (saved && saved.collegeId === user?.collegeId) {
        setBranding(saved);
        cacheBranding(saved);
      }
    };
    window.addEventListener(BRANDING_EVENT, onSaved);
    return () => window.removeEventListener(BRANDING_EVENT, onSaved);
  }, [user?.collegeId]);

  useEffect(() => {
    const tok = getToken();
    if (!tok) {
      setBooting(false);
      return;
    }
    apiRequest<{ user: AuthUser; notifications: NotificationItem[] }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        setSidebarCollapsed(readSidebarPreference(res.user.id));
        setNotifications(res.notifications || []);
      })
      .catch(() => setToken(null))
      .finally(() => setBooting(false));
  }, []);

  // A student who has not yet given a date of birth or made a first consent choice lands on Profile to finish setup.
  useEffect(() => {
    if (!user || user.role !== 'student') return;
    let current = true;
    apiRequest<any>('/api/student/privacy/notice')
      .then((d) => { if (current && profileSetupPending(d)) setActivePage('profile'); })
      .catch(() => {});
    return () => { current = false; };
  }, [user?.id, user?.role]);

  const handleAuthenticated = (u: AuthUser, gh?: GitHubAnalysis | null) => {
    setUser(u);
    setSidebarCollapsed(readSidebarPreference(u.id));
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
    setShowIntro(false);
    setBranding(null);
    setMobileMenu(false);
    setSidebarCollapsed(false);
    setSidebarTooltip(null);
    setActivePage('dashboard');
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-[var(--page-background)] p-4">
        <SharedLoading label="Initializing CampusProof IQ..." />
      </div>
    );
  }

  if (!user) {
    return (
      <>
        {!showIntro && themeReady && (
          <ThemeToggle
            darkMode={darkMode}
            onToggle={() => setDarkMode((d) => !d)}
            className="fixed top-3 right-3 z-40"
          />
        )}
        {showIntro && <LandingPage onComplete={() => setShowIntro(false)} />}
        <AuthScreen onReplayIntro={() => setShowIntro(true)} onAuthenticated={handleAuthenticated} />
      </>
    );
  }

  const navItems = user.role === 'mentor' ? mentorNavFor(mentorCaps) : getNavForRole(user.role);
  // Students open Profile from a pinned button above Help & Support, so it is not repeated in the scrolling list.
  const sideItems = user.role === 'student' ? navItems.filter((n: any) => n.id !== 'profile') : navItems;
  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const supportTooltip = sidebarTooltip?.id === 'support' ? sidebarTooltip : null;
  const settingsTooltip = sidebarTooltip?.id === 'settings' ? sidebarTooltip : null;
  const logoutTooltip = sidebarTooltip?.id === 'logout' ? sidebarTooltip : null;

  return (
    <div className="min-h-screen bg-[var(--page-background)] text-[var(--text-main)] flex">
      <a
        href="#main-content"
        className="cp-skip-link"
      >
        Skip to main content
      </a>
      {!examLocked && user.role !== 'main_admin' && <SupportCenter open={supportOpen} onClose={() => setSupportOpen(false)} />}
      {!examLocked && (
        <AccountSettingsModal
          user={user}
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          onUserUpdated={(u) => setUser(u)}
        />
      )}

      {!examLocked && user.role !== 'student' && (
        <VoiceCommandWidget
          role={user.role}
          navItems={navItems}
          onNavigate={(p) => setActivePage(p)}
          onSetDarkMode={(d) => setDarkMode(d)}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
          onOpenSupport={() => setSupportOpen(true)}
          onOpenSettings={() => (user.role === 'student' ? setActivePage('profile') : setSettingsOpen(true))}
          onToggleNotifications={() => setNotifOpen((n) => !n)}
          onLogout={handleLogout}
        />
      )}

      {/* Sidebar (a drawer below the lg breakpoint; tapping outside closes it) */}
      {mobileMenu && !examLocked && <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setMobileMenu(false)} aria-hidden />}
      {!examLocked && (
      <aside
        aria-hidden={mobileViewport && !mobileMenu}
        data-mobile-closed={mobileViewport && !mobileMenu ? 'true' : undefined}
        data-sidebar-collapsed={isSidebarCollapsed ? 'true' : undefined}
        className={`fixed inset-y-0 left-0 z-40 w-64 ${sidebarCollapsed ? 'lg:w-20' : ''} shrink-0 bg-[#FFFAF4] border-r border-[#DFD7C8] flex flex-col transition-[width,transform] lg:sticky lg:top-0 lg:h-screen lg:self-start lg:translate-x-0 ${
          mobileMenu ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className={`p-5 border-b border-[#DFD7C8] flex items-center justify-between ${isSidebarCollapsed ? 'lg:flex-col lg:justify-center lg:gap-2 lg:p-2' : ''}`}>
          <div className={`flex items-center gap-2.5 min-w-0 ${isSidebarCollapsed ? 'lg:justify-center' : ''}`}>
            <img
              src={branding?.logoUrl || '/pvppcoe-tpo-logo.png'}
              alt={`${branding?.name || 'PVPPCOE T.P.O.'} logo`}
              className="w-9 h-9 rounded-xl object-contain bg-white border border-[#DFD7C8] shrink-0 shadow-sm"
            />
            <div className={`min-w-0 ${isSidebarCollapsed ? 'lg:hidden' : ''}`}>
              <div className="text-sm font-extrabold text-[#17151B] tracking-tight truncate" title={branding?.name}>
                {branding ? branding.name : 'CampusProof IQ'}
              </div>
              <div className="text-[10px] text-brand-ink uppercase font-semibold">
                {user.role.replace('_', ' ')}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-controls="primary-navigation"
            aria-expanded={!isSidebarCollapsed}
            title={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:flex min-h-11 min-w-11 items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-color)] cursor-pointer"
          >
            {isSidebarCollapsed ? <PanelLeftOpen aria-hidden="true" className="w-5 h-5" /> : <PanelLeftClose aria-hidden="true" className="w-5 h-5" />}
          </button>
          <button
            ref={mobileMenuCloseRef}
            onClick={() => setMobileMenu(false)}
            aria-label="Close menu"
            className="lg:hidden min-h-11 min-w-11 text-[#6A6158]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav id="primary-navigation" aria-label="Primary navigation" className="flex-1 overflow-y-auto p-3 space-y-1">
          {sideItems.map((item: any, idx: number) => {
            const Icon = item.icon;
            const prevGroup = idx > 0 ? (sideItems[idx - 1] as any).group : null;
            const showGroup = item.group && item.group !== prevGroup;
            const prevSub = idx > 0 && prevGroup === item.group ? (sideItems[idx - 1] as any).subgroup : null;
            const showSub = item.subgroup && item.subgroup !== prevSub;
            const isActive = activePage === item.id || Boolean(item.match?.includes(activePage));
            // A group the user folded away hides its items, except while the page they are on lives inside it.
            const folded = Boolean(item.group && closedGroups[item.group] && !isSidebarCollapsed && !isActive);
            const groupHasActive = item.group ? sideItems.some((n: any) => n.group === item.group && (n.id === activePage || n.match?.includes(activePage))) : false;
            const tooltip = sidebarTooltip?.id === item.id ? sidebarTooltip : null;
            return (
              <React.Fragment key={item.id}>
                {showGroup && (
                  <button
                    type="button"
                    onClick={() => setClosedGroups((c) => ({ ...c, [item.group]: !c[item.group] }))}
                    aria-expanded={!closedGroups[item.group] || groupHasActive}
                    className={`w-full min-h-9 px-3 pt-3 pb-1 flex items-center justify-between text-[10px] font-bold tracking-wider text-[var(--text-secondary)] uppercase cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--focus-color)] ${isSidebarCollapsed ? 'lg:sr-only' : ''}`}
                  >
                    <span>{item.group}</span>
                    {closedGroups[item.group] && !groupHasActive ? <ChevronRight aria-hidden="true" className="w-3 h-3" /> : <ChevronDown aria-hidden="true" className="w-3 h-3" />}
                  </button>
                )}
                {showSub && !folded && (
                  <div className={`px-3 pt-1 text-[10px] font-semibold text-brand-ink ${isSidebarCollapsed ? 'lg:sr-only' : ''}`}>{item.subgroup}</div>
                )}
                {!folded && (<button
                  onClick={() => {
                    setActivePage(item.id);
                    setMobileMenu(false);
                  }}
                  onMouseEnter={(event) => showSidebarTooltip(event, item.id, item.label)}
                  onMouseLeave={(event) => hideSidebarTooltip(event, item.id)}
                  onFocus={(event) => showSidebarTooltip(event, item.id, item.label)}
                  onBlur={(event) => hideSidebarTooltip(event, item.id)}
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  aria-describedby={tooltip ? 'sidebar-tooltip' : undefined}
                  className={`group relative w-full min-h-11 flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition cursor-pointer ${isSidebarCollapsed ? 'lg:justify-center lg:px-2' : ''} ${
                    isActive ? 'bg-brand text-brand-on shadow-sm' : 'text-[var(--text-secondary)] hover:bg-[var(--primary)] hover:text-[var(--text-main)]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className={`truncate ${isSidebarCollapsed ? 'lg:sr-only' : ''}`}>{item.label}</span>
                  {isSidebarCollapsed && tooltip && (
                    <span
                      id="sidebar-tooltip"
                      role="tooltip"
                      className="sidebar-tooltip"
                      style={{ left: tooltip.left, top: tooltip.top }}
                      onClick={(event) => event.stopPropagation()}
                    >
                      {tooltip.label}
                    </span>
                  )}
                </button>)}
              </React.Fragment>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[#DFD7C8] space-y-1.5">
          {user.role === 'student' && (
            <button
              onClick={() => {
                setActivePage('profile');
                setMobileMenu(false);
              }}
              onMouseEnter={(event) => showSidebarTooltip(event, 'profile', 'Profile')}
              onMouseLeave={(event) => hideSidebarTooltip(event, 'profile')}
              onFocus={(event) => showSidebarTooltip(event, 'profile', 'Profile')}
              onBlur={(event) => hideSidebarTooltip(event, 'profile')}
              aria-label="Profile"
              aria-current={activePage === 'profile' ? 'page' : undefined}
              aria-describedby={sidebarTooltip?.id === 'profile' ? 'sidebar-tooltip' : undefined}
              className={`group relative w-full min-h-11 flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer ${isSidebarCollapsed ? 'lg:justify-center lg:px-2' : ''} ${
                activePage === 'profile' ? 'bg-brand text-brand-on shadow-sm' : 'text-[var(--text-secondary)] hover:bg-[var(--primary)] hover:text-[var(--text-main)]'
              }`}
            >
              <User className="w-4 h-4 shrink-0" />
              <span className={isSidebarCollapsed ? 'lg:sr-only' : ''}>Profile</span>
              {isSidebarCollapsed && sidebarTooltip?.id === 'profile' && (
                <span id="sidebar-tooltip" role="tooltip" className="sidebar-tooltip" style={{ left: sidebarTooltip.left, top: sidebarTooltip.top }} onClick={(event) => event.stopPropagation()}>
                  Profile
                </span>
              )}
            </button>
          )}
          {user.role !== 'main_admin' && (
            <button
              ref={supportTriggerRef}
              onClick={() => {
                setSupportOpen(true);
                setMobileMenu(false);
              }}
              onMouseEnter={(event) => showSidebarTooltip(event, 'support', 'Help & Support')}
              onMouseLeave={(event) => hideSidebarTooltip(event, 'support')}
              onFocus={(event) => showSidebarTooltip(event, 'support', 'Help & Support')}
              onBlur={(event) => hideSidebarTooltip(event, 'support')}
              aria-label="Help & Support"
              aria-describedby={supportTooltip ? 'sidebar-tooltip' : undefined}
              className={`group relative w-full min-h-11 flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-[var(--text-secondary)] hover:bg-[var(--primary)] cursor-pointer ${isSidebarCollapsed ? 'lg:justify-center lg:px-2' : ''}`}
            >
              <LifeBuoy className="w-4 h-4 text-brand-ink" />
              <span className={isSidebarCollapsed ? 'lg:sr-only' : ''}>Help &amp; Support</span>
              {isSidebarCollapsed && supportTooltip && (
                <span id="sidebar-tooltip" role="tooltip" className="sidebar-tooltip" style={{ left: supportTooltip.left, top: supportTooltip.top }} onClick={(event) => event.stopPropagation()}>
                  {supportTooltip.label}
                </span>
              )}
            </button>
          )}
          {user.role !== 'student' && <button
            ref={settingsTriggerRef}
            onClick={() => {
              setSettingsOpen(true);
              setMobileMenu(false);
            }}
            onMouseEnter={(event) => showSidebarTooltip(event, 'settings', 'Account Settings')}
            onMouseLeave={(event) => hideSidebarTooltip(event, 'settings')}
            onFocus={(event) => showSidebarTooltip(event, 'settings', 'Account Settings')}
            onBlur={(event) => hideSidebarTooltip(event, 'settings')}
            aria-label="Account Settings"
            aria-describedby={settingsTooltip ? 'sidebar-tooltip' : undefined}
            className={`group relative w-full min-h-11 flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-[var(--text-secondary)] hover:bg-[var(--primary)] cursor-pointer ${isSidebarCollapsed ? 'lg:justify-center lg:px-2' : ''}`}
          >
            <Settings className="w-4 h-4 text-brand-ink" />
            <span className={isSidebarCollapsed ? 'lg:sr-only' : ''}>Account Settings</span>
            {isSidebarCollapsed && settingsTooltip && (
              <span id="sidebar-tooltip" role="tooltip" className="sidebar-tooltip" style={{ left: settingsTooltip.left, top: settingsTooltip.top }} onClick={(event) => event.stopPropagation()}>
                {settingsTooltip.label}
              </span>
            )}
          </button>}
          <button
            onClick={handleLogout}
            onMouseEnter={(event) => showSidebarTooltip(event, 'logout', 'Sign Out')}
            onMouseLeave={(event) => hideSidebarTooltip(event, 'logout')}
            onFocus={(event) => showSidebarTooltip(event, 'logout', 'Sign Out')}
            onBlur={(event) => hideSidebarTooltip(event, 'logout')}
            aria-label="Sign Out"
            aria-describedby={logoutTooltip ? 'sidebar-tooltip' : undefined}
            className={`group relative w-full min-h-11 flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-rose-700 hover:bg-rose-600/12 cursor-pointer ${isSidebarCollapsed ? 'lg:justify-center lg:px-2' : ''}`}
          >
            <LogOut className="w-4 h-4" />
            <span className={isSidebarCollapsed ? 'lg:sr-only' : ''}>Sign Out</span>
            {isSidebarCollapsed && logoutTooltip && (
              <span id="sidebar-tooltip" role="tooltip" className="sidebar-tooltip" style={{ left: logoutTooltip.left, top: logoutTooltip.top }} onClick={(event) => event.stopPropagation()}>
                {logoutTooltip.label}
              </span>
            )}
          </button>
        </div>
      </aside>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar (Common to all 8 roles) */}
        {!examLocked && (
        <header className="sticky top-0 z-30 min-h-16 px-4 lg:px-8 bg-[#FFFAF4]/95 backdrop-blur border-b-2 border-brand/40 flex items-center justify-between gap-4 py-2">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              onClick={() => setMobileMenu(true)}
              aria-label="Open menu"
              aria-expanded={mobileMenu}
              aria-controls="primary-navigation"
              ref={mobileMenuTriggerRef}
              className="lg:hidden min-h-11 min-w-11 rounded-lg bg-[#FFFAF4] text-[var(--text-secondary)]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="page-heading text-sm font-bold text-[#17151B] capitalize truncate">
                {navItems.find((n: any) => n.id === activePage || n.match?.includes(activePage))?.label || (user.role === 'student' ? STUDENT_HIDDEN_PAGES[activePage] : '') || 'Dashboard'}
              </div>
              <div className="text-[11px] text-[#6A6158] truncate">
                {user.college
                  ? `${user.college.code} — ${branding?.name || user.college.name} • Tenant #${user.college.id}`
                  : user.role === 'main_admin'
                  ? 'Platform scope (all tenants)'
                  : `University scope${user.universityId ? ` • University #${user.universityId}` : ''}`}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {user.role === 'student' && (
              <button
                onClick={() => setActivePage('upcoming')}
                aria-label="Upcoming activities"
                title="Upcoming activities"
                aria-current={activePage === 'upcoming' ? 'page' : undefined}
                className={`min-h-11 min-w-11 p-2 rounded-xl glass-option hover:text-[var(--text-main)] cursor-pointer flex items-center justify-center gap-1.5 text-xs font-medium ${activePage === 'upcoming' ? 'text-brand-ink' : 'text-[var(--text-secondary)]'}`}
              >
                <CalendarClock aria-hidden="true" className="w-4 h-4 text-brand" />
                <span className="hidden md:inline">Upcoming</span>
              </button>
            )}
            {themeReady && <ThemeToggle darkMode={darkMode} onToggle={() => setDarkMode((d) => !d)} />}
            <div className="relative">
              <button
                onClick={() => setNotifOpen(!notifOpen)}
                aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}
                aria-expanded={notifOpen}
                aria-controls={notifOpen ? 'notifications-panel' : undefined}
                className="min-h-11 min-w-11 p-2 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-[var(--text-secondary)] hover:text-[var(--text-main)] relative cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-[10px] font-bold text-white flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div id="notifications-panel" role="region" aria-label="Notifications" className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl bg-[#FFFAF4] border border-[#CFC4B2] shadow-2xl p-3 space-y-2 z-50">
                  <div className="flex items-center justify-between px-1">
                    <div className="text-xs font-bold text-[var(--text-main)]">Notifications</div>
                    {user.role === 'student' && (
                      <button
                        onClick={() => {
                          setActivePage('notifications');
                          setNotifOpen(false);
                        }}
                        className="text-[11px] text-brand-ink underline cursor-pointer"
                      >
                        View all
                      </button>
                    )}
                  </div>
                  {notifications.length === 0 ? (
                    <div className="text-xs text-[#6A6158] p-2">No new alerts.</div>
                  ) : (
                    notifications.slice(0, 5).map((n) => (
                      <div key={n.id} className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-xs">
                        <div className="font-semibold text-[#17151B]">{n.title}</div>
                        <div className="text-[#6A6158] text-[11px] mt-0.5">{n.message}</div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            <button
              onClick={() => (user.role === 'student' ? setActivePage('profile') : setSettingsOpen(true))}
              aria-label={user.name}
              title={user.role === 'student' ? 'My profile' : 'Account settings'}
              className="hidden sm:flex min-h-11 px-3 py-1.5 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs text-[var(--text-main)] hover:border-brand items-center gap-2 cursor-pointer"
            >
              <span className="w-2 h-2 rounded-full bg-brand-accent" />
              <span className="hidden sm:inline font-medium">{user.name}</span>
            </button>
          </div>
        </header>
        )}

        <main id="main-content" tabIndex={-1} className="flex-1 w-full max-w-[1600px] mx-auto p-4 sm:p-5 lg:p-8 space-y-5 lg:space-y-6">
          {/* Login-time GitHub Verification Banner if Student provided link at login */}
          {loginGhAnalysis && (
            <div className="p-4 rounded-2xl bg-brand-accent/10 border border-brand-accent/40 flex flex-wrap justify-between items-center gap-3 text-xs">
              <div className="space-y-1">
                <div className="font-bold text-brand-accent-ink flex items-center gap-1.5">
                  <GitBranch className="w-4 h-4" />
                  Login GitHub Repo Linked & Analyzed: {loginGhAnalysis.fullName}
                </div>
                <div className="text-[#2D2824]">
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
                className="px-3 py-1.5 rounded-lg bg-brand-accent text-brand-accent-on font-semibold cursor-pointer"
              >
                Open Full GitHub Analysis
              </button>
            </div>
          )}

          {user.role === 'student' && <StudentPortal activePage={activePage} onNavigate={setActivePage} />}
          {user.role === 'tnp_officer' && <TnpOfficerPortal activePage={activePage} onNavigate={setActivePage} />}
          {user.role === 'college_admin' && <CollegeAdminPortal activePage={activePage} onNavigate={setActivePage} />}
          {user.role === 'university_admin' && <UniversityAdminPortal activePage={activePage} />}
          {user.role === 'dept_coordinator' && <DeptCoordinatorPortal activePage={activePage} onNavigate={setActivePage} />}
          {user.role === 'mentor' && (
            <MentorPortal activePage={activePage} onNavigate={setActivePage} onOpenSettings={openSettings} onCapabilities={setMentorCaps} />
          )}
          {user.role === 'recruiter' && <RecruiterPortal activePage={activePage} />}
          {user.role === 'main_admin' && <MainAdminPortal activePage={activePage} onNavigate={setActivePage} />}
        </main>
      </div>
    </div>
  );
}

export default App;
