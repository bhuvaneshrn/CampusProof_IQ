import React, { useMemo, useState } from 'react';
import {
  Search,
  Eye,
  ShieldCheck,
  Award,
  AlertTriangle,
  History,
  Lock,
  Briefcase,
  BookOpen,
  FileText,
  X,
} from 'lucide-react';
import { TnpCommonProps } from './types';
import { StudentOverviewModal } from '../StudentOverviewModal';
import { apiRequest } from '../../lib/api';
import { SharedEmpty } from '../SharedUi';

const SKILL_STATES = ['Claimed', 'Observed', 'Evidence-linked', 'Verified', 'Expired'] as const;

const PROFILE_TABS = [
  { id: 'overview', label: 'Overview', icon: Eye },
  { id: 'academics', label: 'Academics', icon: BookOpen },
  { id: 'skill_graph', label: 'Skill Graph', icon: Award },
  { id: 'evidence', label: 'Evidence', icon: FileText },
  { id: 'learning', label: 'Learning', icon: BookOpen },
  { id: 'assessments', label: 'Assessments', icon: ShieldCheck },
  { id: 'eligibility', label: 'Eligibility', icon: Briefcase },
  { id: 'placement', label: 'Placement', icon: Briefcase },
  { id: 'privacy', label: 'Privacy', icon: Lock },
  { id: 'history', label: 'History', icon: History },
] as const;

