import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { TnpCommonProps } from './types';
import { StudentOverviewModal } from '../StudentOverviewModal';
import { apiRequest } from '../../lib/api';

const SKILL_STATES = ['Claimed', 'Observed', 'Evidence-linked', 'Verified', 'Expired'] as const;

const PROFILE_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'skills', label: 'Skills' },
  { id: 'evidence', label: 'Evidence' },
  { id: 'eligibility', label: 'Eligibility' },
  { id: 'placement', label: 'Placement' },
  { id: 'history', label: 'History' },
] as const;

export const TnpDirectoryPage: React.FC<TnpCommonProps> = ({
  workspace,
}) => {
  const [search, setSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('ALL');
  const [placementFilter, setPlacementFilter] = useState('ALL');
  const [minCgpa, setMinCgpa] = useState('');
  const [maxBacklogs, setMaxBacklogs] = useState('');
  const [evidenceFilter, setEvidenceFilter] = useState('ALL');
  const [showMore, setShowMore] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<Record<string, any> | null>(null);
  const [profileTab, setProfileTab] = useState<(typeof PROFILE_TABS)[number]['id']>('overview');
  const [overviewModalStudent, setOverviewModalStudent] = useState<Record<string, any> | null>(null);
  const [eligData, setEligData] = useState<Record<string, any> | null>(null);
  const [loadingElig, setLoadingElig] = useState(false);
  const [eligError, setEligError] = useState('');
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
    return items.length === 0 ? 'None' : 'Complete';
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
    setEligData(null);
    setEligError('');
    setLoadingElig(true);
    apiRequest(`/api/tnp/students/${student.id}/eligibility-assessments`)
      .then((res) => setEligData(res))
      .catch((err: any) => setEligError(err?.message || 'Could not load eligibility and assessments.'))
      .finally(() => setLoadingElig(false));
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

  const selectCls =
    'rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-2.5 py-1.5 text-xs text-[var(--text-main)]';
  const card = 'rounded-lg border border-[var(--border)] bg-[var(--bg-main)]';
  const Fact: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
    <div className={`${card} p-3`}>
      <div className="text-[11px] text-[var(--text-muted)]">{label}</div>
      <div className="mt-0.5 font-semibold">{value}</div>
    </div>
  );
  const s = selectedStudent;

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, roll no or target role"
            className={`${selectCls} w-full pl-8`}
          />
        </div>
        <select value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)} className={selectCls}>
          {branches.map((b) => (
            <option key={b} value={b}>
              {b === 'ALL' ? 'All departments' : b}
            </option>
          ))}
        </select>
        <select value={placementFilter} onChange={(e) => setPlacementFilter(e.target.value)} className={selectCls}>
          <option value="ALL">All placement</option>
          <option value="placed">Placed</option>
          <option value="interviewing">Interviewing</option>
          <option value="unplaced">Unplaced</option>
        </select>
        <select value={evidenceFilter} onChange={(e) => setEvidenceFilter(e.target.value)} className={selectCls}>
          <option value="ALL">All evidence</option>
          <option value="Complete">Complete</option>
          <option value="Pending">Pending</option>
          <option value="Needs Attention">Needs attention</option>
          <option value="None">No evidence</option>
        </select>
        <button
          onClick={() => setShowMore((v) => !v)}
          className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-main)]"
        >
          {showMore ? 'Fewer filters' : 'More filters'}
        </button>
        <span className="ml-auto text-xs text-[var(--text-muted)]">
          {filtered.length} of {students.length} students
        </span>
      </div>
      {showMore && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="number"
            step="0.1"
            value={minCgpa}
            onChange={(e) => setMinCgpa(e.target.value)}
            placeholder="Min CGPA"
            className={`${selectCls} w-28`}
          />
          <input
            type="number"
            value={maxBacklogs}
            onChange={(e) => setMaxBacklogs(e.target.value)}
            placeholder="Max backlogs"
            className={`${selectCls} w-28`}
          />
        </div>
      )}

      {/* Directory table */}
      <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[var(--border)] bg-[var(--bg-main)] text-[var(--text-muted)]">
            <tr>
              <th className="px-4 py-3 font-medium">Student</th>
              <th className="px-4 py-3 font-medium">Department</th>
              <th className="px-4 py-3 font-medium">CGPA</th>
              <th className="px-4 py-3 font-medium">Verified skills</th>
              <th className="px-4 py-3 font-medium">Evidence</th>
              <th className="px-4 py-3 font-medium">Readiness</th>
              <th className="px-4 py-3 font-medium">Placement</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {filtered.map((st) => {
              const evStatus = evidenceStatusForStudent(st.id);
              return (
                <tr
                  key={st.id}
                  onClick={() => openStudentWorkspace(st)}
                  className="cursor-pointer hover:bg-[var(--bg-main)]/60"
                >
                  <td className="px-4 py-3">
                    <div className="font-semibold text-[var(--text-main)]">{st.name}</div>
                    <div className="font-mono text-[11px] text-[var(--text-muted)]">{st.roll_no || `#${st.id}`}</div>
                  </td>
                  <td className="px-4 py-3 text-[var(--text-muted)]">
                    {st.branch} · {st.grad_year || '—'}
                  </td>
                  <td className="px-4 py-3 text-[var(--text-main)]">
                    {st.cgpa}
                    {Number(st.backlogs || 0) > 0 && (
                      <span className="ml-1.5 text-rose-500">{st.backlogs} backlog{Number(st.backlogs) === 1 ? '' : 's'}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[var(--text-main)]">
                    {st.verifiedSkillsCount ?? 0}
                    <span className="text-[var(--text-muted)]"> / {st.totalSkillsCount ?? 0}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded px-2 py-0.5 font-medium ${
                        evStatus === 'Complete'
                          ? 'bg-emerald-500/15 text-emerald-500'
                          : evStatus === 'Needs Attention'
                            ? 'bg-rose-500/15 text-rose-500'
                            : evStatus === 'None'
                              ? 'bg-slate-500/15 text-[var(--text-muted)]'
                              : 'bg-amber-500/15 text-amber-500'
                      }`}
                    >
                      {evStatus === 'None' ? 'No evidence' : evStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-semibold text-[var(--text-main)]">{st.readiness_score ?? 0}%</td>
                  <td className="px-4 py-3 capitalize text-[var(--text-muted)]">{st.placement_status || 'unplaced'}</td>
                  <td className="px-4 py-3 text-right text-[11px] font-semibold text-[var(--accent)]">View</td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-[var(--text-muted)]">
                  No students match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Student profile */}
      {s && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setSelectedStudent(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key === 'Escape' && setSelectedStudent(null)}
            className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 shadow-2xl"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[var(--text-main)]">{s.name}</h3>
                <p className="text-xs text-[var(--text-muted)]">
                  {s.roll_no} · {s.branch} · Div {s.division || 'A'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setOverviewModalStudent(s)}
                  className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--text-main)] hover:bg-[var(--bg-main)]"
                >
                  AI brief
                </button>
                <button
                  onClick={() => setSelectedStudent(null)}
                  className="rounded-lg border border-[var(--border)] p-1.5 text-[var(--text-muted)] hover:text-[var(--text-main)]"
                  aria-label="Close student profile"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-1 border-b border-[var(--border)]">
              {PROFILE_TABS.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setProfileTab(t.id)}
                  className="tab-line" data-active={profileTab === t.id}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="mt-4 text-xs text-[var(--text-main)]">
              {profileTab === 'overview' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <Fact label="CGPA" value={s.cgpa} />
                    <Fact label="Active backlogs" value={s.backlogs || 0} />
                    <Fact label="Readiness" value={`${s.readiness_score ?? 0}%`} />
                    <Fact label="Batch" value={s.grad_year || '—'} />
                    <Fact label="Target role" value={s.target_role || 'Not set'} />
                    <Fact label="GitHub" value={s.github_connected ? 'Connected' : 'Not connected'} />
                    <Fact
                      label="Verified skills"
                      value={`${s.verifiedSkillsCount ?? 0} of ${s.totalSkillsCount ?? 0}`}
                    />
                    <Fact
                      label="Recruiter visibility"
                      value={s.consent_recruiter === 0 ? 'Withdrawn' : 'Consented'}
                    />
                  </div>
                  <p className="text-[var(--text-muted)]">
                    {Number(s.readiness_score || 0) < 70
                      ? 'Below the readiness threshold. Consider a mentor intervention.'
                      : 'On track for campus placement drives.'}
                  </p>
                </div>
              )}

              {profileTab === 'skills' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2 text-[11px] text-[var(--text-muted)]">
                    {SKILL_STATES.map((st) => {
                      const n = (s.skillsList || []).filter((sk: any) => sk.state === st).length;
                      return n > 0 ? (
                        <span key={st}>
                          {st} <strong className="text-[var(--text-main)]">{n}</strong>
                        </span>
                      ) : null;
                    })}
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
                    {(s.skillsList || []).map((sk: any, idx: number) => (
                      <div
                        key={`${sk.name}-${idx}`}
                        className={`${card} flex items-center justify-between px-3 py-2`}
                      >
                        <span className="font-medium">{sk.name}</span>
                        <span className="text-[11px] text-[var(--text-muted)]">{sk.state}</span>
                      </div>
                    ))}
                  </div>
                  {(s.skillsList || []).length === 0 && (
                    <p className="text-[var(--text-muted)]">No skills declared yet.</p>
                  )}
                </div>
              )}

              {profileTab === 'evidence' && (
                <div className="space-y-2">
                  {studentEvidence.map((ev) => (
                    <div key={ev.id} className={`${card} flex items-center justify-between px-3 py-2`}>
                      <div>
                        <span className="font-semibold">{ev.title}</span>
                        <span className="ml-2 text-[var(--text-muted)]">{ev.type}</span>
                      </div>
                      <span className="text-[11px] font-semibold text-[var(--text-muted)]">{ev.status}</span>
                    </div>
                  ))}
                  {studentEvidence.length === 0 && (
                    <p className="text-[var(--text-muted)]">No evidence uploaded yet.</p>
                  )}
                </div>
              )}

              {profileTab === 'eligibility' && (
                <div className="space-y-3">
                  {loadingElig && <p className="text-[var(--text-muted)]">Loading…</p>}
                  {eligError && <p className="text-rose-500">{eligError}</p>}
                  {eligData && (
                    <>
                      <Fact
                        label="Mock score counted for eligibility"
                        value={
                          eligData.effective?.available
                            ? `${eligData.effective.percentage}% (${eligData.effective.rawScore}/${eligData.effective.rawTotal}) · ${eligData.effective.sourceMonth}`
                            : 'No mock attempt this or last month'
                        }
                      />
                      {(eligData.drives || []).map((d: any) => (
                        <div key={d.driveId} className={`${card} p-3`}>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span>
                              <strong>{d.company}</strong> · {d.role}
                              <span className="ml-2 text-[var(--text-muted)]">{d.driveDate}</span>
                            </span>
                            <span
                              className={`rounded px-2 py-0.5 font-semibold ${
                                d.eligible ? 'bg-emerald-500/15 text-emerald-500' : 'bg-rose-500/15 text-rose-500'
                              }`}
                            >
                              {d.eligible ? 'Eligible' : 'Not eligible'}
                            </span>
                          </div>
                          {!d.eligible && d.rules?.length > 0 && (
                            <ul className="mt-2 space-y-1 text-[11px]">
                              {d.rules
                                .filter((r: any) => !r.passed)
                                .map((r: any, i: number) => (
                                  <li key={i} className="flex justify-between text-[var(--text-muted)]">
                                    <span>✗ {r.rule}</span>
                                    <span>{r.actual}</span>
                                  </li>
                                ))}
                            </ul>
                          )}
                        </div>
                      ))}
                      {(eligData.drives || []).length === 0 && (
                        <p className="text-[var(--text-muted)]">No approved company drives to evaluate yet.</p>
                      )}
                    </>
                  )}
                </div>
              )}

              {profileTab === 'placement' && (
                <div className="space-y-2">
                  {studentApps.map((a) => (
                    <div key={a.id} className={`${card} flex items-center justify-between px-3 py-2`}>
                      <span>
                        <strong>{a.company_name}</strong> · {a.role_title}
                      </span>
                      <span className="text-[11px] font-semibold capitalize text-[var(--text-muted)]">{a.stage}</span>
                    </div>
                  ))}
                  {studentApps.length === 0 && (
                    <p className="text-[var(--text-muted)]">No drive applications yet.</p>
                  )}
                </div>
              )}

              {profileTab === 'history' && (
                <div className="space-y-2">
                  {loadingHistory && <p className="text-[var(--text-muted)]">Loading…</p>}
                  {!loadingHistory &&
                    flightEvents.slice(0, 30).map((ev, idx) => (
                      <div key={idx} className={`${card} flex items-center justify-between gap-3 px-3 py-2`}>
                        <span className="font-medium">
                          {ev.title}
                          <span className="ml-2 font-normal text-[var(--text-muted)]">{ev.category}</span>
                        </span>
                        <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                          {String(ev.timestamp || '').slice(0, 10)}
                        </span>
                      </div>
                    ))}
                  {!loadingHistory && flightEvents.length === 0 && (
                    <p className="text-[var(--text-muted)]">No history recorded.</p>
                  )}
                </div>
              )}
            </div>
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
