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
  Eye,
  Loader2,
  Mail,
  GitBranch,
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
  { id: 'git_verify', label: 'Git Verification', icon: GitBranch },
  { id: 'reports', label: 'Department Reports', icon: FileSpreadsheet },
];

export const MENTOR_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'attestation', label: 'Attestation Requests', icon: ClipboardCheck },
  { id: 'walkthrough', label: 'Walkthrough / Viva', icon: Video },
  { id: 'assessment', label: 'Assessment Evaluation', icon: Award },
  { id: 'rubric', label: 'Interview Rubric Review', icon: CheckCircle },
  { id: 'git_verify', label: 'Git Verification', icon: GitBranch },
  { id: 'history', label: 'My History', icon: History },
];

export const RECRUITER_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'post', label: 'Post Requirement', icon: Briefcase },
  { id: 'search', label: 'Candidate Search', icon: Search },
  { id: 'shortlist', label: 'Shortlist', icon: Star },
  { id: 'interviews', label: 'Interviews & Schedule', icon: Calendar },
  { id: 'offers', label: 'Offers & Outcomes', icon: CheckCircle },
  { id: 'git_verify', label: 'Git Verification', icon: GitBranch },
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
      <div className="p-12 flex justify-center text-[#6A6158]">
        <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading Department Workspace...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <StudentOverviewModal studentId={selectedStudentId} onClose={() => setSelectedStudentId(null)} />
      {activePage === 'dashboard' && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
            <div className="text-xs text-[#6A6158]">Department</div>
            <div className="dashboard-metric text-brand-ink mt-1">{data.department}</div>
          </div>
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
            <div className="text-xs text-[#6A6158]">Students</div>
            <div className="dashboard-metric text-[#17151B] mt-1">{data.kpis.totalStudents}</div>
          </div>
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
            <div className="text-xs text-[#6A6158]">Placed</div>
            <div className="dashboard-metric text-brand-accent-ink mt-1">{data.kpis.placedCount}</div>
          </div>
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
            <div className="text-xs text-[#6A6158]">Flagged for Support</div>
            <div className="dashboard-metric text-brand-ink mt-1">{data.kpis.flaggedSupportCount}</div>
          </div>
        </div>
      )}

      {(activePage === 'students' || activePage === 'dashboard') && (
        <div className="overflow-x-auto rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4]">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F3EFE7] text-[#6A6158]">
              <tr>
                <th className="px-4 py-3">Student</th>
                <th className="px-4 py-3">CGPA</th>
                <th className="px-4 py-3">Evidence Completeness</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Overview</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DFD7C8]">
              {data.students.map((s: any) => (
                <tr key={s.id}>
                  <td className="px-4 py-3 text-[#17151B] font-semibold">{s.name}</td>
                  <td className="px-4 py-3 text-[#4A433C]">{s.cgpa}</td>
                  <td className="px-4 py-3 text-brand-accent-ink">{s.evidenceCompleteness}%</td>
                  <td className="px-4 py-3">{s.placement_status}</td>
                  <td className="px-4 py-3">
                    <button onClick={() => setSelectedStudentId(s.id)} className="px-2.5 py-1 rounded bg-brand text-brand-on flex items-center gap-1 cursor-pointer">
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
            <div key={a.id} className="p-4 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs flex justify-between">
              <span>
                <strong className="text-[#17151B]">{a.student_name}</strong> — {a.company_name} ({a.role_title})
              </span>
              <span className="text-brand-accent-ink font-semibold">{a.stage}</span>
            </div>
          ))}
        </div>
      )}

      {activePage === 'support' && (
        <div className="space-y-3">
          {data.supportList.map((s: any) => (
            <div key={s.id} className="p-4 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs flex justify-between">
              <span className="text-[#17151B] font-semibold">{s.name} (Readiness {s.readiness_score}%, Backlogs {s.backlogs})</span>
              <span className="text-brand-ink">Mentor Support Recommended</span>
            </div>
          ))}
        </div>
      )}

      {activePage === 'git_verify' && (
        <GitHubInspector title="Department Coordinator — Git Repository & Profile Verification" />
      )}

      {activePage === 'reports' && (
        <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs text-[#4A433C]">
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
      <div className="p-12 flex justify-center text-[#6A6158]">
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
      {toast && <div className="fixed bottom-5 right-5 z-50 px-4 py-2 rounded-xl bg-brand-accent text-brand-accent-on text-xs">{toast}</div>}

      {(activePage === 'dashboard' || activePage === 'attestation' || activePage === 'walkthrough') && (
        <>
          <GitHubInspector title="Mentor — Verify Student GitHub Contribution & Main Branch Commits" />
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-[#17151B]">Pending Attestation & Walkthrough Requests</h3>
            {data.requests.map((r: any) => (
              <div key={r.id} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap justify-between items-center gap-3 text-xs">
                <div>
                  <div className="text-sm font-bold text-[#17151B]">
                    {r.student_name} ({r.branch}) — {r.title}
                  </div>
                  <div className="text-[#6A6158]">
                    Type: {r.request_type} • Scheduled: {r.scheduled_at} • Status: <strong className="text-brand-ink">{r.status}</strong>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => setSelectedStudentId(r.student_id)} className="px-3 py-1.5 rounded-lg bg-[#EAE3D5] text-[#17151B] cursor-pointer">
                    Student Overview
                  </button>
                  <button onClick={() => evaluate(r.id, 'confirmed', 90)} className="px-3 py-1.5 rounded-lg bg-brand-accent text-brand-accent-on cursor-pointer">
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
          <h3 className="text-sm font-bold text-[#17151B]">Mock Interview & Machine Assessment Submissions</h3>
          {data.mockAttempts.map((m: any) => (
            <div key={m.id} className="p-4 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs flex justify-between">
              <div>
                <strong className="text-[#17151B]">{m.student_name}</strong> ({m.branch}) — {m.target_role}
                <div className="text-[#6A6158]">{m.feedback}</div>
              </div>
              <div className="text-brand-ink font-semibold">
                Apt {m.aptitude_score}/30 • Machine {m.machine_score}/20 • Int {m.interview_score}/20
              </div>
            </div>
          ))}
        </div>
      )}
      {activePage === 'git_verify' && (
        <GitHubInspector title="Mentor — Git Repository & Profile Verification" />
      )}
    </div>
  );
};

// =====================================================================
// 3. RECRUITER PORTAL (7 Pages)
// =====================================================================
export const RecruiterPortal: React.FC<{ activePage: string }> = ({ activePage }) => {
  const [data, setData] = useState<any>(null);
  const [roleFilter, setRoleFilter] = useState('');
  const [skillFilter, setSkillFilter] = useState('');
  const [minCgpaFilter, setMinCgpaFilter] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [roleTitle, setRoleTitle] = useState('');
  const [reqSkills, setReqSkills] = useState('Node.js, SQL');
  const [toast, setToast] = useState('');

  const load = () => {
    apiRequest('/api/recruiter/workspace').then(setData);
  };
  useEffect(() => {
    load();
  }, []);

  if (!data) {
    return (
      <div className="p-12 flex justify-center text-[#6A6158]">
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
      {toast && <div className="fixed bottom-5 right-5 z-50 px-4 py-2 rounded-xl bg-brand-accent text-brand-accent-on text-xs">{toast}</div>}

      {activePage === 'dashboard' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
            <div className="text-xs text-[#6A6158]">Open Requirements</div>
            <div className="dashboard-metric text-[#17151B] mt-1">{data.drives.length}</div>
          </div>
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
            <div className="text-xs text-[#6A6158]">Shortlisted Candidates</div>
            <div className="dashboard-metric text-brand-accent-ink mt-1">{data.shortlist.length}</div>
          </div>
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
            <div className="text-xs text-[#6A6158]">Consented Verified Pool</div>
            <div className="dashboard-metric text-brand-ink mt-1">{data.candidates.length}</div>
          </div>
        </div>
      )}

      {selectedStudentId && (
        <StudentOverviewModal studentId={selectedStudentId} onClose={() => setSelectedStudentId(null)} />
      )}

      {(activePage === 'search' || activePage === 'dashboard') && (
        <div className="space-y-4">
          <div className="glass-card p-4 rounded-2xl grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              placeholder="Search by desired Role (e.g. Backend Developer, Full Stack)..."
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
            />
            <input
              placeholder="Filter by verified skill (e.g. Python, Node.js, SQL)..."
              value={skillFilter}
              onChange={(e) => setSkillFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
            />
            <input
              type="number"
              step="0.1"
              placeholder="Min CGPA (e.g. 7.5)"
              value={minCgpaFilter}
              onChange={(e) => setMinCgpaFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {data.candidates
              .filter((c: any) => {
                const matchRole =
                  !roleFilter.trim() ||
                  (c.targetRoles || []).some((r: string) => r.toLowerCase().includes(roleFilter.trim().toLowerCase()));
                const matchSkill =
                  !skillFilter.trim() ||
                  (c.verifiedSkills || []).some((v: any) => v.name.toLowerCase().includes(skillFilter.trim().toLowerCase()));
                const matchCgpa = !minCgpaFilter.trim() || Number(c.cgpa || 0) >= Number(minCgpaFilter);
                return matchRole && matchSkill && matchCgpa;
              })
              .map((c: any) => (
                <div key={c.id} className="glass-card p-4 rounded-2xl space-y-2.5 text-xs">
                  <div className="flex flex-wrap justify-between items-start gap-2">
                    <div>
                      <div className="text-sm font-bold text-[#17151B]">
                        {c.name} <span className="text-[11px] font-normal text-[#6A6158]">({c.roll_no})</span>
                      </div>
                      <div className="text-[11px] text-[#6A6158]">
                        {c.branch} • Div {c.division || 'A'} • Batch {c.batch_year} • CGPA <b>{c.cgpa}</b> • 12th <b>{c.twelfth_pct ?? 78}%</b> • Readiness <b className="text-brand-accent-ink">{c.readiness_score ?? 0}%</b>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(c.targetRoles || []).map((r: string) => (
                      <span key={r} className="px-2 py-0.5 rounded-full bg-brand/15 text-brand-ink text-[10px] font-semibold">
                        Role: {r}
                      </span>
                    ))}
                    {(c.verifiedSkills || []).map((v: any) => (
                      <span key={v.name} className="px-2 py-0.5 rounded-full bg-brand-accent/12 text-brand-accent-ink text-[10px] font-semibold">
                        ✓ {v.name}
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      onClick={() => setSelectedStudentId(c.id)}
                      className="px-3 py-1.5 rounded-lg glass-option font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> Student Overview
                    </button>
                    <button
                      onClick={async () => {
                        await apiRequest('/api/recruiter/shortlist', {
                          method: 'POST',
                          body: JSON.stringify({ studentId: c.id, matchReasons: c.matchReasons }),
                        });
                        showToast(`Shortlisted ${c.name}!`);
                        load();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-brand-accent text-brand-accent-on font-semibold cursor-pointer"
                    >
                      Shortlist
                    </button>
                    {c.email && (
                      <a
                        href={`mailto:${c.email}?subject=${encodeURIComponent(`Recruitment Opportunity — ${roleFilter || 'CampusProof IQ'}`)}`}
                        className="px-3 py-1.5 rounded-lg bg-brand text-brand-on font-semibold flex items-center gap-1"
                      >
                        <Mail className="w-3.5 h-3.5" /> Contact ({c.email})
                      </a>
                    )}
                  </div>
                </div>
              ))}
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
          className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3"
        >
          <h3 className="text-sm font-bold text-[#17151B]">Post Job Requirement (Goes to T&P Officer for Review)</h3>
          <input required placeholder="Role Title (e.g. Cloud Backend Engineer)" value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
          <input placeholder="Must-Have Verified Skills (comma-separated)" value={reqSkills} onChange={(e) => setReqSkills(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
          <button type="submit" className="px-4 py-2 rounded-xl bg-brand text-brand-on text-xs font-semibold cursor-pointer">
            Submit to T&P
          </button>
        </form>
      )}

      {activePage === 'shortlist' && (
        <div className="space-y-3">
          {data.shortlist.map((s: any) => (
            <div key={s.id} className="p-4 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs flex justify-between">
              <div>
                <strong className="text-[#17151B]">{s.student_name}</strong> ({s.branch}, CGPA {s.cgpa})
                <div className="text-[#6A6158]">{(s.matchReasons || []).join(' • ')}</div>
              </div>
              <span className="text-brand-accent-ink uppercase font-semibold">{s.status}</span>
            </div>
          ))}
        </div>
      )}

      {(activePage === 'interviews' || activePage === 'offers') && (
        <div className="space-y-3">
          {data.interviews.map((iv: any) => (
            <div key={iv.id} className="p-4 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs flex flex-wrap justify-between gap-2 items-center">
              <div>
                <strong className="text-[#17151B]">{iv.student_name}</strong> — {iv.company_name} ({iv.role_title})
                <div className="text-[#6A6158]">Stage: {iv.stage} • {iv.interview_feedback}</div>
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
                className="px-3 py-1.5 rounded-lg bg-brand-accent text-brand-accent-on cursor-pointer"
              >
                Record Offer
              </button>
            </div>
          ))}
        </div>
      )}

      {activePage === 'git_verify' && (
        <GitHubInspector title="Recruiter — Git Repository & Profile Verification" />
      )}
    </div>
  );
};
