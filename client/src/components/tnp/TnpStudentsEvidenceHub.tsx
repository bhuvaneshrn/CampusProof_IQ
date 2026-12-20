import React, { useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  CheckSquare,
  HeartHandshake,
  ShieldCheck,
  Clock,
  TrendingUp,
  ArrowRight,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { TnpCommonProps } from './types';
import { TnpDirectoryPage } from './TnpDirectoryPage';
import { TnpVerificationPage } from './TnpVerificationPage';
import { TnpSupportPage } from './TnpSupportPage';

export type StudentsHubTab = 'overview' | 'directory' | 'verification' | 'support';

const TABS: Array<{ id: StudentsHubTab; label: string; icon: React.ElementType }> = [
  { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'directory', label: 'Student Directory', icon: Users },
  { id: 'verification', label: 'Evidence & Verification', icon: CheckSquare },
  { id: 'support', label: 'Student Support', icon: HeartHandshake },
];

/** Maps a portal page id (including legacy aliases) to a hub tab. */
export function hubTabForPage(page: string): StudentsHubTab {
  switch (page) {
    case 'directory':
      return 'directory';
    case 'verification':
    case 'git_verify':
      return 'verification';
    case 'support':
    case 'mentors':
    case 'at_risk':
      return 'support';
    default:
      return 'overview';
  }
}

const EVIDENCE_STATUSES: Array<{ key: string; label: string; bar: string }> = [
  { key: 'Verified', label: 'Verified', bar: 'bg-emerald-500' },
  { key: 'Pending', label: 'Pending', bar: 'bg-amber-500' },
  { key: 'Needs Info', label: 'Needs info', bar: 'bg-sky-500' },
  { key: 'Rejected', label: 'Rejected', bar: 'bg-rose-500' },
];

const Stat: React.FC<{
  label: string;
  value: React.ReactNode;
  sub?: string;
  icon: React.ElementType;
  onClick?: () => void;
}> = ({ label, value, sub, icon: Icon, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-left transition hover:border-[var(--accent)]"
  >
    <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
      <span>{label}</span>
      <Icon className="h-4 w-4 text-[var(--accent)]" />
    </div>
    <div className="mt-2 text-2xl font-bold text-[var(--text-main)]">{value}</div>
    {sub && <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">{sub}</div>}
  </button>
);

const Card: React.FC<{ title: string; action?: React.ReactNode; children: React.ReactNode }> = ({
  title,
  action,
  children,
}) => (
  <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
    <div className="mb-3 flex items-center justify-between">
      <h3 className="text-sm font-semibold text-[var(--text-main)]">{title}</h3>
      {action}
    </div>
    {children}
  </div>
);

const Overview: React.FC<TnpCommonProps & { goTo: (t: StudentsHubTab) => void }> = ({
  workspace,
  goTo,
}) => {
  const students = workspace.students || [];
  const evidence = workspace.evidence || [];
  const supportSignals = workspace.supportSignals || [];
  const kpis = workspace.kpis || {};

  const evidenceCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    evidence.forEach((e) => {
      const s = String(e.status || 'Pending');
      counts[s] = (counts[s] || 0) + 1;
    });
    return counts;
  }, [evidence]);

  const avgReadiness = students.length
    ? Math.round(students.reduce((a, s) => a + Number(s.readiness_score || 0), 0) / students.length)
    : 0;

  const branchData = useMemo(() => {
    const map = new Map<string, { total: number; readiness: number; verified: number }>();
    students.forEach((s) => {
      const b = String(s.branch || 'Other');
      const row = map.get(b) || { total: 0, readiness: 0, verified: 0 };
      row.total += 1;
      row.readiness += Number(s.readiness_score || 0);
      row.verified += Number(s.verifiedSkillsCount || 0);
      map.set(b, row);
    });
    return Array.from(map.entries())
      .map(([branch, r]) => ({
        branch,
        students: r.total,
        readiness: Math.round(r.readiness / Math.max(1, r.total)),
      }))
      .sort((a, b) => b.students - a.students)
      .slice(0, 10);
  }, [students]);

  const pending = (evidenceCounts['Pending'] || 0) + (evidenceCounts['Needs Info'] || 0);
  const noVerified = students.filter((s) => Number(s.verifiedSkillsCount || 0) === 0).length;
  const evidenceTotal = Math.max(1, evidence.length);
  const queue = evidence.filter((e) => e.status === 'Pending').slice(0, 5);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Students"
          value={students.length}
          sub={`${students.filter((s) => s.placement_status === 'placed').length} placed`}
          icon={Users}
          onClick={() => goTo('directory')}
        />
        <Stat
          label="Verified skill coverage"
          value={`${kpis.verifiedSkillCoverage ?? 0}%`}
          sub={`${noVerified} students with none verified`}
          icon={ShieldCheck}
          onClick={() => goTo('verification')}
        />
        <Stat
          label="Awaiting review"
          value={pending}
          sub={`${evidenceCounts['Needs Info'] || 0} need clarification`}
          icon={Clock}
          onClick={() => goTo('verification')}
        />
        <Stat
          label="Need support"
          value={supportSignals.length}
          sub={`Avg readiness ${avgReadiness}%`}
          icon={HeartHandshake}
          onClick={() => goTo('support')}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <Card title="Cohort by branch · average readiness">
            {branchData.length ? (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={branchData} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                    <XAxis dataKey="branch" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                    <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                    <Tooltip
                      contentStyle={{
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--border)',
                        borderRadius: 8,
                        fontSize: 12,
                      }}
                    />
                    <Bar dataKey="students" name="Students" fill="var(--accent)" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="readiness" name="Avg readiness %" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="py-10 text-center text-xs text-[var(--text-muted)]">No student data yet.</p>
            )}
          </Card>
        </div>

        <div className="lg:col-span-2">
          <Card
            title="Evidence status"
            action={
              <button
                onClick={() => goTo('verification')}
                className="flex items-center gap-1 text-[11px] font-semibold text-[var(--accent)] hover:underline"
              >
                Open queue <ArrowRight className="h-3 w-3" />
              </button>
            }
          >
            <div className="flex h-2.5 overflow-hidden rounded-full bg-[var(--bg-main)]">
              {EVIDENCE_STATUSES.map((s) => (
                <div
                  key={s.key}
                  className={s.bar}
                  style={{ width: `${((evidenceCounts[s.key] || 0) / evidenceTotal) * 100}%` }}
                />
              ))}
            </div>
            <ul className="mt-4 space-y-2 text-xs">
              {EVIDENCE_STATUSES.map((s) => (
                <li key={s.key} className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-[var(--text-muted)]">
                    <span className={`h-2 w-2 rounded-full ${s.bar}`} />
                    {s.label}
                  </span>
                  <span className="font-semibold text-[var(--text-main)]">{evidenceCounts[s.key] || 0}</span>
                </li>
              ))}
              <li className="flex items-center justify-between border-t border-[var(--border)] pt-2">
                <span className="text-[var(--text-muted)]">Total submitted</span>
                <span className="font-semibold text-[var(--text-main)]">{evidence.length}</span>
              </li>
            </ul>
          </Card>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card
          title="Next in verification queue"
          action={
            <button
              onClick={() => goTo('verification')}
              className="text-[11px] font-semibold text-[var(--accent)] hover:underline"
            >
              View all
            </button>
          }
        >
          {queue.length ? (
            <ul className="divide-y divide-[var(--border)] text-xs">
              {queue.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--text-main)]">
                      {e.title || e.type || 'Evidence'}
                    </div>
                    <div className="truncate text-[var(--text-muted)]">{e.student_name || 'Student'}</div>
                  </div>
                  <span className="shrink-0 rounded bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-500">
                    {e.type || 'Pending'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-6 text-center text-xs text-[var(--text-muted)]">Nothing waiting for review.</p>
          )}
        </Card>

        <Card
          title="Students needing support"
          action={
            <button
              onClick={() => goTo('support')}
              className="text-[11px] font-semibold text-[var(--accent)] hover:underline"
            >
              View all
            </button>
          }
        >
          {supportSignals.length ? (
            <ul className="divide-y divide-[var(--border)] text-xs">
              {supportSignals.slice(0, 5).map((sig) => (
                <li key={sig.studentId} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--text-main)]">
                      {sig.name} <span className="text-[var(--text-muted)]">· {sig.branch}</span>
                    </div>
                    <div className="truncate text-[var(--text-muted)]">
                      {(sig.factors || []).slice(0, 2).join(', ') || 'Flagged'}
                    </div>
                  </div>
                  <span className="shrink-0 rounded bg-rose-500/15 px-2 py-0.5 font-semibold text-rose-500">
                    {sig.readiness}%
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center justify-center gap-1.5 py-6 text-xs text-[var(--text-muted)]">
              <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />
              All students meet readiness thresholds.
            </p>
          )}
        </Card>
      </div>

    </div>
  );
};

