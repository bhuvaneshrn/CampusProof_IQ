import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { TnpCommonProps } from './types';
import { PlacementAnalyticsPanel, LeaderboardsPanel } from '../PlacementOpsPanels';
import { downloadFile } from '../../lib/api';

export const TnpAnalyticsReportsPage: React.FC<TnpCommonProps> = ({
  workspace,
  showToast,
}) => {
  const [subTab, setSubTab] = useState<'analytics' | 'fairness' | 'leaderboards' | 'exports'>('analytics');

  const fairness = workspace.fairness || {};

  const flatten = (obj: any, prefix = ''): Array<[string, string]> =>
    Object.entries(obj || {}).flatMap(([k, v]) => {
      const label = (prefix ? `${prefix} · ` : '') + k.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim();
      if (Array.isArray(v)) return [[label, v.length ? v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ') : '—']];
      if (v && typeof v === 'object') return flatten(v, label);
      return [[label, v === null || v === undefined || v === '' ? '—' : String(v)]];
    });
  const fairnessRows = flatten(fairness);

  const exportsList = [
    { title: 'NAAC / NIRF accreditation report', note: 'PDF · placement summary, branch outcomes, verified skill coverage', url: '/api/reports/naac-pdf', file: 'CampusProof_NAAC_Report.pdf' },
    { title: 'Consolidated placement report', note: 'Excel · full roster, statuses, packages, verified skills', url: '/api/tnp/reports/consolidated?format=xlsx', file: 'Consolidated_Placement_Report.xlsx' },
    { title: 'Consolidated placement report', note: 'PDF · college-wide, ready for principal and board review', url: '/api/tnp/reports/consolidated?format=pdf', file: 'Consolidated_Placement_Report.pdf' },
  ];

  const handleDownload = async (url: string, filename: string) => {
    try {
      await downloadFile(url, filename);
      showToast(`Downloaded ${filename}.`);
    } catch (err: any) {
      showToast(err?.message || `Failed to download ${filename}.`, true);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1 border-b border-[var(--border)]">
        {[
          { id: 'analytics', label: 'Placement analytics' },
          { id: 'fairness', label: 'Fairness' },
          { id: 'leaderboards', label: 'Leaderboards' },
          { id: 'exports', label: 'Reports & exports' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id as any)}
            className="tab-line" data-active={subTab === t.id}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'analytics' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
          <PlacementAnalyticsPanel />
        </div>
      )}

      {subTab === 'fairness' && (
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 text-xs">
          <p className="text-[var(--text-muted)]">
            Branch-wise shortlist parity and eligibility distribution across drives.
          </p>
          {fairnessRows.length ? (
            <dl className="divide-y divide-[var(--border)]">
              {fairnessRows.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 py-2">
                  <dt className="capitalize text-[var(--text-muted)]">{k}</dt>
                  <dd className="text-right font-medium text-[var(--text-main)]">{v}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="py-6 text-center text-[var(--text-muted)]">No fairness data yet.</p>
          )}
        </div>
      )}

      {subTab === 'leaderboards' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
          <LeaderboardsPanel />
        </div>
      )}

      {subTab === 'exports' && (
        <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] text-xs">
          {exportsList.map((e) => (
            <div key={e.url} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div>
                <div className="text-sm font-semibold text-[var(--text-main)]">{e.title}</div>
                <div className="mt-0.5 text-[var(--text-muted)]">{e.note}</div>
              </div>
              <button
                onClick={() => handleDownload(e.url, e.file)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-2 font-semibold text-white"
              >
                <Download className="h-3.5 w-3.5" /> Download
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
