import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Briefcase,
  FileSpreadsheet,
  Flame,
  GitBranch,
  ClipboardCheck,
  GraduationCap,
  HeartHandshake,
  Layers,
  LayoutDashboard,
  Trophy,
  UserPlus,
  Users,
} from 'lucide-react';
import { Filter, MentorContext } from '../mentor/ui';
import { GitHubInspector } from '../../components/GitHubInspector';
import { DeptContext, useDept } from './shared';
import { DashboardPage, StudentsPage } from './pages/overview';
import { SupportPage } from './pages/support';
import { SkillsPage } from './pages/skills';
import { AnalyticsPage, CompanyDrivesPage, LeaderboardPage, MockDrivesPage } from './pages/drives';
import { BatchesPage } from './pages/batches';
import { MentorsPage } from './pages/mentors';
import { ReportsPage } from './pages/reports';
import { StudentProfileDrawer } from './StudentProfileDrawer';
import { MockResultsPanel } from '../../components/MockResultsPanel';
import { CohortHeatmapPanel } from '../../components/CohortHeatmapPanel';

export const DEPT_NAV: { id: string; label: string; icon: React.FC<any>; group: string }[] = [
  { id: 'dashboard', label: 'Department Dashboard', icon: LayoutDashboard, group: 'Overview' },
  { id: 'students', label: 'Student Directory & Progress', icon: Users, group: 'Overview' },
  { id: 'support', label: 'Student Support & Interventions', icon: HeartHandshake, group: 'Student Support' },
  { id: 'mentors', label: 'Mentor Coordination', icon: UserPlus, group: 'Student Support' },
  { id: 'cohort_heatmap', label: 'Cohort Skill Heatmap', icon: Flame, group: 'Skills' },
  { id: 'skills', label: 'Skill Heatmap & Gap Analysis', icon: Flame, group: 'Skills' },
  { id: 'git_verify', label: 'GitHub Project Verification', icon: GitBranch, group: 'Skills' },
  { id: 'drives_mock', label: 'College Mock Drives', icon: GraduationCap, group: 'Placement Drives' },
  { id: 'drives_company', label: 'Company Recruitment Drives', icon: Briefcase, group: 'Placement Drives' },
  { id: 'results', label: 'Results', icon: ClipboardCheck, group: 'Placement Drives' },
  { id: 'drive_analytics', label: 'Drive Analytics', icon: BarChart3, group: 'Placement Drives' },
  { id: 'leaderboards', label: 'Annual Leaderboards', icon: Trophy, group: 'Placement Drives' },
  { id: 'batches', label: 'Batches & Associations', icon: Layers, group: 'Administration' },
  { id: 'reports', label: 'Department Reports', icon: FileSpreadsheet, group: 'Administration' },
];

const PAGES: Record<string, React.FC<{ filter: Filter }>> = {
  dashboard: DashboardPage,
  students: StudentsPage,
  support: SupportPage,
  mentors: MentorsPage,
  skills: SkillsPage,
  git_verify: () => (
    <div className="space-y-3">
      <p className="text-xs text-[#6A6158]">
        Supporting evidence only: analyse any public repository or profile. Verified proficiency comes from the skill ledger on the Skill Heatmap page.
      </p>
      <GitHubInspector title="Department Coordinator — GitHub Project Verification" />
    </div>
  ),
  drives_mock: MockDrivesPage,
  drives_company: CompanyDrivesPage,
  cohort_heatmap: () => {
    const { notify, openStudent } = useDept();
    return <CohortHeatmapPanel onMessage={notify} onOpenStudent={openStudent} />;
  },
  results: () => {
    const { notify } = useDept();
    return <MockResultsPanel onMessage={notify} />;
  },
  drive_analytics: AnalyticsPage,
  leaderboards: LeaderboardPage,
  batches: BatchesPage,
  reports: ReportsPage,
  // older bookmarks / voice commands
  heatmap: SkillsPage,
  drives: MockDrivesPage,
};

export const DeptCoordinatorPortal: React.FC<{ activePage: string; onNavigate?: (page: string) => void }> = ({ activePage, onNavigate }) => {
  const [nav, setNav] = useState<{ page: string; filter: Filter; seq: number }>({ page: activePage, filter: {}, seq: 0 });
  const seq = useRef(0);
  const [studentId, setStudentId] = useState<number | null>(null);
  const [toast, setToast] = useState<{ message: string; kind: 'ok' | 'error' } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (nav.page !== activePage) setNav({ page: activePage, filter: {}, seq: ++seq.current });
  }, [activePage, nav.page]);

  const navigate = useCallback(
    (page: string, filter: Filter = {}) => {
      setStudentId(null);
      setNav({ page, filter, seq: ++seq.current });
      onNavigate?.(page);
      window.scrollTo({ top: 0 });
    },
    [onNavigate],
  );
  const notify = useCallback((message: string, kind: 'ok' | 'error' = 'ok') => {
    setToast({ message, kind });
    window.setTimeout(() => setToast(null), 3800);
  }, []);
  const bump = useCallback(() => setRefreshKey((k) => k + 1), []);

  const Page = PAGES[activePage] || DashboardPage;
  const filter = nav.page === activePage ? nav.filter : {};

  return (
    <DeptContext.Provider value={{ navigate, openStudent: setStudentId, notify, refreshKey, bump }}>
      {/* the shared list/table/form primitives read this context */}
      <MentorContext.Provider value={{ navigate, openStudent: setStudentId, notify, openSettings: () => {}, can: () => true }}>
        <div className="space-y-6">
          <Page key={`${activePage}:${nav.seq}`} filter={filter} />
          {studentId !== null && <StudentProfileDrawer studentId={studentId} onClose={() => setStudentId(null)} />}
          {toast && (
            <div
              role="status"
              className={`fixed bottom-5 right-5 z-[70] px-4 py-2.5 rounded-xl text-xs font-semibold shadow-lg ${
                toast.kind === 'ok' ? 'bg-brand-accent text-brand-accent-on' : 'bg-rose-600 text-white'
              }`}
            >
              {toast.message}
            </div>
          )}
        </div>
      </MentorContext.Provider>
    </DeptContext.Provider>
  );
};

