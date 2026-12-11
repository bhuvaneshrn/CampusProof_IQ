import { DeleteAccountButton } from '../components/admin/DeleteAccountButton';
import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  BarChart3,
  FileSpreadsheet,
  BookMarked,
  History,
  Users,
  Download,
  UserPlus,
  CheckCircle2,
  Loader2,
  GitBranch,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Legend,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { apiRequest, downloadFile } from '../lib/api';
import { UniversityCollegeOverview } from './UniversityCollegeOverview';
import { BrandScope } from '../components/BrandScope';
import { RolloutPanel } from '../components/RolloutPanel';
import { GitHubInspector } from '../components/GitHubInspector';

/** KPIs the backend cannot measure yet come back as null: show a dash, never a made-up number. */
const fmtKpi = (value: number | null | undefined, unit: string) => (value == null ? '—' : `${value}${unit}`);

export const UNIV_ADMIN_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'analytics', label: 'Cross-College Analytics', icon: BarChart3 },
  { id: 'users', label: 'Manage Role Accounts', icon: Users },
  { id: 'reports', label: 'Accreditation Reports', icon: FileSpreadsheet },
  { id: 'policies', label: 'University Policies', icon: BookMarked },
  { id: 'git_verify', label: 'Git Verification', icon: GitBranch },
  { id: 'audit', label: 'Audit Summary', icon: History },
];

type UniversityStandards = {
  defaultTaxonomy: string;
  skillExpiryDays: number;
  fairnessThresholdRatio: number;
};

