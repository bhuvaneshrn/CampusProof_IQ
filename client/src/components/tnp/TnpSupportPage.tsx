import React, { useState } from 'react';
import { HeartHandshake, Users, AlertCircle, CheckCircle2, TrendingUp } from 'lucide-react';
import { TnpCommonProps } from './types';
import { MentorsAndInterventionsPanel } from '../PlacementOpsPanels';

export const TnpSupportPage: React.FC<TnpCommonProps> = ({
  workspace,
  onNavigate,
}) => {
  const [subTab, setSubTab] = useState<'cases' | 'mentors'>('cases');
  const supportSignals = workspace.supportSignals || [];
  const students = workspace.students || [];

  const backlogStudents = students.filter((s) => Number(s.backlogs || 0) > 0).length;
  const lowReadiness = students.filter((s) => Number(s.readiness_score || 0) < 70).length;
  const lowSkills = students.filter((s) => Number(s.verifiedSkillsCount || 0) < 2).length;

  return (
    <div className="space-y-5">
      {/* 6 Overview KPI Cards */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'Flagged for Support', val: supportSignals.length, icon: HeartHandshake, cls: 'text-rose-400' },
          { label: 'Readiness < 70%', val: lowReadiness, icon: AlertCircle, cls: 'text-amber-400' },
          { label: 'Active Backlogs', val: backlogStudents, icon: AlertCircle, cls: 'text-orange-400' },
          { label: '< 2 Verified Skills', val: lowSkills, icon: Users, cls: 'text-blue-400' },
          { label: 'Total Cohort', val: students.length, icon: CheckCircle2, cls: 'text-emerald-400' },
          { label: 'Avg Readiness', val: `${Math.round(students.reduce((acc, s) => acc + Number(s.readiness_score || 0), 0) / Math.max(1, students.length))}%`, icon: TrendingUp, cls: 'text-[var(--accent)]' },
        ].map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.label} className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>{k.label}</span>
                <Icon className={`h-3.5 w-3.5 ${k.cls}`} />
              </div>
              <div className={`mt-1 text-xl font-bold ${k.cls}`}>{k.val}</div>
            </div>
          );
        })}
      </div>

      {/* Sub-navigation */}
      <div className="flex gap-2 border-b border-[var(--border)] pb-3">
        <button
          onClick={() => setSubTab('cases')}
          className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
            subTab === 'cases'
              ? 'bg-[var(--accent)] text-white'
              : 'border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-muted)]'
          }`}
        >
          At-Risk Support Cases ({supportSignals.length})
        </button>
        <button
          onClick={() => setSubTab('mentors')}
          className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
            subTab === 'mentors'
              ? 'bg-[var(--accent)] text-white'
              : 'border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-muted)]'
          }`}
        >
          Mentor Directory, Allocation &amp; Interventions
        </button>
      </div>

      {subTab === 'cases' && (
        <div className="space-y-3">
          <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-3 text-xs text-[var(--text-main)]">
            Supportive Intervention Policy: Signals identify skill gaps, backlog pressure, or mock readiness thresholds with explicit evidence so mentors can provide targeted coaching.
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {supportSignals.map((sig) => (
              <div
                key={sig.studentId}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-sm font-bold text-[var(--text-main)]">{sig.name}</span>
                    <span className="ml-2 text-[var(--text-muted)]">({sig.branch})</span>
                  </div>
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-400">
                    Readiness {sig.readiness}%
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(sig.factors || []).map((f: string) => (
                    <span key={f} className="rounded bg-rose-500/15 px-2 py-0.5 text-[11px] text-rose-400">
                      {f}
                    </span>
                  ))}
                </div>
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={() => setSubTab('mentors')}
                    className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[11px] font-semibold text-white"
                  >
                    Open Intervention &amp; Mentor Workspace
                  </button>
                  <button
                    onClick={() => onNavigate('directory')}
                    className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-[11px] text-[var(--text-main)]"
                  >
                    View Student Profile
                  </button>
                </div>
              </div>
            ))}
            {supportSignals.length === 0 && (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-6 text-center text-xs text-[var(--text-muted)]">
                All students currently meet readiness thresholds.
              </div>
            )}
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
