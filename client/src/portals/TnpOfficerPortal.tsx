import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  CheckSquare,
  HeartHandshake,
  Briefcase,
  CalendarDays,
  Building,
  Scale,
  BarChart2,
  ShieldAlert,
  Settings,
  Loader2,
  FileSpreadsheet,
  Flame,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { TnpWorkspace } from '../components/tnp/types';
import { TnpDashboardPage } from '../components/tnp/TnpDashboardPage';
import { TnpDirectoryPage } from '../components/tnp/TnpDirectoryPage';
import { TnpVerificationPage } from '../components/tnp/TnpVerificationPage';
import { TnpSupportPage } from '../components/tnp/TnpSupportPage';
import { TnpRolesEligibilityPage } from '../components/tnp/TnpRolesEligibilityPage';
import { TnpDrivesAssessmentsPage } from '../components/tnp/TnpDrivesAssessmentsPage';
import { TnpRecruitersCommsPage } from '../components/tnp/TnpRecruitersCommsPage';
import { TnpReviewAppealsPage } from '../components/tnp/TnpReviewAppealsPage';
import { TnpAnalyticsReportsPage } from '../components/tnp/TnpAnalyticsReportsPage';
import { TnpGovernanceAuditPage } from '../components/tnp/TnpGovernanceAuditPage';
import { TnpSettingsPoliciesPage } from '../components/tnp/TnpSettingsPoliciesPage';
import { MockResultsPanel } from '../components/MockResultsPanel';
import { HeatmapPage } from '../components/HeatmapPage';

export const TNP_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'OVERVIEW' },
  { id: 'directory', label: 'Student Directory', icon: Users, group: 'STUDENTS & EVIDENCE' },
  { id: 'verification', label: 'Evidence & Verification', icon: CheckSquare, group: 'STUDENTS & EVIDENCE' },
  { id: 'support', label: 'Student Support & Mentoring', icon: HeartHandshake, group: 'STUDENTS & EVIDENCE' },
  { id: 'roles_eligibility', label: 'Roles & Eligibility', icon: Briefcase, group: 'PLACEMENT OPERATIONS' },
  { id: 'drives_assessments', label: 'Drives & Assessments', icon: CalendarDays, group: 'PLACEMENT OPERATIONS' },
  { id: 'recruiters_comms', label: 'Recruiters & Communications', icon: Building, group: 'PLACEMENT OPERATIONS' },
  { id: 'review_appeals', label: 'Review & Appeals', icon: Scale, group: 'DECISIONS' },
  { id: 'analytics', label: 'Analytics & Reports', icon: BarChart2, group: 'INSIGHTS & GOVERNANCE' },
  { id: 'results', label: 'Mock Results', icon: FileSpreadsheet, group: 'INSIGHTS & GOVERNANCE' },
  { id: 'heatmap', label: 'Skill Heatmap', icon: Flame, group: 'INSIGHTS & GOVERNANCE' },
  { id: 'governance', label: 'Governance & Audit', icon: ShieldAlert, group: 'INSIGHTS & GOVERNANCE' },
  { id: 'settings_policies', label: 'Settings & Policies', icon: Settings, group: 'CONFIGURATION' },
];

const PAGE_ALIAS: Record<string, string> = {
  mentors: 'support',
  ai_queue: 'review_appeals',
  appeals: 'review_appeals',
  rules: 'roles_eligibility',
  requirements: 'roles_eligibility',
  drives: 'drives_assessments',
  mock_setup: 'drives_assessments',
  mock_interviews: 'drives_assessments',
  question_bank: 'drives_assessments',
  email_drives: 'drives_assessments',
  mail: 'recruiters_comms',
  recruiters: 'recruiters_comms',
  leaderboards: 'analytics',
  fairness: 'analytics',
  reports: 'analytics',
  at_risk: 'support',
  git_verify: 'verification',
  audit: 'governance',
  privacy_admin: 'governance',
  agent_log: 'governance',
  credentials: 'settings_policies',
};

export const TnpOfficerPortal: React.FC<{ activePage: string; onNavigate: (p: string) => void }> = ({
  activePage,
  onNavigate,
}) => {
  const [data, setData] = useState<TnpWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ msg: string; isError?: boolean } | null>(null);

  const showToast = (msg: string, isError = false) => {
    setToast({ msg, isError });
    setTimeout(() => setToast(null), 4000);
  };

  const loadWorkspace = async () => {
    try {
      const res = await apiRequest('/api/tnp/workspace');
      setData(res);
    } catch (err: any) {
      showToast(err?.message || 'Failed to load T&P Officer workspace.', true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkspace();
  }, []);

  if (loading && !data) {
    return (
      <div className="flex min-h-[320px] items-center justify-center gap-2 text-sm text-[var(--text-muted)]">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
        Loading T&amp;P Officer Command Center...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-sm text-rose-400">
        Unable to load T&amp;P Officer workspace. Please refresh or sign in again.
      </div>
    );
  }

  const resolvedPage = PAGE_ALIAS[activePage] || activePage || 'dashboard';
  const commonProps = {
    workspace: data,
    onRefresh: loadWorkspace,
    onNavigate,
    showToast,
  };

  return (
    <div className="space-y-4">
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 rounded-xl border px-4 py-2.5 text-xs font-semibold shadow-lg ${
            toast.isError
              ? 'border-rose-500/50 bg-rose-950/90 text-rose-200'
              : 'border-emerald-500/50 bg-emerald-950/90 text-emerald-200'
          }`}
        >
          {toast.msg}
        </div>
      )}

      {resolvedPage === 'dashboard' && <TnpDashboardPage {...commonProps} />}
      {resolvedPage === 'directory' && <TnpDirectoryPage {...commonProps} />}
      {resolvedPage === 'verification' && <TnpVerificationPage {...commonProps} />}
      {resolvedPage === 'support' && <TnpSupportPage {...commonProps} />}
      {resolvedPage === 'roles_eligibility' && <TnpRolesEligibilityPage {...commonProps} />}
      {resolvedPage === 'drives_assessments' && <TnpDrivesAssessmentsPage {...commonProps} />}
      {resolvedPage === 'recruiters_comms' && <TnpRecruitersCommsPage {...commonProps} />}
      {resolvedPage === 'review_appeals' && <TnpReviewAppealsPage {...commonProps} />}
      {resolvedPage === 'analytics' && <TnpAnalyticsReportsPage {...commonProps} />}
      {resolvedPage === 'results' && <MockResultsPanel onMessage={(m) => showToast(m)} />}
      {resolvedPage === 'heatmap' && (
        <HeatmapPage onMessage={(m, kind) => showToast(m, kind === 'error')} />
      )}
      {resolvedPage === 'governance' && <TnpGovernanceAuditPage {...commonProps} />}
      {resolvedPage === 'settings_policies' && <TnpSettingsPoliciesPage {...commonProps} />}
    </div>
  );
};