export const TnpDirectoryPage: React.FC<TnpCommonProps> = ({
  workspace,
  onNavigate,
}) => {
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('ALL');
  const [placementFilter, setPlacementFilter] = useState('ALL');
  const [minCgpa, setMinCgpa] = useState('');
  const [maxBacklogs, setMaxBacklogs] = useState('');
  const [evidenceFilter, setEvidenceFilter] = useState('ALL');
  const [selectedStudent, setSelectedStudent] = useState<Record<string, any> | null>(null);
  const [profileTab, setProfileTab] = useState<(typeof PROFILE_TABS)[number]['id']>('overview');
  const [overviewModalStudent, setOverviewModalStudent] = useState<Record<string, any> | null>(null);
  const [flightEvents, setFlightEvents] = useState<Array<Record<string, any>>>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const students = workspace.students || [];
  const evidence = workspace.evidence || [];
  const applications = workspace.applications || [];

  const branches = useMemo(() => {
    const s = new Set<string>();
    students.forEach((st) => st.branch && s.add(String(st.branch)));
    return ['ALL', ...Array.from(s).sort()];
  }, [students]);

  const evidenceStatusForStudent = (studentId: number) => {
    const items = evidence.filter((e) => e.student_id === studentId);
    if (items.some((e) => e.status === 'Needs Info' || e.status === 'Rejected')) return 'Needs Attention';
    if (items.some((e) => e.status === 'Pending')) return 'Pending';
    if (items.length > 0 && items.every((e) => e.status === 'Verified')) return 'Complete';
    return items.length === 0 ? 'Pending' : 'Complete';
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((s) => {
      if (q) {
        const hay = `${s.name || ''} ${s.roll_no || ''} ${s.email || ''} ${s.target_role || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (branchFilter !== 'ALL' && s.branch !== branchFilter) return false;
      if (placementFilter !== 'ALL' && s.placement_status !== placementFilter) return false;
      if (minCgpa && Number(s.cgpa || 0) < Number(minCgpa)) return false;
      if (maxBacklogs !== '' && Number(s.backlogs || 0) > Number(maxBacklogs)) return false;
      if (evidenceFilter !== 'ALL' && evidenceStatusForStudent(s.id) !== evidenceFilter) return false;
      return true;
    });
  }, [students, search, branchFilter, placementFilter, minCgpa, maxBacklogs, evidenceFilter, evidence]);

  const openStudentWorkspace = async (student: Record<string, any>) => {
    setSelectedStudent(student);
    setProfileTab('overview');
    setLoadingHistory(true);
    try {
      const res = await apiRequest(`/api/tnp/students/${student.id}/flight-recorder`);
      setFlightEvents(res?.events || []);
    } catch {
      setFlightEvents([]);
    } finally {
      setLoadingHistory(false);
    }
  };

  const studentEvidence = useMemo(
    () => (selectedStudent ? evidence.filter((e) => e.student_id === selectedStudent.id) : []),
    [selectedStudent, evidence]
  );
  const studentApps = useMemo(
    () => (selectedStudent ? applications.filter((a) => a.student_id === selectedStudent.id) : []),
    [selectedStudent, applications]
  );

  return (
    <div className="space-y-5">
      {/* Filter Toolbar */}
      <div className="cp-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[var(--text-main)]">Student Directory</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Showing {filtered.length} of {students.length} students • Click any student to open the 10-tab Profile Workspace
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, roll no, target role..."
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] py-1.5 pl-8 pr-3 text-xs text-[var(--text-main)]"
              />
            </div>
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-2.5 py-1.5 text-xs text-[var(--text-main)]"
            >
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b === 'ALL' ? 'All Departments' : b}
                </option>
              ))}
            </select>
            <select
              value={placementFilter}
              onChange={(e) => setPlacementFilter(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-2.5 py-1.5 text-xs text-[var(--text-main)]"
            >
              <option value="ALL">All Placement Status</option>
              <option value="placed">Placed</option>
              <option value="interviewing">Interviewing</option>
              <option value="unplaced">Unplaced</option>
            </select>
            <select
              value={evidenceFilter}
              onChange={(e) => setEvidenceFilter(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-2.5 py-1.5 text-xs text-[var(--text-main)]"
            >
              <option value="ALL">All Evidence Status</option>
              <option value="Complete">Complete</option>
              <option value="Pending">Pending</option>
              <option value="Needs Attention">Needs Attention</option>
            </select>
            <input
              type="number"
              step="0.1"
              value={minCgpa}
              onChange={(e) => setMinCgpa(e.target.value)}
              placeholder="Min CGPA"
              className="w-24 rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-2.5 py-1.5 text-xs text-[var(--text-main)]"
            />
            <input
              type="number"
              value={maxBacklogs}
              onChange={(e) => setMaxBacklogs(e.target.value)}
              placeholder="Max Backlogs"
              className="w-24 rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-2.5 py-1.5 text-xs text-[var(--text-main)]"
            />
          </div>
        </div>
      </div>

      {/* Directory Table */}
      <div className="cp-table-wrap">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[var(--border)] bg-[var(--bg-main)] text-[var(--text-muted)]">
            <tr>
              <th className="px-4 py-3">Student ID / Roll</th>
              <th className="px-4 py-3">Name</th>
              <th className="px-4 py-3">Dept • Year</th>
              <th className="px-4 py-3">CGPA / Backlogs</th>
              <th className="px-4 py-3">Verified Skills</th>
              <th className="px-4 py-3">Evidence Status</th>
              <th className="px-4 py-3">Target Role</th>
              <th className="px-4 py-3">Readiness</th>
              <th className="px-4 py-3">Placement</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {filtered.length === 0 && (
              <tr>
                <td colSpan={10} className="p-0">
                  <div className="m-3">
                    <SharedEmpty
                      title="No students match these filters"
                      description="Try clearing one or more directory filters to broaden the results."
                    />
                  </div>
                </td>
              </tr>
            )}
            {filtered.map((s) => {
              const evStatus = evidenceStatusForStudent(s.id);
              return (
                <tr key={s.id} className="hover:bg-[var(--bg-main)]/60">
                  <td className="px-4 py-3 font-mono text-[11px] text-[var(--text-muted)]">
                    {s.roll_no || `#${s.id}`}
                  </td>
                  <td className="px-4 py-3 font-semibold text-[var(--text-main)]">{s.name}</td>
                  <td className="px-4 py-3 text-[var(--text-muted)]">
                    {s.branch} • {s.grad_year || 2026}
                  </td>
                  <td className="px-4 py-3 text-[var(--text-main)]">
                    {s.cgpa} <span className="text-[var(--text-muted)]">({s.backlogs || 0} bl)</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-400">
                      {s.verifiedSkillsCount ?? 0} / {s.totalSkillsCount ?? 0}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded px-2 py-0.5 font-medium ${
                        evStatus === 'Complete'
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : evStatus === 'Needs Attention'
                            ? 'bg-rose-500/15 text-rose-400'
                            : 'bg-amber-500/15 text-amber-400'
                      }`}
                    >
                      {evStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[var(--text-muted)]">{s.target_role || 'Software Engineer'}</td>
                  <td className="px-4 py-3 font-semibold text-[var(--accent)]">{s.readiness_score ?? 0}%</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded px-2 py-0.5 capitalize ${
                        s.placement_status === 'placed'
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : s.placement_status === 'interviewing'
                            ? 'bg-blue-500/15 text-blue-400'
                            : 'bg-slate-500/15 text-[var(--text-muted)]'
                      }`}
                    >
                      {s.placement_status || 'unplaced'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => openStudentWorkspace(s)}
                        className="rounded border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/20"
                      >
                        10-Tab Profile
                      </button>
                      <button
                        onClick={() => setOverviewModalStudent(s)}
                        className="rounded border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--text-main)] hover:bg-[var(--bg-main)]"
                      >
                        AI Brief
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* 10-Tab Individual Student Profile Workspace */}
      {selectedStudent && (
        <div className="rounded-xl border border-[var(--accent)]/40 bg-[var(--bg-elevated)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
            <div>
              <h3 className="text-base font-bold text-[var(--text-main)]">
                {selectedStudent.name} ({selectedStudent.roll_no}) — 10-Tab Student Workspace
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                {selectedStudent.branch} • Div {selectedStudent.division || 'A'} • CGPA {selectedStudent.cgpa} • Readiness {selectedStudent.readiness_score}%
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => onNavigate('verification')}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-1.5 text-xs text-[var(--text-main)]"
              >
                Verify Evidence
              </button>
              <button
                onClick={() => onNavigate('support')}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-1.5 text-xs text-[var(--text-main)]"
              >
                Assign Mentor
              </button>
              <button
                onClick={() => setSelectedStudent(null)}
                className="rounded-lg border border-[var(--border)] p-1.5 text-[var(--text-muted)] hover:text-[var(--text-main)]"
                aria-label="Close student workspace"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5 border-b border-[var(--border)] pb-3">
            {PROFILE_TABS.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  onClick={() => setProfileTab(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    profileTab === t.id
                      ? 'bg-[var(--accent)] text-white'
                      : 'bg-[var(--bg-main)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="mt-4 text-xs text-[var(--text-main)]">
            {profileTab === 'overview' && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-3">
                  <div className="text-[var(--text-muted)]">Target Role</div>
                  <div className="mt-1 font-semibold">{selectedStudent.target_role || 'Software Engineer'}</div>
                </div>
                <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-3">
                  <div className="text-[var(--text-muted)]">GitHub Verification</div>
                  <div className="mt-1 font-semibold">
                    {selectedStudent.github_connected ? 'Connected & Verified' : 'Not Connected'}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-3">
                  <div className="text-[var(--text-muted)]">Verified Skills / Evidence</div>
                  <div className="mt-1 font-semibold">
                    {selectedStudent.verifiedSkillsCount} Verified Skills • {selectedStudent.verifiedEvidenceCount} Verified Docs
                  </div>
                </div>
              </div>
            )}

            {profileTab === 'academics' && (
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-3">
                  <div className="text-[var(--text-muted)]">Department</div>
                  <div className="mt-1 font-semibold">{selectedStudent.branch}</div>
                </div>
                <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-3">
                  <div className="text-[var(--text-muted)]">CGPA</div>
                  <div className="mt-1 font-semibold">{selectedStudent.cgpa}</div>
                </div>
                <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-3">
                  <div className="text-[var(--text-muted)]">Active Backlogs</div>
                  <div className="mt-1 font-semibold">{selectedStudent.backlogs || 0}</div>
                </div>
                <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-3">
                  <div className="text-[var(--text-muted)]">Graduating Batch</div>
                  <div className="mt-1 font-semibold">{selectedStudent.grad_year || 2026}</div>
                </div>
              </div>
            )}

            {profileTab === 'skill_graph' && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2 text-[11px]">
                  {SKILL_STATES.map((st) => (
                    <span key={st} className="rounded border border-[var(--border)] bg-[var(--bg-main)] px-2 py-0.5">
                      {st}:{' '}
                      {(selectedStudent.skillsList || []).filter((sk: any) => sk.state === st).length}
                    </span>
                  ))}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
                  {(selectedStudent.skillsList || []).map((sk: any, idx: number) => (
                    <div
                      key={`${sk.name}-${idx}`}
                      className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2"
                    >
                      <span className="font-medium">{sk.name}</span>
                      <span className="rounded bg-[var(--accent)]/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                        {sk.state} {sk.confidence ? `(${sk.confidence}%)` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {profileTab === 'evidence' && (
              <div className="space-y-2">
                {studentEvidence.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2"
                  >
                    <div>
                      <span className="font-semibold">{ev.title}</span>
                      <span className="ml-2 text-[var(--text-muted)]">({ev.type})</span>
                    </div>
                    <span className="rounded bg-blue-500/15 px-2 py-0.5 text-[11px] font-semibold text-blue-400">
                      {ev.status}
                    </span>
                  </div>
                ))}
                {studentEvidence.length === 0 && <p className="text-[var(--text-muted)]">No evidence items uploaded yet.</p>}
              </div>
            )}

            {profileTab === 'learning' && (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-4">
                <p className="font-medium">Skill Gap &amp; Learning Progress</p>
                <p className="mt-1 text-[var(--text-muted)]">
                  Target Role: {selectedStudent.target_role || 'Software Engineer'} • Readiness Score: {selectedStudent.readiness_score}% •{' '}
                  {Number(selectedStudent.readiness_score || 0) < 70
                    ? 'Recommended for targeted mentor intervention.'
                    : 'On track for campus placement drives.'}
                </p>
              </div>
            )}

            {profileTab === 'assessments' && (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-4">
                <p className="font-medium">Latest Mock Assessment Status</p>
                <pre className="mt-2 overflow-x-auto text-[11px] text-[var(--text-muted)]">
                  {JSON.stringify(selectedStudent.mockEligibility || {}, null, 2)}
                </pre>
              </div>
            )}

            {profileTab === 'eligibility' && (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-4">
                <p className="font-medium">Eligibility Baseline</p>
                <p className="mt-1 text-[var(--text-muted)]">
                  {Number(selectedStudent.cgpa || 0) >= 6.5 && Number(selectedStudent.backlogs || 0) === 0
                    ? 'Meets standard campus drive baseline (CGPA ≥ 6.5, 0 active backlogs).'
                    : 'Does not meet standard baseline — check Role Eligibility Overrides or Appeals.'}
                </p>
              </div>
            )}

            {profileTab === 'placement' && (
              <div className="space-y-2">
                {studentApps.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2"
                  >
                    <span>
                      <strong>{a.company_name}</strong> — {a.role_title}
                    </span>
                    <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-400">
                      {a.stage}
                    </span>
                  </div>
                ))}
                {studentApps.length === 0 && <p className="text-[var(--text-muted)]">No drive applications recorded yet.</p>}
              </div>
            )}

            {profileTab === 'privacy' && (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-4">
                <p className="font-medium">Consent &amp; Privacy Firewall</p>
                <p className="mt-1 text-[var(--text-muted)]">
                  Recruiter Profile Visibility:{' '}
                  <strong>{selectedStudent.consent_recruiter === 0 ? 'Withdrawn' : 'Consented'}</strong>
                </p>
              </div>
            )}

            {profileTab === 'history' && (
              <div className="space-y-2">
                {loadingHistory && <p className="text-[var(--text-muted)]">Loading Flight Recorder timeline...</p>}
                {!loadingHistory &&
                  flightEvents.map((ev, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2"
                    >
                      <div>
                        <span className="mr-2 rounded bg-[var(--accent)]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                          {ev.category}
                        </span>
                        <span className="font-medium">{ev.title}</span>
                        <span className="ml-2 text-[var(--text-muted)]">({ev.actor})</span>
                      </div>
                      <span className="text-[11px] text-[var(--text-muted)]">{String(ev.timestamp || '').slice(0, 19)}</span>
                    </div>
                  ))}
                {!loadingHistory && flightEvents.length === 0 && (
                  <p className="text-[var(--text-muted)]">No recorded history events for this student.</p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {overviewModalStudent && (
        <StudentOverviewModal
          studentId={overviewModalStudent.id}
          onClose={() => setOverviewModalStudent(null)}
        />
      )}
    </div>
  );
};
