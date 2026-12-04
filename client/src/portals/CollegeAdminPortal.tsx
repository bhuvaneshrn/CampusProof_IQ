import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  FolderTree,
  BookMarked,
  BarChart3,
  Scale,
  History,
  Settings,
  Trash2,
  UserPlus,
  Eye,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { apiRequest } from '../lib/api';
import { GitHubInspector } from '../components/GitHubInspector';
import { StudentOverviewModal } from '../components/StudentOverviewModal';

export const COLLEGE_ADMIN_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'users', label: 'Users & Roles', icon: Users },
  { id: 'departments', label: 'Departments & Batches', icon: FolderTree },
  { id: 'policies', label: 'Policies & Taxonomy', icon: BookMarked },
  { id: 'analytics', label: 'College Analytics', icon: BarChart3 },
  { id: 'fairness', label: 'Fairness Overview', icon: Scale },
  { id: 'audit', label: 'Audit Logs', icon: History },
  { id: 'settings', label: 'Settings & Integrations', icon: Settings },
];

export const CollegeAdminPortal: React.FC<{ activePage: string }> = ({ activePage }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [toast, setToast] = useState('');

  // Create User form
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPass, setNewPass] = useState('Pass@123');
  const [newRole, setNewRole] = useState('student');
  const [newDept, setNewDept] = useState('CSE');

  // Dept form
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [deptHod, setDeptHod] = useState('');

  const showToast = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(''), 4000);
  };

  const load = async () => {
    try {
      const res = await apiRequest('/api/college-admin/workspace');
      setData(res);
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
        <Loader2 className="w-5 h-5 animate-spin text-indigo-400" /> Loading College Administrator Portal...
      </div>
    );
  }

  const { college, kpis, branchBreakdown, users, departments, students, interviewingStudents, documents, auditLogs, fairness } =
    data;

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: newName,
          email: newEmail,
          password: newPass,
          role: newRole,
          department: newDept,
          branch: newDept,
        }),
      });
      setNewName('');
      setNewEmail('');
      showToast(`Created ${newRole} account successfully!`);
      load();
    } catch (err: any) {
      showToast(err.message);
    }
  };

  const handleDeleteUser = async (id: number) => {
    try {
      await apiRequest(`/api/admin/users/${id}`, { method: 'DELETE' });
      showToast('User account deleted.');
      load();
    } catch (err: any) {
      showToast(err.message);
    }
  };

  const handleVerifyDoc = async (docId: number, decision: string) => {
    await apiRequest(`/api/tnp/evidence/${docId}/decide`, { method: 'POST', body: JSON.stringify({ decision }) });
    showToast(`Document marked ${decision}.`);
    load();
  };

  return (
    <div className="space-y-6">
      <StudentOverviewModal studentId={selectedStudentId} onClose={() => setSelectedStudentId(null)} />
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-emerald-600 text-white text-sm font-medium shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> {toast}
        </div>
      )}

      {/* C1. DASHBOARD (Interviews Appearing + Document Verification + Student Overview) */}
      {activePage === 'dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
              <div className="text-xs text-slate-400">College Students</div>
              <div className="text-2xl font-extrabold text-white mt-1">{kpis.totalStudents}</div>
              <div className="text-[11px] text-emerald-400 mt-0.5">
                Placed: {kpis.placedCount} | Unplaced: {kpis.unplacedCount}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
              <div className="text-xs text-slate-400">Appearing for Interviews</div>
              <div className="text-2xl font-extrabold text-indigo-300 mt-1">{interviewingStudents.length}</div>
              <div className="text-[11px] text-slate-400 mt-0.5">Active drive pipeline</div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
              <div className="text-xs text-slate-400">Documents Verified / Pending</div>
              <div className="text-2xl font-extrabold text-amber-300 mt-1">
                {kpis.verifiedDocsCount} <span className="text-sm text-slate-400">/ {kpis.pendingDocsCount} pending</span>
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
              <div className="text-xs text-slate-400">Placement Rate</div>
              <div className="text-2xl font-extrabold text-emerald-400 mt-1">{kpis.placementRate}%</div>
              <div className="text-[11px] text-slate-400 mt-0.5">Avg Pkg: {kpis.avgPackageLpa} LPA</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Students Appearing for Interviews */}
            <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
              <h3 className="text-sm font-bold text-white">Students Appearing for Interviews</h3>
              {interviewingStudents.map((iv: any) => (
                <div key={iv.id} className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex justify-between items-center text-xs gap-2">
                  <div>
                    <div className="font-semibold text-white">
                      {iv.student_name} ({iv.branch})
                    </div>
                    <div className="text-indigo-300">
                      {iv.company_name} — {iv.role_title} ({iv.stage})
                    </div>
                    <div className="text-[11px] text-slate-400">{iv.interview_slot || iv.drive_date}</div>
                  </div>
                  <button
                    onClick={() => setSelectedStudentId(iv.student_profile_id)}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" /> Overview
                  </button>
                </div>
              ))}
            </div>

            {/* Document Verification Queue */}
            <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
              <h3 className="text-sm font-bold text-white">Document & Evidence Verification</h3>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {documents.slice(0, 8).map((doc: any) => (
                  <div key={doc.id} className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex justify-between items-center text-xs gap-2">
                    <div>
                      <div className="font-semibold text-white">
                        {doc.student_name} — {doc.title}
                      </div>
                      <div className="text-slate-400">
                        {doc.type} • Status: <strong className="text-amber-300">{doc.status}</strong>
                      </div>
                    </div>
                    {doc.status === 'Pending' && (
                      <div className="flex gap-1.5">
                        <button
                          onClick={() => handleVerifyDoc(doc.id, 'Verified')}
                          className="px-2.5 py-1 rounded bg-emerald-600 text-white cursor-pointer"
                        >
                          Verify
                        </button>
                        <button
                          onClick={() => handleVerifyDoc(doc.id, 'Rejected')}
                          className="px-2.5 py-1 rounded bg-rose-600 text-white cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* All College Students — Tap to see Groq AI Student Overview & Skill % */}
          <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
            <h3 className="text-sm font-bold text-white">
              {college?.code} Student Roster — Tap any student for Groq AI Overview & Skill Percentages
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {students.map((st: any) => (
                <button
                  key={st.id}
                  onClick={() => setSelectedStudentId(st.id)}
                  className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 hover:border-indigo-500 text-left transition cursor-pointer"
                >
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-bold text-white">{st.name}</span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full ${
                        st.placement_status === 'placed' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {st.placement_status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 mt-1">
                    {st.branch} • CGPA {st.cgpa} • Readiness {st.readiness_score}%
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* C2. USERS & ROLES (CREATE & DELETE ACCOUNTS) */}
      {activePage === 'users' && (
        <div className="space-y-5">
          <form onSubmit={handleCreateUser} className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-indigo-400" /> Create User Account in {college?.code}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              <input type="text" required placeholder="Full Name" value={newName} onChange={(e) => setNewName(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
              <input type="email" required placeholder="Email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
              <input type="password" required placeholder="Password" value={newPass} onChange={(e) => setNewPass(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
              <select value={newRole} onChange={(e) => setNewRole(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white">
                <option value="student">Student</option>
                <option value="tnp_officer">T&P Officer</option>
                <option value="dept_coordinator">Department Coordinator</option>
                <option value="mentor">Mentor / Assessor</option>
                <option value="recruiter">Recruiter</option>
              </select>
              <input type="text" placeholder="Dept (CSE/IT)" value={newDept} onChange={(e) => setNewDept(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
            </div>
            <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer">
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
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {users.map((u: any) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3 font-semibold text-white">{u.name}</td>
                    <td className="px-4 py-3 text-slate-300">{u.email}</td>
                    <td className="px-4 py-3 uppercase text-indigo-300">{u.role}</td>
                    <td className="px-4 py-3 text-slate-400">{u.department || '—'}</td>
                    <td className="px-4 py-3">
                      {u.role !== 'college_admin' && (
                        <button
                          onClick={() => handleDeleteUser(u.id)}
                          className="px-2.5 py-1 rounded-lg bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white flex items-center gap-1 cursor-pointer"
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

      {/* C3. DEPARTMENTS & BATCHES */}
      {activePage === 'departments' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiRequest('/api/college-admin/departments', {
                method: 'POST',
                body: JSON.stringify({ name: deptName, code: deptCode, hodName: deptHod }),
              });
              setDeptName('');
              setDeptCode('');
              setDeptHod('');
              showToast('Department added.');
              load();
            }}
            className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 grid grid-cols-1 md:grid-cols-4 gap-3"
          >
            <input required placeholder="Department Name" value={deptName} onChange={(e) => setDeptName(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
            <input required placeholder="Code (e.g. MECH)" value={deptCode} onChange={(e) => setDeptCode(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
            <input required placeholder="HOD Name" value={deptHod} onChange={(e) => setDeptHod(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
            <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold cursor-pointer">
              Add Department
            </button>
          </form>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {departments.map((d: any) => (
              <div key={d.id} className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
                <div className="text-sm font-bold text-white">
                  {d.name} ({d.code})
                </div>
                <div className="text-xs text-slate-400">HOD: {d.hod_name} • Batches: 2025, 2026, 2027</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* C4. POLICIES & TAXONOMY */}
      {activePage === 'policies' && (
        <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3 text-xs">
          <h3 className="text-base font-bold text-white">College Evidence Policies & Taxonomy Mapping (ESCO / O*NET / NSQF)</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800">
              <div className="font-semibold text-indigo-300">Evidence-Acceptance Policy</div>
              <div className="text-slate-300 mt-1">Read-only GitHub, QR Certificates, Lab Submissions, and Mentor Viva Attestations accepted equally.</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800">
              <div className="font-semibold text-emerald-300">DPDP Retention Schedule</div>
              <div className="text-slate-300 mt-1">1,095 days post-graduation; instant consent revocation supported.</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800">
              <div className="font-semibold text-amber-300">Skill Expiry Window</div>
              <div className="text-slate-300 mt-1">365 days; expired skills require fresh repo/test proof.</div>
            </div>
          </div>
        </div>
      )}

      {/* C5. COLLEGE ANALYTICS + GITHUB VERIFIER */}
      {activePage === 'analytics' && (
        <div className="space-y-6">
          <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800">
            <h3 className="text-sm font-bold text-white mb-3">Branch-Wise Placed vs Unplaced Students</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={branchBreakdown}>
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
          <GitHubInspector title="College Admin — GitHub Project Verification Tool" />
        </div>
      )}

      {/* C6. FAIRNESS OVERVIEW */}
      {activePage === 'fairness' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            ['Gender Diagnostics', fairness.byGender],
            ['Category Diagnostics', fairness.byCategory],
            ['Branch Diagnostics', fairness.byBranch],
          ].map(([title, rows]: any) => (
            <div key={title} className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-2 text-xs">
              <div className="text-sm font-bold text-white">{title}</div>
              {rows.map((r: any) => (
                <div key={r.group} className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 flex justify-between">
                  <span>{r.group}</span>
                  <span className={r.flagged ? 'text-rose-400' : 'text-emerald-400'}>
                    {r.selectionRate}% (Ratio {r.impactRatio})
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* C7. AUDIT LOGS */}
      {activePage === 'audit' && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 divide-y divide-slate-800">
          {auditLogs.map((l: any) => (
            <div key={l.id} className="p-3.5 text-xs flex justify-between">
              <span>
                <strong className="text-indigo-300">{l.action}</strong> — {l.actor_name} ({l.actor_role})
              </span>
              <span className="font-mono text-slate-500">{l.entry_hash}</span>
            </div>
          ))}
        </div>
      )}

      {/* C8. SETTINGS & INTEGRATIONS */}
      {activePage === 'settings' && (
        <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3 text-xs">
          <h3 className="text-base font-bold text-white">Tenant Integrations & Branding ({college?.code})</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">GitHub Read-Only Connector: <strong className="text-emerald-400">Active</strong></div>
            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">Groq Resume & Chat APIs: <strong className="text-indigo-400">Integrated</strong></div>
            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">Tenant Isolation: <strong className="text-emerald-400">Enforced (Row-Scoped)</strong></div>
          </div>
        </div>
      )}
    </div>
  );
};
