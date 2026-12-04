import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Building2,
  BarChart3,
  FileSpreadsheet,
  BookMarked,
  History,
  Users,
  Download,
  UserPlus,
  Trash2,
  CheckCircle2,
  Loader2,
  MousePointerClick,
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

export const UNIV_ADMIN_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'colleges', label: 'Colleges & KPI Drilldown', icon: Building2 },
  { id: 'analytics', label: 'Cross-College Analytics', icon: BarChart3 },
  { id: 'users', label: 'Manage Role Accounts', icon: Users },
  { id: 'reports', label: 'Accreditation Reports', icon: FileSpreadsheet },
  { id: 'policies', label: 'University Policies', icon: BookMarked },
  { id: 'audit', label: 'Audit Summary', icon: History },
];

export const UniversityAdminPortal: React.FC<{ activePage: string }> = ({ activePage }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [selectedCollegeId, setSelectedCollegeId] = useState<number | null>(null);
  const [toast, setToast] = useState('');

  // Create user across colleges
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPass, setNewPass] = useState('Pass@123');
  const [newRole, setNewRole] = useState('college_admin');
  const [newCollegeId, setNewCollegeId] = useState('1');

  const showToast = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(''), 4000);
  };

  const load = async () => {
    try {
      const res = await apiRequest('/api/university/workspace');
      setData(res);
      if (res.colleges?.[0] && !selectedCollegeId) {
        setSelectedCollegeId(res.colleges[0].college.id);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading || !data) {
    return (
      <div className="p-12 flex items-center justify-center text-slate-400 gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-indigo-400" /> Loading University Administrator Portal...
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

  const selectedCollege = colleges.find((c: any) => c.college.id === selectedCollegeId) || colleges[0];
  const pieData = selectedCollege
    ? [
        { name: 'Placed Students', value: selectedCollege.kpis.placedCount, color: '#10b981' },
        { name: 'Unplaced Students', value: selectedCollege.kpis.unplacedCount, color: '#f59e0b' },
      ]
    : [];

  return (
    <div className="space-y-6">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-emerald-600 text-white text-sm font-medium shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> {toast}
        </div>
      )}

      {/* U1 & U2. DASHBOARD + PLACED VS UNPLACED GRAPH + TAP COLLEGE FOR KPI ANALYSIS */}
      {(activePage === 'dashboard' || activePage === 'colleges') && (
        <div className="space-y-6">
          {/* University KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
              <div className="text-xs text-slate-400">Affiliated Colleges</div>
              <div className="text-2xl font-extrabold text-white mt-1">{totals.collegesCount}</div>
              <div className="text-[11px] text-indigo-300 mt-0.5">{university?.name}</div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
              <div className="text-xs text-slate-400">Total Students</div>
              <div className="text-2xl font-extrabold text-white mt-1">{totals.totalStudents}</div>
            </div>
            <div className="p-4 rounded-2xl bg-emerald-950/30 border border-emerald-800/50">
              <div className="text-xs text-emerald-300">Total Placed</div>
              <div className="text-2xl font-extrabold text-emerald-400 mt-1">{totals.totalPlaced}</div>
              <div className="text-[11px] text-slate-400">Rate: {totals.overallPlacementRate}%</div>
            </div>
            <div className="p-4 rounded-2xl bg-amber-950/30 border border-amber-800/50">
              <div className="text-xs text-amber-300">Total Unplaced</div>
              <div className="text-2xl font-extrabold text-amber-400 mt-1">{totals.totalUnplaced}</div>
              <div className="text-[11px] text-slate-400">Active remediation cohorts</div>
            </div>
          </div>

          {/* University Placed vs Unplaced Graph Across Every College */}
          <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-white">
                  University-Wide Placed vs Unplaced Students Across Every College
                </h3>
                <p className="text-xs text-slate-400 flex items-center gap-1">
                  <MousePointerClick className="w-3.5 h-3.5 text-indigo-400" />
                  Tap any college card below to inspect its detailed KPI Graph Analysis.
                </p>
              </div>
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={collegeComparisonChart}>
                  <XAxis dataKey="code" stroke="#cbd5e1" fontSize={12} />
                  <YAxis stroke="#94a3b8" fontSize={11} />
                  <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#fff' }} />
                  <Legend />
                  <Bar dataKey="placed" name="Placed Students" fill="#10b981" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="unplaced" name="Unplaced Students" fill="#f59e0b" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Clickable College Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {colleges.map((c: any) => {
              const isSelected = selectedCollege?.college.id === c.college.id;
              return (
                <button
                  key={c.college.id}
                  onClick={() => setSelectedCollegeId(c.college.id)}
                  className={`p-5 rounded-2xl border text-left transition cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-950/50 border-indigo-500 shadow-lg shadow-indigo-950/30'
                      : 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex justify-between items-start gap-2">
                    <div>
                      <span className="text-xs font-bold px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                        {c.college.code}
                      </span>
                      <h4 className="text-base font-bold text-white mt-2">{c.college.name}</h4>
                      <p className="text-xs text-slate-400">
                        {c.college.city} • {c.college.tier}
                      </p>
                    </div>
                    <div className="text-right">
                      <div className="text-2xl font-extrabold text-emerald-400">{c.kpis.placementRate}%</div>
                      <div className="text-[11px] text-slate-400">Placement Rate</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 mt-4 pt-3 border-t border-slate-800/80 text-xs">
                    <div>
                      <span className="text-slate-400">Placed:</span>{' '}
                      <strong className="text-emerald-300">{c.kpis.placedCount}</strong>
                    </div>
                    <div>
                      <span className="text-slate-400">Unplaced:</span>{' '}
                      <strong className="text-amber-300">{c.kpis.unplacedCount}</strong>
                    </div>
                    <div>
                      <span className="text-slate-400">Skill Cov:</span>{' '}
                      <strong className="text-indigo-300">{c.kpis.verifiedSkillCoverage}%</strong>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected College Detailed KPI Graph Analysis */}
          {selectedCollege && (
            <div className="p-6 rounded-2xl border border-indigo-700/60 bg-slate-900/80 space-y-5">
              <div className="flex flex-wrap justify-between items-center gap-3 border-b border-slate-800 pb-4">
                <div>
                  <div className="text-xs text-indigo-400 font-semibold uppercase">Selected College KPI Analysis</div>
                  <h3 className="text-xl font-bold text-white">{selectedCollege.college.name}</h3>
                </div>
                <button
                  onClick={() =>
                    downloadFile(
                      `/api/reports/naac-pdf?collegeId=${selectedCollege.college.id}`,
                      `NAAC_Report_${selectedCollege.college.code}.pdf`
                    )
                  }
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" /> Export College NAAC PDF
                </button>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-6 gap-3 text-xs">
                {[
                  ['Placement Rate', `${selectedCollege.kpis.placementRate}%`, 'text-emerald-400'],
                  ['Verified Skill Coverage', `${selectedCollege.kpis.verifiedSkillCoverage}%`, 'text-indigo-400'],
                  ['Skill-Gap Closure', `${selectedCollege.kpis.skillGapClosureRate}%`, 'text-cyan-400'],
                  ['Shortlist-to-Offer', `${selectedCollege.kpis.shortlistToOfferRatio}%`, 'text-amber-300'],
                  ['Time-to-Shortlist', `${selectedCollege.kpis.timeToShortlistDays}d`, 'text-white'],
                  ['Avg Package', `${selectedCollege.kpis.avgPackageLpa} LPA`, 'text-emerald-300'],
                ].map(([lbl, val, cls]) => (
                  <div key={lbl} className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="text-slate-400">{lbl}</div>
                    <div className={`text-lg font-bold mt-1 ${cls}`}>{val}</div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">
                  <div className="text-xs font-semibold text-slate-300 mb-2">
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
                        <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#fff' }} />
                        <Legend />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">
                  <div className="text-xs font-semibold text-slate-300 mb-2">
                    {selectedCollege.college.code} — Branch-Wise Placement & Readiness
                  </div>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={selectedCollege.branchBreakdown}>
                        <XAxis dataKey="branch" stroke="#94a3b8" fontSize={11} />
                        <YAxis stroke="#94a3b8" fontSize={11} />
                        <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#fff' }} />
                        <Legend />
                        <Bar dataKey="placed" name="Placed" fill="#10b981" />
                        <Bar dataKey="unplaced" name="Unplaced" fill="#f59e0b" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* U3. CROSS-COLLEGE ANALYTICS */}
      {activePage === 'analytics' && (
        <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
          <h3 className="text-base font-bold text-white">Cross-College Aggregated Placement & Skill Coverage Trends</h3>
          <p className="text-xs text-slate-400">Aggregated metrics only — student-level PII remains strictly isolated per college tenant.</p>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={collegeComparisonChart}>
                <XAxis dataKey="code" stroke="#cbd5e1" />
                <YAxis stroke="#94a3b8" />
                <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#fff' }} />
                <Legend />
                <Bar dataKey="placementRate" name="Placement Rate %" fill="#10b981" />
                <Bar dataKey="skillCoverage" name="Verified Skill Coverage %" fill="#6366f1" />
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
            className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3"
          >
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-indigo-400" /> University Admin — Create Account Across Any College
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              <input required placeholder="Name" value={newName} onChange={(e) => setNewName(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
              <input required type="email" placeholder="Email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
              <input required type="password" placeholder="Password" value={newPass} onChange={(e) => setNewPass(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
              <select value={newRole} onChange={(e) => setNewRole(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white">
                <option value="college_admin">College Admin</option>
                <option value="tnp_officer">T&P Officer</option>
                <option value="dept_coordinator">Dept Coordinator</option>
                <option value="mentor">Mentor</option>
                <option value="recruiter">Recruiter</option>
                <option value="student">Student</option>
              </select>
              <select value={newCollegeId} onChange={(e) => setNewCollegeId(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white">
                {colleges.map((c: any) => (
                  <option key={c.college.id} value={c.college.id}>
                    {c.college.code}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold cursor-pointer">
              Create Account
            </button>
          </form>

          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400">
                <tr>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">College</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {users.map((u: any) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3 text-white font-semibold">{u.name}</td>
                    <td className="px-4 py-3 text-slate-300">{u.email}</td>
                    <td className="px-4 py-3 uppercase text-indigo-300">{u.role}</td>
                    <td className="px-4 py-3 text-slate-400">{u.college_code || 'University'}</td>
                    <td className="px-4 py-3">
                      {!['main_admin', 'university_admin'].includes(u.role) && (
                        <button
                          onClick={async () => {
                            await apiRequest(`/api/admin/users/${u.id}`, { method: 'DELETE' });
                            showToast('Account deleted.');
                            load();
                          }}
                          className="px-2.5 py-1 rounded-lg bg-rose-600/20 text-rose-300 hover:bg-rose-600 hover:text-white flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Delete
                        </button>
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
      {activePage === 'reports' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {colleges.map((c: any) => (
            <div key={c.college.id} className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 flex justify-between items-center">
              <div>
                <div className="text-base font-bold text-white">{c.college.name}</div>
                <div className="text-xs text-slate-400">Placement Rate: {c.kpis.placementRate}% • Avg: {c.kpis.avgPackageLpa} LPA</div>
              </div>
              <button
                onClick={() => downloadFile(`/api/reports/naac-pdf?collegeId=${c.college.id}`, `NAAC_${c.college.code}.pdf`)}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" /> NAAC PDF
              </button>
            </div>
          ))}
        </div>
      )}

      {/* U5. UNIVERSITY POLICIES */}
      {activePage === 'policies' && (
        <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3 text-xs">
          <h3 className="text-base font-bold text-white">University-Wide Standards & Taxonomy Defaults</h3>
          <div className="text-slate-300">Default Taxonomy: {university?.policies?.defaultTaxonomy}</div>
          <div className="text-slate-300">Skill Proof Expiry: {university?.policies?.skillExpiryDays} days</div>
          <div className="text-slate-300">Four-Fifths Fairness Benchmark: {university?.policies?.fairnessThresholdRatio}</div>
          <button
            onClick={async () => {
              await apiRequest('/api/university/policies', {
                method: 'PUT',
                body: JSON.stringify(university?.policies || {}),
              });
              showToast('Published shared standards to VPPCOE & SPIT.');
            }}
            className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold cursor-pointer"
          >
            Publish Standards to All Colleges
          </button>
        </div>
      )}

      {/* U6. AUDIT SUMMARY */}
      {activePage === 'audit' && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 divide-y divide-slate-800">
          {auditSummary.map((l: any) => (
            <div key={l.id} className="p-3.5 text-xs flex justify-between">
              <span>
                <strong className="text-indigo-300">{l.action}</strong> ({l.actor_role})
              </span>
              <span className="font-mono text-slate-500">{l.entry_hash}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
