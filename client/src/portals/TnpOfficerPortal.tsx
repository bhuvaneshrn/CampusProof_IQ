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
      <div className="p-12 flex items-center justify-center text-slate-400 gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-indigo-400" /> Loading T&P Officer Workspace...
      </div>
    );
  }

  const { kpis, students, evidence, aiApprovals, policies, drives, appeals, mockDrives, bulkMails, recruiters, applications, auditLogs, fairness, cohortHeatmap, supportSignals } =
    data;

  const decideEvidence = async (id: number, decision: string) => {
    await apiRequest(`/api/tnp/evidence/${id}/decide`, { method: 'POST', body: JSON.stringify({ decision }) });
    showToast(`Evidence ${decision}`);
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
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-emerald-600 text-white text-sm font-medium shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> {toast}
        </div>
      )}

      {/* T1. DASHBOARD */}
      {activePage === 'dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
              <div className="text-xs text-slate-400">Active Drives</div>
              <div className="text-2xl font-extrabold text-white mt-1">{drives.length}</div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
              <div className="text-xs text-slate-400">Pending AI Approvals</div>
              <div className="text-2xl font-extrabold text-amber-300 mt-1">
                {aiApprovals.filter((a: any) => a.status === 'pending').length}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
              <div className="text-xs text-slate-400">Open Appeals</div>
              <div className="text-2xl font-extrabold text-cyan-300 mt-1">
                {appeals.filter((a: any) => a.status === 'open').length}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
              <div className="text-xs text-slate-400">Verification Backlog</div>
              <div className="text-2xl font-extrabold text-indigo-300 mt-1">
                {evidence.filter((e: any) => e.status === 'Pending').length}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-semibold text-white">Upcoming Drives & Interview Schedule</h3>
                <button onClick={() => onNavigate('drives')} className="text-xs text-indigo-400 hover:underline cursor-pointer">
                  Manage Drives →
                </button>
              </div>
              {drives.map((d: any) => (
                <div key={d.id} className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex justify-between items-center text-xs">
                  <div>
                    <div className="font-semibold text-white">
                      {d.company_name} — {d.role_title}
                    </div>
                    <div className="text-slate-400">
                      {d.drive_date} • {d.room} • {d.package_lpa} LPA
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">{d.status}</span>
                </div>
              ))}
            </div>

            <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
              <h3 className="text-sm font-semibold text-white">Branch Placement & Readiness Snapshot</h3>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.branchBreakdown || []}>
                    <XAxis dataKey="branch" stroke="#94a3b8" fontSize={11} />
                    <YAxis stroke="#94a3b8" fontSize={11} />
                    <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#fff' }} />
                    <Legend />
                    <Bar dataKey="placed" name="Placed" fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="unplaced" name="Unplaced" fill="#f59e0b" radius={[4, 4, 0, 0]} />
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
                    filterBranch === b ? 'bg-indigo-600 text-white' : 'bg-slate-900 border border-slate-800 text-slate-300'
                  }`}
                >
                  {b}
                </button>
              ))}
            </div>
            <div className="text-xs text-indigo-300">Click any student row or "Overview" to view Groq AI Skill % & full details</div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400">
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
              <tbody className="divide-y divide-slate-800">
                {students
                  .filter((s: any) => filterBranch === 'All' || s.branch === filterBranch)
                  .map((s: any) => (
                    <tr key={s.id} className="hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-white">{s.name}</div>
                        <div className="text-[11px] text-slate-400">{s.email}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-300">{s.branch}</td>
                      <td className="px-4 py-3 text-slate-200">{s.cgpa}</td>
                      <td className="px-4 py-3 text-emerald-300 font-semibold">
                        {s.verifiedSkillsCount} / {s.totalSkillsCount}
                      </td>
                      <td className="px-4 py-3 text-indigo-300 font-semibold">{s.readiness_score}%</td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded-full ${
                            s.placement_status === 'placed' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {s.placement_status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() => setSelectedStudentId(s.id)}
                          className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs flex items-center gap-1 cursor-pointer"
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
            <h3 className="text-sm font-semibold text-white">Submitted Evidence & Document Verification Queue</h3>
            {evidence.map((e: any) => (
              <div key={e.id} className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-wrap justify-between gap-4">
                <div className="space-y-1 max-w-2xl">
                  <div className="text-sm font-bold text-white">
                    {e.student_name} ({e.branch}) — {e.title}
                  </div>
                  <div className="text-xs text-indigo-300">
                    Type: {e.type} • Skills: {(e.linkedSkills || []).join(', ')} • {e.source_url}
                  </div>
                  <div className="text-xs text-amber-200/90 bg-amber-950/30 border border-amber-800/40 px-2.5 py-1.5 rounded-lg">
                    <strong>AI Suggestion (Advisory):</strong> {e.ai_suggestion}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2.5 py-1 rounded-full text-xs ${
                      e.status === 'Verified' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {e.status}
                  </span>
                  <button
                    onClick={() => decideEvidence(e.id, 'Verified')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    Verify
                  </button>
                  <button
                    onClick={() => decideEvidence(e.id, 'Rejected')}
                    className="px-3 py-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* T4. APPROVAL & OVERRIDE QUEUE */}
      {activePage === 'ai_queue' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-indigo-950/30 border border-indigo-800/50 text-xs text-indigo-200">
            <strong>Human-in-the-Loop Governance:</strong> AI only suggests. No skill verification or at-risk flag affects a student without explicit T&P Officer approval or recorded override.
          </div>
          <input
            type="text"
            placeholder="Optional approval / mandatory override reason..."
            value={overrideReason}
            onChange={(e) => setOverrideReason(e.target.value)}
            className="w-full px-4 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
          />
          {aiApprovals.map((a: any) => (
            <div key={a.id} className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-wrap justify-between gap-4">
              <div className="space-y-1 max-w-2xl">
                <div className="text-sm font-bold text-white">
                  {a.student_name} — {a.title}
                </div>
                <div className="text-xs text-indigo-300">
                  AI Recommendation: {a.ai_suggestion} (Confidence: {a.confidence}%)
                </div>
                <div className="text-xs text-slate-400">Evidence: {a.evidence_summary}</div>
                <div className="text-xs text-emerald-300">Impact: {a.impact_summary}</div>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-full bg-slate-800 text-xs text-slate-200 uppercase">{a.status}</span>
                <button
                  onClick={() => decideAi(a.id, 'approved')}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                >
                  Approve
                </button>
                <button
                  onClick={() => decideAi(a.id, 'overridden')}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold cursor-pointer"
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
            className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 grid grid-cols-1 md:grid-cols-4 gap-3"
          >
            <input
              type="text"
              required
              placeholder="Policy Name"
              value={polName}
              onChange={(e) => setPolName(e.target.value)}
              className="md:col-span-2 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
            />
            <input
              type="number"
              step="0.1"
              placeholder="Min CGPA"
              value={polCgpa}
              onChange={(e) => setPolCgpa(e.target.value)}
              className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
            />
            <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold cursor-pointer">
              Save Policy Version
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {policies.map((p: any) => (
              <div key={p.id} className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-1 text-xs">
                <div className="text-sm font-bold text-white">
                  {p.name} <span className="text-indigo-400">({p.version})</span>
                </div>
                <div className="text-slate-300">
                  Min CGPA: {p.min_cgpa} • Max Backlogs: {p.max_backlogs} • Min Verified Skills: {p.min_verified_skills}
                </div>
                <div className="text-slate-400">Branches: {(p.allowedBranches || []).join(', ')}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* T7. APPEALS */}
      {activePage === 'appeals' && (
        <div className="space-y-3">
          {appeals.map((a: any) => (
            <div key={a.id} className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-wrap justify-between gap-3">
              <div className="space-y-1">
                <div className="text-sm font-bold text-white">
                  {a.student_name} ({a.branch}) — {a.company_name || a.decision_ref}
                </div>
                <div className="text-xs text-slate-300">{a.reason}</div>
                <div className="text-[11px] text-indigo-300">Evidence: {a.supporting_evidence_url}</div>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-full bg-slate-800 text-xs uppercase text-slate-200">{a.status}</span>
                <button onClick={() => decideAppeal(a.id, 'accepted')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs cursor-pointer">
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
            className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-3"
          >
            <input type="text" required placeholder="Company Name" value={drvCompany} onChange={(e) => setDrvCompany(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
            <input type="text" required placeholder="Role Title" value={drvRole} onChange={(e) => setDrvRole(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
            <input type="date" value={drvDate} onChange={(e) => setDrvDate(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
            <input type="text" placeholder="Room" value={drvRoom} onChange={(e) => setDrvRoom(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
            <input type="text" placeholder="Package (LPA)" value={drvPkg} onChange={(e) => setDrvPkg(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
            <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold cursor-pointer">
              Create Drive (With Clash Check)
            </button>
          </form>

          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-white">Students Appearing for Interviews & Drive Pipeline</h3>
            {applications.map((app: any) => (
              <div key={app.id} className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 flex flex-wrap justify-between items-center text-xs gap-2">
                <div>
                  <strong className="text-white">{app.student_name}</strong> ({app.branch}, CGPA {app.cgpa}) →{' '}
                  <span className="text-indigo-300">{app.company_name} ({app.role_title})</span>
                </div>
                <div className="text-emerald-300 font-semibold">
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
            className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3"
          >
            <h3 className="text-sm font-semibold text-white">One-Click Company & Student Bulk Mailer (Sandbox Labelled)</h3>
            <input value={mailSubject} onChange={(e) => setMailSubject(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
            <textarea rows={3} value={mailBody} onChange={(e) => setMailBody(e.target.value)} className="w-full p-3 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white" />
            <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold cursor-pointer">
              Send Broadcast
            </button>
          </form>
          {bulkMails.map((m: any) => (
            <div key={m.id} className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 text-xs">
              <div className="font-bold text-white">{m.subject}</div>
              <div className="text-slate-400">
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
            <div key={r.id} className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex justify-between items-center text-xs">
              <div>
                <div className="text-sm font-bold text-white">{r.name}</div>
                <div className="text-slate-400">{r.email}</div>
              </div>
              <div className="flex gap-2">
                <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300">{r.status}</span>
                <button
                  onClick={async () => {
                    await apiRequest(`/api/tnp/recruiters/${r.id}/status`, {
                      method: 'POST',
                      body: JSON.stringify({ status: r.status === 'active' ? 'disabled' : 'active' }),
                    });
                    load();
                  }}
                  className="px-3 py-1 rounded-lg bg-slate-800 text-white cursor-pointer"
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
            <div key={md.id} className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-2">
              <div className="text-base font-bold text-white">{md.title}</div>
              <div className="text-xs text-indigo-300">Role: {md.target_role} • Status: {md.status}</div>
              <div className="text-xs text-slate-400">Retake Policy: {md.retake_policy}</div>
            </div>
          ))}
        </div>
      )}

      {/* T12. COHORT HEATMAP & INDUSTRY PROFILER */}
      {activePage === 'heatmap' && (
        <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
          <h3 className="text-base font-bold text-white">Industry Skill-Gap Profiler vs Cohort Verified Skills</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={cohortHeatmap}>
                <XAxis dataKey="skill" stroke="#94a3b8" fontSize={11} />
                <YAxis stroke="#94a3b8" fontSize={11} />
                <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#fff' }} />
                <Legend />
                <Bar dataKey="cohortVerifiedPct" name="Cohort Verified %" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="industryDemandPct" name="Live JD Demand %" fill="#6366f1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* T13. SUPPORT SIGNALS */}
      {activePage === 'support' && (
        <div className="space-y-3">
          <div className="p-3 rounded-xl bg-amber-950/30 border border-amber-800/50 text-xs text-amber-200">
            Advisory Only — Strictly hidden from recruiters. Assign early mentorship 6 months before season.
          </div>
          {supportSignals.map((s: any) => (
            <div key={s.studentId} className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex justify-between items-center text-xs">
              <div>
                <div className="text-sm font-bold text-white">
                  {s.name} ({s.branch}) — Readiness {s.readiness}%
                </div>
                <div className="text-amber-300 mt-0.5">{s.factors.join(' • ')}</div>
              </div>
              <button
                onClick={() => setSelectedStudentId(s.studentId)}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white cursor-pointer"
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
            <div key={title} className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
              <h4 className="text-sm font-bold text-white">{title}</h4>
              {rows.map((r: any) => (
                <div key={r.group} className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs flex justify-between">
                  <div>
                    <div className="font-semibold text-white">{r.group}</div>
                    <div className="text-slate-400">
                      {r.shortlisted}/{r.total} ({r.selectionRate}%)
                    </div>
                  </div>
                  <div className="text-right">
                    <div className={r.flagged ? 'text-rose-400 font-bold' : 'text-emerald-400 font-bold'}>
                      Ratio: {r.impactRatio}
                    </div>
                    <div className="text-[10px] text-slate-500">{r.suppressed ? 'Small-sample suppressed' : r.flagged ? 'Flagged <0.8' : 'Compliant'}</div>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* T15. REPORTS & EXPORTS */}
      {activePage === 'reports' && (
        <div className="p-6 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div>
              <h3 className="text-base font-bold text-white">NAAC / NIRF Accreditation Reporting Suite</h3>
              <p className="text-xs text-slate-400">One-click auditable export with verified skill coverage & placement KPIs.</p>
            </div>
            <button
              onClick={() => downloadFile('/api/reports/naac-pdf', 'NAAC_NIRF_Placement_Report.pdf')}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" /> Export NAAC/NIRF PDF
            </button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
              <div className="text-slate-400">Placement Rate</div>
              <div className="text-xl font-bold text-emerald-400">{kpis.placementRate}%</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
              <div className="text-slate-400">Verified Skill Coverage</div>
              <div className="text-xl font-bold text-indigo-400">{kpis.verifiedSkillCoverage}%</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
              <div className="text-slate-400">Average Package</div>
              <div className="text-xl font-bold text-white">{kpis.avgPackageLpa} LPA</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
              <div className="text-slate-400">Shortlist-to-Offer</div>
              <div className="text-xl font-bold text-cyan-400">{kpis.shortlistToOfferRatio}%</div>
            </div>
          </div>
        </div>
      )}

      {/* T16. AUDIT / FLIGHT RECORDER */}
      {activePage === 'audit' && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-800 text-sm font-bold text-white">
            Tamper-Evident Append-Only Audit / Flight Recorder
          </div>
          <div className="divide-y divide-slate-800 max-h-[65vh] overflow-y-auto">
            {auditLogs.map((log: any) => (
              <div key={log.id} className="p-3.5 text-xs flex flex-wrap justify-between gap-2">
                <div>
                  <span className="font-bold text-indigo-300">{log.action}</span> • {log.actor_name} ({log.actor_role})
                  <div className="text-slate-400 text-[11px]">{log.details_json}</div>
                </div>
                <div className="font-mono text-[10px] text-slate-500">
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
