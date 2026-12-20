import React, { useState } from 'react';
import { TnpCommonProps } from './types';
import { MentorsAndInterventionsPanel } from '../PlacementOpsPanels';

export const TnpSupportPage: React.FC<TnpCommonProps> = ({ workspace }) => {
  const [subTab, setSubTab] = useState<'cases' | 'mentors'>('cases');
  const supportSignals = workspace.supportSignals || [];
  const students = workspace.students || [];

  const tabs = [
    { id: 'cases', label: `Flagged students (${supportSignals.length})` },
    { id: 'mentors', label: 'Mentors & interventions' },
  ] as const;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1 border-b border-[var(--border)]">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id)}
            className="tab-line" data-active={subTab === t.id}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'cases' && (
        <div className="space-y-3">
          <p className="text-xs text-[var(--text-muted)]">
            Students below the readiness threshold or with active backlogs. Flags are advisory and meant to prompt
            supportive coaching.
          </p>
          <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border)] bg-[var(--bg-main)] text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-3 font-medium">Student</th>
                  <th className="px-4 py-3 font-medium">Readiness</th>
                  <th className="px-4 py-3 font-medium">Reasons</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {supportSignals.map((sig) => (
                  <tr key={sig.studentId}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[var(--text-main)]">{sig.name}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{sig.branch}</div>
                    </td>
                    <td className="px-4 py-3 font-semibold text-[var(--text-main)]">{sig.readiness}%</td>
                    <td className="px-4 py-3 text-[var(--text-muted)]">{(sig.factors || []).join(' · ') || '—'}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => setSubTab('mentors')}
                        className="text-[11px] font-semibold text-[var(--accent)] hover:underline"
                      >
                        Start intervention
                      </button>
                    </td>
                  </tr>
                ))}
                {supportSignals.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-10 text-center text-[var(--text-muted)]">
                      All students currently meet readiness thresholds.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'mentors' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
          <MentorsAndInterventionsPanel students={students as any} />
        </div>
      )}
    </div>
  );
};
