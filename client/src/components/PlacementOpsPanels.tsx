'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  BarChart3,
  Briefcase,
  Calendar,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Filter,
  FolderTree,
  GraduationCap,
  HeartHandshake,
  Loader2,
  Plus,
  RefreshCw,
  TrendingUp,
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
import { apiRequest, getToken } from '../lib/api';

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
  const [ay, setAy] = useState('2026-27');
  const [month, setMonth] = useState('2026-12');
  const [exporting, setExporting] = useState('');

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

  const handleExport = async (scope: 'monthly' | 'annual', format: 'pdf' | 'csv') => {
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
  return (
    <div className="space-y-6">
      <div className="glass-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#17151B]">
            <Filter className="w-4 h-4 text-brand" /> Filters:
          </div>
          <select value={ay} onChange={(e) => setAy(e.target.value)} className="px-3 py-1.5 rounded-xl glass-option text-xs">
            <option value="2026-27">AY 2026-27</option>
            <option value="2025-26">AY 2025-26</option>
          </select>
          <select value={dept} onChange={(e) => setDept(e.target.value)} className="px-3 py-1.5 rounded-xl glass-option text-xs">
            <option value="ALL">All Departments</option>
            <option value="CSE">CSE</option>
            <option value="IT">IT</option>
            <option value="AIDS">AIDS</option>
            <option value="EXTC">EXTC</option>
          </select>
          <select value={batch} onChange={(e) => setBatch(e.target.value)} className="px-3 py-1.5 rounded-xl glass-option text-xs">
            <option value="ALL">All Batches</option>
            <option value="2025">Batch 2025</option>
            <option value="2026">Batch 2026</option>
            <option value="2027">Batch 2027</option>
          </select>
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="px-3 py-1.5 rounded-xl glass-option text-xs" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => handleExport('monthly', 'pdf')}
            disabled={!!exporting}
            className="px-3 py-1.5 rounded-xl glass-option text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-brand" /> Monthly PDF
          </button>
          <button
            onClick={() => handleExport('monthly', 'csv')}
            disabled={!!exporting}
            className="px-3 py-1.5 rounded-xl glass-option text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" /> Monthly Excel/CSV
          </button>
          <button
            onClick={() => handleExport('annual', 'pdf')}
            disabled={!!exporting}
            className="px-3 py-1.5 rounded-xl bg-brand text-brand-on text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-sm"
          >
            <Download className="w-3.5 h-3.5" /> Annual PDF
          </button>
          <button
            onClick={() => handleExport('annual', 'csv')}
            disabled={!!exporting}
            className="px-3 py-1.5 rounded-xl bg-brand-accent text-brand-accent-on text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-sm"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Annual Excel/CSV
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          ['Registration Rate', `${s.registrationRate ?? 0}%`, `${s.totalApplications ?? 0} total applications`],
          ['Attendance Rate', `${s.attendanceRate ?? 0}%`, 'Present across drives'],
          ['Eligibility & Qualification', `${s.eligibilityRate ?? 0}%`, `${s.assessmentQualificationRate ?? 0}% assessment qualified`],
          ['Selection / Conversion', `${s.selectionRate ?? 0}%`, `${s.conversionRate ?? 0}% shortlist-to-offer`],
        ].map(([label, val, sub]) => (
          <div key={label} className="glass-card rounded-2xl p-4">
            <div className="text-[11px] text-[#6A6158] font-medium">{label}</div>
            <div className="dashboard-metric text-[#17151B] mt-1">{val}</div>
            <div className="text-[11px] text-brand-ink mt-1">{sub}</div>
          </div>
        ))}
      </div>

      {/* Modernized Charts */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="glass-card rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-[#17151B] flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-brand" /> Round-Wise Recruitment Funnel
            </h3>
            <span className="text-[11px] text-[#6A6158]">Avg Mock Score: {s.avgAssessmentScore ?? 0}%</span>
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
                <Legend />
                <Bar dataKey="count" name="Candidates" fill="url(#funnelGrad)" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5">
          <h3 className="text-sm font-bold text-[#17151B] flex items-center gap-2 mb-3">
            <TrendingUp className="w-4 h-4 text-brand-accent-ink" /> Monthly Drives &amp; Selections Comparison
          </h3>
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
        <h3 className="text-sm font-bold text-[#17151B] mb-3">Company-Wise Placement Statistics &amp; Individual Drive Reports</h3>
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-[#6A6158] border-b border-[#DFD7C8]">
              <th className="py-2 pr-3">Company</th>
              <th className="py-2 pr-3">Role</th>
              <th className="py-2 pr-3">Date</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2 pr-3">Package</th>
              <th className="py-2 pr-3">Registered</th>
              <th className="py-2 pr-3">Shortlisted</th>
              <th className="py-2 pr-3">Selected</th>
              <th className="py-2 pr-3">Conversion</th>
              <th className="py-2">Reports</th>
            </tr>
          </thead>
          <tbody>
            {(data?.companyStats || []).map((c: any) => (
              <tr key={c.driveId} className="border-b border-[#EAE3D5]/60">
                <td className="py-2.5 pr-3 font-semibold text-[#17151B]">{c.company}</td>
                <td className="py-2.5 pr-3">{c.role}</td>
                <td className="py-2.5 pr-3">{c.date}</td>
                <td className="py-2.5 pr-3">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                    c.status === 'completed' ? 'bg-slate-500/15 text-slate-600 dark:text-slate-300' :
                    c.status === 'ongoing' ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' :
                    'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  }`}>{c.status}</span>
                </td>
                <td className="py-2.5 pr-3 font-semibold">{c.packageLpa} LPA</td>
                <td className="py-2.5 pr-3">{c.registered}</td>
                <td className="py-2.5 pr-3">{c.shortlisted}</td>
                <td className="py-2.5 pr-3 font-bold text-brand-accent-ink">{c.selected}</td>
                <td className="py-2.5 pr-3">{c.conversionRate}%</td>
                <td className="py-2.5 flex gap-1.5">
                  <button
                    onClick={() => downloadReportFile(`/api/tnp/reports/drive/${c.driveId}/export?format=pdf`, `Drive_${c.driveId}.pdf`)}
                    className="px-2 py-1 rounded-lg glass-option text-[10px] font-semibold cursor-pointer"
                  >
                    PDF
                  </button>
                  <button
                    onClick={() => downloadReportFile(`/api/tnp/reports/drive/${c.driveId}/export?format=csv`, `Drive_${c.driveId}.csv`)}
                    className="px-2 py-1 rounded-lg glass-option text-[10px] font-semibold cursor-pointer"
                  >
                    Excel
                  </button>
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
  const [ay, setAy] = useState('2026-27');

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
            <option value="2026-27">AY 2026-27</option>
            <option value="2025-26">AY 2025-26</option>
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
  const [ay, setAy] = useState('2026-27');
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
      <div className="glass-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#17151B] flex items-center gap-2">
            <Award className="w-5 h-5 text-brand" /> Annual Placement &amp; Mock Drive Leaderboards
          </h2>
          <p className="text-xs text-[#6A6158] mt-0.5">
            {tab === 'mock' ? data?.scoringCriteria?.mockDrives : data?.scoringCriteria?.companyDrives}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setTab('mock')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${tab === 'mock' ? 'bg-brand text-brand-on' : 'glass-option'}`}
          >
            College Mock Drives
          </button>
          <button
            onClick={() => setTab('company')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${tab === 'company' ? 'bg-brand-accent text-brand-accent-on' : 'glass-option'}`}
          >
            Company Recruitment Drives
          </button>
          <select value={ay} onChange={(e) => setAy(e.target.value)} className="px-3 py-1.5 rounded-xl glass-option text-xs">
            <option value="2026-27">AY 2026-27</option>
            <option value="2025-26">AY 2025-26</option>
          </select>
        </div>
      </div>

      <div className="glass-card rounded-2xl p-5 overflow-x-auto">
        {loading ? (
          <div className="text-xs text-[#6A6158] flex items-center gap-2 py-4"><Loader2 className="w-4 h-4 animate-spin" /> Loading leaderboard...</div>
        ) : rows.length === 0 ? (
          <div className="text-xs text-[#6A6158] py-4">No recorded results for {ay} in this category yet.</div>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[#6A6158] border-b border-[#DFD7C8]">
                <th className="py-2 pr-3">Rank</th>
                <th className="py-2 pr-3">Student</th>
                <th className="py-2 pr-3">Dept / Batch</th>
                {tab === 'mock' ? (
                  <>
                    <th className="py-2 pr-3">Attempts</th>
                    <th className="py-2 pr-3">Qualified</th>
                    <th className="py-2 pr-3">Avg Score</th>
                    <th className="py-2 pr-3">Best Score</th>
                  </>
                ) : (
                  <>
                    <th className="py-2 pr-3">Drives</th>
                    <th className="py-2 pr-3">Shortlists</th>
                    <th className="py-2 pr-3">Offers</th>
                    <th className="py-2 pr-3">Company / Package</th>
                  </>
                )}
                <th className="py-2">Composite Score</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r: any) => (
                <tr key={r.studentId} className="border-b border-[#EAE3D5]/60">
                  <td className="py-2.5 pr-3 font-extrabold text-brand">#{r.rank}</td>
                  <td className="py-2.5 pr-3 font-semibold text-[#17151B]">{r.name} <span className="text-[#6A6158] font-normal">({r.rollNo})</span></td>
                  <td className="py-2.5 pr-3">{r.branch} • {r.batchYear}</td>
                  {tab === 'mock' ? (
                    <>
                      <td className="py-2.5 pr-3">{r.attemptsCount}</td>
                      <td className="py-2.5 pr-3">{r.qualifiedCount}</td>
                      <td className="py-2.5 pr-3 font-semibold">{r.avgScorePct}%</td>
                      <td className="py-2.5 pr-3">{r.bestScorePct}%</td>
                    </>
                  ) : (
                    <>
                      <td className="py-2.5 pr-3">{r.drivesParticipated}</td>
                      <td className="py-2.5 pr-3">{r.shortlistedCount}</td>
                      <td className="py-2.5 pr-3 font-bold text-brand-accent-ink">{r.offersCount}</td>
                      <td className="py-2.5 pr-3">{r.placedCompany ? `${r.placedCompany} (${r.packageLpa} LPA)` : '—'}</td>
                    </>
                  )}
                  <td className="py-2.5 font-extrabold text-[#17151B]">{r.leaderboardScore}</td>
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
  const [mForm, setMForm] = useState({ name: '', email: '', mentorType: 'College Mentor', department: 'CSE', skills: 'Python, SQL', maxCapacity: '15' });
  const [allocForm, setAllocForm] = useState({ mentorId: '', studentId: '', skillFocus: 'Backend & Coding', programme: 'Placement Acceleration', followUpDate: '2026-12-18' });
  const [ivForm, setIvForm] = useState({ studentId: '', mentorId: '', reason: 'Low Readiness', priority: 'High', followUpDate: '2026-12-16', actionPlan: '' });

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

  const addMentor = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/tnp/mentors', {
        method: 'POST',
        body: JSON.stringify({
          ...mForm,
          skills: mForm.skills.split(',').map((s) => s.trim()).filter(Boolean),
          maxCapacity: Number(mForm.maxCapacity || 15),
        }),
      });
      setMForm({ name: '', email: '', mentorType: 'College Mentor', department: 'CSE', skills: 'Python, SQL', maxCapacity: '15' });
      onMessage?.('Mentor added.');
      void load();
    } catch (err: any) {
      onMessage?.(err.message);
    }
  };

  const allocateMentor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allocForm.mentorId || !allocForm.studentId) return;
    try {
      await apiRequest('/api/tnp/mentors/allocate', {
        method: 'POST',
        body: JSON.stringify({ ...allocForm, mentorId: Number(allocForm.mentorId), studentId: Number(allocForm.studentId) }),
      });
      onMessage?.('Mentor allocated to student.');
      void load();
    } catch (err: any) {
      onMessage?.(err.message);
    }
  };

  const createIntervention = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ivForm.studentId) return;
    try {
      await apiRequest('/api/tnp/interventions', {
        method: 'POST',
        body: JSON.stringify({ ...ivForm, studentId: Number(ivForm.studentId), mentorId: ivForm.mentorId ? Number(ivForm.mentorId) : null }),
      });
      setIvForm({ studentId: '', mentorId: '', reason: 'Low Readiness', priority: 'High', followUpDate: '2026-12-16', actionPlan: '' });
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
      {/* Mentor Roster & Workload */}
      <div className="grid md:grid-cols-4 gap-4">
        {mentors.map((m: any) => (
          <div key={m.id} className="glass-card rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-brand/15 text-brand-ink">{m.mentor_type}</span>
              <span className="text-[11px] text-[#6A6158]">{m.department}</span>
            </div>
            <div className="text-sm font-bold text-[#17151B]">{m.name}</div>
            <div className="text-[11px] text-[#6A6158]">Assigned: <b>{m.assignedStudentsCount}</b> / {m.max_capacity} • Overdue: <b className={m.overdueFollowUps > 0 ? 'text-rose-600' : ''}>{m.overdueFollowUps}</b></div>
            <div className="w-full h-1.5 rounded-full bg-[#DFD7C8] overflow-hidden">
              <div className="h-full bg-brand" style={{ width: `${m.workloadPct}%` }} />
            </div>
          </div>
        ))}
      </div>

      {/* Forms: Add Mentor + Allocate + Create Intervention */}
      <div className="grid lg:grid-cols-3 gap-4">
        <form onSubmit={addMentor} className="glass-card rounded-2xl p-4 space-y-2.5">
          <div className="text-xs font-bold text-[#17151B] flex items-center gap-1.5"><Plus className="w-3.5 h-3.5 text-brand" /> Add Mentor / Assessor</div>
          <input required placeholder="Full Name" value={mForm.name} onChange={(e) => setMForm({ ...mForm, name: e.target.value })} className="w-full px-3 py-1.5 rounded-xl text-xs border border-[#DFD7C8]" />
          <select value={mForm.mentorType} onChange={(e) => setMForm({ ...mForm, mentorType: e.target.value })} className="w-full px-3 py-1.5 rounded-xl text-xs border border-[#DFD7C8]">
            <option>College Mentor</option>
            <option>Industry Mentor</option>
            <option>Training Mentor</option>
            <option>External Assessor</option>
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input placeholder="Dept (CSE)" value={mForm.department} onChange={(e) => setMForm({ ...mForm, department: e.target.value })} className="px-3 py-1.5 rounded-xl text-xs border border-[#DFD7C8]" />
            <input type="number" placeholder="Capacity" value={mForm.maxCapacity} onChange={(e) => setMForm({ ...mForm, maxCapacity: e.target.value })} className="px-3 py-1.5 rounded-xl text-xs border border-[#DFD7C8]" />
          </div>
          <button type="submit" className="w-full py-1.5 rounded-xl bg-brand text-brand-on text-xs font-semibold cursor-pointer">Add Mentor</button>
        </form>

        <form onSubmit={allocateMentor} className="glass-card rounded-2xl p-4 space-y-2.5">
          <div className="text-xs font-bold text-[#17151B] flex items-center gap-1.5"><UserCheck className="w-3.5 h-3.5 text-brand-accent-ink" /> Allocate Mentor to Student</div>
          <select required value={allocForm.mentorId} onChange={(e) => setAllocForm({ ...allocForm, mentorId: e.target.value })} className="w-full px-3 py-1.5 rounded-xl text-xs border border-[#DFD7C8]">
            <option value="">Select Mentor</option>
            {mentors.map((m: any) => <option key={m.id} value={m.id}>{m.name} ({m.mentor_type})</option>)}
          </select>
          <select required value={allocForm.studentId} onChange={(e) => setAllocForm({ ...allocForm, studentId: e.target.value })} className="w-full px-3 py-1.5 rounded-xl text-xs border border-[#DFD7C8]">
            <option value="">Select Student</option>
            {students.map((s: any) => <option key={s.id} value={s.id}>{s.name} ({s.branch} • {s.readiness_score}%)</option>)}
          </select>
          <input placeholder="Skill / Programme Focus" value={allocForm.skillFocus} onChange={(e) => setAllocForm({ ...allocForm, skillFocus: e.target.value })} className="w-full px-3 py-1.5 rounded-xl text-xs border border-[#DFD7C8]" />
          <button type="submit" className="w-full py-1.5 rounded-xl bg-brand-accent text-brand-accent-on text-xs font-semibold cursor-pointer">Assign Mentor</button>
        </form>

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
