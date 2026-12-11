import { MockRegistrationRoster, readRegistrationWindow, RegistrationWindowFields, RegistrationWindowText } from '../components/MockRegistration';
import { DeleteAccountButton } from '../components/admin/DeleteAccountButton';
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
  Building2,
  HeartHandshake,
  Download,
  ShieldCheck,
  Edit3,
  RefreshCw,
  GitBranch,
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { apiRequest, downloadFile } from '../lib/api';
import { ProtectedFileLink } from '../components/ProtectedFileLink';
import { BrandingEditor } from '../components/BrandingEditor';
import { GitHubInspector } from '../components/GitHubInspector';
import { StudentOverviewModal } from '../components/StudentOverviewModal';
import {
  DriveHierarchyPanel,
  MentorsAndInterventionsPanel,
  PlacementAnalyticsPanel,
} from '../components/PlacementOpsPanels';

export const COLLEGE_ADMIN_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'departments', label: 'Departments & Batches', icon: FolderTree },
  { id: 'drives', label: 'Placement Drives', icon: Building2 },
  { id: 'mock_drives', label: 'Mock Drives Setup', icon: ClipboardCheck },
  { id: 'mentors', label: 'Mentors & Support', icon: HeartHandshake },
  { id: 'documents', label: 'Document Verification', icon: FileCheck },
  { id: 'analytics', label: 'Reports & Analytics', icon: BarChart3 },
  { id: 'policies', label: 'Policies & Taxonomy', icon: BookMarked },
  { id: 'users', label: 'Users & Roles', icon: Users },
  { id: 'fairness', label: 'Fairness Overview', icon: Scale },
  { id: 'git_verify', label: 'Git Verification', icon: GitBranch },
  { id: 'audit', label: 'Audit Logs', icon: History },
  { id: 'settings', label: 'Settings & Integrations', icon: Settings },
];

