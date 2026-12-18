import React, { useState } from 'react';
import {
  BarChart2,
  Flame,
  Award,
  FileSpreadsheet,
  Download,
  Scale,
} from 'lucide-react';
import { TnpCommonProps } from './types';
import { PlacementAnalyticsPanel, LeaderboardsPanel } from '../PlacementOpsPanels';
import { downloadFile } from '../../lib/api';

export const TnpAnalyticsReportsPage: React.FC<TnpCommonProps> = ({
  workspace,
  showToast,
}) => {
  const [subTab, setSubTab] = useState<'analytics' | 'heatmap' | 'fairness' | 'leaderboards' | 'exports'>('analytics');

  const cohortHeatmap = workspace.cohortHeatmap || [];
  const fairness = workspace.fairness || {};

  const handleDownload = async (url: string, filename: string) => {
    try {
      await downloadFile(url, filename);
      showToast(`Downloaded ${filename}.`);
    } catch (err: any) {
      showToast(err?.message || `Failed to download ${filename}.`, true);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-3">
        {[
          { id: 'analytics', label: 'Placement Analytics & Batch Forecast', icon: BarChart2 },
          { id: 'heatmap', label: 'Cohort Skill-Gap Heatmap', icon: Flame },
          { id: 'fairness', label: 'Fairness & Parity Diagnostic', icon: Scale },
          { id: 'leaderboards', label: 'Annual Leaderboards', icon: Award },
          { id: 'exports', label: 'NAAC / NIRF & Export Centre', icon: FileSpreadsheet },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as any)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                subTab === t.id
                  ? 'bg-[var(--accent)] text-white'
                  : 'border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-muted)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {subTab === 'analytics' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
          <PlacementAnalyticsPanel />
        </div>
      )}

      {subTab === 'heatmap' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 text-xs">
          <h3 className="mb-1 text-sm font-bold text-[var(--text-main)]">
            Cohort Skill Coverage vs. Industry JD Demand
          </h3>
          <p className="mb-4 text-[var(--text-muted)]">
            Measured from verified student skills and ingested college job descriptions.
          </p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {cohortHeatmap.map((item) => (
              <div key={item.skill} className="rounded-xl border border-[var(--border)] bg-[var(--bg-main)] p-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[var(--text-main)]">{item.skill}</span>
                  <span className="rounded bg-rose-500/15 px-2 py-0.5 font-semibold text-rose-400">
                    Gap {item.gapPct}%
                  </span>
                </div>
                <div className="mt-2 flex justify-between text-[var(--text-muted)]">
                  <span>Verified: {item.cohortVerifiedPct}%</span>
                  <span>JD Demand: {item.industryDemandPct}%</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'fairness' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 text-xs">
          <h3 className="text-sm font-bold text-[var(--text-main)]">Fairness &amp; Parity Diagnostic</h3>
          <p className="mt-1 text-[var(--text-muted)]">
            Monitors branch-wise shortlist parity and eligibility distribution across drives.
          </p>
          <pre className="mt-3 overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-3 text-[11px] text-[var(--text-main)]">
            {JSON.stringify(fairness, null, 2)}
          </pre>
        </div>
      )}

      {subTab === 'leaderboards' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
          <LeaderboardsPanel />
        </div>
      )}

      {subTab === 'exports' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
            <h4 className="text-sm font-bold text-[var(--text-main)]">NAAC / NIRF Accreditation PDF</h4>
            <p className="mt-1 text-[var(--text-muted)]">
              Official placement summary, branch outcomes, and verified skill coverage report.
            </p>
            <button
              onClick={() => handleDownload('/api/reports/naac-pdf', 'CampusProof_NAAC_Report.pdf')}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-2 font-semibold text-white"
            >
              <Download className="h-3.5 w-3.5" /> Download NAAC PDF
            </button>
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
            <h4 className="text-sm font-bold text-[var(--text-main)]">Consolidated Placement Report (Excel)</h4>
            <p className="mt-1 text-[var(--text-muted)]">
              Full student roster, placement statuses, packages, and verified skills workbook.
            </p>
            <button
              onClick={() => handleDownload('/api/tnp/reports/consolidated?format=xlsx', 'Consolidated_Placement_Report.xlsx')}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 font-semibold text-white"
            >
              <Download className="h-3.5 w-3.5" /> Download Excel (.xlsx)
            </button>
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
            <h4 className="text-sm font-bold text-[var(--text-main)]">Consolidated Placement Report (PDF)</h4>
            <p className="mt-1 text-[var(--text-muted)]">
              Formatted college-wide placement report ready for principal &amp; board review.
            </p>
            <button
              onClick={() => handleDownload('/api/tnp/reports/consolidated?format=pdf', 'Consolidated_Placement_Report.pdf')}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 font-semibold text-white"
            >
              <Download className="h-3.5 w-3.5" /> Download PDF
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
