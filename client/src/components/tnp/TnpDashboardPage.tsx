import React, { useMemo, useState } from 'react';
import {
  Users,
  ShieldCheck,
  Clock,
  Briefcase,
  CheckCircle2,
  HeartHandshake,
  Award,
  TrendingUp,
  AlertTriangle,
  Sparkles,
  RefreshCw,
  ArrowRight,
  Building2,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Legend,
} from 'recharts';
import { TnpCommonProps } from './types';

export const TnpDashboardPage: React.FC<TnpCommonProps> = ({
  workspace,
  onRefresh,
  onNavigate,
}) => {
  const [academicYear, setAcademicYear] = useState('2026-27');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [driveStatusFilter, setDriveStatusFilter] = useState('ALL');

  const kpis = workspace.kpis || {};
  const students = workspace.students || [];
  const drives = workspace.drives || [];
  const evidence = workspace.evidence || [];
  const supportSignals = workspace.supportSignals || [];
  const auditLogs = workspace.auditLogs || [];
  const cohortHeatmap = workspace.cohortHeatmap || [];
  const branchBreakdown = workspace.branchBreakdown || [];
  const funnel = workspace.placementFunnel || {
    eligible: 0,
    applied: 0,
    shortlisted: 0,
    interviewed: 0,
    offered: 0,
    joined: 0,
  };

  const branches = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => s.branch && set.add(String(s.branch)));
    return ['ALL', ...Array.from(set).sort()];
  }, [students]);

  const filteredStudents = useMemo(() => {
    return students.filter((s) => deptFilter === 'ALL' || s.branch === deptFilter);
  }, [students, deptFilter]);

  const filteredDrives = useMemo(() => {
    return drives.filter((d) => {
      const st = String(d.computedStatus || d.status || '').toLowerCase();
      return driveStatusFilter === 'ALL' || st === driveStatusFilter.toLowerCase();
    });
  }, [drives, driveStatusFilter]);

  const pendingEvidenceCount = evidence.filter((e) => e.status === 'Pending').length;
  const eligibleStudentsCount = filteredStudents.filter(
    (s) => Number(s.cgpa || 0) >= 6.5 && Number(s.backlogs || 0) === 0
  ).length;
  const offeredCount = (workspace.applications || []).filter((a) =>
    ['offered', 'joined'].includes(String(a.stage || '').toLowerCase())
  ).length;

  const kpiCards = [
    {
      label: 'Total Students',
      value: filteredStudents.length,
      sub: `${filteredStudents.filter((s) => s.placement_status === 'placed').length} placed • ${filteredStudents.filter((s) => s.placement_status !== 'placed').length} unplaced`,
      icon: Users,
      color: 'text-blue-400',
      target: 'directory',
    },
    {
      label: 'Verified Skill Coverage',
      value: `${kpis.verifiedSkillCoverage ?? 0}%`,
      sub: 'Verified skills / total declared skills',
      icon: ShieldCheck,
      color: 'text-emerald-400',
      target: 'verification',
    },
    {
      label: 'Pending Verification',
      value: pendingEvidenceCount,
      sub: `${evidence.filter((e) => e.status === 'Needs Info').length} awaiting clarification`,
      icon: Clock,
      color: 'text-amber-400',
      target: 'verification',
    },
    {
      label: 'Active Placement Drives',
      value: filteredDrives.length,
      sub: `${(workspace.mockDrives || []).length} mock drives configured`,
      icon: Briefcase,
      color: 'text-indigo-400',
      target: 'drives_assessments',
    },
    {
      label: 'Eligible Students',
      value: eligibleStudentsCount,
      sub: 'CGPA ≥ 6.5 & 0 active backlogs',
      icon: CheckCircle2,
      color: 'text-cyan-400',
      target: 'roles_eligibility',
    },
    {
      label: 'Students in Intervention',
      value: supportSignals.length,
      sub: 'Readiness < 70% or active backlogs',
      icon: HeartHandshake,
      color: 'text-rose-400',
      target: 'support',
    },
    {
      label: 'Offers Received',
      value: offeredCount || kpis.placedCount || 0,
      sub: `Avg package: ${kpis.avgPackageLpa ? `${kpis.avgPackageLpa} LPA` : '—'}`,
      icon: Award,
      color: 'text-purple-400',
      target: 'analytics',
    },
    {
      label: 'Placement Rate',
      value: `${kpis.placementRate ?? 0}%`,
      sub: `${kpis.placedCount ?? 0} of ${kpis.totalStudents ?? 0} students`,
      icon: TrendingUp,
      color: 'text-emerald-400',
      target: 'analytics',
    },
  ];

  const funnelRows = [
    { stage: 'Eligible', count: funnel.eligible, color: 'bg-blue-500' },
    { stage: 'Applied', count: funnel.applied, color: 'bg-indigo-500' },
    { stage: 'Shortlisted', count: funnel.shortlisted, color: 'bg-cyan-500' },
    { stage: 'Interviewed', count: funnel.interviewed, color: 'bg-amber-500' },
    { stage: 'Offered', count: funnel.offered, color: 'bg-emerald-500' },
    { stage: 'Joined', count: funnel.joined, color: 'bg-green-600' },
  ];
  const maxFunnel = Math.max(1, ...funnelRows.map((r) => r.count));

  const branchChartData = branchBreakdown
    .filter((b) => deptFilter === 'ALL' || b.branch === deptFilter)
    .map((b) => ({
      branch: b.branch,
      PlacementPct: Number(b.placementRate ?? b.placedPct ?? 0),
      AvgReadiness: Number(b.avgReadiness ?? 0),
      Total: Number(b.totalStudents ?? b.total ?? 0),
    }));

  return (
    <div className="space-y-6">
      {/* Header + Global Cohort Filters */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
            <Building2 className="h-3.5 w-3.5" />
            <span>{workspace.college?.name || 'College T&P Cell'}</span>
            {workspace.college?.code && <span>• {workspace.college.code}</span>}
          </div>
          <h2 className="mt-1 text-xl font-bold text-[var(--text-main)]">
            T&amp;P Operations Command Dashboard
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Academic Year {academicYear} • Season: Campus Hiring • Metrics computed live from database records
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={academicYear}
            onChange={(e) => setAcademicYear(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-1.5 text-xs text-[var(--text-main)]"
            aria-label="Academic Year"
          >
            <option value="2026-27">AY 2026-27</option>
            <option value="2025-26">AY 2025-26</option>
          </select>
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-1.5 text-xs text-[var(--text-main)]"
            aria-label="Department Filter"
          >
            {branches.map((b) => (
              <option key={b} value={b}>
                {b === 'ALL' ? 'All Departments' : b}
              </option>
            ))}
          </select>
          <select
            value={driveStatusFilter}
            onChange={(e) => setDriveStatusFilter(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-1.5 text-xs text-[var(--text-main)]"
            aria-label="Drive Status Filter"
          >
            <option value="ALL">All Drive Statuses</option>
            <option value="upcoming">Upcoming</option>
            <option value="ongoing">Ongoing</option>
            <option value="completed">Completed</option>
          </select>
          <button
            onClick={() => onRefresh()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-1.5 text-xs font-medium text-[var(--text-main)] hover:bg-[var(--bg-elevated)]"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
      </div>

      {/* 8 KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.label}
              onClick={() => onNavigate(card.target)}
              className="group rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-left transition hover:border-[var(--accent)]"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--text-muted)]">{card.label}</span>
                <Icon className={`h-4 w-4 ${card.color}`} />
              </div>
              <div className="mt-2 text-2xl font-bold text-[var(--text-main)]">{card.value}</div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>{card.sub}</span>
                <ArrowRight className="h-3 w-3 opacity-0 transition group-hover:opacity-100" />
              </div>
            </button>
          );
        })}
      </div>

      {/* 4 Visualizations Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* 1. Department-wise Placement & Readiness */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
          <h3 className="text-sm font-semibold text-[var(--text-main)]">
            Department-wise Placement &amp; Readiness (%)
          </h3>
          <p className="mb-4 text-xs text-[var(--text-muted)]">
            Placement rate vs. canonical student readiness score per branch
          </p>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={branchChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="branch" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="PlacementPct" name="Placement %" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                <Bar dataKey="AvgReadiness" name="Avg Readiness %" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 2. Placement Funnel */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
          <h3 className="text-sm font-semibold text-[var(--text-main)]">Placement Conversion Funnel</h3>
          <p className="mb-4 text-xs text-[var(--text-muted)]">
            Eligible → Applied → Shortlisted → Interviewed → Offered → Joined
          </p>
          <div className="space-y-3">
            {funnelRows.map((row) => (
              <div key={row.stage} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-medium text-[var(--text-main)]">{row.stage}</span>
                  <span className="font-semibold text-[var(--text-muted)]">{row.count}</span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-main)]">
                  <div
                    className={`h-full rounded-full ${row.color}`}
                    style={{ width: `${Math.max(4, Math.round((row.count / maxFunnel) * 100))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 3. Cohort Skill-Gap Snapshot */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-main)]">
                Top Industry Skill Gaps
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Verified cohort coverage vs. ingested JD demand
              </p>
            </div>
            <button
              onClick={() => onNavigate('analytics')}
              className="text-xs font-medium text-[var(--accent)] hover:underline"
            >
              Full Heatmap →
            </button>
          </div>
          <div className="space-y-2.5">
            {cohortHeatmap.slice(0, 6).map((item) => (
              <div
                key={item.skill}
                className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-xs"
              >
                <span className="font-medium text-[var(--text-main)]">{item.skill}</span>
                <div className="flex items-center gap-3">
                  <span className="text-emerald-400">Verified: {item.cohortVerifiedPct}%</span>
                  <span className="text-blue-400">Demand: {item.industryDemandPct}%</span>
                  <span
                    className={`rounded px-1.5 py-0.5 font-semibold ${
                      Number(item.gapPct) > 20
                        ? 'bg-rose-500/15 text-rose-400'
                        : 'bg-amber-500/15 text-amber-400'
                    }`}
                  >
                    Gap {item.gapPct}%
                  </span>
                </div>
              </div>
            ))}
            {cohortHeatmap.length === 0 && (
              <p className="text-xs text-[var(--text-muted)]">
                Ingest JDs in Roles &amp; Eligibility to compute live skill-gap telemetry.
              </p>
            )}
          </div>
        </div>

        {/* 4. AI Intelligence Alerts & Quick Actions */}
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-[var(--text-main)]">
                  AI Intelligence &amp; Operational Alerts
                </h3>
              </div>
              <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-400">
                Advisory • Human Review Required
              </span>
            </div>
            <div className="mt-3 space-y-2 text-xs">
              {pendingEvidenceCount > 0 && (
                <div className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5">
                  <span className="text-[var(--text-main)]">
                    <AlertTriangle className="mr-1.5 inline h-3.5 w-3.5 text-amber-400" />
                    {pendingEvidenceCount} student evidence items awaiting officer verification
                  </span>
                  <button
                    onClick={() => onNavigate('verification')}
                    className="font-semibold text-[var(--accent)] hover:underline"
                  >
                    Review
                  </button>
                </div>
              )}
              {supportSignals.length > 0 && (
                <div className="flex items-center justify-between rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5">
                  <span className="text-[var(--text-main)]">
                    {supportSignals.length} students flagged for readiness &lt; 70% or active backlogs
                  </span>
                  <button
                    onClick={() => onNavigate('support')}
                    className="font-semibold text-[var(--accent)] hover:underline"
                  >
                    Assign Mentor
                  </button>
                </div>
              )}
              {(workspace.appeals || []).filter((a) => a.status === 'Pending').length > 0 && (
                <div className="flex items-center justify-between rounded-lg border border-blue-500/30 bg-blue-500/10 p-2.5">
                  <span className="text-[var(--text-main)]">
                    {(workspace.appeals || []).filter((a) => a.status === 'Pending').length} pending eligibility/verification appeals
                  </span>
                  <button
                    onClick={() => onNavigate('review_appeals')}
                    className="font-semibold text-[var(--accent)] hover:underline"
                  >
                    Decide
                  </button>
                </div>
              )}
            </div>
            <p className="mt-2 text-[10px] text-[var(--text-muted)]">
              Basis: Live DB counts • Confidence: Deterministic rules + AI triage • No automated rejections without officer sign-off.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
            <h3 className="mb-3 text-sm font-semibold text-[var(--text-main)]">Quick Actions</h3>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                onClick={() => onNavigate('drives_assessments')}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 font-medium text-[var(--text-main)] hover:border-[var(--accent)]"
              >
                + Create Drive / Mock
              </button>
              <button
                onClick={() => onNavigate('verification')}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 font-medium text-[var(--text-main)] hover:border-[var(--accent)]"
              >
                Verify Evidence Queue
              </button>
              <button
                onClick={() => onNavigate('recruiters_comms')}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 font-medium text-[var(--text-main)] hover:border-[var(--accent)]"
              >
                Send Targeted Broadcast
              </button>
              <button
                onClick={() => onNavigate('analytics')}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 font-medium text-[var(--text-main)] hover:border-[var(--accent)]"
              >
                Export NAAC / NIRF PDF
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Recent Activity Feed */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--text-main)]">Recent T&amp;P Activity</h3>
          <button
            onClick={() => onNavigate('governance')}
            className="text-xs font-medium text-[var(--accent)] hover:underline"
          >
            View Full Audit Trail →
          </button>
        </div>
        <div className="divide-y divide-[var(--border)] text-xs">
          {auditLogs.slice(0, 6).map((log) => (
            <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <span className="font-semibold text-[var(--text-main)]">{log.action}</span>
                <span className="ml-2 text-[var(--text-muted)]">
                  by {log.actor_name} ({log.actor_role})
                </span>
              </div>
              <span className="text-[var(--text-muted)]">{String(log.created_at || '').slice(0, 19).replace('T', ' ')}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