export const CollegeAdminPortal: React.FC<{ activePage: string; onNavigate?: (page: string) => void }> = ({
  activePage,
  onNavigate,
}) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [toast, setToast] = useState('');
  const [docFilter, setDocFilter] = useState('All');
  const [docNotes, setDocNotes] = useState<Record<number, string>>({});

  // Create User form
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newRole, setNewRole] = useState('student');
  const [newDept, setNewDept] = useState('CSE');

  // Dept form
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [deptHod, setDeptHod] = useState('');

  // Dashboard & Roster filters
  const [rosterDept, setRosterDept] = useState('All');
  const [rosterBatch, setRosterBatch] = useState('All');
  const [rosterSearch, setRosterSearch] = useState('');

  // Dept & Batch editing
  const [deptCoordId, setDeptCoordId] = useState('');
  const [editingDeptId, setEditingDeptId] = useState<number | null>(null);
  const [editDeptForm, setEditDeptForm] = useState<{ name: string; code: string; hodName: string; coordinatorUserId: string; status: string }>({
    name: '',
    code: '',
    hodName: '',
    coordinatorUserId: '',
    status: 'active',
  });
  const [ayLabel, setAyLabel] = useState('');
  const [ayStart, setAyStart] = useState('2026');
  const [ayEnd, setAyEnd] = useState('2027');
  const [batchName, setBatchName] = useState('');
  const [batchDept, setBatchDept] = useState('CSE');
  const [batchGradYear, setBatchGradYear] = useState('2027');

  // Users filter & edit
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('All');
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [editUserForm, setEditUserForm] = useState<{ name: string; role: string; department: string; status: string }>({
    name: '',
    role: 'student',
    department: 'CSE',
    status: 'active',
  });

  // Policies form
  const [polName, setPolName] = useState('');
  const [polCgpa, setPolCgpa] = useState('6.5');
  const [polBacklogs, setPolBacklogs] = useState('0');
  const [polReadiness, setPolReadiness] = useState('65');

  // Audit filters & chain verify
  const [auditRoleFilter, setAuditRoleFilter] = useState('');
  const [auditSearch, setAuditSearch] = useState('');
  const [chainVerify, setChainVerify] = useState<any>(null);
  const [testingGithub, setTestingGithub] = useState(false);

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
        <Loader2 className="w-5 h-5 animate-spin text-brand-ink" /> Loading College Administrator Portal...
      </div>
    );
  }

  const {
    college,
    kpis,
    branchBreakdown,
    users,
    departments,
    departmentComparison = [],
    academicYears = [],
    batches = [],
    policies = [],
    universityPolicies,
    skillCoverage = {},
    mentorshipSummary = {},
    driveSummary = {},
    integrations = [],
    students,
    interviewingStudents,
    documents,
    auditLogs,
    fairness,
    mockDrives = [],
  } = data;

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

  const handleSaveUserEdit = async (id: number) => {
    try {
      await apiRequest(`/api/admin/users/${id}`, {
        method: 'PUT',
        body: JSON.stringify(editUserForm),
      });
      setEditingUserId(null);
      showToast('User account updated.');
      load();
    } catch (err: any) {
      showToast(err.message || 'Could not update user.');
    }
  };

  const handleVerifyDoc = async (docId: number, decision: string) => {
    try {
      await apiRequest(`/api/tnp/evidence/${docId}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, note: docNotes[docId] || '' }),
      });
      showToast(`Document marked ${decision}.`);
    } catch (err: any) {
      showToast(err.message || 'Could not record the decision.');
    }
    load();
  };

  return (
    <div className="space-y-6">
      <StudentOverviewModal studentId={selectedStudentId} onClose={() => setSelectedStudentId(null)} />
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-brand-accent text-brand-accent-on text-sm font-medium shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> {toast}
        </div>
      )}

      {/* C1. DASHBOARD (College Overview, Dept Comparison, Skill Coverage, Mentorship, Roster) */}
      {activePage === 'dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <button
              type="button"
              onClick={() => onNavigate?.('analytics')}
              className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] hover:border-brand text-left cursor-pointer transition"
            >
              <div className="text-xs text-[#6A6158]">College Students &amp; Placement</div>
              <div className="dashboard-metric text-[#17151B] mt-1">
                {kpis.totalStudents} <span className="text-sm text-brand-accent-ink">({kpis.placementRate}%)</span>
              </div>
              <div className="text-[11px] text-brand-accent-ink mt-0.5">
                Placed: {kpis.placedCount} | Unplaced: {kpis.unplacedCount} | Avg {kpis.avgPackageLpa ?? '—'} LPA
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate?.('documents')}
              className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] hover:border-brand text-left cursor-pointer transition"
            >
              <div className="text-xs text-[#6A6158]">Verified Skill Coverage</div>
              <div className="dashboard-metric text-brand-ink mt-1">{skillCoverage.verifiedCoveragePct ?? 0}%</div>
              <div className="text-[11px] text-[#6A6158] mt-0.5">
                {skillCoverage.studentsWithVerifiedSkills ?? 0}/{skillCoverage.totalStudents ?? kpis.totalStudents} students • {skillCoverage.openSkillGaps ?? 0} skill gaps
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate?.('drives')}
              className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] hover:border-brand text-left cursor-pointer transition"
            >
              <div className="text-xs text-[#6A6158]">Recruitment &amp; Mock Drives</div>
              <div className="dashboard-metric text-brand-ink mt-1">
                {(driveSummary.totalCompanyDrives ?? 0) + (driveSummary.totalMockDrives ?? 0)}
              </div>
              <div className="text-[11px] text-[#6A6158] mt-0.5">
                Company: {driveSummary.ongoingCompanyDrives ?? 0} live / {driveSummary.upcomingCompanyDrives ?? 0} upcoming • Mock: {driveSummary.totalMockDrives ?? 0}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate?.('mentors')}
              className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] hover:border-brand text-left cursor-pointer transition"
            >
              <div className="text-xs text-[#6A6158]">Mentorship &amp; Support</div>
              <div className="dashboard-metric text-brand-accent-ink mt-1">{mentorshipSummary.assignedMentors ?? 0} Mentors</div>
              <div className="text-[11px] text-[#6A6158] mt-0.5">
                Support flagged: {mentorshipSummary.studentsRequiringSupport ?? 0} • Active: {mentorshipSummary.activeInterventions ?? 0} • Done: {mentorshipSummary.completedInterventions ?? 0}
              </div>
            </button>
          </div>

          {/* Department-Wise Interactive Comparison */}
          <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#17151B]">
                Department-Wise Comparison (Click any department to filter roster)
              </h3>
              <button
                type="button"
                onClick={() => onNavigate?.('departments')}
                className="text-xs font-semibold text-brand-ink hover:underline cursor-pointer"
              >
                Manage Departments &amp; Batches →
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F3EFE7] text-[#6A6158]">
                  <tr>
                    <th className="px-3 py-2">Department</th>
                    <th className="px-3 py-2">Coordinator</th>
                    <th className="px-3 py-2">Students</th>
                    <th className="px-3 py-2">Placed</th>
                    <th className="px-3 py-2">Placement %</th>
                    <th className="px-3 py-2">Avg Readiness</th>
                    <th className="px-3 py-2">Verified Skills %</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DFD7C8]">
                  {departmentComparison.map((d: any) => (
                    <tr
                      key={d.id}
                      onClick={() => setRosterDept(d.code)}
                      className="cursor-pointer hover:bg-[#F3EFE7]/70"
                    >
                      <td className="px-3 py-2.5 font-semibold text-[#17151B]">{d.name} ({d.code})</td>
                      <td className="px-3 py-2.5 text-[#4A433C]">{d.coordinatorName}</td>
                      <td className="px-3 py-2.5">{d.totalStudents}</td>
                      <td className="px-3 py-2.5 text-brand-accent-ink font-semibold">{d.placedCount}</td>
                      <td className="px-3 py-2.5 font-semibold">{d.placementRate}%</td>
                      <td className="px-3 py-2.5">{d.avgReadiness}%</td>
                      <td className="px-3 py-2.5">{d.verifiedSkillPct}%</td>
                      <td className="px-3 py-2.5 capitalize">{d.status || 'active'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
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
                    <div className="text-brand-ink">
                      {iv.company_name} — {iv.role_title} ({iv.stage})
                    </div>
                    <div className="text-[11px] text-[#6A6158]">{iv.interview_slot || iv.drive_date}</div>
                  </div>
                  <button
                    onClick={() => setSelectedStudentId(iv.student_profile_id)}
                    className="px-3 py-1.5 rounded-lg bg-brand text-brand-on flex items-center gap-1 cursor-pointer"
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
                        {doc.type.replace('_', ' ')} • Status: <strong className="text-brand-ink">{doc.status}</strong>
                      </div>
                      {doc.file_url && (
                        <div className="mt-1">
                          <ProtectedFileLink fileUrl={doc.file_url} fileAvailable={doc.fileAvailable} />
                        </div>
                      )}
                    </div>
                    {doc.status === 'Pending' && (
                      <div className="flex gap-1.5">
                        <button
                          onClick={() => handleVerifyDoc(doc.id, 'Verified')}
                          className="px-2.5 py-1 rounded bg-brand-accent text-brand-accent-on cursor-pointer"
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

          {/* All College Students — Filterable Roster */}
          <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-[#17151B]">
                {college?.code} Student Roster — Tap any student for Groq AI Overview &amp; Skill Percentages
              </h3>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={rosterSearch}
                  onChange={(e) => setRosterSearch(e.target.value)}
                  placeholder="Search student or roll..."
                  className="px-2.5 py-1.5 rounded-lg bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
                />
                <select
                  value={rosterDept}
                  onChange={(e) => setRosterDept(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
                >
                  <option value="All">All Depts</option>
                  {departments.map((d: any) => (
                    <option key={d.id} value={d.code}>{d.code}</option>
                  ))}
                </select>
                <select
                  value={rosterBatch}
                  onChange={(e) => setRosterBatch(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
                >
                  <option value="All">All Batches</option>
                  {Array.from(new Set(students.map((s: any) => String(s.batch_year || '2026')))).map((b: any) => (
                    <option key={b} value={b}>Batch {b}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {students
                .filter((st: any) => rosterDept === 'All' || String(st.branch || '').toUpperCase() === rosterDept.toUpperCase())
                .filter((st: any) => rosterBatch === 'All' || String(st.batch_year || '') === rosterBatch)
                .filter((st: any) => !rosterSearch.trim() || `${st.name} ${st.roll_no} ${st.email}`.toLowerCase().includes(rosterSearch.toLowerCase()))
                .map((st: any) => (
                <button
                  key={st.id}
                  onClick={() => setSelectedStudentId(st.id)}
                  className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] hover:border-brand text-left transition cursor-pointer"
                >
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-bold text-[#17151B]">{st.name}</span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full ${
                        st.placement_status === 'placed' ? 'bg-brand-accent/12 text-brand-accent-ink' : 'bg-brand/12 text-brand-ink'
                      }`}
                    >
                      {st.placement_status}
                    </span>
                  </div>
                  <div className="text-xs text-[#6A6158] mt-1">
                    {st.branch} (Batch {st.batch_year || '2026'}) • CGPA {st.cgpa} • Readiness {st.readiness_score}%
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
              <UserPlus className="w-4 h-4 text-brand-ink" /> Create User Account in {college?.code}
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
            <button type="submit" className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold cursor-pointer">
              Create Account
            </button>
          </form>

          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap gap-2 items-center justify-between">
            <input
              type="text"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder="Search user name or email..."
              className="px-3 py-1.5 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs w-60"
            />
            <select
              value={userRoleFilter}
              onChange={(e) => setUserRoleFilter(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
            >
              <option value="All">All Roles</option>
              <option value="student">Student</option>
              <option value="tnp_officer">T&amp;P Officer</option>
              <option value="dept_coordinator">Department Coordinator</option>
              <option value="mentor">Mentor / Assessor</option>
              <option value="recruiter">Recruiter</option>
              <option value="college_admin">College Admin</option>
            </select>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F3EFE7] text-[#6A6158]">
                <tr>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DFD7C8]">
                {users
                  .filter((u: any) => userRoleFilter === 'All' || u.role === userRoleFilter)
                  .filter((u: any) => !userSearch.trim() || `${u.name} ${u.email}`.toLowerCase().includes(userSearch.toLowerCase()))
                  .map((u: any) => (
                    <tr key={u.id}>
                      <td className="px-4 py-3 font-semibold text-[#17151B]">
                        {editingUserId === u.id ? (
                          <input
                            value={editUserForm.name}
                            onChange={(e) => setEditUserForm((p) => ({ ...p, name: e.target.value }))}
                            className="px-2 py-1 rounded border border-[#CFC4B2] text-xs"
                          />
                        ) : (
                          u.name
                        )}
                      </td>
                      <td className="px-4 py-3 text-[#4A433C]">{u.email}</td>
                      <td className="px-4 py-3 uppercase text-brand-ink">
                        {editingUserId === u.id ? (
                          <select
                            value={editUserForm.role}
                            onChange={(e) => setEditUserForm((p) => ({ ...p, role: e.target.value }))}
                            className="px-2 py-1 rounded border border-[#CFC4B2] text-xs"
                          >
                            <option value="student">Student</option>
                            <option value="tnp_officer">T&amp;P Officer</option>
                            <option value="dept_coordinator">Department Coordinator</option>
                            <option value="mentor">Mentor</option>
                            <option value="recruiter">Recruiter</option>
                          </select>
                        ) : (
                          u.role
                        )}
                      </td>
                      <td className="px-4 py-3 text-[#6A6158]">
                        {editingUserId === u.id ? (
                          <input
                            value={editUserForm.department}
                            onChange={(e) => setEditUserForm((p) => ({ ...p, department: e.target.value }))}
                            className="px-2 py-1 rounded border border-[#CFC4B2] text-xs w-20"
                          />
                        ) : (
                          u.department || '—'
                        )}
                      </td>
                      <td className="px-4 py-3 capitalize">
                        {editingUserId === u.id ? (
                          <select
                            value={editUserForm.status}
                            onChange={(e) => setEditUserForm((p) => ({ ...p, status: e.target.value }))}
                            className="px-2 py-1 rounded border border-[#CFC4B2] text-xs"
                          >
                            <option value="active">active</option>
                            <option value="inactive">inactive</option>
                          </select>
                        ) : (
                          u.status || 'active'
                        )}
                      </td>
                      <td className="px-4 py-3 flex flex-wrap gap-1.5">
                        {u.role !== 'college_admin' && (
                          editingUserId === u.id ? (
                            <>
                              <button
                                onClick={() => handleSaveUserEdit(u.id)}
                                className="px-2.5 py-1 rounded-lg bg-brand-accent text-brand-accent-on text-xs cursor-pointer"
                              >
                                Save
                              </button>
                              <button
                                onClick={() => setEditingUserId(null)}
                                className="px-2.5 py-1 rounded-lg bg-[#EAE3D5] text-xs cursor-pointer"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                onClick={() => {
                                  setEditingUserId(u.id);
                                  setEditUserForm({
                                    name: u.name,
                                    role: u.role,
                                    department: u.department || 'CSE',
                                    status: u.status || 'active',
                                  });
                                }}
                                className="px-2.5 py-1 rounded-lg bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[#17151B] flex items-center gap-1 cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" /> Edit
                              </button>
                              <DeleteAccountButton userId={u.id} name={u.name} onDeleted={() => {
                                showToast('Account deleted.');
                                load();
                              }} />
                            </>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* C3. DEPARTMENTS, ACADEMIC YEARS & BATCHES */}
      {activePage === 'departments' && (
        <div className="space-y-6">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest('/api/college-admin/departments', {
                  method: 'POST',
                  body: JSON.stringify({
                    name: deptName,
                    code: deptCode,
                    hodName: deptHod,
                    coordinatorUserId: deptCoordId ? Number(deptCoordId) : null,
                  }),
                });
                setDeptName('');
                setDeptCode('');
                setDeptHod('');
                setDeptCoordId('');
                showToast('Department added.');
                load();
              } catch (err: any) {
                showToast(err.message);
              }
            }}
            className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] grid grid-cols-1 md:grid-cols-5 gap-3"
          >
            <input required placeholder="Department Name" value={deptName} onChange={(e) => setDeptName(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            <input required placeholder="Code (e.g. MECH)" value={deptCode} onChange={(e) => setDeptCode(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            <input required placeholder="HOD Name" value={deptHod} onChange={(e) => setDeptHod(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            <select value={deptCoordId} onChange={(e) => setDeptCoordId(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]">
              <option value="">Assign Coordinator (optional)</option>
              {users.filter((u: any) => u.role === 'dept_coordinator').map((u: any) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>
            <button type="submit" className="px-4 py-2 rounded-xl bg-brand text-brand-on text-xs font-semibold cursor-pointer">
              Add Department
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {departmentComparison.map((d: any) => (
              <div key={d.id} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2">
                {editingDeptId === d.id ? (
                  <div className="space-y-2 text-xs">
                    <div className="grid grid-cols-2 gap-2">
                      <input value={editDeptForm.name} onChange={(e) => setEditDeptForm((p) => ({ ...p, name: e.target.value }))} placeholder="Name" className="px-2.5 py-1.5 rounded-lg border" />
                      <input value={editDeptForm.code} onChange={(e) => setEditDeptForm((p) => ({ ...p, code: e.target.value }))} placeholder="Code" className="px-2.5 py-1.5 rounded-lg border" />
                      <input value={editDeptForm.hodName} onChange={(e) => setEditDeptForm((p) => ({ ...p, hodName: e.target.value }))} placeholder="HOD" className="px-2.5 py-1.5 rounded-lg border" />
                      <select value={editDeptForm.coordinatorUserId} onChange={(e) => setEditDeptForm((p) => ({ ...p, coordinatorUserId: e.target.value }))} className="px-2.5 py-1.5 rounded-lg border">
                        <option value="">Unassigned</option>
                        {users.filter((u: any) => u.role === 'dept_coordinator').map((u: any) => (
                          <option key={u.id} value={u.id}>{u.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <select value={editDeptForm.status} onChange={(e) => setEditDeptForm((p) => ({ ...p, status: e.target.value }))} className="px-2.5 py-1.5 rounded-lg border">
                        <option value="active">Active</option>
                        <option value="inactive">Inactive (Preserve History)</option>
                      </select>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiRequest(`/api/college-admin/departments/${d.id}`, {
                                method: 'PUT',
                                body: JSON.stringify({
                                  ...editDeptForm,
                                  coordinatorUserId: editDeptForm.coordinatorUserId ? Number(editDeptForm.coordinatorUserId) : null,
                                }),
                              });
                              setEditingDeptId(null);
                              showToast('Department updated.');
                              load();
                            } catch (err: any) {
                              showToast(err.message);
                            }
                          }}
                          className="px-3 py-1 rounded-lg bg-brand-accent text-brand-accent-on font-semibold cursor-pointer"
                        >
                          Save
                        </button>
                        <button type="button" onClick={() => setEditingDeptId(null)} className="px-3 py-1 rounded-lg bg-[#EAE3D5] cursor-pointer">
                          Cancel
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-bold text-[#17151B]">
                        {d.name} ({d.code})
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${d.status === 'inactive' ? 'bg-rose-600/12 text-rose-700' : 'bg-brand-accent/12 text-brand-accent-ink'}`}>
                          {d.status || 'active'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingDeptId(d.id);
                            setEditDeptForm({
                              name: d.name || '',
                              code: d.code || '',
                              hodName: d.hod_name || '',
                              coordinatorUserId: d.coordinator_user_id ? String(d.coordinator_user_id) : '',
                              status: d.status || 'active',
                            });
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#EAE3D5] text-xs cursor-pointer flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" /> Edit
                        </button>
                      </div>
                    </div>
                    <div className="text-xs text-[#6A6158]">
                      HOD: {d.hod_name || '—'} • Coordinator: <strong>{d.coordinatorName}</strong>
                    </div>
                    <div className="text-xs text-[#4A433C]">
                      Students: {d.totalStudents} • Placed: {d.placedCount} ({d.placementRate}%) • Avg Readiness: {d.avgReadiness}% • Batches: {d.batchesCount}
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>

          {/* Academic Years & Graduating Batches */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <h3 className="text-sm font-bold text-[#17151B]">Academic Years ({academicYears.length})</h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/api/college-admin/academic-years', {
                      method: 'POST',
                      body: JSON.stringify({ label: ayLabel, startYear: Number(ayStart), endYear: Number(ayEnd) }),
                    });
                    setAyLabel('');
                    showToast('Academic year added.');
                    load();
                  } catch (err: any) {
                    showToast(err.message);
                  }
                }}
                className="flex flex-wrap gap-2"
              >
                <input placeholder="Label (e.g. 2026-27)" value={ayLabel} onChange={(e) => setAyLabel(e.target.value)} className="px-2.5 py-1.5 rounded-lg border text-xs flex-1" />
                <input type="number" placeholder="Start" value={ayStart} onChange={(e) => setAyStart(e.target.value)} className="px-2.5 py-1.5 rounded-lg border text-xs w-20" />
                <input type="number" placeholder="End" value={ayEnd} onChange={(e) => setAyEnd(e.target.value)} className="px-2.5 py-1.5 rounded-lg border text-xs w-20" />
                <button type="submit" className="px-3 py-1.5 rounded-lg bg-brand text-brand-on text-xs font-semibold cursor-pointer">
                  Add Year
                </button>
              </form>
              <div className="space-y-2">
                {academicYears.map((ay: any) => (
                  <div key={ay.id} className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#17151B]">{ay.label} ({ay.start_year}–{ay.end_year})</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/college-admin/academic-years/${ay.id}`, {
                          method: 'PUT',
                          body: JSON.stringify({ status: ay.status === 'active' ? 'archived' : 'active' }),
                        });
                        showToast('Academic year status updated.');
                        load();
                      }}
                      className="px-2 py-0.5 rounded bg-brand/12 text-brand-ink cursor-pointer capitalize"
                    >
                      {ay.status}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <h3 className="text-sm font-bold text-[#17151B]">Graduating Batches ({batches.length})</h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/api/college-admin/batches', {
                      method: 'POST',
                      body: JSON.stringify({
                        batchName,
                        departmentCode: batchDept,
                        graduationYear: Number(batchGradYear),
                        admissionYear: Number(batchGradYear) - 4,
                        academicYearId: academicYears[0]?.id || null,
                      }),
                    });
                    setBatchName('');
                    showToast('Batch created.');
                    load();
                  } catch (err: any) {
                    showToast(err.message);
                  }
                }}
                className="flex flex-wrap gap-2"
              >
                <input required placeholder="Batch Name (e.g. CSE 2027)" value={batchName} onChange={(e) => setBatchName(e.target.value)} className="px-2.5 py-1.5 rounded-lg border text-xs flex-1" />
                <select value={batchDept} onChange={(e) => setBatchDept(e.target.value)} className="px-2.5 py-1.5 rounded-lg border text-xs">
                  {departments.map((d: any) => (
                    <option key={d.id} value={d.code}>{d.code}</option>
                  ))}
                </select>
                <input type="number" value={batchGradYear} onChange={(e) => setBatchGradYear(e.target.value)} className="px-2.5 py-1.5 rounded-lg border text-xs w-20" />
                <button type="submit" className="px-3 py-1.5 rounded-lg bg-brand text-brand-on text-xs font-semibold cursor-pointer">
                  Add Batch
                </button>
              </form>
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {batches.map((b: any) => {
                  const stCount = students.filter(
                    (s: any) =>
                      String(s.branch || '').toUpperCase() === String(b.department_code || '').toUpperCase() &&
                      String(s.batch_year || '') === String(b.graduation_year)
                  ).length;
                  return (
                    <div key={b.id} className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex items-center justify-between text-xs">
                      <div>
                        <span className="font-semibold text-[#17151B]">{b.batch_name}</span>
                        <span className="text-[#6A6158] ml-2">
                          {b.department_code} • {b.admission_year}–{b.graduation_year} • {stCount} students
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/api/college-admin/batches/${b.id}`, {
                            method: 'PUT',
                            body: JSON.stringify({ status: b.status === 'active' ? 'completed' : 'active' }),
                          });
                          showToast('Batch status updated.');
                          load();
                        }}
                        className="px-2 py-0.5 rounded bg-brand/12 text-brand-ink cursor-pointer capitalize"
                      >
                        {b.status}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* C3B. PLACEMENT DRIVES MONITORING */}
      {activePage === 'drives' && <DriveHierarchyPanel onMessage={showToast} />}

      {/* C3C. MENTORS & STUDENT SUPPORT OVERSIGHT */}
      {activePage === 'mentors' && <MentorsAndInterventionsPanel students={students} onMessage={showToast} />}

      {/* C4. POLICIES & TAXONOMY */}
      {activePage === 'policies' && (
        <div className="space-y-5 text-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest('/api/college-admin/policies', {
                  method: 'POST',
                  body: JSON.stringify({
                    companyName: polName,
                    minCgpa: Number(polCgpa),
                    maxBacklogs: Number(polBacklogs),
                    minReadiness: Number(polReadiness),
                  }),
                });
                setPolName('');
                showToast('College policy saved.');
                load();
              } catch (err: any) {
                showToast(err.message);
              }
            }}
            className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] grid grid-cols-1 md:grid-cols-5 gap-3"
          >
            <input required placeholder="Policy / Standard Name" value={polName} onChange={(e) => setPolName(e.target.value)} className="px-3 py-2 rounded-xl border text-xs" />
            <input type="number" step="0.1" placeholder="Min CGPA" value={polCgpa} onChange={(e) => setPolCgpa(e.target.value)} className="px-3 py-2 rounded-xl border text-xs" />
            <input type="number" placeholder="Max Backlogs" value={polBacklogs} onChange={(e) => setPolBacklogs(e.target.value)} className="px-3 py-2 rounded-xl border text-xs" />
            <input type="number" placeholder="Min Readiness %" value={polReadiness} onChange={(e) => setPolReadiness(e.target.value)} className="px-3 py-2 rounded-xl border text-xs" />
            <button type="submit" className="px-4 py-2 rounded-xl bg-brand text-brand-on text-xs font-semibold cursor-pointer">
              Save College Policy
            </button>
          </form>

          <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
            <h3 className="text-sm font-bold text-[#17151B]">Active Eligibility Policies &amp; Versioning ({policies.length})</h3>
            <div className="space-y-2">
              {policies.map((p: any) => (
                <div key={p.id} className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-bold text-[#17151B]">
                      {p.company_name} <span className="text-brand-ink">v{p.version || 1}</span>
                      {p.is_university_policy && (
                        <span className="ml-2 px-2 py-0.5 rounded bg-brand/12 text-brand-ink text-[10px]">University Standard (Read-Only)</span>
                      )}
                    </div>
                    <div className="text-[#6A6158] mt-0.5">
                      Min CGPA: {p.min_cgpa} • Max Backlogs: {p.max_backlogs} • Min Readiness: {p.min_readiness}% • Effective: {p.effective_date || '2026-01-01'}
                      {p.updated_by ? ` • Updated by ${p.updated_by}` : ''}
                    </div>
                  </div>
                  <div>
                    {p.acknowledged ? (
                      <span className="px-2.5 py-1 rounded-full bg-brand-accent/12 text-brand-accent-ink font-semibold">
                        Acknowledged {p.acknowledged_by ? `by ${p.acknowledged_by}` : ''}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/api/college-admin/policies/${p.id}/acknowledge`, { method: 'POST' });
                          showToast('Policy acknowledged.');
                          load();
                        }}
                        className="px-3 py-1.5 rounded-lg bg-brand-accent text-brand-accent-on font-semibold cursor-pointer"
                      >
                        Acknowledge Policy
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
            <h3 className="text-sm font-bold text-[#17151B]">College Evidence Policies &amp; Taxonomy Mapping</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                <div className="font-semibold text-brand-ink">Evidence-Acceptance Policy</div>
                <div className="text-[#4A433C] mt-1">Read-only GitHub, QR Certificates, Lab Submissions, and Mentor Viva Attestations accepted equally.</div>
              </div>
              <div className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                <div className="font-semibold text-brand-accent-ink">DPDP Retention Schedule</div>
                <div className="text-[#4A433C] mt-1">1,095 days post-graduation; instant consent revocation supported.</div>
              </div>
              <div className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                <div className="font-semibold text-brand-ink">Skill Expiry Window</div>
                <div className="text-[#4A433C] mt-1">{universityPolicies.skillExpiryDays} days. Expired skills require fresh repo or test proof.</div>
              </div>
              <div className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                <div className="font-semibold text-brand-ink">Default Taxonomy</div>
                <div className="text-[#4A433C] mt-1">{universityPolicies.defaultTaxonomy}</div>
              </div>
              <div className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                <div className="font-semibold text-brand-ink">Fairness Benchmark</div>
                <div className="text-[#4A433C] mt-1">{universityPolicies.fairnessThresholdRatio}</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* C5. COLLEGE REPORTS, ANALYTICS + GITHUB VERIFIER */}
      {activePage === 'analytics' && (
        <div className="space-y-6">
          <PlacementAnalyticsPanel onMessage={showToast} />
          <div className="glass-card p-5 rounded-2xl">
            <h3 className="text-sm font-bold text-[#17151B] mb-3">Branch-Wise Placed vs Unplaced Students</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={branchBreakdown}>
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
                  <span className={r.flagged ? 'text-rose-700' : 'text-brand-accent-ink'}>
                    {r.selectionRate}% (Ratio {r.impactRatio})
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* C6B. GIT VERIFICATION (REPO + PROFILE) */}
      {activePage === 'git_verify' && (
        <GitHubInspector title="College Admin — Git Repository & Profile Verification" />
      )}

      {/* C7. AUDIT LOGS */}
      {activePage === 'audit' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Filter by action or actor..."
                className="px-3 py-1.5 rounded-xl border text-xs w-56"
              />
              <select
                value={auditRoleFilter}
                onChange={(e) => setAuditRoleFilter(e.target.value)}
                className="px-3 py-1.5 rounded-xl border text-xs"
              >
                <option value="">All Roles</option>
                <option value="college_admin">College Admin</option>
                <option value="tnp_officer">T&amp;P Officer</option>
                <option value="dept_coordinator">Dept Coordinator</option>
                <option value="mentor">Mentor</option>
                <option value="student">Student</option>
              </select>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await apiRequest<any>('/api/audit/verify');
                    setChainVerify(res);
                    showToast(res.valid ? 'Audit hash chain verified!' : 'Audit chain tamper detected!');
                  } catch (err: any) {
                    showToast(err.message);
                  }
                }}
                className="px-3 py-1.5 rounded-xl bg-brand-accent text-brand-accent-on text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" /> Verify Hash Chain
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadFile(
                    `/api/college-admin/audit/export?actorRole=${encodeURIComponent(auditRoleFilter)}&search=${encodeURIComponent(auditSearch)}`,
                    'college_audit_logs.csv'
                  )
                }
                className="px-3 py-1.5 rounded-xl bg-brand text-brand-on text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Export CSV
              </button>
            </div>
          </div>

          {chainVerify && (
            <div className={`p-3 rounded-xl border text-xs font-semibold ${chainVerify.valid ? 'bg-emerald-600/10 border-emerald-600/30 text-emerald-700' : 'bg-rose-600/10 border-rose-600/30 text-rose-700'}`}>
              Hash Chain Integrity: {chainVerify.valid ? 'VERIFIED (No tampering detected)' : 'TAMPER DETECTED'} • Entries Checked: {chainVerify.checked ?? chainVerify.count ?? auditLogs.length}
            </div>
          )}

          <div className="rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4] divide-y divide-[#DFD7C8]">
            {auditLogs
              .filter((l: any) => !auditRoleFilter || l.actor_role === auditRoleFilter)
              .filter((l: any) => !auditSearch.trim() || `${l.action} ${l.actor_name} ${l.target_type}`.toLowerCase().includes(auditSearch.toLowerCase()))
              .map((l: any) => (
                <div key={l.id} className="p-3.5 text-xs flex flex-wrap justify-between gap-2">
                  <span>
                    <strong className="text-brand-ink">{l.action}</strong> — {l.actor_name} ({l.actor_role})
                    {l.target_type ? ` • ${l.target_type} #${l.target_id}` : ''}
                  </span>
                  <span className="font-mono text-[#7E746A]">{l.ts || l.created_at || ''} • #{l.entry_hash}</span>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* C8. SETTINGS & INTEGRATIONS */}
      {activePage === 'settings' && (
        <div className="space-y-5 text-xs">
          <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#17151B]">
                College Profile &amp; Branding ({college?.code} • Tenant #{college?.id})
              </h3>
              <span className="px-2.5 py-1 rounded-full bg-brand-accent/12 text-brand-accent-ink font-semibold">
                Tenant Isolated
              </span>
            </div>
            {college?.id ? <BrandingEditor collegeId={college.id} /> : null}
          </div>

          <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#17151B]">College Integration Health Monitor</h3>
                <p className="text-[#6A6158]">
                  Live status of platform integrations used by {college?.code}. Credentials remain securely managed by Main Admin.
                </p>
              </div>
              <button
                type="button"
                disabled={testingGithub}
                onClick={async () => {
                  setTestingGithub(true);
                  try {
                    const res = await apiRequest<any>('/api/college-admin/integrations/github/test', { method: 'POST' });
                    showToast(res.ok ? `GitHub API connected (${res.latencyMs}ms)` : `GitHub check failed: ${res.error || res.statusCode}`);
                    load();
                  } finally {
                    setTestingGithub(false);
                  }
                }}
                className="px-3 py-1.5 rounded-xl bg-brand text-brand-on font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${testingGithub ? 'animate-spin' : ''}`} /> Test GitHub Connection
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {integrations.map((intg: any) => (
                <div key={intg.service} className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#17151B]">{intg.label}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        intg.status === 'Connected' || intg.status === 'Configured'
                          ? 'bg-emerald-600/12 text-emerald-700'
                          : intg.status === 'Failed'
                          ? 'bg-rose-600/12 text-rose-700'
                          : 'bg-[#EAE3D5] text-[#4A433C]'
                      }`}
                    >
                      {intg.status}
                    </span>
                  </div>
                  <div className="text-[#6A6158]">
                    Last Success: {intg.lastSuccessAt || 'No recent events'} • Events: {intg.recentEventsCount}
                  </div>
                  {intg.lastError && <div className="text-rose-700">Last Error: {intg.lastError}</div>}
                </div>
              ))}
            </div>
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
                    ...readRegistrationWindow(e.currentTarget),
                    description: mockDesc,
                  }),
                });
                setMockTitle('');
                setMockDesc('');
                showToast(`Mock Drive created with ${mockRoundsCount} round(s)! The registration window is saved.`);
                load();
              } catch (err: any) {
                showToast(err.message);
              }
            }}
            className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4"
          >
            <div>
              <h3 className="text-base font-bold text-[#17151B] flex items-center gap-2">
                <Plus className="w-4 h-4 text-brand-ink" />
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

            <RegistrationWindowFields />

            <div className="space-y-2">
              <div className="text-xs font-semibold text-brand-ink">Configure Each Round ({mockRoundsCount} Rounds)</div>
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
              className="px-5 py-2.5 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold cursor-pointer"
            >
              Publish Mock Drive to Students
            </button>
          </form>

          {/* Existing Mock Drives */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-[#17151B]">Published Mock Drives ({mockDrives.length})</h3>
            {mockDrives.map((md: any) => (
              <div key={md.id} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2.5">
                <RegistrationWindowText start={md.registration_starts_at} end={md.registration_ends_at} />
                <MockRegistrationRoster kind="drive" eventId={md.id} />
                <div className="flex flex-wrap justify-between items-start gap-3">
                  <div>
                    <div className="text-sm font-bold text-[#17151B]">{md.title}</div>
                    <div className="text-xs text-[#6A6158]">
                      Role: <strong className="text-brand-ink">{md.target_role}</strong> • Scheduled: {md.scheduled_date || '2026-12-20'} •{' '}
                      <strong className="text-brand-accent-ink">{md.roundsCount} Round(s)</strong> •{' '}
                      <strong className="text-brand-accent-ink">{md.registeredCount || 0} Registered Student(s)</strong>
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
                    <span key={i} className="px-2.5 py-1 rounded-full bg-brand/10 border border-brand/30 text-[11px] text-brand-ink">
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
                    docFilter === st ? 'bg-brand text-brand-on' : 'bg-[#FFFAF4] border border-[#DFD7C8] text-[#4A433C]'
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
                      <span className="px-2 py-0.5 rounded bg-brand/12 text-brand-ink text-[10px] uppercase">
                        {doc.type.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="text-xs text-[#2D2824] font-medium">{doc.title}</div>
                    <div className="flex flex-wrap gap-3 text-xs pt-0.5">
                      {doc.file_url && <ProtectedFileLink fileUrl={doc.file_url} fileAvailable={doc.fileAvailable} />}
                      {doc.source_url && (
                        <a href={doc.source_url} target="_blank" rel="noreferrer" className="text-brand-accent-ink hover:underline py-1">
                          External Link ↗
                        </a>
                      )}
                      {doc.qr_code_ref && <span className="text-[#6A6158] py-1">QR Ref: {doc.qr_code_ref}</span>}
                    </div>
                    {doc.verifier_note && (
                      <div className="text-[11px] text-brand-accent-ink">Note: {doc.verifier_note}</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                        doc.status === 'Verified'
                          ? 'bg-brand-accent/12 text-brand-accent-ink'
                          : doc.status === 'Rejected'
                          ? 'bg-rose-600/12 text-rose-700'
                          : 'bg-brand/12 text-brand-ink'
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
                      className="px-3 py-1.5 rounded-lg bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-xs font-semibold cursor-pointer"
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
