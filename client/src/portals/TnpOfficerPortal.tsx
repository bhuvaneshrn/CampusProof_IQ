import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  CheckSquare,
  Bot,
  Briefcase,
  ShieldAlert,
  Scale,
  ClipboardList,
  CalendarDays,
  Mail,
  Building,
  Flame,
  HeartHandshake,
  BarChart2,
  FileSpreadsheet,
  History,
  Download,
  CheckCircle2,
  Loader2,
  Eye,
  ExternalLink,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { apiRequest, downloadFile } from '../lib/api';
import { GitHubInspector } from '../components/GitHubInspector';
import { StudentOverviewModal } from '../components/StudentOverviewModal';

export const TNP_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'CORE' },
  { id: 'directory', label: 'Student Directory', icon: Users, group: 'STUDENTS' },
  { id: 'verification', label: 'Verification Queue', icon: CheckSquare, group: 'STUDENTS' },
  { id: 'support', label: 'Support Signals', icon: HeartHandshake, group: 'STUDENTS' },
  { id: 'ai_queue', label: 'Approval & Override', icon: Bot, group: 'DECISIONS' },
  { id: 'rules', label: 'Eligibility Rules', icon: ShieldAlert, group: 'DECISIONS' },
  { id: 'appeals', label: 'Appeals', icon: Scale, group: 'DECISIONS' },
  { id: 'requirements', label: 'Role Requirements', icon: Briefcase, group: 'HIRING' },
  { id: 'drives', label: 'Drives & Calendar', icon: CalendarDays, group: 'HIRING' },
  { id: 'mail', label: 'Bulk Mail', icon: Mail, group: 'HIRING' },
  { id: 'recruiters', label: 'Recruiter Access', icon: Building, group: 'HIRING' },
  { id: 'mock_setup', label: 'Mock Drive Setup', icon: ClipboardList, group: 'ASSESSMENT' },
  { id: 'mock_interviews', label: 'AI Mock Interview', icon: Sparkles, group: 'ASSESSMENT' },
  { id: 'heatmap', label: 'Cohort Heatmap & Profiler', icon: Flame, group: 'INSIGHTS' },
  { id: 'fairness', label: 'Fairness Diagnostic', icon: BarChart2, group: 'INSIGHTS' },
  { id: 'reports', label: 'Reports & Exports', icon: FileSpreadsheet, group: 'INSIGHTS' },
  { id: 'audit', label: 'Audit / Flight Recorder', icon: History, group: 'GOVERNANCE' },
];

