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
  ClipboardCheck,
  Plus,
  FileCheck,
  ExternalLink,
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { apiRequest } from '../lib/api';
import { GitHubInspector } from '../components/GitHubInspector';
import { StudentOverviewModal } from '../components/StudentOverviewModal';

export const COLLEGE_ADMIN_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'documents', label: 'Document Verification', icon: FileCheck },
  { id: 'mock_drives', label: 'Mock Drives Setup', icon: ClipboardCheck },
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
  const [docFilter, setDocFilter] = useState('All');
  const [docNotes, setDocNotes] = useState<Record<number, string>>({});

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

  // Mock Drive form
  const [mockTitle, setMockTitle] = useState('');
  const [mockRole, setMockRole] = useState('Backend Developer');
  const [mockRoundsCount, setMockRoundsCount] = useState(3);
  const [mockRoundNames, setMockRoundNames] = useState<string[]>([
    'Aptitude & Reasoning',
    'Machine Test (Coding/SQL)',
    'Technical Interview',
  ]);
  const [mockDate, setMockDate] = useState('2026-12-22');
  const [mockDesc, setMockDesc] = useState('');

  const handleRoundsCountChange = (count: number) => {
    const safeCount = Math.max(1, Math.min(8, count));
    setMockRoundsCount(safeCount);
    const defaults = [
      'Aptitude & Reasoning',
      'Machine Test (Coding/SQL)',
      'Technical Interview',
      'System Design',
      'HR & Behavioral',
      'Group Discussion',
      'Case Study',
      'Final Viva',
    ];
    setMockRoundNames((prev) =>
      Array.from({ length: safeCount }, (_, i) => prev[i] || defaults[i] || `Round ${i + 1}`)
    );
  };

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
      <div className="p-12 flex items-center justify-center text-[#6A6158] gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-[#BF3B0B]" /> Loading College Administrator Portal...
      </div>
    );
  }

  const { college, kpis, branchBreakdown, users, departments, students, interviewingStudents, documents, auditLogs, fairness, mockDrives = [] } =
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
    await apiRequest(`/api/tnp/evidence/${docId}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision, note: docNotes[docId] || '' }),
    });
    showToast(`Document marked ${decision}.`);
    load();
  };

  return (
    <div className="space-y-6">
      <StudentOverviewModal studentId={selectedStudentId} onClose={() => setSelectedStudentId(null)} />
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-[#1F7A4D] text-white text-sm font-medium shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> {toast}
        </div>
      )}

      {/* C1. DASHBOARD (Interviews Appearing + Document Verification + Student Overview) */}
      {activePage === 'dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">College Students</div>
              <div className="text-2xl font-extrabold text-[#17151B] mt-1">{kpis.totalStudents}</div>
              <div className="text-[11px] text-[#1F7A4D] mt-0.5">
                Placed: {kpis.placedCount} | Unplaced: {kpis.unplacedCount}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Appearing for Interviews</div>
              <div className="text-2xl font-extrabold text-[#BF3B0B] mt-1">{interviewingStudents.length}</div>
              <div className="text-[11px] text-[#6A6158] mt-0.5">Active drive pipeline</div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Documents Verified / Pending</div>
              <div className="text-2xl font-extrabold text-[#BF3B0B] mt-1">
                {kpis.verifiedDocsCount} <span className="text-sm text-[#6A6158]">/ {kpis.pendingDocsCount} pending</span>
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Placement Rate</div>
              <div className="text-2xl font-extrabold text-[#1F7A4D] mt-1">{kpis.placementRate}%</div>
              <div className="text-[11px] text-[#6A6158] mt-0.5">Avg Pkg: {kpis.avgPackageLpa} LPA</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Students Appearing for Interviews */}
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <h3 className="text-sm font-bold text-[#17151B]">Students Appearing for Interviews</h3>
              {interviewingStudents.map((iv: any) => (
                <div key={iv.id} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex justify-between items-center text-xs gap-2">
                  <div>
                    <div className="font-semibold text-[#17151B]">
                      {iv.student_name} ({iv.branch})
                    </div>
                    <div className="text-[#BF3B0B]">
                      {iv.company_name} — {iv.role_title} ({iv.stage})
                    </div>
                    <div className="text-[11px] text-[#6A6158]">{iv.interview_slot || iv.drive_date}</div>
                  </div>
                  <button
                    onClick={() => setSelectedStudentId(iv.student_profile_id)}
                    className="px-3 py-1.5 rounded-lg bg-[#F05A28] text-white flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" /> Overview
                  </button>
                </div>
              ))}
            </div>

            {/* Document Verification Queue */}
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <h3 className="text-sm font-bold text-[#17151B]">Uploaded Certificates, Resumes & Document Verification</h3>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {documents.slice(0, 8).map((doc: any) => (
                  <div key={doc.id} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex flex-wrap justify-between items-center text-xs gap-2">
                    <div>
                      <div className="font-semibold text-[#17151B]">
                        {doc.student_name} — {doc.title}
                      </div>
                      <div className="text-[#6A6158]">
                        {doc.type.replace('_', ' ')} • Status: <strong className="text-[#BF3B0B]">{doc.status}</strong>
                      </div>
                      {doc.file_url && (
                        <a
                          href={doc.file_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 mt-1 text-[#BF3B0B] hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" /> View Uploaded File
                        </a>
                      )}
                    </div>
                    {doc.status === 'Pending' && (
                      <div className="flex gap-1.5">
                        <button
                          onClick={() => handleVerifyDoc(doc.id, 'Verified')}
                          className="px-2.5 py-1 rounded bg-[#1F7A4D] text-white cursor-pointer"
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
          <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
            <h3 className="text-sm font-bold text-[#17151B]">
              {college?.code} Student Roster — Tap any student for Groq AI Overview & Skill Percentages
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {students.map((st: any) => (
                <button
                  key={st.id}
                  onClick={() => setSelectedStudentId(st.id)}
                  className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] hover:border-[#F05A28] text-left transition cursor-pointer"
                >
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-bold text-[#17151B]">{st.name}</span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full ${
                        st.placement_status === 'placed' ? 'bg-[#1F7A4D]/12 text-[#1F7A4D]' : 'bg-[#F05A28]/12 text-[#BF3B0B]'
                      }`}
                    >
                      {st.placement_status}
                    </span>
                  </div>
                  <div className="text-xs text-[#6A6158] mt-1">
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
          <form onSubmit={handleCreateUser} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
            <h3 className="text-sm font-bold text-[#17151B] flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#BF3B0B]" /> Create User Account in {college?.code}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              <input type="text" required placeholder="Full Name" value={newName} onChange={(e) => setNewName(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
              <input type="email" required placeholder="Email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
              <input type="password" required placeholder="Password" value={newPass} onChange={(e) => setNewPass(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
              <select value={newRole} onChange={(e) => setNewRole(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]">
                <option value="student">Student</option>
                <option value="tnp_officer">T&P Officer</option>
                <option value="dept_coordinator">Department Coordinator</option>
                <option value="mentor">Mentor / Assessor</option>
                <option value="recruiter">Recruiter</option>
              </select>
              <input type="text" placeholder="Dept (CSE/IT)" value={newDept} onChange={(e) => setNewDept(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            </div>
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#F05A28] hover:bg-[#D94A1A] text-white text-xs font-semibold cursor-pointer">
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
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DFD7C8]">
                {users.map((u: any) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3 font-semibold text-[#17151B]">{u.name}</td>
                    <td className="px-4 py-3 text-[#4A433C]">{u.email}</td>
                    <td className="px-4 py-3 uppercase text-[#BF3B0B]">{u.role}</td>
                    <td className="px-4 py-3 text-[#6A6158]">{u.department || '—'}</td>
                    <td className="px-4 py-3">
                      {u.role !== 'college_admin' && (
                        <button
                          onClick={() => handleDeleteUser(u.id)}
                          className="px-2.5 py-1 rounded-lg bg-rose-600/12 hover:bg-rose-600 text-rose-700 hover:text-white flex items-center gap-1 cursor-pointer"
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
            className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] grid grid-cols-1 md:grid-cols-4 gap-3"
          >
            <input required placeholder="Department Name" value={deptName} onChange={(e) => setDeptName(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            <input required placeholder="Code (e.g. MECH)" value={deptCode} onChange={(e) => setDeptCode(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            <input required placeholder="HOD Name" value={deptHod} onChange={(e) => setDeptHod(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#F05A28] text-white text-xs font-semibold cursor-pointer">
              Add Department
            </button>
          </form>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {departments.map((d: any) => (
              <div key={d.id} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
                <div className="text-sm font-bold text-[#17151B]">
                  {d.name} ({d.code})
                </div>
                <div className="text-xs text-[#6A6158]">HOD: {d.hod_name} • Batches: 2025, 2026, 2027</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* C4. POLICIES & TAXONOMY */}
      {activePage === 'policies' && (
        <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3 text-xs">
          <h3 className="text-base font-bold text-[#17151B]">College Evidence Policies & Taxonomy Mapping (ESCO / O*NET / NSQF)</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="font-semibold text-[#BF3B0B]">Evidence-Acceptance Policy</div>
              <div className="text-[#4A433C] mt-1">Read-only GitHub, QR Certificates, Lab Submissions, and Mentor Viva Attestations accepted equally.</div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="font-semibold text-[#1F7A4D]">DPDP Retention Schedule</div>
              <div className="text-[#4A433C] mt-1">1,095 days post-graduation; instant consent revocation supported.</div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="font-semibold text-[#BF3B0B]">Skill Expiry Window</div>
              <div className="text-[#4A433C] mt-1">365 days; expired skills require fresh repo/test proof.</div>
            </div>
          </div>
        </div>
      )}

      {/* C5. COLLEGE ANALYTICS + GITHUB VERIFIER */}
      {activePage === 'analytics' && (
        <div className="space-y-6">
          <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
            <h3 className="text-sm font-bold text-[#17151B] mb-3">Branch-Wise Placed vs Unplaced Students</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={branchBreakdown}>
                  <XAxis dataKey="branch" stroke="#6A6158" fontSize={11} />
                  <YAxis stroke="#6A6158" fontSize={11} />
                  <Tooltip contentStyle={{ backgroundColor: '#FFFAF4', borderColor: '#DFD7C8', color: '#17151B' }} />
                  <Legend />
                  <Bar dataKey="placed" name="Placed" fill="#1F7A4D" />
                  <Bar dataKey="unplaced" name="Unplaced" fill="#F05A28" />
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
            <div key={title} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2 text-xs">
              <div className="text-sm font-bold text-[#17151B]">{title}</div>
              {rows.map((r: any) => (
                <div key={r.group} className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] flex justify-between">
                  <span>{r.group}</span>
                  <span className={r.flagged ? 'text-rose-700' : 'text-[#1F7A4D]'}>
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
        <div className="rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4] divide-y divide-[#DFD7C8]">
          {auditLogs.map((l: any) => (
            <div key={l.id} className="p-3.5 text-xs flex justify-between">
              <span>
                <strong className="text-[#BF3B0B]">{l.action}</strong> — {l.actor_name} ({l.actor_role})
              </span>
              <span className="font-mono text-[#7E746A]">{l.entry_hash}</span>
            </div>
          ))}
        </div>
      )}

      {/* C8. SETTINGS & INTEGRATIONS */}
      {activePage === 'settings' && (
        <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3 text-xs">
          <h3 className="text-base font-bold text-[#17151B]">Tenant Integrations & Branding ({college?.code})</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">GitHub Read-Only Connector: <strong className="text-[#1F7A4D]">Active</strong></div>
            <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">Groq Resume & Chat APIs: <strong className="text-[#BF3B0B]">Integrated</strong></div>
            <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">Tenant Isolation: <strong className="text-[#1F7A4D]">Enforced (Row-Scoped)</strong></div>
          </div>
        </div>
      )}

      {/* C9. CREATE & MANAGE MOCK DRIVES WITH NUMBER OF ROUNDS */}
      {activePage === 'mock_drives' && (
        <div className="space-y-6">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest('/api/college-admin/mock-drives', {
                  method: 'POST',
                  body: JSON.stringify({
                    title: mockTitle,
                    targetRole: mockRole,
                    roundsCount: mockRoundsCount,
                    rounds: mockRoundNames,
                    scheduledDate: mockDate,
                    description: mockDesc,
                  }),
                });
                setMockTitle('');
                setMockDesc('');
                showToast(`Mock Drive created with ${mockRoundsCount} round(s)! Students can now register.`);
                load();
              } catch (err: any) {
                showToast(err.message);
              }
            }}
            className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4"
          >
            <div>
              <h3 className="text-base font-bold text-[#17151B] flex items-center gap-2">
                <Plus className="w-4 h-4 text-[#BF3B0B]" />
                Create Mock Drive & Configure Number of Rounds ({college?.code})
              </h3>
              <p className="text-xs text-[#6A6158] mt-0.5">
                Published mock drives immediately appear on your college students&apos; portal so they can register and attempt all configured rounds.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <input
                type="text"
                required
                placeholder="Mock Drive Title (e.g. Pre-Placement SDE Mock #5)"
                value={mockTitle}
                onChange={(e) => setMockTitle(e.target.value)}
                className="md:col-span-2 px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
              />
              <input
                type="text"
                required
                placeholder="Target Role (e.g. Backend Developer)"
                value={mockRole}
                onChange={(e) => setMockRole(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
              />
              <input
                type="date"
                value={mockDate}
                onChange={(e) => setMockDate(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-center">
              <div>
                <label className="block text-[11px] text-[#6A6158] mb-1">Number of Rounds (1–8)</label>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={mockRoundsCount}
                  onChange={(e) => handleRoundsCountChange(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B] font-semibold"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-[11px] text-[#6A6158] mb-1">Description / Instructions (optional)</label>
                <input
                  type="text"
                  placeholder="Instructions or eligibility notes for students..."
                  value={mockDesc}
                  onChange={(e) => setMockDesc(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#BF3B0B]">Configure Each Round ({mockRoundsCount} Rounds)</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {mockRoundNames.map((rName, idx) => (
                  <div key={idx} className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                    <div className="text-[10px] text-[#6A6158] mb-1">Round {idx + 1}</div>
                    <input
                      type="text"
                      required
                      value={rName}
                      onChange={(e) => {
                        const next = [...mockRoundNames];
                        next[idx] = e.target.value;
                        setMockRoundNames(next);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
                    />
                  </div>
                ))}
              </div>
            </div>

            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-[#F05A28] hover:bg-[#D94A1A] text-white text-xs font-semibold cursor-pointer"
            >
              Publish Mock Drive to Students
            </button>
          </form>

          {/* Existing Mock Drives */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-[#17151B]">Published Mock Drives ({mockDrives.length})</h3>
            {mockDrives.map((md: any) => (
              <div key={md.id} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2.5">
                <div className="flex flex-wrap justify-between items-start gap-3">
                  <div>
                    <div className="text-sm font-bold text-[#17151B]">{md.title}</div>
                    <div className="text-xs text-[#6A6158]">
                      Role: <strong className="text-[#BF3B0B]">{md.target_role}</strong> • Scheduled: {md.scheduled_date || '2026-12-20'} •{' '}
                      <strong className="text-[#1F7A4D]">{md.roundsCount} Round(s)</strong> •{' '}
                      <strong className="text-[#1F7A4D]">{md.registeredCount || 0} Registered Student(s)</strong>
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      await apiRequest(`/api/college-admin/mock-drives/${md.id}`, { method: 'DELETE' });
                      showToast('Mock drive deleted.');
                      load();
                    }}
                    className="px-2.5 py-1 rounded-lg bg-rose-600/12 hover:bg-rose-600 text-rose-700 hover:text-white text-xs flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(md.roundsConfig || []).map((r: string, i: number) => (
                    <span key={i} className="px-2.5 py-1 rounded-full bg-[#F05A28]/10 border border-[#F05A28]/30 text-[11px] text-[#BF3B0B]">
                      Round {i + 1}: {r}
                    </span>
                  ))}
                </div>
                {md.registrations?.length > 0 && (
                  <div className="text-[11px] text-[#4A433C] pt-1 border-t border-[#DFD7C8]">
                    Registered: {md.registrations.map((rg: any) => `${rg.student_name} (${rg.branch})`).join(', ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {/* C10. FULL DOCUMENT VERIFICATION TAB */}
      {activePage === 'documents' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-base font-bold text-[#17151B]">
              Student Uploaded Certificates, Resumes & Documents ({documents.length})
            </h3>
            <div className="flex gap-1.5">
              {['All', 'Pending', 'Verified', 'Rejected'].map((st) => (
                <button
                  key={st}
                  onClick={() => setDocFilter(st)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                    docFilter === st ? 'bg-[#F05A28] text-white' : 'bg-[#FFFAF4] border border-[#DFD7C8] text-[#4A433C]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            {documents
              .filter((d: any) => docFilter === 'All' || d.status === docFilter)
              .map((doc: any) => (
                <div key={doc.id} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap justify-between items-center gap-4">
                  <div className="space-y-1 max-w-2xl">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#17151B]">{doc.student_name}</span>
                      <span className="text-xs text-[#6A6158]">({doc.branch} • {doc.roll_no})</span>
                      <span className="px-2 py-0.5 rounded bg-[#F05A28]/12 text-[#BF3B0B] text-[10px] uppercase">
                        {doc.type.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="text-xs text-[#2D2824] font-medium">{doc.title}</div>
                    <div className="flex flex-wrap gap-3 text-xs pt-0.5">
                      {doc.file_url && (
                        <a
                          href={doc.file_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F05A28]/12 hover:bg-[#F05A28]/20 text-[#BF3B0B] font-medium"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> View Uploaded File
                        </a>
                      )}
                      {doc.source_url && (
                        <a href={doc.source_url} target="_blank" rel="noreferrer" className="text-[#1F7A4D] hover:underline py-1">
                          External Link ↗
                        </a>
                      )}
                      {doc.qr_code_ref && <span className="text-[#6A6158] py-1">QR Ref: {doc.qr_code_ref}</span>}
                    </div>
                    {doc.verifier_note && (
                      <div className="text-[11px] text-[#1F7A4D]">Note: {doc.verifier_note}</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                        doc.status === 'Verified'
                          ? 'bg-[#1F7A4D]/12 text-[#1F7A4D]'
                          : doc.status === 'Rejected'
                          ? 'bg-rose-600/12 text-rose-700'
                          : 'bg-[#F05A28]/12 text-[#BF3B0B]'
                      }`}
                    >
                      {doc.status}
                    </span>
                    <input
                      type="text"
                      placeholder="Verification / rejection note..."
                      value={docNotes[doc.id] || ''}
                      onChange={(e) => setDocNotes((p) => ({ ...p, [doc.id]: e.target.value }))}
                      className="px-2.5 py-1.5 rounded-lg bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B] w-48"
                    />
                    <button
                      onClick={() => handleVerifyDoc(doc.id, 'Verified')}
                      className="px-3 py-1.5 rounded-lg bg-[#1F7A4D] hover:bg-[#17613C] text-white text-xs font-semibold cursor-pointer"
                    >
                      Verify
                    </button>
                    <button
                      onClick={() => handleVerifyDoc(doc.id, 'Rejected')}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  );
};
