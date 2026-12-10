import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  CalendarClock,
  CheckCircle,
  ClipboardCheck,
  FileSearch,
  FolderGit2,
  FileClock,
  FileBarChart,
  GitBranch,
  History,
  LayoutDashboard,
  ListChecks,
  ShieldCheck,
  TrendingUp,
  UserCog,
  UserPlus,
  Users,
  Video,
} from 'lucide-react';
import { Capability, Filter, MentorContext } from './ui';
import { apiRequest } from '../../lib/api';
import { Empty, Panel } from '../../components/admin/ui';
import { StudentDrawer } from './StudentDrawer';
import { GitHubInspector } from '../../components/GitHubInspector';
import { DashboardPage, MyStudentsPage } from './pages/overview';
import { AllocationsPage, LearningPage } from './pages/mentorship';
import { ProgressPage } from './pages/progress';
import { MeetingsPage } from './pages/meetings';
import { TasksPage } from './pages/tasks';
import { SkillAssessmentPage } from './pages/verification';
import { AttestationPage } from './pages/attestation';
import { GitHubPage } from './pages/github';
import { VivaPage } from './pages/vivas';
import { AssessmentPage } from './pages/assessments';
import { InterviewRubricPage } from './pages/interviews';
import { HistoryPage, ProfilePage, ReportsPage } from './pages/records';
import { AuditTrailPage, EvidencePage } from './pages/evidence';

/** `cap`: the mentor capability a page needs. A mentor category without it (e.g. External Assessors have no mentorship or
 *  training role) does not see the page; the backend refuses the same actions regardless. */
export const MENTOR_NAV: { id: string; label: string; icon: React.FC<any>; group: string; cap?: Capability }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'Overview' },
  { id: 'students', label: 'My Students', icon: Users, group: 'Overview' },
  { id: 'allocations', label: 'Mentor Allocation & Assignments', icon: UserPlus, group: 'Mentorship Management' },
  { id: 'tasks', label: 'Mentorship Tasks', icon: ListChecks, group: 'Mentorship Management', cap: 'mentorship' },
  { id: 'learning', label: 'Learning & Training Management', icon: BookOpen, group: 'Mentorship Management', cap: 'training' },
  { id: 'progress', label: 'Student Progress Tracking', icon: TrendingUp, group: 'Mentorship Management' },
  { id: 'meetings', label: 'Meetings & Follow-ups', icon: CalendarClock, group: 'Mentorship Management', cap: 'mentorship' },
  { id: 'attestation', label: 'Attestation Requests', icon: ClipboardCheck, group: 'Skill Verification', cap: 'verification' },
  { id: 'skills', label: 'Skill Assessment & Attestation', icon: ShieldCheck, group: 'Skill Verification', cap: 'verification' },
  { id: 'evidence', label: 'Evidence Review', icon: FileSearch, group: 'Skill Verification' },
  { id: 'github', label: 'GitHub Project Verification', icon: GitBranch, group: 'Skill Verification', cap: 'verification' },
  { id: 'git_verify', label: 'Git Verification', icon: FolderGit2, group: 'Skill Verification' },
  { id: 'walkthrough', label: 'Walkthrough / Viva', icon: Video, group: 'Evaluation', cap: 'evaluation' },
  { id: 'assessment', label: 'Assessment Evaluation', icon: Award, group: 'Evaluation', cap: 'evaluation' },
  { id: 'rubric', label: 'Interview Rubric Review', icon: CheckCircle, group: 'Evaluation', cap: 'evaluation' },
  { id: 'reports', label: 'Feedback & Reports', icon: FileBarChart, group: 'Records & Reporting' },
  { id: 'history', label: 'My History', icon: History, group: 'Records & Reporting' },
  { id: 'audit', label: 'Audit Trail', icon: FileClock, group: 'Records & Reporting' },
  { id: 'profile', label: 'Profile & Settings', icon: UserCog, group: 'Account' },
];

/** The sidebar for this mentor: pages needing a capability the mentor category lacks are left out. */
export function mentorNavFor(capabilities: string[] | null) {
  return MENTOR_NAV.filter((item) => !item.cap || !capabilities || capabilities.includes(item.cap));
}

