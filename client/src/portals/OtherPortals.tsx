import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Flame,
  CalendarCheck,
  HeartHandshake,
  FileSpreadsheet,
  ClipboardCheck,
  Video,
  Award,
  History,
  Briefcase,
  Search,
  Star,
  Calendar,
  CheckCircle,
  Server,
  Building2,
  Activity,
  Plug,
  Ticket,
  ShieldAlert,
  Lock,
  UserPlus,
  Trash2,
  Eye,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { GitHubInspector } from '../components/GitHubInspector';
import { StudentOverviewModal } from '../components/StudentOverviewModal';

// Navigation configs
export const DEPT_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'students', label: 'Department Students', icon: Users },
  { id: 'heatmap', label: 'Skill Heatmap', icon: Flame },
  { id: 'drives', label: 'Drive Participation', icon: CalendarCheck },
  { id: 'support', label: 'Support List', icon: HeartHandshake },
  { id: 'reports', label: 'Department Reports', icon: FileSpreadsheet },
];

export const MENTOR_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'attestation', label: 'Attestation Requests', icon: ClipboardCheck },
  { id: 'walkthrough', label: 'Walkthrough / Viva', icon: Video },
  { id: 'assessment', label: 'Assessment Evaluation', icon: Award },
  { id: 'rubric', label: 'Interview Rubric Review', icon: CheckCircle },
  { id: 'history', label: 'My History', icon: History },
];

export const RECRUITER_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'post', label: 'Post Requirement', icon: Briefcase },
  { id: 'search', label: 'Candidate Search', icon: Search },
  { id: 'shortlist', label: 'Shortlist', icon: Star },
  { id: 'interviews', label: 'Interviews & Schedule', icon: Calendar },
  { id: 'offers', label: 'Offers & Outcomes', icon: CheckCircle },
];

export const MAIN_ADMIN_NAV = [
  { id: 'dashboard', label: 'Platform Health', icon: Server },
  { id: 'tenants', label: 'Colleges & Global Users', icon: Building2 },
  { id: 'jobs', label: 'System Health & DB', icon: Activity },
  { id: 'connectors', label: 'API Connectors', icon: Plug },
  { id: 'tickets', label: 'Support Tickets', icon: Ticket },
  { id: 'security', label: 'Security Events', icon: ShieldAlert },
  { id: 'audit', label: 'Audit Access', icon: Lock },
];

