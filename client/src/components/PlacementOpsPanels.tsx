'use client';

import { YearSelect, useCohortOptions } from './CohortFilterBar';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Briefcase,
  Calendar,
  CheckCircle2,
  Download,
  FolderTree,
  GraduationCap,
  HeartHandshake,
  Loader2,
  Plus,
  RefreshCw,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { MentorAllocationManager } from './MentorAllocationManager';
import { apiRequest, getToken } from '../lib/api';
import { academicYearOf, academicYearOptions, todayISO } from '../lib/dates';

async function downloadReportFile(url: string, filename: string) {
  const token = getToken();
  const res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    throw new Error(`Export failed (${res.status})`);
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objUrl);
}

export const PlacementAnalyticsPanel: React.FC<{ onMessage?: (m: string) => void }> = ({ onMessage }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [dept, setDept] = useState('ALL');
  const [batch, setBatch] = useState('ALL');
  const cohortOpts = useCohortOptions();
  const [ay, setAy] = useState(academicYearOf());
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [exporting, setExporting] = useState('');
  const [reportScope, setReportScope] = useState<'monthly' | 'annual'>('monthly');
  const [reportFormat, setReportFormat] = useState<'pdf' | 'csv' | 'xlsx'>('pdf');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ department: dept, batchYear: batch, academicYear: ay });
      const res = await apiRequest<any>(`/api/tnp/analytics?${qs.toString()}`);
      setData(res);
    } catch (e: any) {
      onMessage?.(e.message || 'Failed to load analytics');
    } finally {
      setLoading(false);
    }
  }, [dept, batch, ay, onMessage]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleExport = async (scope: 'monthly' | 'annual', format: 'pdf' | 'csv' | 'xlsx') => {
    setExporting(`${scope}-${format}`);
    try {
      const qs = new URLSearchParams({
        scope,
        academicYear: ay,
        month,
        department: dept,
        batchYear: batch,
        format,
      });
      await downloadReportFile(
        `/api/tnp/reports/consolidated?${qs.toString()}`,
        `Placement_${scope}_${ay}.${format}`
      );
    } catch (e: any) {
      onMessage?.(e.message || 'Export failed');
    } finally {
      setExporting('');
    }
  };

  if (loading && !data) {
    return (
      <div className="glass-card rounded-2xl p-8 flex items-center justify-center gap-2 text-sm text-[#6A6158]">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading placement analytics...
      </div>
    );
  }

  const s = data?.summary || {};
  const fc = data?.batchForecast;
  return (
    <div className="space-y-6">
      {fc && (
        <div className="p-4 rounded-2xl bg-brand/10 border border-brand/30 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <div className="font-bold text-[#17151B] text-sm">
              Projected placement rate: {fc.projectedPlacementRate}% (±{fc.uncertaintyPct}%)
            </div>
            <div className="text-[#4A433C] mt-0.5">
              Expected range: {fc.rangeLow}% – {fc.rangeHigh}% across {fc.totalStudents} student(s) •{' '}
              <strong className="text-brand-ink">{fc.atRiskCount} student(s) at risk</strong>
            </div>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Academic year" value={ay} onChange={(e) => setAy(e.target.value)} className="px-3 py-1.5 rounded-xl glass-option text-xs">
            {academicYearOptions().map((y) => <option key={y} value={y}>AY {y}</option>)}
          </select>
          <select aria-label="Department" value={cohortOpts?.lockedDepartment || dept} disabled={!!cohortOpts?.lockedDepartment} onChange={(e) => setDept(e.target.value)} className="px-3 py-1.5 rounded-xl glass-option text-xs">
            <option value="ALL">All departments</option>
            {(cohortOpts?.departments || []).map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          <YearSelect compact label="Student year" value={batch} onChange={setBatch} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Report period" value={reportScope} onChange={(e) => setReportScope(e.target.value as 'monthly' | 'annual')} className="px-3 py-1.5 rounded-xl glass-option text-xs">
            <option value="monthly">Monthly report</option>
            <option value="annual">Annual report</option>
          </select>
          {reportScope === 'monthly' && (
            <input aria-label="Month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="px-3 py-1.5 rounded-xl glass-option text-xs" />
          )}
          <select aria-label="Format" value={reportFormat} onChange={(e) => setReportFormat(e.target.value as 'pdf' | 'csv' | 'xlsx')} className="px-3 py-1.5 rounded-xl glass-option text-xs">
            <option value="pdf">PDF</option>
            <option value="xlsx">Excel</option>
            <option value="csv">CSV</option>
          </select>
          <button
            onClick={() => handleExport(reportScope, reportFormat)}
            disabled={!!exporting}
            className="px-3 py-1.5 rounded-xl bg-brand text-brand-on text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" /> {exporting ? 'Exporting…' : 'Export'}
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          ['Registration', `${s.registrationRate ?? 0}%`, `${s.totalApplications ?? 0} applications`],
          ['Attendance', `${s.attendanceRate ?? 0}%`, 'Present across drives'],
          ['Eligibility', `${s.eligibilityRate ?? 0}%`, `${s.assessmentQualificationRate ?? 0}% qualified the assessment`],
          ['Selection', `${s.selectionRate ?? 0}%`, `${s.conversionRate ?? 0}% shortlist to offer`],
        ].map(([label, val, sub]) => (
          <div key={label} className="glass-card rounded-2xl p-4">
            <div className="text-[11px] text-[#6A6158] font-medium">{label}</div>
            <div className="dashboard-metric text-[#17151B] mt-1">{val}</div>
            <div className="text-[11px] text-[#6A6158] mt-1">{sub}</div>
          </div>
        ))}
      </div>

      {/* Modernized Charts */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="glass-card rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-[#17151B]">Recruitment funnel by round</h3>
            <span className="text-[11px] text-[#6A6158]">Avg mock score {s.avgAssessmentScore ?? 0}%</span>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.roundFunnel || []}>
                <defs>
                  <linearGradient id="funnelGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--brand)" stopOpacity={0.95} />
                    <stop offset="100%" stopColor="var(--brand)" stopOpacity={0.55} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#DFD7C8" />
                <XAxis dataKey="stage" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" name="Candidates" fill="url(#funnelGrad)" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5">
          <h3 className="text-sm font-bold text-[#17151B] mb-3">Applications and selections by month</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.monthlyComparison || []}>
                <defs>
                  <linearGradient id="appsGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--highlight)" stopOpacity={0.45} />
                    <stop offset="95%" stopColor="var(--highlight)" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="selGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--brand-accent)" stopOpacity={0.5} />
                    <stop offset="95%" stopColor="var(--brand-accent)" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#DFD7C8" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Area type="monotone" dataKey="applications" name="Applications" stroke="var(--highlight)" fill="url(#appsGrad)" strokeWidth={2} />
                <Area type="monotone" dataKey="selections" name="Selections" stroke="var(--brand-accent)" fill="url(#selGrad)" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Company-wise Placement Statistics */}
      <div className="glass-card rounded-2xl p-5 overflow-x-auto">
        <h3 className="text-sm font-bold text-[#17151B] mb-3">Drive-wise statistics</h3>
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-[#6A6158] border-b border-[#DFD7C8]">
              <th className="py-2 pr-3 font-medium">Company</th>
              <th className="py-2 pr-3 font-medium">Date</th>
              <th className="py-2 pr-3 font-medium">Package</th>
              <th className="py-2 pr-3 font-medium">Registered</th>
              <th className="py-2 pr-3 font-medium">Shortlisted</th>
              <th className="py-2 pr-3 font-medium">Selected</th>
              <th className="py-2 pr-3 font-medium">Conversion</th>
              <th className="py-2 font-medium">Report</th>
            </tr>
          </thead>
          <tbody>
            {(data?.companyStats || []).map((c: any) => (
              <tr key={c.driveId} className="border-b border-[#EAE3D5]/60">
                <td className="py-2.5 pr-3">
                  <div className="font-semibold text-[#17151B]">{c.company}</div>
                  <div className="text-[11px] text-[#6A6158]">{c.role}</div>
                </td>
                <td className="py-2.5 pr-3">
                  {c.date}
                  <div className="text-[11px] capitalize text-[#6A6158]">{c.status}</div>
                </td>
                <td className="py-2.5 pr-3">{c.packageLpa} LPA</td>
                <td className="py-2.5 pr-3">{c.registered}</td>
                <td className="py-2.5 pr-3">{c.shortlisted}</td>
                <td className="py-2.5 pr-3 font-semibold text-[#17151B]">{c.selected}</td>
                <td className="py-2.5 pr-3">{c.conversionRate}%</td>
                <td className="py-2.5 whitespace-nowrap text-[11px] font-semibold">
                  {(['pdf', 'xlsx', 'csv'] as const).map((f, i) => (
                    <React.Fragment key={f}>
                      {i > 0 && <span className="text-[#6A6158]"> · </span>}
                      <button
                        onClick={() => downloadReportFile(`/api/tnp/reports/drive/${c.driveId}/export?format=${f}`, `Drive_${c.driveId}.${f}`)}
                        className="text-brand-ink hover:underline cursor-pointer"
                      >
                        {f === 'xlsx' ? 'Excel' : f.toUpperCase()}
                      </button>
                    </React.Fragment>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const DriveHierarchyPanel: React.FC<{ onMessage?: (m: string) => void }> = ({ onMessage }) => {
  const [tree, setTree] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [ay, setAy] = useState(academicYearOf());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ hierarchy: Record<string, any> }>(`/api/tnp/drives/hierarchy?academicYear=${encodeURIComponent(ay)}`);
      setTree(res.hierarchy || {});
    } catch (e: any) {
      onMessage?.(e.message || 'Failed to load drive hierarchy');
    } finally {
      setLoading(false);
    }
  }, [ay, onMessage]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="glass-card rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-[#17151B] flex items-center gap-2">
            <FolderTree className="w-4 h-4 text-brand" /> Structured Drive Hierarchy (Academic Year → Category → Month → Drives)
          </h3>
          <p className="text-xs text-[#6A6158]">Separates College Mock Drives and Company Recruitment Drives with live attendance, qualification, shortlist, and selection counts.</p>
        </div>
        <div className="flex items-center gap-2">
          <select value={ay} onChange={(e) => setAy(e.target.value)} className="px-3 py-1.5 rounded-xl glass-option text-xs">
            {academicYearOptions().map((y) => <option key={y} value={y}>AY {y}</option>)}
          </select>
          <button onClick={() => load()} className="p-1.5 rounded-xl glass-option cursor-pointer"><RefreshCw className="w-3.5 h-3.5" /></button>
        </div>
      </div>

      {loading ? (
        <div className="text-xs text-[#6A6158] flex items-center gap-2 py-4"><Loader2 className="w-4 h-4 animate-spin" /> Loading hierarchy...</div>
      ) : Object.keys(tree).length === 0 ? (
        <div className="text-xs text-[#6A6158] py-4">No drives recorded for {ay}.</div>
      ) : (
        Object.entries(tree).map(([yearKey, categories]: [string, any]) => (
          <div key={yearKey} className="space-y-3">
            <div className="text-xs font-extrabold uppercase tracking-wider text-brand-ink">Academic Year: {yearKey}</div>
            <div className="grid lg:grid-cols-2 gap-4">
              {Object.entries(categories).map(([catKey, months]: [string, any]) => (
                <div key={catKey} className="rounded-xl p-4 bg-[#F3EFE7]/70 border border-[#DFD7C8] space-y-3">
                  <div className="text-xs font-bold text-[#17151B] flex items-center gap-1.5">
                    {catKey.includes('Mock') ? <GraduationCap className="w-4 h-4 text-brand" /> : <Briefcase className="w-4 h-4 text-brand-accent-ink" />}
                    {catKey}
                  </div>
                  {Object.entries(months).map(([monthKey, items]: [string, any]) => (
                    <div key={monthKey} className="space-y-2">
                      <div className="text-[11px] font-semibold text-[#6A6158] flex items-center gap-1">
                        <Calendar className="w-3 h-3" /> {monthKey} ({items.length} drive{items.length > 1 ? 's' : ''})
                      </div>
                      {items.map((drv: any) => (
                        <div key={`${drv.kind}-${drv.id}`} className="p-3 rounded-xl glass-option space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <div className="text-xs font-bold text-[#17151B]">{drv.name}</div>
                              <div className="text-[11px] text-[#6A6158]">{drv.role} • {drv.date} • Org: {drv.organizer}</div>
                            </div>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              drv.status === 'completed' ? 'bg-slate-500/15 text-slate-600 dark:text-slate-300' :
                              drv.status === 'ongoing' ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' :
                              'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            }`}>{drv.status}</span>
                          </div>
                          <div className="flex flex-wrap gap-2 text-[10px] text-[#4A433C]">
                            <span>Reg: <b>{drv.registeredCount}</b></span>
                            <span>Present: <b>{drv.presentCount}</b></span>
                            <span>Qualified: <b>{drv.qualifiedCount}</b></span>
                            {drv.kind === 'company_drive' && (
                              <>
                                <span>Shortlisted: <b>{drv.shortlistedCount}</b></span>
                                <span>Selected: <b className="text-brand-accent-ink">{drv.selectedCount}</b></span>
                                <span>Rejected: <b>{drv.rejectedCount}</b></span>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  );
};

export const LeaderboardsPanel: React.FC = () => {
  const [ay, setAy] = useState(academicYearOf());
  const [tab, setTab] = useState<'mock' | 'company'>('mock');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiRequest<any>(`/api/leaderboards?academicYear=${encodeURIComponent(ay)}`)
      .then(setData)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [ay]);

  const rows = tab === 'mock' ? data?.mockDriveLeaderboard || [] : data?.companyDriveLeaderboard || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex gap-1 rounded-xl glass-option p-1">
          {([['mock', 'Mock drives'], ['company', 'Company drives']] as const).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${tab === id ? 'bg-brand text-brand-on' : 'text-[#6A6158]'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <select aria-label="Academic year" value={ay} onChange={(e) => setAy(e.target.value)} className="px-3 py-1.5 rounded-xl glass-option text-xs">
          {academicYearOptions().map((y) => <option key={y} value={y}>AY {y}</option>)}
        </select>
      </div>
      <p className="text-xs text-[#6A6158]">
        {tab === 'mock' ? data?.scoringCriteria?.mockDrives : data?.scoringCriteria?.companyDrives}
      </p>

      <div className="glass-card rounded-2xl p-5 overflow-x-auto">
        {loading ? (
          <div className="text-xs text-[#6A6158] flex items-center gap-2 py-4"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
        ) : rows.length === 0 ? (
          <div className="text-xs text-[#6A6158] py-4">No recorded results for {ay} in this category yet.</div>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[#6A6158] border-b border-[#DFD7C8]">
                <th className="py-2 pr-3 font-medium">Rank</th>
                <th className="py-2 pr-3 font-medium">Student</th>
                {tab === 'mock' ? (
                  <>
                    <th className="py-2 pr-3 font-medium">Attempts</th>
                    <th className="py-2 pr-3 font-medium">Qualified</th>
                    <th className="py-2 pr-3 font-medium">Avg / best</th>
                  </>
                ) : (
                  <>
                    <th className="py-2 pr-3 font-medium">Drives</th>
                    <th className="py-2 pr-3 font-medium">Shortlists</th>
                    <th className="py-2 pr-3 font-medium">Offers</th>
                    <th className="py-2 pr-3 font-medium">Placed at</th>
                  </>
                )}
                <th className="py-2 font-medium">Score</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r: any) => (
                <tr key={r.studentId} className="border-b border-[#EAE3D5]/60">
                  <td className="py-2.5 pr-3 font-bold text-[#17151B]">{r.rank}</td>
                  <td className="py-2.5 pr-3">
                    <div className="font-semibold text-[#17151B]">{r.name}</div>
                    <div className="text-[11px] text-[#6A6158]">{r.rollNo} · {r.branch} · {r.batchYear}</div>
                  </td>
                  {tab === 'mock' ? (
                    <>
                      <td className="py-2.5 pr-3">{r.attemptsCount}</td>
                      <td className="py-2.5 pr-3">{r.qualifiedCount}</td>
                      <td className="py-2.5 pr-3">{r.avgScorePct}% <span className="text-[#6A6158]">/ {r.bestScorePct}%</span></td>
                    </>
                  ) : (
                    <>
                      <td className="py-2.5 pr-3">{r.drivesParticipated}</td>
                      <td className="py-2.5 pr-3">{r.shortlistedCount}</td>
                      <td className="py-2.5 pr-3 font-semibold">{r.offersCount}</td>
                      <td className="py-2.5 pr-3">{r.placedCompany ? `${r.placedCompany} (${r.packageLpa} LPA)` : '—'}</td>
                    </>
                  )}
                  <td className="py-2.5 font-bold text-[#17151B]">{r.leaderboardScore}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

export const MentorsAndInterventionsPanel: React.FC<{
  students: any[];
  onMessage?: (m: string) => void;
}> = ({ students, onMessage }) => {
  const [mentorsData, setMentorsData] = useState<any>(null);
  const [interventions, setInterventions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [ivForm, setIvForm] = useState({ studentId: '', mentorId: '', reason: 'Low Readiness', priority: 'High', followUpDate: todayISO(7), actionPlan: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [mRes, iRes] = await Promise.all([
        apiRequest<any>('/api/tnp/mentors'),
        apiRequest<any>('/api/tnp/interventions'),
      ]);
      setMentorsData(mRes);
      setInterventions(iRes.interventions || []);
    } catch (e: any) {
      onMessage?.(e.message || 'Failed to load mentors & interventions');
    } finally {
      setLoading(false);
    }
  }, [onMessage]);

  useEffect(() => {
    void load();
  }, [load]);

  const createIntervention = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ivForm.studentId) return;
    try {
      await apiRequest('/api/tnp/interventions', {
        method: 'POST',
        body: JSON.stringify({ ...ivForm, studentId: Number(ivForm.studentId), mentorId: ivForm.mentorId ? Number(ivForm.mentorId) : null }),
      });
      setIvForm({ studentId: '', mentorId: '', reason: 'Low Readiness', priority: 'High', followUpDate: todayISO(7), actionPlan: '' });
      onMessage?.('Student intervention created.');
      void load();
    } catch (err: any) {
      onMessage?.(err.message);
    }
  };

  const updateIvStatus = async (id: number, status: string) => {
    try {
      await apiRequest(`/api/tnp/interventions/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      onMessage?.(`Intervention marked ${status}.`);
      void load();
    } catch (err: any) {
      onMessage?.(err.message);
    }
  };

  if (loading && !mentorsData) {
    return <div className="glass-card rounded-2xl p-6 text-xs text-[#6A6158] flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading mentor allocation &amp; interventions...</div>;
  }

  const mentors = mentorsData?.mentors || [];

  return (
    <div className="space-y-6">
      <MentorAllocationManager students={students} onMessage={onMessage} onChanged={() => void load()} />

      <div className="max-w-xl">
        <form onSubmit={createIntervention} className="glass-card rounded-2xl p-4 space-y-2.5">
          <div className="text-xs font-bold text-[#17151B] flex items-center gap-1.5"><HeartHandshake className="w-3.5 h-3.5 text-brand-ink" /> Launch Student Intervention</div>
          <select required value={ivForm.studentId} onChange={(e) => setIvForm({ ...ivForm, studentId: e.target.value })} className="w-full px-3 py-1.5 rounded-xl text-xs border border-[#DFD7C8]">
            <option value="">Select Student Requiring Support</option>
            {students.map((s: any) => <option key={s.id} value={s.id}>{s.name} (Readiness {s.readiness_score}%)</option>)}
          </select>
          <select value={ivForm.reason} onChange={(e) => setIvForm({ ...ivForm, reason: e.target.value })} className="w-full px-3 py-1.5 rounded-xl text-xs border border-[#DFD7C8]">
            <option>Low Readiness</option>
            <option>Active Backlogs</option>
            <option>Weak Skills</option>
            <option>Poor Assessment Performance</option>
          </select>
          <input placeholder="Action Plan" value={ivForm.actionPlan} onChange={(e) => setIvForm({ ...ivForm, actionPlan: e.target.value })} className="w-full px-3 py-1.5 rounded-xl text-xs border border-[#DFD7C8]" />
          <button type="submit" className="w-full py-1.5 rounded-xl bg-[#17151B] text-white text-xs font-semibold cursor-pointer">Create Intervention</button>
        </form>
      </div>

      {/* Interventions Monitoring Table */}
      <div className="glass-card rounded-2xl p-5 overflow-x-auto">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-[#17151B] flex items-center gap-2">
            <Users className="w-4 h-4 text-brand" /> Student Support &amp; Intervention Monitoring ({interventions.length})
          </h3>
          <span className="text-[11px] text-[#6A6158]">Pending Attestations: <b>{mentorsData?.pendingAttestationsCount ?? 0}</b></span>
        </div>
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-[#6A6158] border-b border-[#DFD7C8]">
              <th className="py-2 pr-3">Student</th>
              <th className="py-2 pr-3">Reason</th>
              <th className="py-2 pr-3">Mentor</th>
              <th className="py-2 pr-3">Before → Current</th>
              <th className="py-2 pr-3">Follow-Up</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2">Update</th>
            </tr>
          </thead>
          <tbody>
            {interventions.map((iv: any) => (
              <tr key={iv.id} className="border-b border-[#EAE3D5]/60">
                <td className="py-2.5 pr-3 font-semibold text-[#17151B]">{iv.student_name} <span className="text-[#6A6158] font-normal">({iv.branch})</span></td>
                <td className="py-2.5 pr-3">{iv.reason}</td>
                <td className="py-2.5 pr-3">{iv.mentor_name || 'Unassigned'}</td>
                <td className="py-2.5 pr-3">
                  {iv.readiness_before}% → <b>{iv.current_readiness}%</b>{' '}
                  <span className={iv.readinessDelta >= 0 ? 'text-brand-accent-ink' : 'text-rose-600'}>
                    ({iv.readinessDelta >= 0 ? `+${iv.readinessDelta}` : iv.readinessDelta}%)
                  </span>
                </td>
                <td className="py-2.5 pr-3">
                  {iv.follow_up_date} {iv.overdue && <span className="ml-1 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-600 text-[10px] font-bold">OVERDUE</span>}
                </td>
                <td className="py-2.5 pr-3 font-semibold">{iv.status}</td>
                <td className="py-2.5 flex gap-1">
                  {['Pending', 'In Progress', 'Completed'].map((st) => (
                    <button
                      key={st}
                      onClick={() => updateIvStatus(iv.id, st)}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold cursor-pointer ${
                        iv.status === st ? 'bg-brand-accent text-brand-accent-on' : 'glass-option'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
