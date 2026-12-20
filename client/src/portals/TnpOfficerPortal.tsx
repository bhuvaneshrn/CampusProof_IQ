import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Briefcase,
  Scale,
  BarChart2,
  Loader2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { TnpWorkspace } from '../components/tnp/types';
import { TnpDashboardPage } from '../components/tnp/TnpDashboardPage';
import { TnpStudentsEvidenceHub } from '../components/tnp/TnpStudentsEvidenceHub';
import { TnpPlacementManagementHub, PLACEMENT_PAGES } from '../components/tnp/TnpPlacementManagementHub';
import { TnpReviewAppealsPage } from '../components/tnp/TnpReviewAppealsPage';
import { TnpAnalyticsGovernanceHub, ANALYTICS_PAGES } from '../components/tnp/TnpAnalyticsGovernanceHub';

export const TNP_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'students', label: 'Students & Evidence', icon: Users, match: ['directory', 'verification', 'support', 'mentors', 'at_risk', 'git_verify'] },
  { id: 'placement', label: 'Placement Management', icon: Briefcase, match: ['roles_eligibility', 'drives_assessments', 'recruiters_comms'] },
  { id: 'review_appeals', label: 'Review & Appeals', icon: Scale },
  { id: 'analytics_governance', label: 'Analytics & Governance', icon: BarChart2, match: ['analytics', 'results', 'heatmap', 'governance'] },
];

const PAGE_ALIAS: Record<string, string> = {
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
  audit: 'governance',
  privacy_admin: 'governance',
  agent_log: 'governance',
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
      {(resolvedPage === 'students' || ['directory', 'verification', 'support', 'mentors', 'at_risk', 'git_verify'].includes(resolvedPage)) && (
        <TnpStudentsEvidenceHub {...commonProps} activePage={resolvedPage} />
      )}
      {(resolvedPage === 'placement' || PLACEMENT_PAGES.includes(resolvedPage)) && (
        <TnpPlacementManagementHub {...commonProps} activePage={resolvedPage} />
      )}
      {resolvedPage === 'review_appeals' && <TnpReviewAppealsPage {...commonProps} />}
      {(resolvedPage === 'analytics_governance' || ANALYTICS_PAGES.includes(resolvedPage)) && (
        <TnpAnalyticsGovernanceHub {...commonProps} activePage={resolvedPage} />
      )}
    </div>
  );
};
