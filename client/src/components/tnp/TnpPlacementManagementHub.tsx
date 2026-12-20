import React, { useEffect, useState } from 'react';
import { TnpCommonProps } from './types';
import { TnpRolesEligibilityPage } from './TnpRolesEligibilityPage';
import { TnpDrivesAssessmentsPage } from './TnpDrivesAssessmentsPage';
import { TnpRecruitersCommsPage } from './TnpRecruitersCommsPage';

export type PlacementHubTab = 'roles_eligibility' | 'drives_assessments' | 'recruiters_comms';

export const PLACEMENT_PAGES: string[] = ['roles_eligibility', 'drives_assessments', 'recruiters_comms'];

const TABS: Array<{ id: PlacementHubTab; label: string }> = [
  { id: 'roles_eligibility', label: 'Roles & Eligibility' },
  { id: 'drives_assessments', label: 'Drives & Assessments' },
  { id: 'recruiters_comms', label: 'Recruiters & Communications' },
];

const asTab = (page: string): PlacementHubTab =>
  (PLACEMENT_PAGES.includes(page) ? page : 'roles_eligibility') as PlacementHubTab;

export const TnpPlacementManagementHub: React.FC<TnpCommonProps & { activePage: string }> = ({
  activePage,
  ...props
}) => {
  const [tab, setTab] = useState<PlacementHubTab>(asTab(activePage));

  useEffect(() => {
    setTab(asTab(activePage));
  }, [activePage]);

  const onNavigate = (target: string) => {
    if (PLACEMENT_PAGES.includes(target)) setTab(asTab(target));
    else props.onNavigate(target);
  };
  const common = { ...props, onNavigate };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-bold text-[var(--text-main)]">Placement Management</h2>
        <p className="text-xs text-[var(--text-muted)]">
          Eligibility rules, drives and assessments, and recruiter communication.
        </p>
      </div>

      <div
        role="tablist"
        className="inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-1"
      >
        {TABS.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className="tab-pill" data-active={active}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'roles_eligibility' && <TnpRolesEligibilityPage {...common} />}
      {tab === 'drives_assessments' && <TnpDrivesAssessmentsPage {...common} />}
      {tab === 'recruiters_comms' && <TnpRecruitersCommsPage {...common} />}
    </div>
  );
};