function UniversityPoliciesForm({ policies, universityId }: {
  policies: UniversityStandards;
  universityId: number;
}) {
  const [taxonomy, setTaxonomy] = useState(policies.defaultTaxonomy);
  const [expiry, setExpiry] = useState(String(policies.skillExpiryDays));
  const [threshold, setThreshold] = useState(String(policies.fairnessThresholdRatio));
  const [publishing, setPublishing] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const inputClass = 'block mt-1.5 w-full rounded-lg border border-[#DFD7C8] bg-[#F3EFE7] px-3 py-2 text-[#17151B]';

  async function publish(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (publishing) return;
    setMessage('');
    setError('');
    setPublishing(true);
    try {
      const result = await apiRequest(`/api/university/policies?universityId=${universityId}`, {
        method: 'PUT',
        body: JSON.stringify({
          defaultTaxonomy: taxonomy.trim(),
          skillExpiryDays: Number(expiry),
          fairnessThresholdRatio: Number(threshold),
        }),
      });
      setTaxonomy(result.policies.defaultTaxonomy);
      setExpiry(String(result.policies.skillExpiryDays));
      setThreshold(String(result.policies.fairnessThresholdRatio));
      setMessage(result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish university standards.');
    } finally {
      setPublishing(false);
    }
  }

  return (
    <form onSubmit={publish} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4 text-sm">
      <h3 className="text-base font-bold text-[#17151B]">University-Wide Standards &amp; Taxonomy Defaults</h3>
      <fieldset disabled={publishing} className="grid gap-4 sm:grid-cols-3 text-[#4A433C]">
        <label>
          Default Taxonomy
          <input className={inputClass} required maxLength={200} value={taxonomy}
            onChange={(event) => setTaxonomy(event.target.value)} />
        </label>
        <label>
          Skill Proof Expiry (days)
          <input className={inputClass} type="number" required min={1} max={36500} step={1} value={expiry}
            onChange={(event) => setExpiry(event.target.value)} />
        </label>
        <label>
          Four-Fifths Fairness Benchmark
          <input className={inputClass} type="number" required min={0} max={1} step="any" value={threshold}
            onChange={(event) => setThreshold(event.target.value)} />
        </label>
      </fieldset>
      <button type="submit" disabled={publishing || !taxonomy.trim()}
        className="px-4 py-2 rounded-xl bg-brand text-brand-on font-semibold cursor-pointer disabled:opacity-60">
        {publishing ? 'Publishing?' : 'Publish Standards to All Colleges'}
      </button>
      {message && <p role="status" className="text-brand-ink">{message}</p>}
      {error && <p role="alert" className="text-red-600">{error}</p>}
    </form>
  );
}

export const UniversityAdminPortal: React.FC<{ activePage: string }> = ({ activePage }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reportError, setReportError] = useState('');
  const [selectedCollegeId, setSelectedCollegeId] = useState<number | null>(null);
  const [collegeSearch, setCollegeSearch] = useState('');
  const collegeHeading = useRef<HTMLHeadingElement>(null);
  const [toast, setToast] = useState('');
  const [selectedBranding, setSelectedBranding] = useState<any>(null);

  // Create user across colleges
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newRole, setNewRole] = useState('college_admin');
  const [newCollegeId, setNewCollegeId] = useState('1');
  const managingAccounts = activePage === 'users';
  const showingDashboard = activePage === 'dashboard' || activePage === 'colleges';

  const showToast = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(''), 4000);
  };

  const load = async () => {
    setLoadError('');
    try {
      const res = await apiRequest(`/api/university/workspace${managingAccounts ? '?includeManagedStudents=true' : ''}`);
      setData(res);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not load the university workspace.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [managingAccounts, activePage === 'policies']);

  // The selected college's panel is drawn in that college's own branding, so switching colleges switches the look.
  const brandingCollegeId = showingDashboard ? selectedCollegeId : null;
  useEffect(() => {
    setSelectedBranding(null);
    if (!brandingCollegeId) return;
    let current = true;
    apiRequest(`/api/colleges/${brandingCollegeId}/branding`)
      .then((b) => current && setSelectedBranding(b))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [brandingCollegeId]);

  const exportReport = async (collegeId: number, filename: string) => {
    setReportError('');
    try {
      await downloadFile(`/api/reports/naac-pdf?collegeId=${collegeId}`, filename);
    } catch (error) {
      setReportError(error instanceof Error ? error.message : 'Could not download the accreditation report.');
    }
  };

  if (loadError) {
    return (
      <div role="alert" className="rounded-xl border border-[#DFD7C8] bg-[#FFFAF4] p-5 text-sm text-[#17151B]">
        <p>{loadError}</p>
        <button type="button" className="mt-2 font-semibold text-brand-ink underline" onClick={() => void load()}>Retry</button>
      </div>
    );
  }

  if (loading || !data) {
    return (
      <div className="p-12 flex items-center justify-center text-[#6A6158] gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-brand-ink" /> Loading University Administrator Portal...
      </div>
    );
  }

  const { university, totals, colleges, users, auditSummary } = data;

  const collegeComparisonChart = colleges.map((c: any) => ({
    id: c.college.id,
    code: c.college.code,
    name: c.college.name,
    placed: c.kpis.placedCount,
    unplaced: c.kpis.unplacedCount,
    placementRate: c.kpis.placementRate,
    skillCoverage: c.kpis.verifiedSkillCoverage,
  }));

  const selectedCollege = colleges.find((c: any) => c.college.id === selectedCollegeId);
  const collegeQuery = collegeSearch.trim().toLowerCase();
  const visibleColleges = colleges.filter(({ college }: any) =>
    [college.name, college.code, college.city].some((value) => value?.toLowerCase().includes(collegeQuery)));
  const pieData = selectedCollege
    ? [
        { name: 'Placed Students', value: selectedCollege.kpis.placedCount, color: 'var(--brand-accent)' },
        { name: 'Unplaced Students', value: selectedCollege.kpis.unplacedCount, color: 'var(--brand)' },
      ]
    : [];

  return (
    <div className="space-y-6">
      {reportError && <p role="alert" className="text-sm text-red-600">{reportError}</p>}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-brand-accent text-brand-accent-on text-sm font-medium shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> {toast}
        </div>
      )}

      {/* U1 & U2. DASHBOARD + PLACED VS UNPLACED GRAPH + TAP COLLEGE FOR KPI ANALYSIS */}
      {showingDashboard && (
        <div className="space-y-6">
          {/* University KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Affiliated Colleges</div>
              <div className="dashboard-metric text-[#17151B] mt-1">{totals.collegesCount}</div>
              <div className="text-[11px] text-brand-ink mt-0.5">{university?.name}</div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Total Students</div>
              <div className="dashboard-metric text-[#17151B] mt-1">{totals.totalStudents}</div>
            </div>
            <div className="p-4 rounded-2xl bg-brand-accent/10 border border-brand-accent/35">
              <div className="text-xs text-brand-accent-ink">Total Placed</div>
              <div className="dashboard-metric text-brand-accent-ink mt-1">{totals.totalPlaced}</div>
              <div className="text-[11px] text-[#6A6158]">Rate: {totals.overallPlacementRate}%</div>
            </div>
            <div className="p-4 rounded-2xl bg-brand/10 border border-brand/35">
              <div className="text-xs text-brand-ink">Total Unplaced</div>
              <div className="dashboard-metric text-brand-ink mt-1">{totals.totalUnplaced}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <h3 className="text-base font-bold text-[#17151B]">Affiliated colleges</h3>
            <label className="flex flex-col gap-1 text-xs text-[#4A433C]">
              Find a college
              <input type="search" value={collegeSearch} onChange={(event) => setCollegeSearch(event.target.value)}
                placeholder="Name, code, or city"
                className="rounded-lg border border-[#DFD7C8] bg-[#FFFAF4] px-3 py-2 text-sm text-[#17151B]" />
            </label>
          </div>
          {!visibleColleges.length && <p role="status" className="text-sm text-[#6A6158]">No colleges found.</p>}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleColleges.map((c: any) => {
              const isSelected = selectedCollege?.college.id === c.college.id;
              return (
                <button
                  key={c.college.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelectedCollegeId(c.college.id);
                    requestAnimationFrame(() => collegeHeading.current?.focus());
                  }}
                  className={`p-5 rounded-2xl border text-left transition cursor-pointer ${
                    isSelected
                      ? 'bg-brand/10 border-brand shadow-lg shadow-indigo-950/30'
                      : 'bg-[#FFFAF4] border-[#DFD7C8] hover:border-[#B9AC98]'
                  }`}
                >
                  <div className="flex justify-between items-start gap-2">
                    <div>
                      <span className="text-xs font-bold px-2 py-0.5 rounded bg-brand/12 text-brand-ink">
                        {c.college.code}
                      </span>
                      <h4 className="text-base font-bold text-[#17151B] mt-2">{c.college.name}</h4>
                      <p className="text-xs text-[#6A6158]">
                        {c.college.city} • {c.college.tier}
                      </p>
                    </div>
                    <div className="text-right">
                      <div className="dashboard-metric text-brand-accent-ink">{c.kpis.placementRate}%</div>
                      <div className="text-[11px] text-[#6A6158]">Placement Rate</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 mt-4 pt-3 border-t border-[#DFD7C8] text-xs">
                    <div>
                      <span className="text-[#6A6158]">Placed:</span>{' '}
                      <strong className="text-brand-accent-ink">{c.kpis.placedCount}</strong>
                    </div>
                    <div>
                      <span className="text-[#6A6158]">Unplaced:</span>{' '}
                      <strong className="text-brand-ink">{c.kpis.unplacedCount}</strong>
                    </div>
                    <div>
                      <span className="text-[#6A6158]">Skill Cov:</span>{' '}
                      <strong className="text-brand-ink">{c.kpis.verifiedSkillCoverage}%</strong>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected College Detailed KPI Graph Analysis */}
          {selectedCollege && (
            <BrandScope
              colors={selectedBranding?.collegeId === selectedCollege.college.id ? selectedBranding : null}
              className="p-6 rounded-2xl border border-brand/40 bg-[#FFFAF4] space-y-5"
            >
              <div className="flex flex-wrap justify-between items-center gap-3 border-b-2 border-brand/40 pb-4">
                <div className="flex items-center gap-3">
                  {selectedBranding?.collegeId === selectedCollege.college.id && selectedBranding.logoUrl && (
                    <img src={selectedBranding.logoUrl} alt={`${selectedCollege.college.name} logo`} className="w-10 h-10 rounded-xl object-contain bg-white border border-[#DFD7C8]" />
                  )}
                  <div>
                    <div className="text-xs text-brand-ink font-semibold uppercase">College overview</div>
                    <h3 ref={collegeHeading} tabIndex={-1} className="text-xl font-bold text-[#17151B]">{selectedBranding?.collegeId === selectedCollege.college.id ? selectedBranding.name : selectedCollege.college.name}</h3>
                  </div>
                </div>
                <button
                  onClick={() => void exportReport(selectedCollege.college.id, `NAAC_Report_${selectedCollege.college.code}.pdf`)}
                  className="px-4 py-2 rounded-xl bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-xs font-semibold flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" /> Export College NAAC PDF
                </button>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3 text-xs">
                {[
                  ['Placement Rate', `${selectedCollege.kpis.placementRate}%`, 'text-brand-accent-ink'],
                  ['Verified Skill Coverage', `${selectedCollege.kpis.verifiedSkillCoverage}%`, 'text-brand-ink'],
                  ['Skill-Gap Closure', fmtKpi(selectedCollege.kpis.skillGapClosureRate, '%'), 'text-brand-accent-ink'],
                  ['Shortlist-to-Offer', fmtKpi(selectedCollege.kpis.shortlistToOfferRatio, '%'), 'text-brand-ink'],
                  ['Time-to-Shortlist', fmtKpi(selectedCollege.kpis.timeToShortlistDays, 'd'), 'text-[#17151B]'],
                  ['Recruiter Drive Engagement', fmtKpi(selectedCollege.kpis.recruiterEngagementScore, '%'), 'text-brand-ink'],
                  ['Avg Package', fmtKpi(selectedCollege.kpis.avgPackageLpa, ' LPA'), 'text-brand-accent-ink'],
                ].map(([lbl, val, cls]) => (
                  <div key={lbl} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                    <div className="text-[#6A6158]">{lbl}</div>
                    <div className={`text-lg font-bold mt-1 ${cls}`}>{val}</div>
                  </div>
                ))}
              </div>

              <UniversityCollegeOverview key={selectedCollege.college.id}
                collegeId={selectedCollege.college.id} universityId={university.id} />

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                  <div className="text-xs font-semibold text-[#4A433C] mb-2">
                    {selectedCollege.college.code} — Placed vs Unplaced Ratio
                  </div>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={pieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={75} label>
                          {pieData.map((entry, idx) => (
                            <Cell key={idx} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip />
                        <Legend />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                  <div className="text-xs font-semibold text-[#4A433C] mb-2">
                    {selectedCollege.college.code} — Branch-Wise Placement & Readiness
                  </div>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={selectedCollege.branchBreakdown}>
                        <XAxis dataKey="branch" stroke="#6A6158" fontSize={11} />
                        <YAxis stroke="#6A6158" fontSize={11} />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="placed" name="Placed" fill="var(--brand-accent)" radius={[8, 8, 0, 0]} />
                        <Bar dataKey="unplaced" name="Unplaced" fill="var(--brand)" radius={[8, 8, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            </BrandScope>
          )}
          {/* University Placed vs Unplaced Graph Across Every College */}
          <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[#17151B]">
                  Placement comparison
                </h3>
              </div>
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={collegeComparisonChart}>
                  <XAxis dataKey="code" stroke="#4A433C" fontSize={12} />
                  <YAxis stroke="#6A6158" fontSize={11} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="placed" name="Placed Students" fill="var(--brand-accent)" radius={[8, 8, 0, 0]} />
                  <Bar dataKey="unplaced" name="Unplaced Students" fill="var(--brand)" radius={[8, 8, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

        </div>
      )}

      {/* U3. CROSS-COLLEGE ANALYTICS */}
      {activePage === 'analytics' && (
        <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
          <h3 className="text-base font-bold text-[#17151B]">Cross-College Aggregated Placement & Skill Coverage Trends</h3>
          <p className="text-xs text-[#6A6158]">Aggregated metrics only — student-level PII remains strictly isolated per college tenant.</p>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={collegeComparisonChart}>
                <XAxis dataKey="code" stroke="#4A433C" />
                <YAxis stroke="#6A6158" />
                <Tooltip />
                <Legend />
                <Bar dataKey="placementRate" name="Placement Rate %" fill="var(--brand-accent)" radius={[8, 8, 0, 0]} />
                <Bar dataKey="skillCoverage" name="Verified Skill Coverage %" fill="var(--brand)" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* MANAGE ROLE ACCOUNTS ACROSS COLLEGES (CREATE & DELETE) */}
      {activePage === 'users' && (
        <div className="space-y-5">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest('/api/admin/users', {
                  method: 'POST',
                  body: JSON.stringify({
                    name: newName,
                    email: newEmail,
                    password: newPass,
                    role: newRole,
                    collegeId: newCollegeId,
                  }),
                });
                setNewName('');
                setNewEmail('');
                showToast(`Created ${newRole} account!`);
                load();
              } catch (err: any) {
                showToast(err.message);
              }
            }}
            className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3"
          >
            <h3 className="text-sm font-bold text-[#17151B] flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-brand-ink" /> University Admin — Create Account Across Any College
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              <input required placeholder="Name" value={newName} onChange={(e) => setNewName(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
              <input required type="email" placeholder="Email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
              <input required type="password" placeholder="Password" value={newPass} onChange={(e) => setNewPass(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
              <select value={newRole} onChange={(e) => setNewRole(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]">
                <option value="college_admin">College Admin</option>
                <option value="tnp_officer">T&P Officer</option>
                <option value="dept_coordinator">Dept Coordinator</option>
                <option value="mentor">Mentor</option>
                <option value="recruiter">Recruiter</option>
                <option value="student">Student</option>
              </select>
              <select value={newCollegeId} onChange={(e) => setNewCollegeId(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]">
                {colleges.map((c: any) => (
                  <option key={c.college.id} value={c.college.id}>
                    {c.college.code}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="px-4 py-2 rounded-xl bg-brand text-brand-on text-xs font-semibold cursor-pointer">
              Create Account
            </button>
          </form>

          <div className="overflow-x-auto rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F3EFE7] text-[#6A6158]">
                <tr>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">College</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DFD7C8]">
                {users.map((u: any) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3 text-[#17151B] font-semibold">{u.name}</td>
                    <td className="px-4 py-3 text-[#4A433C]">{u.email}</td>
                    <td className="px-4 py-3 uppercase text-brand-ink">{u.role}</td>
                    <td className="px-4 py-3 text-[#6A6158]">{u.college_code || 'University'}</td>
                    <td className="px-4 py-3">
                      {!['main_admin', 'university_admin'].includes(u.role) && (
                        <DeleteAccountButton userId={u.id} name={u.name} onDeleted={() => {
                          showToast('Account deleted.');
                          load();
                        }} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* U4. ACCREDITATION REPORTS */}
      {activePage === 'reports' && <RolloutPanel />}
      {activePage === 'reports' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {colleges.map((c: any) => (
            <div key={c.college.id} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex justify-between items-center">
              <div>
                <div className="text-base font-bold text-[#17151B]">{c.college.name}</div>
                <div className="text-xs text-[#6A6158]">Placement Rate: {c.kpis.placementRate}% • Avg: {fmtKpi(c.kpis.avgPackageLpa, ' LPA')}</div>
              </div>
              <button
                onClick={() => void exportReport(c.college.id, `NAAC_${c.college.code}.pdf`)}
                className="px-3.5 py-2 rounded-xl bg-brand-accent text-brand-accent-on text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" /> NAAC PDF
              </button>
            </div>
          ))}
        </div>
      )}

      {activePage === 'policies' && university && (
        <UniversityPoliciesForm key={JSON.stringify([university.id, university.policies])} universityId={university.id} policies={university.policies} />
      )}

      {activePage === 'git_verify' && (
        <GitHubInspector title="University Admin — Git Repository & Profile Verification" />
      )}

      {/* U6. AUDIT SUMMARY */}
      {activePage === 'audit' && (
        <div className="rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4] divide-y divide-[#DFD7C8]">
          <div className="p-3 text-[11px] text-[#6A6158]">
            University-level summary: actions per affiliated college. Individual records and details stay within each college.
          </div>
          {auditSummary.length === 0 && <div className="p-3.5 text-xs text-[#6A6158]">No recorded actions yet.</div>}
          {auditSummary.map((l: any) => (
            <div key={l.id} className="p-3.5 text-xs flex justify-between gap-3">
              <span>
                <strong className="text-brand-ink">{l.action}</strong> ({l.actor_role})
              </span>
              <span className="text-[#7E746A]">
                {l.college_code || 'Platform'} • {(l.ts || l.created_at || '').toString().slice(0, 16).replace('T', ' ')}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