// =====================================================================
// 1. DEPARTMENT COORDINATOR PORTAL (6 Pages)
// =====================================================================
export const DeptCoordinatorPortal: React.FC<{ activePage: string }> = ({ activePage }) => {
  const [data, setData] = useState<any>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);

  useEffect(() => {
    apiRequest('/api/dept/workspace').then(setData);
  }, []);

  if (!data) {
    return (
      <div className="p-12 flex justify-center text-slate-400">
        <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading Department Workspace...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <StudentOverviewModal studentId={selectedStudentId} onClose={() => setSelectedStudentId(null)} />
      {activePage === 'dashboard' && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
            <div className="text-xs text-slate-400">Department</div>
            <div className="text-2xl font-bold text-indigo-300 mt-1">{data.department}</div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
            <div className="text-xs text-slate-400">Students</div>
            <div className="text-2xl font-bold text-white mt-1">{data.kpis.totalStudents}</div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
            <div className="text-xs text-slate-400">Placed</div>
            <div className="text-2xl font-bold text-emerald-400 mt-1">{data.kpis.placedCount}</div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
            <div className="text-xs text-slate-400">Flagged for Support</div>
            <div className="text-2xl font-bold text-amber-400 mt-1">{data.kpis.flaggedSupportCount}</div>
          </div>
        </div>
      )}

      {(activePage === 'students' || activePage === 'dashboard') && (
        <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950 text-slate-400">
              <tr>
                <th className="px-4 py-3">Student</th>
                <th className="px-4 py-3">CGPA</th>
                <th className="px-4 py-3">Evidence Completeness</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Overview</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {data.students.map((s: any) => (
                <tr key={s.id}>
                  <td className="px-4 py-3 text-white font-semibold">{s.name}</td>
                  <td className="px-4 py-3 text-slate-300">{s.cgpa}</td>
                  <td className="px-4 py-3 text-emerald-300">{s.evidenceCompleteness}%</td>
                  <td className="px-4 py-3">{s.placement_status}</td>
                  <td className="px-4 py-3">
                    <button onClick={() => setSelectedStudentId(s.id)} className="px-2.5 py-1 rounded bg-indigo-600 text-white flex items-center gap-1 cursor-pointer">
                      <Eye className="w-3 h-3" /> Inspect
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activePage === 'heatmap' && <GitHubInspector title="Department Coordinator — GitHub Project Verification" />}

      {activePage === 'drives' && (
        <div className="space-y-3">
          {data.driveParticipation.map((a: any) => (
            <div key={a.id} className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 text-xs flex justify-between">
              <span>
                <strong className="text-white">{a.student_name}</strong> — {a.company_name} ({a.role_title})
              </span>
              <span className="text-emerald-300 font-semibold">{a.stage}</span>
            </div>
          ))}
        </div>
      )}

      {activePage === 'support' && (
        <div className="space-y-3">
          {data.supportList.map((s: any) => (
            <div key={s.id} className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 text-xs flex justify-between">
              <span className="text-white font-semibold">{s.name} (Readiness {s.readiness_score}%, Backlogs {s.backlogs})</span>
              <span className="text-amber-300">Mentor Support Recommended</span>
            </div>
          ))}
        </div>
      )}

      {activePage === 'reports' && (
        <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 text-xs text-slate-300">
          Department {data.department}: {data.kpis.totalStudents} students, {data.kpis.placedCount} placed, Average Readiness {data.kpis.avgReadiness}%.
        </div>
      )}
    </div>
  );
};

// =====================================================================
// 2. MENTOR / ASSESSOR PORTAL (6 Pages)
// =====================================================================
export const MentorPortal: React.FC<{ activePage: string }> = ({ activePage }) => {
  const [data, setData] = useState<any>(null);
  const [toast, setToast] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);

  const load = () => apiRequest('/api/mentor/workspace').then(setData);
  useEffect(() => {
    load();
  }, []);

  if (!data) {
    return (
      <div className="p-12 flex justify-center text-slate-400">
        <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading Mentor Portal...
      </div>
    );
  }

  const evaluate = async (id: number, status: string, score = 85) => {
    await apiRequest(`/api/mentor/requests/${id}/evaluate`, {
      method: 'POST',
      body: JSON.stringify({ status, score, rubricNotes: 'Verified via supervised GitHub walkthrough & viva.' }),
    });
    setToast(`Request ${status}!`);
    setTimeout(() => setToast(''), 3000);
    load();
  };

  return (
    <div className="space-y-6">
      <StudentOverviewModal studentId={selectedStudentId} onClose={() => setSelectedStudentId(null)} />
      {toast && <div className="fixed bottom-5 right-5 z-50 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs">{toast}</div>}

      {(activePage === 'dashboard' || activePage === 'attestation' || activePage === 'walkthrough') && (
        <>
          <GitHubInspector title="Mentor — Verify Student GitHub Contribution & Main Branch Commits" />
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-white">Pending Attestation & Walkthrough Requests</h3>
            {data.requests.map((r: any) => (
              <div key={r.id} className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-wrap justify-between items-center gap-3 text-xs">
                <div>
                  <div className="text-sm font-bold text-white">
                    {r.student_name} ({r.branch}) — {r.title}
                  </div>
                  <div className="text-slate-400">
                    Type: {r.request_type} • Scheduled: {r.scheduled_at} • Status: <strong className="text-amber-300">{r.status}</strong>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => setSelectedStudentId(r.student_id)} className="px-3 py-1.5 rounded-lg bg-slate-800 text-white cursor-pointer">
                    Student Overview
                  </button>
                  <button onClick={() => evaluate(r.id, 'confirmed', 90)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white cursor-pointer">
                    Confirm Attestation
                  </button>
                  <button onClick={() => evaluate(r.id, 'declined', 40)} className="px-3 py-1.5 rounded-lg bg-rose-600 text-white cursor-pointer">
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {(activePage === 'assessment' || activePage === 'rubric' || activePage === 'history') && (
        <div className="space-y-3">
          <h3 className="text-sm font-bold text-white">Mock Interview & Machine Assessment Submissions</h3>
          {data.mockAttempts.map((m: any) => (
            <div key={m.id} className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 text-xs flex justify-between">
              <div>
                <strong className="text-white">{m.student_name}</strong> ({m.branch}) — {m.target_role}
                <div className="text-slate-400">{m.feedback}</div>
              </div>
              <div className="text-indigo-300 font-semibold">
                Apt {m.aptitude_score}/30 • Machine {m.machine_score}/20 • Int {m.interview_score}/20
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// =====================================================================
// 3. RECRUITER PORTAL (7 Pages)
// =====================================================================
export const RecruiterPortal: React.FC<{ activePage: string }> = ({ activePage }) => {
  const [data, setData] = useState<any>(null);
  const [skillFilter, setSkillFilter] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [reqSkills, setReqSkills] = useState('Node.js, SQL');
  const [toast, setToast] = useState('');

  const load = () => apiRequest('/api/recruiter/workspace').then(setData);
  useEffect(() => {
    load();
  }, []);

  if (!data) {
    return (
      <div className="p-12 flex justify-center text-slate-400">
        <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading Recruiter Portal...
      </div>
    );
  }

  const showToast = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(''), 3000);
  };

  return (
    <div className="space-y-6">
      {toast && <div className="fixed bottom-5 right-5 z-50 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs">{toast}</div>}

      {activePage === 'dashboard' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
            <div className="text-xs text-slate-400">Open Requirements</div>
            <div className="text-2xl font-bold text-white mt-1">{data.drives.length}</div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
            <div className="text-xs text-slate-400">Shortlisted Candidates</div>
            <div className="text-2xl font-bold text-emerald-400 mt-1">{data.shortlist.length}</div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
            <div className="text-xs text-slate-400">Consented Verified Pool</div>
            <div className="text-2xl font-bold text-indigo-400 mt-1">{data.candidates.length}</div>
          </div>
        </div>
      )}

      {activePage === 'post' && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await apiRequest('/api/recruiter/requirements', {
              method: 'POST',
              body: JSON.stringify({
                roleTitle,
                mustHaveSkills: reqSkills.split(',').map((s) => s.trim()),
              }),
            });
            setRoleTitle('');
            showToast('Requirement submitted to T&P Officer for approval!');
            load();
          }}
          className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3"
        >
          <h3 className="text-sm font-bold text-white">Post Job Requirement (Goes to T&P Officer for Review)</h3>
          <input required placeholder="Role Title (e.g. Cloud Backend Engineer)" value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
          <input placeholder="Must-Have Verified Skills (comma-separated)" value={reqSkills} onChange={(e) => setReqSkills(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
          <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold cursor-pointer">
            Submit to T&P
          </button>
        </form>
      )}

      {(activePage === 'search' || activePage === 'dashboard') && (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <input
              placeholder="Filter consented candidates by verified skill (e.g. Python, Node.js, SQL)..."
              value={skillFilter}
              onChange={(e) => setSkillFilter(e.target.value)}
              className="flex-1 px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {data.candidates
              .filter(
                (c: any) =>
                  !skillFilter ||
                  c.verifiedSkills.some((v: any) => v.name.toLowerCase().includes(skillFilter.toLowerCase()))
              )
              .map((c: any) => (
                <div key={c.id} className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-2 text-xs">
                  <div className="flex justify-between items-center">
                    <div className="text-sm font-bold text-white">
                      {c.name} ({c.branch}, CGPA {c.cgpa})
                    </div>
                    <button
                      onClick={async () => {
                        await apiRequest('/api/recruiter/shortlist', {
                          method: 'POST',
                          body: JSON.stringify({ studentId: c.id, matchReasons: c.matchReasons }),
                        });
                        showToast(`Shortlisted ${c.name}!`);
                        load();
                      }}
                      className="px-3 py-1 rounded-lg bg-indigo-600 text-white cursor-pointer"
                    >
                      Shortlist
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {c.verifiedSkills.map((vs: any) => (
                      <span key={vs.name} className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                        {vs.name} ✓
                      </span>
                    ))}
                  </div>
                  <div className="text-slate-400">Match Reasons: {c.matchReasons.join(' • ')}</div>
                  {c.github_project_url && <div className="text-indigo-300 truncate">Public Repo: {c.github_project_url}</div>}
                </div>
              ))}
          </div>
          <GitHubInspector title="Recruiter — Verify Candidate Public GitHub Repository" compact />
        </div>
      )}

      {activePage === 'shortlist' && (
        <div className="space-y-3">
          {data.shortlist.map((s: any) => (
            <div key={s.id} className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 text-xs flex justify-between">
              <div>
                <strong className="text-white">{s.student_name}</strong> ({s.branch}, CGPA {s.cgpa})
                <div className="text-slate-400">{(s.matchReasons || []).join(' • ')}</div>
              </div>
              <span className="text-emerald-300 uppercase font-semibold">{s.status}</span>
            </div>
          ))}
        </div>
      )}

      {(activePage === 'interviews' || activePage === 'offers') && (
        <div className="space-y-3">
          {data.interviews.map((iv: any) => (
            <div key={iv.id} className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 text-xs flex flex-wrap justify-between gap-2 items-center">
              <div>
                <strong className="text-white">{iv.student_name}</strong> — {iv.company_name} ({iv.role_title})
                <div className="text-slate-400">Stage: {iv.stage} • {iv.interview_feedback}</div>
              </div>
              <button
                onClick={async () => {
                  await apiRequest(`/api/recruiter/interviews/${iv.id}/feedback`, {
                    method: 'POST',
                    body: JSON.stringify({ stage: 'Offered', offerPackageLpa: 12.5, offerStatus: 'extended', feedback: 'Strong verified engineering skills; offer extended.' }),
                  });
                  showToast('Offer recorded!');
                  load();
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white cursor-pointer"
              >
                Record Offer
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// =====================================================================
// 4. MAIN ADMIN / PLATFORM SUPPORT ADMIN PORTAL (7 Pages)
// =====================================================================
export const MainAdminPortal: React.FC<{ activePage: string }> = ({ activePage }) => {
  const [data, setData] = useState<any>(null);
  const [toast, setToast] = useState('');

  // Create college
  const [colName, setColName] = useState('');
  const [colCode, setColCode] = useState('');
  const [colCity, setColCity] = useState('Mumbai');

  // Global user create
  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPass, setUPass] = useState('Pass@123');
  const [uRole, setURole] = useState('college_admin');
  const [uColId, setUColId] = useState('1');

  const showToast = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(''), 4000);
  };

  const load = () => apiRequest('/api/main-admin/workspace').then(setData);
  useEffect(() => {
    load();
  }, []);

  if (!data) {
    return (
      <div className="p-12 flex justify-center text-slate-400">
        <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading Main Admin Console...
      </div>
    );
  }

  const { systemHealth, colleges, users, tickets, auditLogs, securityEvents } = data;

  return (
    <div className="space-y-6">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> {toast}
        </div>
      )}

      {(activePage === 'dashboard' || activePage === 'jobs' || activePage === 'connectors') && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
            <div className="text-xs text-slate-400">Database Engine</div>
            <div className="text-lg font-bold text-emerald-400 mt-1">{systemHealth.dbEngine}</div>
            <div className="text-[11px] text-slate-400">Neon URL: {systemHealth.neonConfigured ? 'Configured' : 'Demo pg-mem'}</div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
            <div className="text-xs text-slate-400">Groq Resume API</div>
            <div className="text-lg font-bold text-indigo-300 mt-1">
              {systemHealth.groqResumeConfigured ? 'Live Key Active' : 'Built-in Fallback'}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
            <div className="text-xs text-slate-400">Groq Chat + Deepgram</div>
            <div className="text-lg font-bold text-cyan-300 mt-1">
              {systemHealth.groqChatConfigured && systemHealth.deepgramConfigured ? 'Both Live' : 'Ready (Add .env keys)'}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
            <div className="text-xs text-slate-400">Platform Uptime</div>
            <div className="text-lg font-bold text-white mt-1">{systemHealth.uptime}</div>
          </div>
        </div>
      )}

      {(activePage === 'tenants' || activePage === 'dashboard') && (
        <div className="space-y-6">
          {/* Onboard College */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiRequest('/api/main-admin/colleges', {
                method: 'POST',
                body: JSON.stringify({ name: colName, code: colCode, city: colCity }),
              });
              setColName('');
              setColCode('');
              showToast('New college tenant onboarded!');
              load();
            }}
            className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 grid grid-cols-1 md:grid-cols-4 gap-3"
          >
            <input required placeholder="New College Name" value={colName} onChange={(e) => setColName(e.target.value)} className="md:col-span-2 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
            <input required placeholder="Code (e.g. VJTI)" value={colCode} onChange={(e) => setColCode(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
            <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold cursor-pointer">
              Onboard College Tenant
            </button>
          </form>

          {/* Create & Delete ANY Account of ANY Role */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest('/api/admin/users', {
                  method: 'POST',
                  body: JSON.stringify({
                    name: uName,
                    email: uEmail,
                    password: uPass,
                    role: uRole,
                    collegeId: ['university_admin', 'main_admin'].includes(uRole) ? null : uColId,
                  }),
                });
                setUName('');
                setUEmail('');
                showToast(`Created ${uRole} account!`);
                load();
              } catch (err: any) {
                showToast(err.message);
              }
            }}
            className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3"
          >
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-indigo-400" /> Main Admin — Create Account of ANY Role
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              <input required placeholder="Name" value={uName} onChange={(e) => setUName(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
              <input required type="email" placeholder="Email" value={uEmail} onChange={(e) => setUEmail(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
              <input required type="password" placeholder="Password" value={uPass} onChange={(e) => setUPass(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
              <select value={uRole} onChange={(e) => setURole(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white">
                <option value="university_admin">University Admin</option>
                <option value="college_admin">College Admin</option>
                <option value="tnp_officer">T&P Officer</option>
                <option value="dept_coordinator">Department Coordinator</option>
                <option value="mentor">Mentor / Assessor</option>
                <option value="recruiter">Recruiter</option>
                <option value="student">Student</option>
                <option value="main_admin">Main Admin</option>
              </select>
              <select value={uColId} onChange={(e) => setUColId(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white">
                {colleges.map((c: any) => (
                  <option key={c.college.id} value={c.college.id}>
                    {c.college.code}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold cursor-pointer">
              Create Global User
            </button>
          </form>

          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400">
                <tr>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Tenant</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {users.map((u: any) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3 text-white font-semibold">{u.name}</td>
                    <td className="px-4 py-3 text-slate-300">{u.email}</td>
                    <td className="px-4 py-3 uppercase text-indigo-300">{u.role}</td>
                    <td className="px-4 py-3 text-slate-400">{u.college_code || 'Platform / University'}</td>
                    <td className="px-4 py-3">
                      <button
                        onClick={async () => {
                          try {
                            await apiRequest(`/api/admin/users/${u.id}`, { method: 'DELETE' });
                            showToast('User deleted.');
                            load();
                          } catch (err: any) {
                            showToast(err.message);
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg bg-rose-600/20 text-rose-300 hover:bg-rose-600 hover:text-white flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activePage === 'tickets' && (
        <div className="space-y-3">
          {tickets.map((t: any) => (
            <div key={t.id} className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 text-xs flex justify-between">
              <span>
                <strong className="text-white">{t.subject}</strong> ({t.category})
              </span>
              <span className="text-amber-300 uppercase">{t.status}</span>
            </div>
          ))}
        </div>
      )}

      {activePage === 'security' && (
        <div className="space-y-3">
          {securityEvents.map((ev: any) => (
            <div key={ev.id} className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 text-xs flex justify-between">
              <span className="text-white font-semibold">{ev.type}</span>
              <span className="text-emerald-400">{ev.status}</span>
            </div>
          ))}
        </div>
      )}

      {activePage === 'audit' && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 divide-y divide-slate-800">
          {auditLogs.map((l: any) => (
            <div key={l.id} className="p-3 text-xs flex justify-between">
              <span>
                <strong className="text-indigo-300">{l.action}</strong> — {l.actor_name} ({l.actor_role})
              </span>
              <span className="font-mono text-slate-500">{l.entry_hash}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