export const TnpStudentsEvidenceHub: React.FC<TnpCommonProps & { activePage: string }> = ({
  activePage,
  ...props
}) => {
  const [tab, setTab] = useState<StudentsHubTab>(hubTabForPage(activePage));

  // Deep links (e.g. onNavigate('verification') from other pages) pick the tab.
  useEffect(() => {
    setTab(hubTabForPage(activePage));
  }, [activePage]);

  // Child pages call onNavigate('directory' | 'verification' | 'support'); keep those inside the hub.
  const onNavigate = (target: string) => {
    if (['directory', 'verification', 'support', 'git_verify', 'mentors', 'at_risk'].includes(target)) {
      setTab(hubTabForPage(target));
    } else {
      props.onNavigate(target);
    }
  };
  const common = { ...props, onNavigate };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-bold text-[var(--text-main)]">Students &amp; Evidence</h2>
        <p className="text-xs text-[var(--text-muted)]">
          Cohort health, evidence verification and student support in one place.
        </p>
      </div>

      <div role="tablist" className="inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-1">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className="tab-pill" data-active={active}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'overview' && <Overview {...common} goTo={setTab} />}
      {tab === 'directory' && <TnpDirectoryPage {...common} />}
      {tab === 'verification' && <TnpVerificationPage {...common} />}
      {tab === 'support' && <TnpSupportPage {...common} />}
    </div>
  );
};