export const TnpOfficerPortal: React.FC<{ activePage: string; onNavigate: (p: string) => void }> = ({
  activePage,
  onNavigate,
}) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [toast, setToast] = useState('');
  const [filterBranch, setFilterBranch] = useState('All');
  const [overrideReason, setOverrideReason] = useState('');
  const [evFilter, setEvFilter] = useState('All');
  const [evNotes, setEvNotes] = useState<Record<number, string>>({});

  // Policy form
  const [polName, setPolName] = useState('');
  const [polCgpa, setPolCgpa] = useState('7.5');
  const [polBacklogs, setPolBacklogs] = useState('0');

  // Drive form
  const [drvCompany, setDrvCompany] = useState('');
  const [drvRole, setDrvRole] = useState('');
  const [drvDate, setDrvDate] = useState('2026-12-22');
  const [drvRoom, setDrvRoom] = useState('Auditorium A');
  const [drvPkg, setDrvPkg] = useState('12.5');
  const [drvSkills, setDrvSkills] = useState('Node.js, SQL');

  // Bulk mail form
  const [mailSubject, setMailSubject] = useState('Campus Hiring Drive Invitation — Class of 2026');
  const [mailBody, setMailBody] = useState('Dear Partner, review verified skill graphs and schedule your campus drive.');

  // AI Resume-Based Mock Interview scheduling
  const [miTitle, setMiTitle] = useState('');
  const [miRole, setMiRole] = useState('Backend Developer');
  const [miScheduledAt, setMiScheduledAt] = useState('2026-12-20 11:00 AM');
  const [miQuestionCount, setMiQuestionCount] = useState(5);
  const [miScope, setMiScope] = useState<'all' | 'selected'>('all');
  const [miSelectedIds, setMiSelectedIds] = useState<number[]>([]);
  const [miInstructions, setMiInstructions] = useState(
    'Upload your latest resume to generate personalized interview questions and receive AI scoring.'
  );
  const [miSubmitting, setMiSubmitting] = useState(false);

  const showToast = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(''), 4000);
  };

  const load = async () => {
    try {
      const res = await apiRequest('/api/tnp/workspace');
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
        <Loader2 className="w-5 h-5 animate-spin text-[#BF3B0B]" /> Loading T&P Officer Workspace...
      </div>
    );
  }

  const { kpis, students, evidence, aiApprovals, policies, drives, appeals, mockDrives, mockInterviewTests = [], bulkMails, recruiters, applications, auditLogs, fairness, cohortHeatmap, supportSignals } =
    data;

  const decideEvidence = async (id: number, decision: string) => {
    await apiRequest(`/api/tnp/evidence/${id}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision, note: evNotes[id] || '' }),
    });
    showToast(`Document / Evidence ${decision}`);
    load();
  };

  const decideAi = async (id: number, decision: string) => {
    try {
      await apiRequest(`/api/tnp/ai-approvals/${id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, reason: overrideReason || 'Officer reviewed' }),
      });
      setOverrideReason('');
      showToast(`AI suggestion ${decision}`);
      load();
    } catch (e: any) {
      showToast(e.message);
    }
  };

  const decideAppeal = async (id: number, status: string) => {
    await apiRequest(`/api/tnp/appeals/${id}/decide`, {
      method: 'POST',
      body: JSON.stringify({ status, officerReason: `Appeal ${status} under active policy.` }),
    });
    showToast(`Appeal ${status}`);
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

      {/* T1. DASHBOARD */}
      {activePage === 'dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Active Drives</div>
              <div className="text-2xl font-extrabold text-[#17151B] mt-1">{drives.length}</div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Pending AI Approvals</div>
              <div className="text-2xl font-extrabold text-[#BF3B0B] mt-1">
                {aiApprovals.filter((a: any) => a.status === 'pending').length}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Open Appeals</div>
              <div className="text-2xl font-extrabold text-[#1F7A4D] mt-1">
                {appeals.filter((a: any) => a.status === 'open').length}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Verification Backlog</div>
              <div className="text-2xl font-extrabold text-[#BF3B0B] mt-1">
                {evidence.filter((e: any) => e.status === 'Pending').length}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-semibold text-[#17151B]">Upcoming Drives & Interview Schedule</h3>
                <button onClick={() => onNavigate('drives')} className="text-xs text-[#BF3B0B] hover:underline cursor-pointer">
                  Manage Drives →
                </button>
              </div>
              {drives.map((d: any) => (
                <div key={d.id} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex justify-between items-center text-xs">
                  <div>
                    <div className="font-semibold text-[#17151B]">
                      {d.company_name} — {d.role_title}
                    </div>
                    <div className="text-[#6A6158]">
                      {d.drive_date} • {d.room} • {d.package_lpa} LPA
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-[#1F7A4D]/12 text-[#1F7A4D]">{d.status}</span>
                </div>
              ))}
            </div>

            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <h3 className="text-sm font-semibold text-[#17151B]">Branch Placement & Readiness Snapshot</h3>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.branchBreakdown || []}>
                    <XAxis dataKey="branch" stroke="#6A6158" fontSize={11} />
                    <YAxis stroke="#6A6158" fontSize={11} />
                    <Tooltip contentStyle={{ backgroundColor: '#FFFAF4', borderColor: '#DFD7C8', color: '#17151B' }} />
                    <Legend />
                    <Bar dataKey="placed" name="Placed" fill="#1F7A4D" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="unplaced" name="Unplaced" fill="#F05A28" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* T2. STUDENT DIRECTORY (Tap any student for Groq AI Overview & Skill %) */}
      {activePage === 'directory' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-2">
              {['All', 'CSE', 'IT', 'AIDS', 'EXTC'].map((b) => (
                <button
                  key={b}
                  onClick={() => setFilterBranch(b)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                    filterBranch === b ? 'bg-[#F05A28] text-white' : 'bg-[#FFFAF4] border border-[#DFD7C8] text-[#4A433C]'
                  }`}
                >
                  {b}
                </button>
              ))}
            </div>
            <div className="text-xs text-[#BF3B0B]">Click any student row or "Overview" to view Groq AI Skill % & full details</div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F3EFE7] text-[#6A6158]">
                <tr>
                  <th className="px-4 py-3">Student</th>
                  <th className="px-4 py-3">Branch</th>
                  <th className="px-4 py-3">CGPA</th>
                  <th className="px-4 py-3">Verified Skills</th>
                  <th className="px-4 py-3">Readiness</th>
                  <th className="px-4 py-3">Placement Status</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DFD7C8]">
                {students
                  .filter((s: any) => filterBranch === 'All' || s.branch === filterBranch)
                  .map((s: any) => (
                    <tr key={s.id} className="hover:bg-[#EAE3D5]/70">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#17151B]">{s.name}</div>
                        <div className="text-[11px] text-[#6A6158]">{s.email}</div>
                      </td>
                      <td className="px-4 py-3 text-[#4A433C]">{s.branch}</td>
                      <td className="px-4 py-3 text-[#2D2824]">{s.cgpa}</td>
                      <td className="px-4 py-3 text-[#1F7A4D] font-semibold">
                        {s.verifiedSkillsCount} / {s.totalSkillsCount}
                      </td>
                      <td className="px-4 py-3 text-[#BF3B0B] font-semibold">{s.readiness_score}%</td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded-full ${
                            s.placement_status === 'placed' ? 'bg-[#1F7A4D]/12 text-[#1F7A4D]' : 'bg-[#F05A28]/12 text-[#BF3B0B]'
                          }`}
                        >
                          {s.placement_status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() => setSelectedStudentId(s.id)}
                          className="px-3 py-1 rounded-lg bg-[#F05A28] hover:bg-[#D94A1A] text-white text-xs flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" /> Student Overview
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* T3. VERIFICATION QUEUE + GITHUB INSPECTOR */}
      {activePage === 'verification' && (
        <div className="space-y-6">
          <GitHubInspector title="T&P Verification Queue — GitHub Repository Inspector" />

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-[#17151B]">Submitted Certificates, Resumes, Documents & Evidence Queue</h3>
              <div className="flex flex-wrap gap-1.5">
                {['All', 'certificate', 'resume', 'marksheet', 'other_document', 'github_repo'].map((t) => (
                  <button
                    key={t}
                    onClick={() => setEvFilter(t)}
                    className={`px-2.5 py-1 rounded-lg text-xs cursor-pointer capitalize ${
                      evFilter === t ? 'bg-[#F05A28] text-white' : 'bg-[#EAE3D5] text-[#4A433C] hover:bg-[#DFD7C8]'
                    }`}
                  >
                    {t.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>
            {evidence
              .filter((e: any) => evFilter === 'All' || e.type === evFilter)
              .map((e: any) => (
                <div key={e.id} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap justify-between gap-4">
                  <div className="space-y-1.5 max-w-2xl">
                    <div className="text-sm font-bold text-[#17151B]">
                      {e.student_name} ({e.branch}) — {e.title}
                    </div>
                    <div className="text-xs text-[#BF3B0B]">
                      Type: <span className="capitalize">{(e.type || '').replace('_', ' ')}</span>
                      {(e.linkedSkills || []).length > 0 ? ` • Skills: ${(e.linkedSkills || []).join(', ')}` : ''}
                      {e.source_url ? ` • ${e.source_url}` : ''}
                    </div>
                    {e.file_url && (
                      <div>
                        <a
                          href={e.file_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F05A28]/12 border border-[#F05A28]/35 text-[#BF3B0B] hover:bg-[#F05A28] hover:text-white text-xs font-medium transition"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> View Uploaded File
                        </a>
                      </div>
                    )}
                    <div className="text-xs text-[#BF3B0B] bg-[#F05A28]/10 border border-[#F05A28]/30 px-2.5 py-1.5 rounded-lg">
                      <strong>AI Suggestion (Advisory):</strong> {e.ai_suggestion}
                    </div>
                    {e.verifier_note && (
                      <div className="text-xs text-[#4A433C]">Last Officer Note: {e.verifier_note}</div>
                    )}
                  </div>
                  <div className="flex flex-col items-end justify-center gap-2 min-w-[220px]">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs ${
                          e.status === 'Verified'
                            ? 'bg-[#1F7A4D]/12 text-[#1F7A4D]'
                            : e.status === 'Rejected'
                            ? 'bg-rose-600/12 text-rose-700'
                            : 'bg-[#F05A28]/12 text-[#BF3B0B]'
                        }`}
                      >
                        {e.status}
                      </span>
                      <button
                        onClick={() => decideEvidence(e.id, 'Verified')}
                        className="px-3 py-1.5 rounded-lg bg-[#1F7A4D] hover:bg-[#17613C] text-white text-xs font-semibold cursor-pointer"
                      >
                        Verify
                      </button>
                      <button
                        onClick={() => decideEvidence(e.id, 'Rejected')}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                    <input
                      type="text"
                      placeholder="Optional note / rejection reason..."
                      value={evNotes[e.id] || ''}
                      onChange={(ev) => setEvNotes((prev) => ({ ...prev, [e.id]: ev.target.value }))}
                      className="w-full px-3 py-1.5 rounded-lg bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
                    />
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* T4. APPROVAL & OVERRIDE QUEUE */}
      {activePage === 'ai_queue' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-[#F05A28]/8 border border-[#F05A28]/35 text-xs text-[#BF3B0B]">
            <strong>Human-in-the-Loop Governance:</strong> AI only suggests. No skill verification or at-risk flag affects a student without explicit T&P Officer approval or recorded override.
          </div>
          <input
            type="text"
            placeholder="Optional approval / mandatory override reason..."
            value={overrideReason}
            onChange={(e) => setOverrideReason(e.target.value)}
            className="w-full px-4 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
          />
          {aiApprovals.map((a: any) => (
            <div key={a.id} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap justify-between gap-4">
              <div className="space-y-1 max-w-2xl">
                <div className="text-sm font-bold text-[#17151B]">
                  {a.student_name} — {a.title}
                </div>
                <div className="text-xs text-[#BF3B0B]">
                  AI Recommendation: {a.ai_suggestion} (Confidence: {a.confidence}%)
                </div>
                <div className="text-xs text-[#6A6158]">Evidence: {a.evidence_summary}</div>
                <div className="text-xs text-[#1F7A4D]">Impact: {a.impact_summary}</div>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-full bg-[#EAE3D5] text-xs text-[#2D2824] uppercase">{a.status}</span>
                <button
                  onClick={() => decideAi(a.id, 'approved')}
                  className="px-3 py-1.5 rounded-lg bg-[#1F7A4D] text-white text-xs font-semibold cursor-pointer"
                >
                  Approve
                </button>
                <button
                  onClick={() => decideAi(a.id, 'overridden')}
                  className="px-3 py-1.5 rounded-lg bg-[#F05A28] text-white text-xs font-semibold cursor-pointer"
                >
                  Override
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* T6. ELIGIBILITY RULES */}
      {activePage === 'rules' && (
        <div className="space-y-5">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiRequest('/api/tnp/policies', {
                method: 'POST',
                body: JSON.stringify({ name: polName, minCgpa: polCgpa, maxBacklogs: polBacklogs }),
              });
              setPolName('');
              showToast('Versioned eligibility policy published!');
              load();
            }}
            className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] grid grid-cols-1 md:grid-cols-4 gap-3"
          >
            <input
              type="text"
              required
              placeholder="Policy Name"
              value={polName}
              onChange={(e) => setPolName(e.target.value)}
              className="md:col-span-2 px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
            />
            <input
              type="number"
              step="0.1"
              placeholder="Min CGPA"
              value={polCgpa}
              onChange={(e) => setPolCgpa(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
            />
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#F05A28] text-white text-xs font-semibold cursor-pointer">
              Save Policy Version
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {policies.map((p: any) => (
              <div key={p.id} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-1 text-xs">
                <div className="text-sm font-bold text-[#17151B]">
                  {p.name} <span className="text-[#BF3B0B]">({p.version})</span>
                </div>
                <div className="text-[#4A433C]">
                  Min CGPA: {p.min_cgpa} • Max Backlogs: {p.max_backlogs} • Min Verified Skills: {p.min_verified_skills}
                </div>
                <div className="text-[#6A6158]">Branches: {(p.allowedBranches || []).join(', ')}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* T7. APPEALS */}
      {activePage === 'appeals' && (
        <div className="space-y-3">
          {appeals.map((a: any) => (
            <div key={a.id} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap justify-between gap-3">
              <div className="space-y-1">
                <div className="text-sm font-bold text-[#17151B]">
                  {a.student_name} ({a.branch}) — {a.company_name || a.decision_ref}
                </div>
                <div className="text-xs text-[#4A433C]">{a.reason}</div>
                <div className="text-[11px] text-[#BF3B0B]">Evidence: {a.supporting_evidence_url}</div>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-full bg-[#EAE3D5] text-xs uppercase text-[#2D2824]">{a.status}</span>
                <button onClick={() => decideAppeal(a.id, 'accepted')} className="px-3 py-1.5 rounded-lg bg-[#1F7A4D] text-white text-xs cursor-pointer">
                  Accept
                </button>
                <button onClick={() => decideAppeal(a.id, 'rejected')} className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs cursor-pointer">
                  Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* T5 & T9. DRIVES, REQUIREMENTS & INTERVIEWING STUDENTS */}
      {(activePage === 'drives' || activePage === 'requirements') && (
        <div className="space-y-5">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest('/api/tnp/drives', {
                  method: 'POST',
                  body: JSON.stringify({
                    companyName: drvCompany,
                    roleTitle: drvRole,
                    driveDate: drvDate,
                    room: drvRoom,
                    packageLpa: drvPkg,
                    mustHaveSkills: drvSkills.split(',').map((s) => s.trim()),
                  }),
                });
                setDrvCompany('');
                setDrvRole('');
                showToast('Drive scheduled without conflicts!');
                load();
              } catch (err: any) {
                showToast(err.message);
              }
            }}
            className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] grid grid-cols-1 md:grid-cols-3 gap-3"
          >
            <input type="text" required placeholder="Company Name" value={drvCompany} onChange={(e) => setDrvCompany(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            <input type="text" required placeholder="Role Title" value={drvRole} onChange={(e) => setDrvRole(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            <input type="date" value={drvDate} onChange={(e) => setDrvDate(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            <input type="text" placeholder="Room" value={drvRoom} onChange={(e) => setDrvRoom(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            <input type="text" placeholder="Package (LPA)" value={drvPkg} onChange={(e) => setDrvPkg(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#F05A28] text-white text-xs font-semibold cursor-pointer">
              Create Drive (With Clash Check)
            </button>
          </form>

          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-[#17151B]">Students Appearing for Interviews & Drive Pipeline</h3>
            {applications.map((app: any) => (
              <div key={app.id} className="p-3.5 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap justify-between items-center text-xs gap-2">
                <div>
                  <strong className="text-[#17151B]">{app.student_name}</strong> ({app.branch}, CGPA {app.cgpa}) →{' '}
                  <span className="text-[#BF3B0B]">{app.company_name} ({app.role_title})</span>
                </div>
                <div className="text-[#1F7A4D] font-semibold">
                  {app.stage} {app.interview_slot ? `• ${app.interview_slot}` : ''}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* T10. BULK MAIL */}
      {activePage === 'mail' && (
        <div className="space-y-5">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiRequest('/api/tnp/bulk-mail', {
                method: 'POST',
                body: JSON.stringify({ subject: mailSubject, body: mailBody, segment: 'Approved Recruiters' }),
              });
              showToast('Bulk invite logged & sent (Sandbox Mode).');
              load();
            }}
            className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3"
          >
            <h3 className="text-sm font-semibold text-[#17151B]">One-Click Company & Student Bulk Mailer (Sandbox Labelled)</h3>
            <input value={mailSubject} onChange={(e) => setMailSubject(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            <textarea rows={3} value={mailBody} onChange={(e) => setMailBody(e.target.value)} className="w-full p-3 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#F05A28] text-white text-xs font-semibold cursor-pointer">
              Send Broadcast
            </button>
          </form>
          {bulkMails.map((m: any) => (
            <div key={m.id} className="p-4 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs">
              <div className="font-bold text-[#17151B]">{m.subject}</div>
              <div className="text-[#6A6158]">
                Segment: {m.segment} • Recipients: {m.recipient_count} • Sandbox: {String(m.sandbox_mode)}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* T11. RECRUITER ACCESS */}
      {activePage === 'recruiters' && (
        <div className="space-y-3">
          {recruiters.map((r: any) => (
            <div key={r.id} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex justify-between items-center text-xs">
              <div>
                <div className="text-sm font-bold text-[#17151B]">{r.name}</div>
                <div className="text-[#6A6158]">{r.email}</div>
              </div>
              <div className="flex gap-2">
                <span className="px-2.5 py-1 rounded-full bg-[#1F7A4D]/12 text-[#1F7A4D]">{r.status}</span>
                <button
                  onClick={async () => {
                    await apiRequest(`/api/tnp/recruiters/${r.id}/status`, {
                      method: 'POST',
                      body: JSON.stringify({ status: r.status === 'active' ? 'disabled' : 'active' }),
                    });
                    load();
                  }}
                  className="px-3 py-1 rounded-lg bg-[#EAE3D5] text-[#17151B] cursor-pointer"
                >
                  Toggle Access
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* T8. MOCK DRIVE SETUP */}
      {activePage === 'mock_setup' && (
        <div className="space-y-4">
          {mockDrives.map((md: any) => (
            <div key={md.id} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2">
              <div className="text-base font-bold text-[#17151B]">{md.title}</div>
              <div className="text-xs text-[#BF3B0B]">Role: {md.target_role} • Status: {md.status}</div>
              <div className="text-xs text-[#6A6158]">Retake Policy: {md.retake_policy}</div>
            </div>
          ))}
        </div>
      )}

      {/* T8B. SCHEDULE AI RESUME-BASED MOCK INTERVIEW TEST */}
      {activePage === 'mock_interviews' && (
        <div className="space-y-6">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setMiSubmitting(true);
              try {
                const res = await apiRequest('/api/tnp/mock-interviews', {
                  method: 'POST',
                  body: JSON.stringify({
                    title: miTitle,
                    targetRole: miRole,
                    scheduledAt: miScheduledAt,
                    questionCount: miQuestionCount,
                    assignmentScope: miScope,
                    assignedStudentIds: miScope === 'selected' ? miSelectedIds : [],
                    instructions: miInstructions,
                  }),
                });
                setMiTitle('');
                setMiSelectedIds([]);
                showToast(`Mock Interview scheduled & ${res.notifiedCount} student(s) notified!`);
                load();
              } catch (err: any) {
                showToast(err.message);
              } finally {
                setMiSubmitting(false);
              }
            }}
            className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4"
          >
            <div>
              <h3 className="text-base font-bold text-[#17151B] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#BF3B0B]" /> Schedule Resume-Based AI Mock Interview Test
              </h3>
              <p className="text-xs text-[#6A6158] mt-0.5">
                Assign to all students or any specific selected student(s). Assigned students upload their resume, Groq AI generates tailored questions from their resume, checks their answers, and scores them out of 100.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <input
                type="text"
                required
                placeholder="Test Title (e.g. Resume Technical Interview #1)"
                value={miTitle}
                onChange={(e) => setMiTitle(e.target.value)}
                className="md:col-span-2 px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
              />
              <input
                type="text"
                required
                placeholder="Target Role (e.g. Backend Developer)"
                value={miRole}
                onChange={(e) => setMiRole(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
              />
              <input
                type="text"
                required
                placeholder="Scheduled Date & Time"
                value={miScheduledAt}
                onChange={(e) => setMiScheduledAt(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-center">
              <div>
                <label className="block text-[11px] text-[#6A6158] mb-1">Questions (3–8)</label>
                <input
                  type="number"
                  min={3}
                  max={8}
                  value={miQuestionCount}
                  onChange={(e) => setMiQuestionCount(Math.max(3, Math.min(8, Number(e.target.value) || 5)))}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B] font-semibold"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-[11px] text-[#6A6158] mb-1">Instructions for Students</label>
                <input
                  type="text"
                  value={miInstructions}
                  onChange={(e) => setMiInstructions(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
                />
              </div>
            </div>

            {/* Scope Selector: All vs Selected Student(s) */}
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-[#17151B]">Assign Mock Interview Test To:</div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setMiScope('all')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    miScope === 'all' ? 'bg-[#F05A28] text-white' : 'bg-[#EAE3D5] text-[#4A433C]'
                  }`}
                >
                  All College Students ({students.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMiScope('selected')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    miScope === 'selected' ? 'bg-[#F05A28] text-white' : 'bg-[#EAE3D5] text-[#4A433C]'
                  }`}
                >
                  Selected Student(s) ({miSelectedIds.length} chosen)
                </button>
              </div>

              {miScope === 'selected' && (
                <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] max-h-44 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {students.map((st: any) => {
                    const checked = miSelectedIds.includes(st.id);
                    return (
                      <label
                        key={st.id}
                        className={`flex items-center gap-2 p-2 rounded-lg border text-xs cursor-pointer ${
                          checked ? 'bg-[#F05A28]/12 border-[#F05A28] text-[#17151B]' : 'bg-[#FFFAF4] border-[#DFD7C8] text-[#4A433C]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setMiSelectedIds((prev) =>
                              prev.includes(st.id) ? prev.filter((x) => x !== st.id) : [...prev, st.id]
                            )
                          }
                        />
                        <span className="truncate font-medium">{st.name}</span>
                        <span className="text-[10px] text-[#6A6158] ml-auto">{st.branch}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={miSubmitting}
              className="px-5 py-2.5 rounded-xl bg-[#1F7A4D] hover:bg-[#17613C] text-white text-xs font-semibold cursor-pointer flex items-center gap-2"
            >
              {miSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Schedule Mock Interview Test
            </button>
          </form>

          {/* Scheduled Mock Interview Tests & Student Groq Scores */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-[#17151B]">Scheduled AI Mock Interviews ({mockInterviewTests.length})</h3>
            {mockInterviewTests.map((mt: any) => (
              <div key={mt.id} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
                <div className="flex flex-wrap justify-between items-start gap-3">
                  <div>
                    <div className="text-sm font-bold text-[#17151B]">{mt.title}</div>
                    <div className="text-xs text-[#6A6158] mt-0.5">
                      Role: <strong className="text-[#BF3B0B]">{mt.target_role}</strong> • Scheduled: {mt.scheduled_at} •{' '}
                      {mt.question_count} Questions • Scope:{' '}
                      <strong className="text-[#1F7A4D]">
                        {mt.assignment_scope === 'all'
                          ? 'All College Students'
                          : `${mt.assignedStudents?.length || 0} Selected Student(s)`}
                      </strong>
                    </div>
                    {mt.assignment_scope === 'selected' && mt.assignedStudents?.length > 0 && (
                      <div className="text-[11px] text-[#4A433C] mt-1">
                        Assigned: {mt.assignedStudents.map((s: any) => `${s.name} (${s.branch})`).join(', ')}
                      </div>
                    )}
                  </div>
                  <button
                    onClick={async () => {
                      await apiRequest(`/api/tnp/mock-interviews/${mt.id}`, { method: 'DELETE' });
                      showToast('Mock interview test deleted.');
                      load();
                    }}
                    className="px-2.5 py-1 rounded-lg bg-rose-600/12 hover:bg-rose-600 text-rose-700 hover:text-white text-xs flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                </div>

                {mt.submissions?.length > 0 ? (
                  <div className="pt-2 border-t border-[#DFD7C8] space-y-2">
                    <div className="text-[11px] font-semibold text-[#17151B]">Student Submissions &amp; AI Scores:</div>
                    {mt.submissions.map((sub: any) => (
                      <div key={sub.id} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex flex-wrap justify-between items-center gap-2 text-xs">
                        <div>
                          <span className="font-bold text-[#17151B]">{sub.student_name}</span>{' '}
                          <span className="text-[#6A6158]">({sub.branch})</span>
                          {sub.evaluation?.readinessVerdict && (
                            <span className="ml-2 px-2 py-0.5 rounded-full bg-[#1F7A4D]/12 text-[#1F7A4D] text-[10px] font-semibold">
                              {sub.evaluation.readinessVerdict}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          {sub.resume_file_url && (
                            <a href={sub.resume_file_url} target="_blank" rel="noreferrer" className="text-[#BF3B0B] hover:underline flex items-center gap-1">
                              <ExternalLink className="w-3 h-3" /> Resume
                            </a>
                          )}
                          <span className="font-bold text-[#1F7A4D]">
                            {sub.status === 'evaluated' ? `Score: ${sub.total_score}/${sub.max_score}` : 'In Progress'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-[#6A6158] pt-1">Awaiting student resume uploads &amp; submissions.</div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* T12. COHORT HEATMAP & INDUSTRY PROFILER */}
      {activePage === 'heatmap' && (
        <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
          <h3 className="text-base font-bold text-[#17151B]">Industry Skill-Gap Profiler vs Cohort Verified Skills</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={cohortHeatmap}>
                <XAxis dataKey="skill" stroke="#6A6158" fontSize={11} />
                <YAxis stroke="#6A6158" fontSize={11} />
                <Tooltip contentStyle={{ backgroundColor: '#FFFAF4', borderColor: '#DFD7C8', color: '#17151B' }} />
                <Legend />
                <Bar dataKey="cohortVerifiedPct" name="Cohort Verified %" fill="#1F7A4D" radius={[4, 4, 0, 0]} />
                <Bar dataKey="industryDemandPct" name="Live JD Demand %" fill="#F05A28" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* T13. SUPPORT SIGNALS */}
      {activePage === 'support' && (
        <div className="space-y-3">
          <div className="p-3 rounded-xl bg-[#F05A28]/10 border border-[#F05A28]/35 text-xs text-[#BF3B0B]">
            Advisory Only — Strictly hidden from recruiters. Assign early mentorship 6 months before season.
          </div>
          {supportSignals.map((s: any) => (
            <div key={s.studentId} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex justify-between items-center text-xs">
              <div>
                <div className="text-sm font-bold text-[#17151B]">
                  {s.name} ({s.branch}) — Readiness {s.readiness}%
                </div>
                <div className="text-[#BF3B0B] mt-0.5">{s.factors.join(' • ')}</div>
              </div>
              <button
                onClick={() => setSelectedStudentId(s.studentId)}
                className="px-3 py-1.5 rounded-lg bg-[#F05A28] text-white cursor-pointer"
              >
                Inspect Overview
              </button>
            </div>
          ))}
        </div>
      )}

      {/* T14. FAIRNESS */}
      {activePage === 'fairness' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            ['Gender Impact Ratio (4/5 Rule)', fairness.byGender],
            ['Category Impact Ratio', fairness.byCategory],
            ['Branch Selection Rates', fairness.byBranch],
          ].map(([title, rows]: any) => (
            <div key={title} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <h4 className="text-sm font-bold text-[#17151B]">{title}</h4>
              {rows.map((r: any) => (
                <div key={r.group} className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-xs flex justify-between">
                  <div>
                    <div className="font-semibold text-[#17151B]">{r.group}</div>
                    <div className="text-[#6A6158]">
                      {r.shortlisted}/{r.total} ({r.selectionRate}%)
                    </div>
                  </div>
                  <div className="text-right">
                    <div className={r.flagged ? 'text-rose-700 font-bold' : 'text-[#1F7A4D] font-bold'}>
                      Ratio: {r.impactRatio}
                    </div>
                    <div className="text-[10px] text-[#7E746A]">{r.suppressed ? 'Small-sample suppressed' : r.flagged ? 'Flagged <0.8' : 'Compliant'}</div>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* T15. REPORTS & EXPORTS */}
      {activePage === 'reports' && (
        <div className="p-6 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div>
              <h3 className="text-base font-bold text-[#17151B]">NAAC / NIRF Accreditation Reporting Suite</h3>
              <p className="text-xs text-[#6A6158]">One-click auditable export with verified skill coverage & placement KPIs.</p>
            </div>
            <button
              onClick={() => downloadFile('/api/reports/naac-pdf', 'NAAC_NIRF_Placement_Report.pdf')}
              className="px-4 py-2 rounded-xl bg-[#1F7A4D] hover:bg-[#17613C] text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" /> Export NAAC/NIRF PDF
            </button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="text-[#6A6158]">Placement Rate</div>
              <div className="text-xl font-bold text-[#1F7A4D]">{kpis.placementRate}%</div>
            </div>
            <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="text-[#6A6158]">Verified Skill Coverage</div>
              <div className="text-xl font-bold text-[#BF3B0B]">{kpis.verifiedSkillCoverage}%</div>
            </div>
            <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="text-[#6A6158]">Average Package</div>
              <div className="text-xl font-bold text-[#17151B]">{kpis.avgPackageLpa} LPA</div>
            </div>
            <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="text-[#6A6158]">Shortlist-to-Offer</div>
              <div className="text-xl font-bold text-[#1F7A4D]">{kpis.shortlistToOfferRatio}%</div>
            </div>
          </div>
        </div>
      )}

      {/* T16. AUDIT / FLIGHT RECORDER */}
      {activePage === 'audit' && (
        <div className="rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4] overflow-hidden">
          <div className="px-5 py-3 border-b border-[#DFD7C8] text-sm font-bold text-[#17151B]">
            Tamper-Evident Append-Only Audit / Flight Recorder
          </div>
          <div className="divide-y divide-[#DFD7C8] max-h-[65vh] overflow-y-auto">
            {auditLogs.map((log: any) => (
              <div key={log.id} className="p-3.5 text-xs flex flex-wrap justify-between gap-2">
                <div>
                  <span className="font-bold text-[#BF3B0B]">{log.action}</span> • {log.actor_name} ({log.actor_role})
                  <div className="text-[#6A6158] text-[11px]">{log.details_json}</div>
                </div>
                <div className="font-mono text-[10px] text-[#7E746A]">
                  hash: {log.entry_hash} (prev: {log.prev_hash?.slice(0, 10)}...)
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