const PAGES: Record<string, React.FC<{ filter: Filter }>> = {
  dashboard: DashboardPage,
  students: MyStudentsPage,
  allocations: AllocationsPage,
  tasks: TasksPage,
  learning: LearningPage,
  progress: ProgressPage,
  meetings: MeetingsPage,
  attestation: AttestationPage,
  skills: SkillAssessmentPage,
  github: GitHubPage,
  // Any public repository or profile (shared with the other staff portals); records nothing, so every mentor category has it.
  git_verify: () => <GitHubInspector title="Mentor — Git Repository & Profile Verification" />,
  walkthrough: VivaPage,
  assessment: AssessmentPage,
  rubric: InterviewRubricPage,
  reports: ReportsPage,
  history: HistoryPage,
  audit: AuditTrailPage,
  evidence: EvidencePage,
  profile: ProfilePage,
};

export const MentorPortal: React.FC<{
  activePage: string;
  onNavigate: (page: string) => void;
  onOpenSettings: () => void;
  onCapabilities?: (capabilities: string[]) => void;
}> = ({ activePage, onNavigate, onOpenSettings, onCapabilities }) => {
  // A filter travels with one navigation (e.g. a dashboard KPI). Opening the page any other way (sidebar, voice) starts unfiltered.
  const [nav, setNav] = useState<{ page: string; filter: Filter; seq: number }>({ page: activePage, filter: {}, seq: 0 });
  const seq = useRef(0);
  const [studentId, setStudentId] = useState<number | null>(null);
  const [toast, setToast] = useState<{ message: string; kind: 'ok' | 'error' } | null>(null);
  const [caps, setCaps] = useState<string[] | null>(null);

  useEffect(() => {
    apiRequest<{ mentor: { capabilities?: string[]; mentor_type?: string } }>('/api/mentor/profile')
      .then((r) => {
        const list = r.mentor?.capabilities || null;
        setCaps(list);
        if (list) onCapabilities?.(list);
      })
      .catch(() => setCaps(null));
  }, [onCapabilities]);
  const can = useCallback((cap: Capability) => !caps || caps.includes(cap), [caps]);

  useEffect(() => {
    if (nav.page !== activePage) setNav({ page: activePage, filter: {}, seq: ++seq.current });
  }, [activePage, nav.page]);

  const navigate = useCallback(
    (page: string, filter: Filter = {}) => {
      setStudentId(null);
      setNav({ page, filter, seq: ++seq.current });
      onNavigate(page);
      window.scrollTo({ top: 0 });
    },
    [onNavigate],
  );

  const notify = useCallback((message: string, kind: 'ok' | 'error' = 'ok') => {
    setToast({ message, kind });
    window.setTimeout(() => setToast(null), 3500);
  }, []);

  const Page = PAGES[activePage] || DashboardPage;
  const filter = nav.page === activePage ? nav.filter : {};
  const needed = MENTOR_NAV.find((n) => n.id === activePage)?.cap;

  return (
    <MentorContext.Provider value={{ navigate, openStudent: setStudentId, notify, openSettings: onOpenSettings, can }}>
      <div className="space-y-6">
        {needed && !can(needed) ? (
          <Panel title="Not part of your role">
            <Empty>
              This area is not available to your mentor category. Your role covers {(caps || []).join(', ') || 'no actions'}; ask the T&amp;P cell if you need a
              different assignment.
            </Empty>
          </Panel>
        ) : (
          <Page key={`${activePage}:${nav.seq}`} filter={filter} />
        )}
        {studentId !== null && <StudentDrawer studentId={studentId} onClose={() => setStudentId(null)} />}
        {toast && (
          <div
            role="status"
            className={`fixed bottom-5 right-5 z-[60] px-4 py-2.5 rounded-xl text-xs font-semibold shadow-lg ${
              toast.kind === 'ok' ? 'bg-brand-accent text-brand-accent-on' : 'bg-rose-600 text-white'
            }`}
          >
            {toast.message}
          </div>
        )}
      </div>
    </MentorContext.Provider>
  );
};

