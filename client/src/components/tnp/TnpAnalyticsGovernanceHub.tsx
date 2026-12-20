import React, { useEffect, useState } from 'react';
import { TnpCommonProps } from './types';
import { TnpAnalyticsReportsPage } from './TnpAnalyticsReportsPage';
import { TnpGovernanceAuditPage } from './TnpGovernanceAuditPage';
import { MockResultsPanel } from '../MockResultsPanel';
import { HeatmapPage } from '../HeatmapPage';

export type AnalyticsHubTab = 'analytics' | 'results' | 'heatmap' | 'governance';

export const ANALYTICS_PAGES: string[] = ['analytics', 'results', 'heatmap', 'governance'];

const TABS: Array<{ id: AnalyticsHubTab; label: string }> = [
  { id: 'analytics', label: 'Analytics & Reports' },
  { id: 'results', label: 'Mock Results' },
  { id: 'heatmap', label: 'Skill Heatmap' },
  { id: 'governance', label: 'Governance & Audit' },
];

const asTab = (page: string): AnalyticsHubTab =>
  (ANALYTICS_PAGES.includes(page) ? page : 'analytics') as AnalyticsHubTab;

export const TnpAnalyticsGovernanceHub: React.FC<TnpCommonProps & { activePage: string }> = ({
  activePage,
  ...props
}) => {
  const [tab, setTab] = useState<AnalyticsHubTab>(asTab(activePage));

  useEffect(() => {
    setTab(asTab(activePage));
  }, [activePage]);

  const onNavigate = (target: string) => {
    if (ANALYTICS_PAGES.includes(target)) setTab(asTab(target));
    else props.onNavigate(target);
  };
  const common = { ...props, onNavigate };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-bold text-[var(--text-main)]">Analytics &amp; Governance</h2>
        <p className="text-xs text-[var(--text-muted)]">
          Placement insights, exports, privacy controls and the audit trail.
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

      {tab === 'analytics' && <TnpAnalyticsReportsPage {...common} />}
      {tab === 'results' && <MockResultsPanel onMessage={(m) => props.showToast(m)} />}
      {tab === 'heatmap' && (
        <HeatmapPage onMessage={(m, kind) => props.showToast(m, kind === 'error')} />
      )}
      {tab === 'governance' && <TnpGovernanceAuditPage {...common} />}
    </div>
  );
};
