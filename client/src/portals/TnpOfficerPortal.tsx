import { MockRegistrationRoster, readRegistrationWindow, RegistrationWindowFields, RegistrationWindowText } from '../components/MockRegistration';
import { DeleteAccountButton } from '../components/admin/DeleteAccountButton';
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
  Award,
  Sparkles,
  Trash2,
  RefreshCw,
  GitBranch,
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend, CartesianGrid } from 'recharts';
import { apiRequest, downloadFile } from '../lib/api';
import { ProtectedFileLink } from '../components/ProtectedFileLink';
import { GitHubInspector } from '../components/GitHubInspector';
import { StudentOverviewModal } from '../components/StudentOverviewModal';
import {
  DriveHierarchyPanel,
  LeaderboardsPanel,
  MentorsAndInterventionsPanel,
  PlacementAnalyticsPanel,
} from '../components/PlacementOpsPanels';
import { MockDriveBuilder, MockDriveReportModal, downloadMockDrivePdf } from '../components/MockDriveBuilder';
import { AtRiskPanel } from '../components/AtRiskPanel';
import { MockResultsPanel } from '../components/MockResultsPanel';
import { HeatmapPage } from '../components/HeatmapPage';
import { MailProposalsPanel } from '../components/MailProposalsPanel';
import { InvitationsPanel } from '../components/InvitationsPanel';
import { QuestionReviewPanel } from '../components/QuestionReviewPanel';
import { AgentLogPanel } from '../components/AgentLogPanel';
import { FairnessPanel } from '../components/FairnessPanel';
import { KpiReportPanel } from '../components/KpiReportPanel';
import { AccreditationPanel } from '../components/AccreditationPanel';
import { TrainingImpactPanel } from '../components/TrainingImpactPanel';
import { PolicyVersionsPanel } from '../components/PolicyVersionsPanel';
import { RequirementApprovalsPanel } from '../components/RequirementApprovalsPanel';
import { AuditTrailPanel } from '../components/AuditTrailPanel';
import { PrivacyAdminPanel } from '../components/PrivacyPanels';
import { CredentialsAdminPanel } from '../components/CredentialsPanel';
import { AtsResumeScorer, AtsScoreCard, AtsScoreResult } from '../components/AtsResumeScorer';

export const TNP_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'CORE' },
  { id: 'directory', label: 'Student Directory', icon: Users, group: 'STUDENTS' },
  { id: 'verification', label: 'Verification Queue', icon: CheckSquare, group: 'STUDENTS' },
  { id: 'support', label: 'Support & Interventions', icon: HeartHandshake, group: 'STUDENTS' },
  { id: 'mentors', label: 'Mentor Allocation', icon: Users, group: 'STUDENTS' },
  { id: 'ai_queue', label: 'Approval & Override', icon: Bot, group: 'DECISIONS' },
  { id: 'rules', label: 'Eligibility Rules', icon: ShieldAlert, group: 'DECISIONS' },
  { id: 'appeals', label: 'Appeals', icon: Scale, group: 'DECISIONS' },
  { id: 'requirements', label: 'Role Requirements', icon: Briefcase, group: 'HIRING' },
  { id: 'drives', label: 'Drives & Hierarchy', icon: CalendarDays, group: 'HIRING' },
  { id: 'privacy_admin', label: 'Privacy Requests & Breaches', icon: ShieldAlert, group: 'INSIGHTS' },
  { id: 'agent_log', label: 'Automation Log & Reviews', icon: ShieldAlert, group: 'INSIGHTS' },
  { id: 'question_bank', label: 'Mock Question Banks', icon: Mail, group: 'HIRING' },
  { id: 'email_drives', label: 'Company Emails → Drives', icon: Mail, group: 'HIRING' },
  { id: 'mail', label: 'Company Invitations', icon: Mail, group: 'HIRING' },
  { id: 'recruiters', label: 'Recruiter Access', icon: Building, group: 'HIRING' },
  { id: 'mock_setup', label: 'Mock Drive Setup', icon: ClipboardList, group: 'ASSESSMENT' },
  { id: 'mock_interviews', label: 'AI Mock Interview', icon: Sparkles, group: 'ASSESSMENT' },
  { id: 'results', label: 'Results', icon: FileSpreadsheet, group: 'ASSESSMENT' },
  { id: 'credentials', label: 'Credentials & Taxonomy', icon: ShieldAlert, group: 'INSIGHTS' },
  { id: 'at_risk', label: 'At-Risk Outlook (6 mo)', icon: ShieldAlert, group: 'INSIGHTS' },
  { id: 'analytics', label: 'Analytics & Reports', icon: BarChart2, group: 'INSIGHTS' },
  { id: 'leaderboards', label: 'Annual Leaderboards', icon: Award, group: 'INSIGHTS' },
  { id: 'heatmap', label: 'Cohort Heatmap & Profiler', icon: Flame, group: 'INSIGHTS' },
  { id: 'fairness', label: 'Fairness Diagnostic', icon: BarChart2, group: 'INSIGHTS' },
  { id: 'reports', label: 'NAAC / NIRF Exports', icon: FileSpreadsheet, group: 'INSIGHTS' },
  { id: 'git_verify', label: 'Git Verification', icon: GitBranch, group: 'GOVERNANCE' },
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
  const [filterDiv, setFilterDiv] = useState('All');
  const [filterYear, setFilterYear] = useState('All');
  const [studentSearch, setStudentSearch] = useState('');
  const [mockReport, setMockReport] = useState<any>(null);
  const [compMockCompany, setCompMockCompany] = useState('');
  const [compMockRole, setCompMockRole] = useState('');
  const [compMockDate, setCompMockDate] = useState('2026-12-20');
  const [compMockCgpa, setCompMockCgpa] = useState('');
  const [compMock12th, setCompMock12th] = useState('');
  const [compMockPdf, setCompMockPdf] = useState<File | null>(null);
  const [aptCount, setAptCount] = useState('5');
  const [macCount, setMacCount] = useState('1');
  const [codCount, setCodCount] = useState('2');
  const [itvCount, setItvCount] = useState('3');
  const [manualTopics, setManualTopics] = useState('');
  const [designerOpen, setDesignerOpen] = useState(false);
  const [customAptList, setCustomAptList] = useState<any[]>([]);
  const [customCodList, setCustomCodList] = useState<any[]>([]);
  const [customItvList, setCustomItvList] = useState<string[]>([]);
  const [draftAptQ, setDraftAptQ] = useState('');
  const [draftAptOpts, setDraftAptOpts] = useState('Option A, Option B, Option C, Option D');
  const [draftAptAns, setDraftAptAns] = useState('0');
  const [draftCodTitle, setDraftCodTitle] = useState('');
  const [draftCodPrompt, setDraftCodPrompt] = useState('');
  const [draftItvQ, setDraftItvQ] = useState('');
  const [creatingCompMock, setCreatingCompMock] = useState(false);
  const [addStudentOpen, setAddStudentOpen] = useState(false);
  const [newStu, setNewStu] = useState({ name: '', email: '', password: '', branch: 'CSE', division: 'A', batchYear: '2026', rollNo: '', cgpa: '8.0', twelfthPct: '78' });
  const [addingStu, setAddingStu] = useState(false);
  const [recCompany, setRecCompany] = useState('');
  const [recName, setRecName] = useState('');
  const [recEmail, setRecEmail] = useState('');
  const [recPass, setRecPass] = useState('');
  const [generatedCreds, setGeneratedCreds] = useState<any>(null);
  const [generatingRec, setGeneratingRec] = useState(false);
  const studentsRef = React.useRef<any[]>([]);
  studentsRef.current = data?.students || [];
  const [overrideReason, setOverrideReason] = useState('');
  const [evFilter, setEvFilter] = useState('All');
  const [evNotes, setEvNotes] = useState<Record<number, string>>({});
  const [evAtsResults, setEvAtsResults] = useState<Record<number, AtsScoreResult>>({});
  const [scoringEvId, setScoringEvId] = useState<number | null>(null);

  // Policy form
  const [polName, setPolName] = useState('');
  const [polCgpa, setPolCgpa] = useState('7.5');
  const [polBacklogs, setPolBacklogs] = useState('0');

  // Drive form
  const [drvCompany, setDrvCompany] = useState('');
  const [drvRole, setDrvRole] = useState('');
  const [drvDate, setDrvDate] = useState('2026-12-22');
  const [drvRoom, setDrvRoom] = useState('Auditorium A');
  const [drvPkg, setDrvPkg] = useState('');
  const [drvSkills, setDrvSkills] = useState('');
  const [drvPolicy, setDrvPolicy] = useState('');

  const [jdSources, setJdSources] = useState<any[]>([]);
  const [jdDemand, setJdDemand] = useState<any[]>([]);
  const [jdCompany, setJdCompany] = useState('');
  const [jdRole, setJdRole] = useState('');
  const [jdUrl, setJdUrl] = useState('');
  const [jdText, setJdText] = useState('');
  const [jdScanning, setJdScanning] = useState(false);
  const [imapProposals, setImapProposals] = useState<any[]>([]);
  const [imapStatus, setImapStatus] = useState('');
  const [imapPolling, setImapPolling] = useState(false);

  // Bulk mail & targeted notifications form
  const [mailSubject, setMailSubject] = useState('Campus Hiring Drive Invitation — Class of 2026');
  const [mailBody, setMailBody] = useState('Dear Partner, review verified skill graphs and schedule your campus drive.');
  const [mailAudience, setMailAudience] = useState<string>('registered_students');
  const [mailYear, setMailYear] = useState<string>('ALL');
  const [mailDept, setMailDept] = useState<string>('ALL');
  const [mailEvent, setMailEvent] = useState<string>('ALL');
  const [mailTargetUserId, setMailTargetUserId] = useState<string>('');
  const [mailPersonSearch, setMailPersonSearch] = useState<string>('');
  const [mailRecipientsData, setMailRecipientsData] = useState<{ users: any[]; departments: any[]; events: any[]; studentsMeta: any[] }>({
    users: [],
    departments: [],
    events: [],
    studentsMeta: [],
  });

  // AI Resume-Based Mock Interview scheduling
  const [miTitle, setMiTitle] = useState('');
  const [miRole, setMiRole] = useState('Backend Developer');
  const [miDate, setMiDate] = useState('2026-12-20');
  const [miTime, setMiTime] = useState('11:00');
  const [miQuestionCount, setMiQuestionCount] = useState(5);
  const [miScope, setMiScope] = useState<'all' | 'selected'>('all');
  const [miSelectedIds, setMiSelectedIds] = useState<number[]>([]);
  const [miInstructions, setMiInstructions] = useState(
    'Upload your latest resume to generate personalized interview questions and receive AI scoring.'
  );
  const [miSubmitting, setMiSubmitting] = useState(false);
  const [liveMonitor, setLiveMonitor] = useState(true);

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
    if (activePage !== 'mail') return;
    apiRequest<any>('/api/tnp/notifications/recipients')
      .then((res) => setMailRecipientsData({ users: res.users || [], departments: res.departments || [], events: res.events || [], studentsMeta: res.studentsMeta || [] }))
      .catch(() => {});
  }, [activePage]);

  useEffect(() => {
    const onVoice = (e: Event) => {
      const detail = (e as CustomEvent<any>).detail || {};
      if (detail.type === 'refresh') {
        void load();
      } else if (detail.type === 'open_add_student') {
        setAddStudentOpen(true);
      } else if (detail.type === 'clear_filters') {
        setFilterBranch('All');
        setFilterDiv('All');
        setFilterYear('All');
        setStudentSearch('');
      } else if (detail.type === 'open_student_overview') {
        const q = String(detail.query || '').trim().toLowerCase();
        const match = studentsRef.current.find(
          (s: any) =>
            String(s.name || '').toLowerCase().includes(q) ||
            String(s.roll_no || '').toLowerCase().includes(q) ||
            String(s.email || '').toLowerCase().includes(q)
        );
        if (match) {
          setSelectedStudentId(match.id);
        } else {
          showToast(`No student matched "${detail.query}"`);
        }
      } else if (detail.type === 'filter_students') {
        if (detail.department) setFilterBranch(detail.department);
        if (detail.division) setFilterDiv(detail.division);
        if (detail.year) setFilterYear(detail.year);
        if (detail.search !== undefined) setStudentSearch(detail.search);
      }
    };
    window.addEventListener('cp-voice-action', onVoice);
    return () => window.removeEventListener('cp-voice-action', onVoice);
  }, []);

  useEffect(() => {
    if (activePage !== 'mail') return;
    apiRequest<any>('/api/tnp/notifications/recipients')
      .then((res) => setMailRecipientsData({ users: res.users || [], departments: res.departments || [], events: res.events || [], studentsMeta: res.studentsMeta || [] }))
      .catch(() => {});
  }, [activePage]);

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (activePage !== 'mail') return;
    apiRequest<any>('/api/tnp/notifications/recipients')
      .then((res) => setMailRecipientsData({ users: res.users || [], departments: res.departments || [], events: res.events || [], studentsMeta: res.studentsMeta || [] }))
      .catch(() => {});
  }, [activePage]);

  useEffect(() => {
    if (activePage !== 'mock_interview' || !liveMonitor) return;
    const timer = window.setInterval(() => {
      void load();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [activePage, liveMonitor]);

  if (loading || !data) {
    return (
      <div className="p-12 flex items-center justify-center text-[#6A6158] gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-brand-ink" /> Loading T&P Officer Workspace...
      </div>
    );
  }

  const { kpis, students, evidence, resumeNameFlags = [], aiApprovals, policies, drives, appeals, mockDrives, mockInterviewTests = [], bulkMails = [], recruiters, applications, auditLogs, fairness, cohortHeatmap, supportSignals } =
    data;

  const decideEvidence = async (id: number, decision: string) => {
    try {
      await apiRequest(`/api/tnp/evidence/${id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, note: evNotes[id] || '' }),
      });
      showToast(`Document / Evidence ${decision}`);
    } catch (err: any) {
      showToast(err.message || 'Could not record the decision.');
    }
    load();
  };

  const scoreEvidenceResume = async (id: number) => {
    setScoringEvId(id);
    try {
      const res = await apiRequest<AtsScoreResult>(`/api/tnp/evidence/${id}/ats-score`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setEvAtsResults((prev) => ({ ...prev, [id]: res }));
      showToast(`ATS Score: ${res.atsScore}/100 (${res.verdict})`);
      load();
    } catch (err: any) {
      showToast(err.message || 'Could not score this resume.');
    } finally {
      setScoringEvId(null);
    }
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
    const officerReason = (window.prompt(status === 'accepted' ? 'Why is the appeal accepted? The student is registered if the drive is still open. (at least 10 characters)' : 'Why is the appeal rejected? (at least 10 characters)') || '').trim();
    if (officerReason.length < 10) { if (officerReason) showToast('Give a fuller reason (at least 10 characters).'); return; }
    try {
      const r = await apiRequest<any>(`/api/tnp/appeals/${id}/decide`, { method: 'POST', body: JSON.stringify({ status, officerReason }) });
      showToast(`Appeal ${status}.${r?.registration ? ' ' + r.registration.note : ''}`);
      load();
    } catch (e: any) { showToast(e.message); }
  };

  return (
    <div className="space-y-6">
      <StudentOverviewModal studentId={selectedStudentId} onClose={() => setSelectedStudentId(null)} />
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-brand-accent text-brand-accent-on text-sm font-medium shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> {toast}
        </div>
      )}

      {/* T1. DASHBOARD */}
      {activePage === 'dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Active Drives</div>
              <div className="dashboard-metric text-[#17151B] mt-1">{drives.length}</div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Pending AI Approvals</div>
              <div className="dashboard-metric text-brand-ink mt-1">
                {aiApprovals.filter((a: any) => a.status === 'pending').length}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Open Appeals</div>
              <div className="dashboard-metric text-brand-accent-ink mt-1">
                {appeals.filter((a: any) => a.status === 'open').length}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Verification Backlog</div>
              <div className="dashboard-metric text-brand-ink mt-1">
                {evidence.filter((e: any) => e.status === 'Pending').length}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-semibold text-[#17151B]">Upcoming Drives & Interview Schedule</h3>
                <button onClick={() => onNavigate('drives')} className="text-xs text-brand-ink hover:underline cursor-pointer">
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
                      {d.drive_date} • {d.room} • {d.package_lpa != null ? `${d.package_lpa} LPA` : 'package not set'}
                    </div>
                  </div>
                  <span
                    className={`semantic-status-label px-2 py-0.5 rounded-full ${
                      d.status === 'approved'
                        ? 'semantic-status-surface--success'
                        : d.status === 'rejected'
                        ? 'semantic-status-surface--error'
                        : 'semantic-status-surface--neutral'
                    }`}
                  >
                    {d.status}
                  </span>
                </div>
              ))}
            </div>

            <div className="glass-card p-5 rounded-2xl space-y-3">
              <h3 className="text-sm font-semibold text-[#17151B]">Branch Placement &amp; Readiness Snapshot</h3>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.branchBreakdown || []}>
                    <defs>
                      <linearGradient id="tnpPlaced" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--brand-accent)" stopOpacity={0.95} />
                        <stop offset="100%" stopColor="var(--brand-accent)" stopOpacity={0.65} />
                      </linearGradient>
                      <linearGradient id="tnpUnplaced" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--brand)" stopOpacity={0.95} />
                        <stop offset="100%" stopColor="var(--brand)" stopOpacity={0.65} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#DFD7C8" />
                    <XAxis dataKey="branch" stroke="#6A6158" fontSize={11} />
                    <YAxis stroke="#6A6158" fontSize={11} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="placed" name="Placed" fill="url(#tnpPlaced)" radius={[8, 8, 0, 0]} />
                    <Bar dataKey="unplaced" name="Unplaced" fill="url(#tnpUnplaced)" radius={[8, 8, 0, 0]} />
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
          <div className="glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                placeholder="Search name, email, roll no..."
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                className="px-3 py-1.5 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs w-52"
              />
              <select
                value={filterBranch}
                onChange={(e) => setFilterBranch(e.target.value)}
                className="px-3 py-1.5 rounded-xl glass-option text-xs"
              >
                <option value="All">All Departments</option>
                <option value="CSE">CSE</option>
                <option value="IT">IT</option>
                <option value="AIDS">AIDS</option>
                <option value="EXTC">EXTC</option>
              </select>
              <select
                value={filterDiv}
                onChange={(e) => setFilterDiv(e.target.value)}
                className="px-3 py-1.5 rounded-xl glass-option text-xs"
              >
                <option value="All">All Divisions</option>
                <option value="A">Div A</option>
                <option value="B">Div B</option>
                <option value="C">Div C</option>
              </select>
              <select
                value={filterYear}
                onChange={(e) => setFilterYear(e.target.value)}
                className="px-3 py-1.5 rounded-xl glass-option text-xs"
              >
                <option value="All">All Years</option>
                <option value="2025">2025</option>
                <option value="2026">2026</option>
                <option value="2027">2027</option>
                <option value="2028">2028</option>
              </select>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs text-brand-ink">Click any student row to view AI Skill % &amp; details</span>
              <button
                onClick={() => setAddStudentOpen((v) => !v)}
                className="px-3 py-1.5 rounded-xl bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-xs font-semibold cursor-pointer"
              >
                {addStudentOpen ? 'Close Form' : '+ Add Student'}
              </button>
            </div>
          </div>

          {addStudentOpen && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setAddingStu(true);
                try {
                  await apiRequest('/api/admin/users', {
                    method: 'POST',
                    body: JSON.stringify({
                      name: newStu.name,
                      email: newStu.email,
                      password: newStu.password,
                      role: 'student',
                      department: newStu.branch,
                      branch: newStu.branch,
                      division: newStu.division,
                      batchYear: newStu.batchYear,
                      rollNo: newStu.rollNo,
                      cgpa: Number(newStu.cgpa || 8.0),
                      twelfthPct: Number(newStu.twelfthPct || 78),
                    }),
                  });
                  showToast(`Added student ${newStu.name}!`);
                  setNewStu({ name: '', email: '', password: '', branch: 'CSE', division: 'A', batchYear: '2026', rollNo: '', cgpa: '8.0', twelfthPct: '78' });
                  setAddStudentOpen(false);
                  load();
                } catch (err: any) {
                  showToast(err.message || 'Failed to add student');
                } finally {
                  setAddingStu(false);
                }
              }}
              className="glass-card rounded-2xl p-4 grid grid-cols-1 md:grid-cols-3 gap-3"
            >
              <input required placeholder="Full Name *" value={newStu.name} onChange={(e) => setNewStu({ ...newStu, name: e.target.value })} className="px-3 py-2 rounded-xl text-xs border border-[#DFD7C8]" />
              <input required type="email" placeholder="Email *" value={newStu.email} onChange={(e) => setNewStu({ ...newStu, email: e.target.value })} className="px-3 py-2 rounded-xl text-xs border border-[#DFD7C8]" />
              <input required type="password" placeholder="Initial Password *" value={newStu.password} onChange={(e) => setNewStu({ ...newStu, password: e.target.value })} className="px-3 py-2 rounded-xl text-xs border border-[#DFD7C8]" />
              <select value={newStu.branch} onChange={(e) => setNewStu({ ...newStu, branch: e.target.value })} className="px-3 py-2 rounded-xl text-xs border border-[#DFD7C8]">
                <option value="CSE">CSE</option>
                <option value="IT">IT</option>
                <option value="AIDS">AIDS</option>
                <option value="EXTC">EXTC</option>
              </select>
              <select value={newStu.division} onChange={(e) => setNewStu({ ...newStu, division: e.target.value })} className="px-3 py-2 rounded-xl text-xs border border-[#DFD7C8]">
                <option value="A">Div A</option>
                <option value="B">Div B</option>
                <option value="C">Div C</option>
              </select>
              <input placeholder="Batch Year (e.g. 2026)" value={newStu.batchYear} onChange={(e) => setNewStu({ ...newStu, batchYear: e.target.value })} className="px-3 py-2 rounded-xl text-xs border border-[#DFD7C8]" />
              <input placeholder="Roll No" value={newStu.rollNo} onChange={(e) => setNewStu({ ...newStu, rollNo: e.target.value })} className="px-3 py-2 rounded-xl text-xs border border-[#DFD7C8]" />
              <input type="number" step="0.01" placeholder="CGPA" value={newStu.cgpa} onChange={(e) => setNewStu({ ...newStu, cgpa: e.target.value })} className="px-3 py-2 rounded-xl text-xs border border-[#DFD7C8]" />
              <div className="flex gap-2">
                <input type="number" step="0.1" placeholder="12th %" value={newStu.twelfthPct} onChange={(e) => setNewStu({ ...newStu, twelfthPct: e.target.value })} className="flex-1 px-3 py-2 rounded-xl text-xs border border-[#DFD7C8]" />
                <button type="submit" disabled={addingStu} className="px-4 py-2 rounded-xl bg-brand text-brand-on text-xs font-semibold cursor-pointer">
                  {addingStu ? 'Adding...' : 'Create'}
                </button>
              </div>
            </form>
          )}

          <div className="overflow-x-auto rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F3EFE7] text-[#6A6158]">
                <tr>
                  <th className="px-4 py-3">Student</th>
                  <th className="px-4 py-3">Dept / Div / Year</th>
                  <th className="px-4 py-3">CGPA</th>
                  <th className="px-4 py-3">Officer-Verified</th>
                  <th className="px-4 py-3">Readiness</th>
                  <th className="px-4 py-3">Placement Status</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DFD7C8]">
                {students
                  .filter((s: any) => {
                    if (s.user_status === 'deleted') return false;
                    const q = studentSearch.trim().toLowerCase();
                    const matchQ = !q || String(s.name || '').toLowerCase().includes(q) || String(s.email || '').toLowerCase().includes(q) || String(s.roll_no || '').toLowerCase().includes(q);
                    const matchB = filterBranch === 'All' || s.branch === filterBranch;
                    const matchD = filterDiv === 'All' || (s.division || 'A') === filterDiv;
                    const matchY = filterYear === 'All' || String(s.batch_year || '') === filterYear;
                    return matchQ && matchB && matchD && matchY;
                  })
                  .map((s: any) => (
                    <tr key={s.id} className="hover:bg-[#EAE3D5]/70">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#17151B]">{s.name}</div>
                        <div className="text-[11px] text-[#6A6158]">{s.email} • {s.roll_no}</div>
                      </td>
                      <td className="px-4 py-3 text-[#4A433C]">{s.branch} • Div {s.division || 'A'} • {s.batch_year}</td>
                      <td className="px-4 py-3 text-[#2D2824]">{s.cgpa}</td>
                      <td className="px-4 py-3 text-brand-accent-ink font-semibold">
                        {s.verifiedSkillsCount} / {s.totalSkillsCount}
                      </td>
                      <td className="px-4 py-3 text-brand-ink font-semibold">{s.readiness_score}%</td>
                      <td className="px-4 py-3">
                        <span
                          className={`semantic-status-label px-2 py-0.5 rounded-full ${
                            s.placement_status === 'placed'
                              ? 'semantic-status-surface--success'
                              : 'semantic-status-surface--neutral'
                          }`}
                        >
                          {s.placement_status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() => setSelectedStudentId(s.id)}
                          className="px-3 py-1 rounded-lg bg-brand hover:bg-brand-strong text-brand-on text-xs flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" /> Student Overview
                        </button>
                        <DeleteAccountButton userId={s.user_id} name={s.name} onDeleted={() => {
                          showToast('Account deleted.');
                          load();
                        }} />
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

          <AtsResumeScorer
            title="ATS Resume Screener (Score Any Resume)"
            subtitle="Upload any student or external resume (PDF/TXT/MD) or paste resume text to run an instant ATS evaluation."
            showToast={showToast}
          />

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-[#17151B]">Submitted Certificates, Resumes, Documents & Evidence Queue</h3>
              <div className="flex flex-wrap gap-1.5">
                {['All', 'certificate', 'resume', 'marksheet', 'other_document', 'github_repo'].map((t) => (
                  <button
                    key={t}
                    onClick={() => setEvFilter(t)}
                    className={`px-2.5 py-1 rounded-lg text-xs cursor-pointer capitalize ${
                      evFilter === t ? 'bg-brand text-brand-on' : 'bg-[#EAE3D5] text-[#4A433C] hover:bg-[#DFD7C8]'
                    }`}
                  >
                    {t.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>
            {resumeNameFlags.length > 0 && (
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/40 space-y-2">
                <div className="text-sm font-bold text-amber-900">
                  Resumes to review ({resumeNameFlags.length}): name on resume differs from the registered name
                </div>
                <p className="text-[11px] text-amber-900/80">Advisory only. Initials, name order and spelling differences are common. Check the resume before drawing any conclusion.</p>
                <div className="space-y-1.5">
                  {resumeNameFlags.map((f: any) => (
                    <div key={f.studentId} className="text-xs text-[#17151B] flex flex-wrap items-center gap-x-3 gap-y-1">
                      <strong>{f.name}</strong>
                      <span className="text-[#6A6158]">{f.branch}{f.rollNo ? ` • ${f.rollNo}` : ''}</span>
                      <span>Resume says: <strong>{f.extractedName || 'no name found'}</strong></span>
                      <span className="capitalize px-2 py-0.5 rounded bg-amber-500/20 font-semibold">{String(f.status).replace('_', ' ')}</span>
                      {f.resolution ? (
                        <span className="text-emerald-800">Student confirmed{f.resolutionNote ? `: "${f.resolutionNote}"` : ''}</span>
                      ) : (
                        <span className="text-rose-800">Not yet reviewed by student</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {evidence
              .filter((e: any) => evFilter === 'All' || e.type === evFilter)
              .map((e: any) => (
                <div key={e.id} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap justify-between gap-4">
                  <div className="space-y-1.5 max-w-2xl">
                    <div className="text-sm font-bold text-[#17151B]">
                      {e.student_name} ({e.branch}) — {e.title}
                    </div>
                    <div className="text-xs text-brand-ink">
                      Type: <span className="capitalize">{(e.type || '').replace('_', ' ')}</span>
                      {(e.linkedSkills || []).length > 0 ? ` • Skills: ${(e.linkedSkills || []).join(', ')}` : ''}
                      {e.source_url ? ` • ${e.source_url}` : ''}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {e.source_url && (
                        <a
                          href={e.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-xs font-semibold shadow-sm"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          {String(e.source_url).includes('drive.google') || String(e.source_url).includes('docs.google')
                            ? 'Open Google Drive Document'
                            : 'Open External Document'}
                        </a>
                      )}
                      {e.file_url && (
                        <ProtectedFileLink fileUrl={e.file_url} fileAvailable={e.fileAvailable} />
                      )}
                      {e.type === 'resume' && (
                        <button
                          type="button"
                          onClick={() => scoreEvidenceResume(e.id)}
                          disabled={scoringEvId === e.id}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold cursor-pointer disabled:opacity-60"
                        >
                          {scoringEvId === e.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                          {scoringEvId === e.id ? 'Scoring...' : 'Run ATS Score'}
                        </button>
                      )}
                    </div>
                    {e.resumeNameCheck && e.resumeNameCheck.status !== 'match' && (
                      <div className="text-xs text-amber-900 bg-amber-500/10 border border-amber-500/40 px-2.5 py-1.5 rounded-lg">
                        <strong>Name check ({String(e.resumeNameCheck.status).replace('_', ' ')}):</strong> {e.resumeNameCheck.message}
                        {e.resumeNameCheck.extractedName ? ` Resume: "${e.resumeNameCheck.extractedName}" • Registered: "${e.resumeNameCheck.registeredName}".` : ''}
                        {e.resumeNameCheck.resolution ? ' Student has confirmed it is their resume.' : ''}
                      </div>
                    )}
                    <div className="text-xs text-brand-ink bg-brand/10 border border-brand/30 px-2.5 py-1.5 rounded-lg">
                      <strong>AI Suggestion (Advisory):</strong> {e.ai_suggestion}
                    </div>
                    {evAtsResults[e.id] && (
                      <div className="pt-1">
                        <AtsScoreCard result={evAtsResults[e.id]} />
                      </div>
                    )}
                    {e.verifier_note && (
                      <div className="text-xs text-[#4A433C]">Last Officer Note: {e.verifier_note}</div>
                    )}
                  </div>
                  <div className="flex flex-col items-end justify-center gap-2 min-w-[220px]">
                    <div className="flex items-center gap-2">
                      <span
                        className={`semantic-status-label px-2.5 py-1 rounded-full text-xs ${
                          e.status === 'Verified'
                            ? 'semantic-status-surface--success'
                            : e.status === 'Rejected'
                            ? 'semantic-status-surface--error'
                            : 'semantic-status-surface--neutral'
                        }`}
                      >
                        {e.status}
                      </span>
                      <button
                        onClick={() => decideEvidence(e.id, 'Verified')}
                        className="px-3 py-1.5 rounded-lg bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-xs font-semibold cursor-pointer"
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
          <div className="p-4 rounded-2xl bg-brand/8 border border-brand/35 text-xs text-brand-ink">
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
                <div className="text-xs text-brand-ink">
                  AI Recommendation: {a.ai_suggestion} (Confidence: {a.confidence}%)
                </div>
                <div className="text-xs text-[#6A6158]">Evidence: {a.evidence_summary}</div>
                <div className="text-xs text-brand-accent-ink">Impact: {a.impact_summary}</div>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-full bg-[#EAE3D5] text-xs text-[#2D2824] uppercase">{a.status}</span>
                <button
                  onClick={() => decideAi(a.id, 'approved')}
                  className="px-3 py-1.5 rounded-lg bg-brand-accent text-brand-accent-on text-xs font-semibold cursor-pointer"
                >
                  Approve
                </button>
                <button
                  onClick={() => decideAi(a.id, 'overridden')}
                  className="px-3 py-1.5 rounded-lg bg-brand text-brand-on text-xs font-semibold cursor-pointer"
                >
                  Override
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* T6. ELIGIBILITY RULES */}
      {activePage === 'rules' && <PolicyVersionsPanel onMessage={showToast} onChanged={load} />}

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
                <div className="text-[11px] text-brand-ink">Evidence: {a.supporting_evidence_url}</div>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-full bg-[#EAE3D5] text-xs uppercase text-[#2D2824]">{a.status}</span>
                <button onClick={() => decideAppeal(a.id, 'accepted')} className="px-3 py-1.5 rounded-lg bg-brand-accent text-brand-accent-on text-xs cursor-pointer">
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
      {activePage === 'requirements' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs text-[#4A433C]">
            Role requirements come from each drive&apos;s job description: must-have and preferred skills, eligibility policy and JD version.
            Eligibility and skill-gap analysis for students use these requirements. Create or reschedule drives under <b>Drives &amp; Hierarchy</b>.
          </div>
          {drives.length === 0 && <div className="text-xs text-[#6A6158]">No drives with role requirements yet.</div>}
          {drives.map((d: any) => {
            const parse = (v: any): string[] => { try { const x = typeof v === 'string' ? JSON.parse(v || '[]') : v; return Array.isArray(x) ? x : []; } catch { return []; } };
            const must = parse(d.must_have_skills_json);
            const pref = parse(d.preferred_skills_json);
            const policy = (policies || []).find((p: any) => p.id === d.eligibility_policy_id);
            return (
              <div key={d.id} className="p-4 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-1.5">
                <div className="font-semibold text-[#17151B]">{d.company_name} — {d.role_title} <span className="text-[#6A6158] font-normal">(JD {d.jd_version || 'v1.0'})</span></div>
                <div><b>Must have:</b> {must.length ? must.join(', ') : '—'}</div>
                <div><b>Preferred:</b> {pref.length ? pref.join(', ') : '—'}</div>
                <div className="text-[#6A6158]">
                  Eligibility policy: {policy ? `${policy.name || 'Policy #' + policy.id} (v${policy.version ?? '1'})` : 'None attached'} • {d.drive_date} • {d.package_lpa != null ? `${d.package_lpa} LPA` : 'package not set'}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {activePage === 'drives' && (
        <div className="space-y-5">
          <RequirementApprovalsPanel onMessage={showToast} onChanged={load} />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Automated JD Scanner & Live Demand */}
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#17151B]">Automated JD Scanner &amp; Live Skill Demand</h3>
                <button
                  type="button"
                  disabled={jdScanning}
                  onClick={async () => {
                    setJdScanning(true);
                    try {
                      const res = await apiRequest<any>('/api/tnp/jd-sources/scan', { method: 'POST' });
                      setJdDemand(res.topDemandSkills || []);
                      const listRes = await apiRequest<any>('/api/tnp/jd-sources');
                      setJdSources(listRes.sources || []);
                      showToast(`Scanned ${res.scannedCount ?? 0} registered JD source(s).`);
                    } catch (err: any) {
                      showToast(err.message || 'JD scan failed.');
                    } finally {
                      setJdScanning(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-brand text-brand-on font-semibold cursor-pointer disabled:opacity-60"
                >
                  {jdScanning ? 'Scanning...' : 'Run JD Auto-Scan'}
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/api/tnp/jd-sources', {
                      method: 'POST',
                      body: JSON.stringify({ companyName: jdCompany, roleTitle: jdRole, sourceUrl: jdUrl, jdText }),
                    });
                    setJdCompany('');
                    setJdRole('');
                    setJdUrl('');
                    setJdText('');
                    const listRes = await apiRequest<any>('/api/tnp/jd-sources');
                    setJdSources(listRes.sources || []);
                    setJdDemand(listRes.topDemandSkills || []);
                    showToast('JD source registered & scanned!');
                  } catch (err: any) {
                    showToast(err.message);
                  }
                }}
                className="space-y-2"
              >
                <div className="grid grid-cols-2 gap-2">
                  <input required placeholder="Company" value={jdCompany} onChange={(e) => setJdCompany(e.target.value)} className="px-2.5 py-1.5 rounded-lg border text-xs" />
                  <input required placeholder="Role" value={jdRole} onChange={(e) => setJdRole(e.target.value)} className="px-2.5 py-1.5 rounded-lg border text-xs" />
                </div>
                <input placeholder="JD URL (for scheduled auto-fetch)" value={jdUrl} onChange={(e) => setJdUrl(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border text-xs" />
                <textarea rows={2} placeholder="Or paste JD text..." value={jdText} onChange={(e) => setJdText(e.target.value)} className="w-full p-2 rounded-lg border text-xs" />
                <button type="submit" className="px-3 py-1.5 rounded-lg bg-brand-accent text-brand-accent-on font-semibold cursor-pointer">
                  Register &amp; Scan JD
                </button>
              </form>
              {jdDemand.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1">
                  {jdDemand.slice(0, 8).map((d: any) => (
                    <span key={d.skill} className="px-2 py-0.5 rounded-full bg-brand-accent/12 text-brand-accent-ink text-[11px] font-semibold">
                      {d.skill} ({d.demandCount})
                    </span>
                  ))}
                </div>
              )}
              {jdSources.length > 0 && (
                <div className="text-[11px] text-[#6A6158]">
                  Registered JD sources: {jdSources.length} (scheduled auto-scan every 6h)
                </div>
              )}
            </div>

            {/* Direct Company Email (IMAP) Poller */}
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#17151B]">Direct Company Email Reader (IMAP Poller)</h3>
                <button
                  type="button"
                  disabled={imapPolling}
                  onClick={async () => {
                    setImapPolling(true);
                    try {
                      const res = await apiRequest<any>('/api/tnp/drives/inbound-email/poll', { method: 'POST' });
                      setImapProposals(res.proposals || []);
                      setImapStatus(res.message || '');
                      showToast(res.message || 'Inbox polled.');
                    } catch (err: any) {
                      showToast(err.message);
                    } finally {
                      setImapPolling(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-brand text-brand-on font-semibold cursor-pointer disabled:opacity-60"
                >
                  {imapPolling ? 'Polling...' : 'Poll Company Inbox'}
                </button>
              </div>
              <p className="text-[#6A6158]">
                Polls the configured IMAP inbox (<code>IMAP_HOST</code>, <code>IMAP_USER</code>, <code>IMAP_PASSWORD</code>) to extract company drive slot proposals automatically.
              </p>
              {imapStatus && <div className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] text-[#17151B]">{imapStatus}</div>}
              {imapProposals.map((p: any, idx: number) => (
                <div key={idx} className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8]">
                  <div className="font-semibold text-[#17151B]">{p.subject}</div>
                  <div className="text-[#6A6158]">From: {p.from} • Proposed Date: {p.proposedDate}</div>
                </div>
              ))}
            </div>
          </div>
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
                    mustHaveSkills: drvSkills.split(',').map((s) => s.trim()).filter(Boolean),
                    policyId: drvPolicy ? Number(drvPolicy) : undefined,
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
            <input type="text" placeholder="Must-have skills, comma separated" value={drvSkills} onChange={(e) => setDrvSkills(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]" />
            <select value={drvPolicy} onChange={(e) => setDrvPolicy(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]">
              <option value="">No eligibility policy (everyone may register)</option>
              {(policies || []).filter((p: any) => p.isCurrent !== false).map((p: any) => <option key={p.id} value={p.id}>{p.name} ({p.version})</option>)}
            </select>
            <button type="submit" className="px-4 py-2 rounded-xl bg-brand text-brand-on text-xs font-semibold cursor-pointer">
              Create Drive (With Clash Check)
            </button>
          </form>

          <DriveHierarchyPanel onMessage={showToast} />

          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-[#17151B]">Students Appearing for Interviews &amp; Drive Pipeline</h3>
            {applications.map((app: any) => (
              <div key={app.id} className="p-3.5 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap justify-between items-center text-xs gap-2">
                <div>
                  <strong className="text-[#17151B]">{app.student_name}</strong> ({app.branch}, CGPA {app.cgpa}) →{' '}
                  <span className="text-brand-ink">{app.company_name} ({app.role_title})</span>
                  <div className="text-[11px] text-[#6A6158]">
                    Attendance: <b>{!app.attendance || app.attendance === 'registered' ? 'not marked' : app.attendance}</b> • Assessment Score: <b>{app.assessment_score ?? 0}</b>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['present', 'absent'] as const).map((att) => (
                    <button
                      key={att}
                      onClick={async () => {
                        await apiRequest(`/api/tnp/drives/${app.drive_id}/applications/${app.id}`, {
                          method: 'PUT',
                          body: JSON.stringify({ attendance: att }),
                        });
                        showToast(`Marked ${att}`);
                        load();
                      }}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold cursor-pointer ${app.attendance === att ? 'bg-brand-accent text-brand-accent-on' : 'glass-option'}`}
                    >
                      {att}
                    </button>
                  ))}
                  <select
                    value={app.stage || 'Registered'}
                    onChange={async (e) => {
                      const to = e.target.value;
                      const body: any = { stage: to };
                      if (to === 'Rejected') {
                        const why = (window.prompt('Why is the student not continuing? They are told this. (at least 5 characters)') || '').trim();
                        if (why.length < 5) return;
                        body.rejectionReason = why;
                      } else if ((app.correctionStages || []).includes(to)) {
                        const why = (window.prompt(`Moving ${app.stage} → ${to} corrects an earlier step. Reason (at least 10 characters):`) || '').trim();
                        if (why.length < 10) return;
                        body.reason = why;
                      }
                      if (to === 'Offered' && !app.drive_package_lpa && !app.offer_package_lpa) {
                        const pkg = Number(window.prompt('Offer package in LPA (the drive has none recorded):'));
                        if (!(pkg > 0)) return;
                        body.offerPackageLpa = pkg;
                      }
                      try {
                        await apiRequest(`/api/tnp/drives/${app.drive_id}/applications/${app.id}`, { method: 'PUT', body: JSON.stringify(body) });
                        showToast(`Updated stage to ${to}`);
                      } catch (err: any) { showToast(err.message); }
                      load();
                    }}
                    className="px-2 py-0.5 rounded-lg glass-option text-[11px] font-semibold"
                  >
                    {[app.stage || 'Registered', ...(app.allowedNextStages || []), ...(app.correctionStages || [])].filter((v: string, i: number, arr: string[]) => arr.indexOf(v) === i).map((st: string) => (
                      <option key={st} value={st}>{st}{st === (app.stage || 'Registered') ? ' (current)' : ''}</option>
                    ))}
                  </select>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* T10. BULK MAIL */}
      {activePage === 'mail' && (
        <div className="space-y-5">
          <InvitationsPanel onMessage={showToast} />
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                if (mailAudience === 'specific_person' && !mailTargetUserId) {
                  showToast('Please select a specific person to notify.');
                  return;
                }
                const res = await apiRequest<any>('/api/tnp/bulk-mail', {
                  method: 'POST',
                  body: JSON.stringify({
                    subject: mailSubject,
                    body: mailBody,
                    audience: mailAudience,
                    yearFilter: mailYear,
                    departmentFilter: mailDept,
                    eventFilter: mailEvent,
                    targetUserId: mailTargetUserId ? Number(mailTargetUserId) : null,
                  }),
                });
                showToast(`Notification sent to ${res.recipientCount ?? res.recipient_count ?? 0} recipient(s)!`);
                load();
              } catch (err: any) {
                showToast(err.message || 'Could not send notification.');
              }
            }}
            className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4"
          >
            <div>
              <h3 className="text-sm font-semibold text-[#17151B]">Targeted Notifications &amp; Bulk Mailer</h3>
              <p className="text-xs text-[#6A6158] mt-0.5">
                Send in-app notifications &amp; broadcasts to Registered Students, All Students (by Year &amp; Department), Department Coordinators, Recruiters, College Admin, University Admin, All Roles, or any Specific Person.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-semibold text-[#4A433C]">1. Select Target Audience</label>
              <div className="flex flex-wrap gap-1.5">
                {[
                  ['registered_students', 'Registered Students'],
                  ['all_students', 'All Students'],
                  ['dept_coordinator', 'Department Coordinator'],
                  ['recruiter', 'Recruiter'],
                  ['college_admin', 'College Admin'],
                  ['university_admin', 'University Admin'],
                  ['all_roles', 'Notify to All'],
                  ['specific_person', 'Particular Person (Any Role)'],
                ].map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => {
                      setMailAudience(val);
                      if (val !== 'specific_person') setMailTargetUserId('');
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                      mailAudience === val ? 'bg-brand text-brand-on' : 'bg-[#F3EFE7] border border-[#CFC4B2] text-[#4A433C]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {(mailAudience === 'all_students' || mailAudience === 'registered_students') && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                {mailAudience === 'registered_students' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-[#4A433C] mb-1">2. Select Event / Drive</label>
                    <select
                      value={mailEvent}
                      onChange={(e) => setMailEvent(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
                    >
                      <option value="ALL">All Registered Events</option>
                      {mailRecipientsData.events.map((ev: any) => (
                        <option key={ev.key} value={ev.key}>
                          {ev.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-semibold text-[#4A433C] mb-1">
                    {mailAudience === 'registered_students' ? '3. Academic Year' : '2. Academic Year'}
                  </label>
                  <select
                    value={mailYear}
                    onChange={(e) => setMailYear(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
                  >
                    <option value="ALL">All Years (FE, SE, TE, BE)</option>
                    <option value="FE">FE (First Year)</option>
                    <option value="SE">SE (Second Year)</option>
                    <option value="TE">TE (Third Year)</option>
                    <option value="BE">BE (Final Year)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#4A433C] mb-1">
                    {mailAudience === 'registered_students' ? '4. Department' : '3. Department'}
                  </label>
                  <select
                    value={mailDept}
                    onChange={(e) => setMailDept(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
                  >
                    <option value="ALL">All Departments</option>
                    {mailRecipientsData.departments.map((d: any) => (
                      <option key={d.id} value={d.code}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {mailAudience === 'dept_coordinator' && (
              <div className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                <label className="block text-[11px] font-semibold text-[#4A433C] mb-1">Filter Coordinator Department (Optional)</label>
                <select
                  value={mailDept}
                  onChange={(e) => setMailDept(e.target.value)}
                  className="w-full md:w-72 px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
                >
                  <option value="ALL">All Departments</option>
                  {mailRecipientsData.departments.map((d: any) => (
                    <option key={d.id} value={d.code}>
                      {d.name} ({d.code})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
              <label className="block text-[11px] font-semibold text-[#4A433C]">
                {mailAudience === 'specific_person'
                  ? 'Select Particular Person (All Roles)'
                  : 'Optional: Target One Particular Person Across Any Role (overrides group)'}
              </label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={mailPersonSearch}
                  onChange={(e) => setMailPersonSearch(e.target.value)}
                  placeholder="Search person by name, email, or role..."
                  className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
                />
                <select
                  value={mailTargetUserId}
                  onChange={(e) => setMailTargetUserId(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
                >
                  <option value="">-- Send to Selected Group Above --</option>
                  {mailRecipientsData.users
                    .filter((u: any) => !mailPersonSearch.trim() || `${u.name} ${u.email} ${u.role} ${u.department || ''}`.toLowerCase().includes(mailPersonSearch.toLowerCase()))
                    .map((u: any) => (
                      <option key={u.id} value={u.id}>
                        {u.name} — {String(u.role || '').replace('_', ' ').toUpperCase()} {u.department ? `(${u.department})` : ''}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <input
              required
              placeholder="Notification / Email Subject"
              value={mailSubject}
              onChange={(e) => setMailSubject(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
            />
            <textarea
              required
              rows={3}
              placeholder="Write your notification message..."
              value={mailBody}
              onChange={(e) => setMailBody(e.target.value)}
              className="w-full p-3 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
            />
            <button type="submit" className="px-4 py-2 rounded-xl bg-brand text-brand-on text-xs font-semibold cursor-pointer">
              Send Notification &amp; Broadcast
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
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setGeneratingRec(true);
              try {
                const res = await apiRequest<any>('/api/tnp/recruiters/generate', {
                  method: 'POST',
                  body: JSON.stringify({
                    companyName: recCompany.trim() || 'Partner Company',
                    recruiterName: recName.trim() || 'Recruiter Lead',
                    email: recEmail.trim() || undefined,
                    password: recPass.trim() || undefined,
                  }),
                });
                setGeneratedCreds(res.credentials);
                showToast(res.message || 'Recruiter ID & Password generated & access sent!');
                setRecCompany('');
                setRecName('');
                setRecEmail('');
                setRecPass('');
                load();
              } catch (err: any) {
                showToast(err.message || 'Failed to generate credentials');
              } finally {
                setGeneratingRec(false);
              }
            }}
            className="glass-card p-5 rounded-2xl space-y-3"
          >
            <div>
              <h3 className="text-sm font-bold text-[#17151B] flex items-center gap-2">
                <Building className="w-4 h-4 text-brand" /> Generate Recruiter ID &amp; Password + Send Mock Drive Access
              </h3>
              <p className="text-xs text-[#6A6158]">
                Auto-generates (or uses custom) login ID &amp; password and grants the recruiter access to create Company Mock Drives, set eligibility, and view results.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <input
                required
                placeholder="Company Name * (e.g. Infosys)"
                value={recCompany}
                onChange={(e) => setRecCompany(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
              />
              <input
                required
                placeholder="Recruiter Name * (e.g. HR Lead)"
                value={recName}
                onChange={(e) => setRecName(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
              />
              <input
                type="email"
                placeholder="Login Email (Optional — auto-generated)"
                value={recEmail}
                onChange={(e) => setRecEmail(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
              />
              <input
                type="text"
                placeholder="Password (Optional — auto-generated)"
                value={recPass}
                onChange={(e) => setRecPass(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={generatingRec}
                className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {generatingRec ? 'Generating...' : 'Generate ID & Password + Send Access'}
              </button>
            </div>
          </form>

          {generatedCreds && (
            <div className="p-4 rounded-2xl bg-brand-accent/12 border border-brand-accent/40 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <div className="font-bold text-brand-accent-ink">
                  Recruiter Access Credentials Ready ({generatedCreds.recruiterName})
                </div>
                <div className="text-[#17151B]">
                  Login ID (Email): <code className="px-1.5 py-0.5 rounded bg-[#F3EFE7] font-bold">{generatedCreds.email}</code> •
                  Password: <code className="px-1.5 py-0.5 rounded bg-[#F3EFE7] font-bold">{generatedCreds.password}</code>
                </div>
                <div className="text-[11px] text-[#6A6158]">
                  Access granted: Create Company Mock Drives, Set Eligibility, View Top Performers &amp; PDF Reports, Post Job Requirements.
                </div>
              </div>
              <button
                onClick={() => {
                  const text = `CampusProof IQ Recruiter Portal Access\nLogin ID: ${generatedCreds.email}\nPassword: ${generatedCreds.password}\nPermissions: Company Mock Drives & Hiring Portal`;
                  navigator.clipboard?.writeText(text).catch(() => {});
                  showToast('Credentials copied to clipboard!');
                }}
                className="px-3 py-1.5 rounded-xl bg-brand-accent text-brand-accent-on font-semibold cursor-pointer"
              >
                Copy Credentials
              </button>
            </div>
          )}

          {recruiters.map((r: any) => (
            <div key={r.id} className="glass-card p-4 rounded-2xl flex flex-wrap justify-between items-center text-xs gap-2">
              <div>
                <div className="text-sm font-bold text-[#17151B]">{r.name}</div>
                <div className="text-[#6A6158]">{r.email}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`semantic-status-label px-2.5 py-1 rounded-full font-semibold ${
                    r.status === 'active'
                      ? 'semantic-status-surface--success'
                      : 'semantic-status-surface--neutral'
                  }`}
                >
                  {r.status}
                </span>
                <button
                  onClick={async () => {
                    const res = await apiRequest<any>(`/api/tnp/recruiters/${r.id}/reset-password`, { method: 'POST' });
                    setGeneratedCreds(res.credentials);
                    showToast(res.message || 'Password reset!');
                    load();
                  }}
                  className="px-3 py-1 rounded-lg glass-option font-semibold cursor-pointer"
                >
                  Reset Password
                </button>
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
        <div className="space-y-5">
          <MockDriveBuilder
            mode="tnp"
            recruiters={recruiters}
            onCreated={(msg) => {
              showToast(msg);
              load();
            }}
          />

          {/* Pending Recruiter Mock Drive Requests for T&P Confirmation & Time Scheduling */}
          {mockDrives.some((md: any) => md.approval_status === 'pending_tnp' || md.status === 'pending_tnp') && (
            <div className="glass-card p-5 rounded-2xl space-y-3 border border-amber-400/40">
              <div className="text-sm font-bold text-[#17151B]">Pending Recruiter Mock Drive Requests (Confirm &amp; Schedule Time)</div>
              {mockDrives
                .filter((md: any) => md.approval_status === 'pending_tnp' || md.status === 'pending_tnp')
                .map((md: any) => (
                  <div key={md.id} className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-bold text-[#17151B]">{md.title}</div>
                      <div className="text-[#6A6158]">
                        Company: <b>{md.company_name || 'Recruiter'}</b> • Role: <b>{md.target_role}</b> • Proposed: {md.scheduled_date} at {md.scheduled_time || '10:00 AM'}
                      </div>
                      <div className="text-[#6A6158]">
                        Eligibility: {md.min_cgpa != null ? `CGPA ≥ ${md.min_cgpa}` : 'Any CGPA'} | {md.min_twelfth_pct != null ? `12th ≥ ${md.min_twelfth_pct}%` : 'Any 12th %'}
                      </div>
                    </div>
                    <form className="flex flex-wrap items-end gap-2" onSubmit={async (event) => {
                      event.preventDefault();
                      const form = new FormData(event.currentTarget);
                      try {
                        const res = await apiRequest<any>(`/api/tnp/mock-drives/${md.id}/confirm`, {
                          method: 'POST',
                          body: JSON.stringify({
                            decision: 'approved',
                            scheduledDate: form.get('scheduledDate'),
                            scheduledTime: form.get('scheduledTime'),
                            ...readRegistrationWindow(event.currentTarget),
                          }),
                        });
                        showToast(res.message || 'Confirmed and scheduled.');
                        load();
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Could not confirm the mock drive.');
                      }
                    }}>
                      <label>Drive date <input type="date" required name="scheduledDate" defaultValue={md.scheduled_date} className="rounded-lg border p-2" /></label>
                      <label>Drive time <input required name="scheduledTime" defaultValue={md.scheduled_time || '10:00 AM'} className="w-24 rounded-lg border p-2" /></label>
                      <RegistrationWindowFields />
                      <button type="submit" className="rounded-xl bg-brand-accent px-3 py-2 font-semibold text-brand-accent-on">
                        Confirm &amp; Schedule
                      </button>
                      <button type="button"
                        onClick={async () => {
                          await apiRequest(`/api/tnp/mock-drives/${md.id}/confirm`, {
                            method: 'POST',
                            body: JSON.stringify({ decision: 'rejected' }),
                          });
                          showToast('Recruiter request rejected.');
                          load();
                        }}
                        className="px-3 py-1.5 rounded-xl bg-rose-600 text-white font-semibold cursor-pointer"
                      >
                        Reject
                      </button>
                    </form>
                  </div>
                ))}
            </div>
          )}

          {mockDrives.map((md: any) => (
            <div key={md.id} className="glass-card p-5 rounded-2xl space-y-3">
              <RegistrationWindowText start={md.registration_starts_at} end={md.registration_ends_at} />
              <MockRegistrationRoster kind="drive" eventId={md.id} />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-base font-bold text-[#17151B]">{md.title}</div>
                  <div className="text-xs text-brand-ink">
                    {md.drive_category || 'College Mock Drive'} • Role: {md.target_role} • {md.scheduled_date} at {md.scheduled_time || '10:00 AM'} • Status: {md.approval_status === 'pending_tnp' ? 'Pending T&P Confirmation' : (md.computedStatus || md.status)}
                  </div>
                  <div className="text-xs text-[#6A6158]">
                    Eligibility: {md.min_cgpa != null ? `CGPA ≥ ${md.min_cgpa}` : 'CGPA: Any'} | {md.min_twelfth_pct != null ? `12th ≥ ${md.min_twelfth_pct}%` : '12th: Any'} • Coding: {(md.codingQuestions || []).length}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={md.assigned_recruiter_id || ''}
                    onChange={async (e) => {
                      if (!e.target.value) return;
                      const res = await apiRequest<any>(`/api/tnp/mock-drives/${md.id}/assign-recruiter`, {
                        method: 'POST',
                        body: JSON.stringify({ recruiterId: Number(e.target.value) }),
                      });
                      showToast(res.message || 'Recruiter assigned!');
                      load();
                    }}
                    className="px-2.5 py-1.5 rounded-xl glass-option text-xs"
                  >
                    <option value="">Assign Recruiter...</option>
                    {recruiters.map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                  <button
                    onClick={async () => {
                      const rep = await apiRequest<any>(`/api/tnp/mock-drives/${md.id}/report`);
                      setMockReport(rep);
                    }}
                    className="px-3 py-1.5 rounded-xl glass-option text-xs font-semibold cursor-pointer"
                  >
                    Top Performers &amp; Report
                  </button>
                  <button
                    onClick={() => void downloadMockDrivePdf(md.id)}
                    className="px-3 py-1.5 rounded-xl bg-brand-accent text-brand-accent-on text-xs font-semibold cursor-pointer flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" /> PDF
                  </button>
                </div>
              </div>
            </div>
          ))}
          <MockDriveReportModal report={mockReport} onClose={() => setMockReport(null)} />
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
                const parsed = new Date(`${miDate}T${miTime}`);
                const formattedSchedule = Number.isNaN(parsed.getTime())
                  ? `${miDate} ${miTime}`
                  : parsed.toLocaleString('en-US', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: true,
                    });
                const res = await apiRequest('/api/tnp/mock-interviews', {
                  method: 'POST',
                  body: JSON.stringify({
                    title: miTitle,
                    targetRole: miRole,
                    scheduledAt: formattedSchedule,
                    ...readRegistrationWindow(e.currentTarget),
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
                <Sparkles className="w-4 h-4 text-brand-ink" /> Schedule Resume-Based AI Mock Interview Test
              </h3>
              <p className="text-xs text-[#6A6158] mt-0.5">
                Assign to all students or any specific selected student(s). Assigned students upload their resume, Groq AI generates tailored questions from their resume, checks their answers, and scores them out of 100.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-5">
                <label className="block text-[11px] text-[#6A6158] mb-1">Test Title</label>
                <input
                  type="text"
                  required
                  placeholder="Test Title (e.g. Resume Technical Interview #1)"
                  value={miTitle}
                  onChange={(e) => setMiTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-[11px] text-[#6A6158] mb-1">Target Role</label>
                <input
                  type="text"
                  required
                  placeholder="Target Role (e.g. Backend Developer)"
                  value={miRole}
                  onChange={(e) => setMiRole(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] text-[#6A6158] mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={miDate}
                  onChange={(e) => setMiDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B] cursor-pointer"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] text-[#6A6158] mb-1">Time</label>
                <input
                  type="time"
                  required
                  value={miTime}
                  onChange={(e) => setMiTime(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B] cursor-pointer"
                />
              </div>
            </div>

            <RegistrationWindowFields />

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
                    miScope === 'all' ? 'bg-brand text-brand-on' : 'bg-[#EAE3D5] text-[#4A433C]'
                  }`}
                >
                  All College Students ({students.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMiScope('selected')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    miScope === 'selected' ? 'bg-brand text-brand-on' : 'bg-[#EAE3D5] text-[#4A433C]'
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
                          checked ? 'bg-brand/12 border-brand text-[#17151B]' : 'bg-[#FFFAF4] border-[#DFD7C8] text-[#4A433C]'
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
              className="px-5 py-2.5 rounded-xl bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-xs font-semibold cursor-pointer flex items-center gap-2"
            >
              {miSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Schedule Mock Interview Test
            </button>
          </form>

          {/* Scheduled Mock Interview Tests, Live Monitor & Post-Exam Analytics */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#17151B]">
                Scheduled AI Mock Interviews ({mockInterviewTests.length})
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLiveMonitor((v) => !v)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 border cursor-pointer ${
                    liveMonitor
                      ? 'bg-brand/12 border-brand/40 text-brand-ink'
                      : 'bg-[#F3EFE7] border-[#CFC4B2] text-[#4A433C]'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      liveMonitor ? 'bg-brand animate-pulse' : 'bg-[#8A7F74]'
                    }`}
                  />
                  Live Monitor: {liveMonitor ? 'ON (5s)' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => void load()}
                  className="px-2.5 py-1.5 rounded-lg bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[#17151B] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh
                </button>
              </div>
            </div>
            {mockInterviewTests.map((mt: any) => {
              const subs = mt.submissions || [];
              const assignedTotal = mt.assignedCount || (mt.assignment_scope === 'all' ? students.length : (mt.assignedStudents?.length || 0));
              const appearedCount = subs.length;
              const inProgressCount = subs.filter((s: any) => s.status === 'questions_generated').length;
              const retakePendingCount = subs.filter((s: any) => s.status === 'retake_granted').length;
              const evaluatedSubs = subs.filter((s: any) => s.status === 'evaluated');
              const copyCount = evaluatedSubs.filter((s: any) => s.evaluation?.proctoringFlagged || s.evaluation?.proctoringStatus === 'COPY').length;
              const cleanCount = evaluatedSubs.length - copyCount;
              const retestCount = subs.filter((s: any) => s.evaluation?.hadCopyCase && (s.evaluation?.isRetest || (s.evaluation?.retakeCount || 0) > 0)).length;
              const avgScore = evaluatedSubs.length
                ? Math.round(evaluatedSubs.reduce((acc: number, s: any) => acc + Number(s.total_score || 0), 0) / evaluatedSubs.length)
                : 0;
              const participationChart = [
                { metric: 'Assigned', count: assignedTotal },
                { metric: 'Appeared', count: appearedCount },
                { metric: 'Live Now', count: inProgressCount },
                { metric: 'Clean', count: cleanCount },
                { metric: 'Copy Flag', count: copyCount },
                { metric: 'Retests', count: retestCount + retakePendingCount },
              ];
              const scoreChart = evaluatedSubs.map((s: any) => ({
                name: String(s.student_name || '').split(' ')[0] || 'Student',
                score: Number(s.total_score || 0),
                status: s.evaluation?.proctoringFlagged || s.evaluation?.proctoringStatus === 'COPY' ? 'COPY' : 'CLEAN',
              }));

              return (
              <div key={mt.id} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
                <div className="flex flex-wrap justify-between items-start gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#17151B]">{mt.title}</span>
                      <span
                        className={`semantic-status-label px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          mt.status === 'ended'
                            ? 'semantic-status-surface--neutral'
                            : 'bg-brand/12 text-brand-ink'
                        }`}
                      >
                        {mt.status === 'ended' ? 'Exam Ended' : 'Live / Scheduled'}
                      </span>
                    </div>
                    <div className="text-xs text-[#6A6158] mt-0.5">
                      Role: <strong className="text-brand-ink">{mt.target_role}</strong> • Scheduled: {mt.scheduled_at} •{' '}
                      {mt.question_count} Questions • Scope:{' '}
                      <strong className="text-brand-accent-ink">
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
                  <div className="flex items-center gap-2">
                    {mt.status !== 'ended' && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await apiRequest<{ message: string }>(
                              `/api/tnp/mock-interviews/${mt.id}/end`,
                              { method: 'POST' }
                            );
                            showToast(res.message || 'Exam ended on the spot!');
                            load();
                          } catch (err: any) {
                            showToast(err.message);
                          }
                        }}
                        className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        End Exam Now
                      </button>
                    )}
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
                </div>

                <RegistrationWindowText start={mt.registration_starts_at} end={mt.registration_ends_at} />
                <MockRegistrationRoster kind="interview" eventId={mt.id} />

                {/* Live KPI Summary & Post-Exam Graphs */}
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 pt-1">
                  <div className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-center">
                    <div className="text-[10px] text-[#6A6158] uppercase font-semibold">Assigned</div>
                    <div className="text-base font-extrabold text-[#17151B]">{assignedTotal}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-center">
                    <div className="text-[10px] text-[#6A6158] uppercase font-semibold">Appeared</div>
                    <div className="text-base font-extrabold text-brand-ink">{appearedCount}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-center">
                    <div className="text-[10px] text-[#6A6158] uppercase font-semibold">Live Now</div>
                    <div className="text-base font-extrabold text-brand-accent-ink">{inProgressCount}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-center">
                    <div className="text-[10px] text-[#6A6158] uppercase font-semibold">Evaluated</div>
                    <div className="text-base font-extrabold text-[#17151B]">{evaluatedSubs.length}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-center">
                    <div className="text-[10px] text-[#6A6158] uppercase font-semibold">Copy / Retest</div>
                    <div className="text-base font-extrabold text-rose-600">{copyCount} / {retestCount}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-center">
                    <div className="text-[10px] text-[#6A6158] uppercase font-semibold">Avg Score</div>
                    <div className="text-base font-extrabold text-brand-accent-ink">{avgScore}/100</div>
                  </div>
                </div>

                {subs.length > 0 && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
                    <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                      <div className="text-[11px] font-bold text-[#17151B] mb-2">
                        Participation &amp; Proctoring Overview (Students Appeared: {appearedCount})
                      </div>
                      <div className="h-44">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={participationChart}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#DFD7C8" />
                            <XAxis dataKey="metric" tick={{ fontSize: 10, fill: '#4A433C' }} />
                            <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#4A433C' }} />
                            <Tooltip />
                            <Bar dataKey="count" name="Students" fill="var(--brand)" radius={[6, 6, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                      <div className="text-[11px] font-bold text-[#17151B] mb-2">
                        Post-Exam Score Distribution (Out of 100)
                      </div>
                      {scoreChart.length > 0 ? (
                        <div className="h-44">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={scoreChart}>
                              <CartesianGrid strokeDasharray="3 3" stroke="#DFD7C8" />
                              <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#4A433C' }} />
                              <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: '#4A433C' }} />
                              <Tooltip />
                              <Bar dataKey="score" name="Groq AI Score" fill="var(--brand-accent)" radius={[6, 6, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      ) : (
                        <div className="h-44 flex items-center justify-center text-xs text-[#6A6158]">
                          Waiting for first submission to plot score distribution...
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Overall Exam Report & Top 10 Students Leaderboard */}
                {(mt.status === 'ended' || (mt.top10Students && mt.top10Students.length > 0)) && (
                  <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-bold text-[#17151B]">
                        {mt.status === 'ended' ? 'Final Exam Report & Top 10 Students' : 'Live Test Overview & Top 10 Leaderboard'}
                      </div>
                      <div className="flex flex-wrap gap-3 text-[11px] text-[#4A433C]">
                        <span>Highest: <strong className="text-brand-accent-ink">{mt.overallReport?.highestScore ?? 0}/100</strong></span>
                        <span>Lowest: <strong className="text-brand-ink">{mt.overallReport?.lowestScore ?? 0}/100</strong></span>
                        <span>Pass Rate (&ge;60): <strong className="text-[#17151B]">{mt.overallReport?.passRate ?? 0}%</strong></span>
                      </div>
                    </div>

                    {mt.top10Students?.length > 0 ? (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse table-compact">
                          <thead>
                            <tr className="border-b border-[#DFD7C8] text-[10px] uppercase text-[#6A6158]">
                              <th className="pr-3">Rank</th>
                              <th className="pr-3">Student</th>
                              <th className="pr-3">Branch</th>
                              <th className="pr-3">Verdict &amp; Flags</th>
                              <th className="text-right">Score</th>
                            </tr>
                          </thead>
                          <tbody>
                            {mt.top10Students.map((st: any) => (
                              <tr key={st.id} className="border-b border-[#DFD7C8]/60 last:border-0">
                                <td className="pr-3 font-bold text-brand-ink">#{st.rank}</td>
                                <td className="pr-3 font-semibold text-[#17151B]">
                                  {st.student_name}
                                  {st.hadCopyCase && (st.isRetest || st.retakeCount > 0) && (
                                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-600 text-white text-[9px] font-bold">
                                      COPY CASE RETEST
                                    </span>
                                  )}
                                  {st.proctoringStatus === 'COPY' && (
                                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-bold">
                                      COPY
                                    </span>
                                  )}
                                </td>
                                <td className="pr-3 text-[#6A6158]">{st.branch}</td>
                                <td className="pr-3 text-[#4A433C]">{st.readinessVerdict}</td>
                                <td className="text-right font-bold text-brand-accent-ink">{st.total_score}/{st.max_score}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="text-[11px] text-[#6A6158]">No evaluated student submissions recorded for this exam.</div>
                    )}
                  </div>
                )}

                {subs.length > 0 ? (
                  <div className="pt-2 border-t border-[#DFD7C8] space-y-2">
                    <div className="text-[11px] font-semibold text-[#17151B]">Live Student Process, Submissions &amp; AI Scores:</div>
                    {subs.map((sub: any) => {
                      const lp = sub.liveProgress || sub.evaluation?.liveProgress;
                      return (
                      <div key={sub.id} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex flex-wrap justify-between items-center gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-[#17151B]">{sub.student_name}</span>
                          <span className="text-[#6A6158]">({sub.branch})</span>
                          {sub.evaluation?.hadCopyCase && (sub.evaluation?.isRetest || (sub.evaluation?.retakeCount || 0) > 0) && (
                            <span
                              title={`Previously flagged as COPY (Retest #${sub.evaluation?.retakeCount || 1})`}
                              className="px-2 py-0.5 rounded-full bg-amber-600 text-white text-[10px] font-bold"
                            >
                              COPY CASE RETEST{sub.evaluation?.retakeCount ? ` (#${sub.evaluation.retakeCount})` : ''}
                            </span>
                          )}
                          {sub.evaluation?.readinessVerdict && (
                            <span className="semantic-status-label px-2 py-0.5 rounded-full semantic-status-surface--neutral">
                              {sub.evaluation.readinessVerdict}
                            </span>
                          )}
                          {(sub.evaluation?.proctoringFlagged || sub.evaluation?.proctoringStatus === 'COPY') && (
                            <span
                              title={sub.evaluation?.proctoringReason || 'Auto-submitted after 3 proctoring warnings'}
                              className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold"
                            >
                              MARKED AS COPY
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          {sub.resume_file_url && <ProtectedFileLink fileUrl={sub.resume_file_url} label="Resume" />}
                          {sub.status === 'retake_granted' ? (
                            <span className="px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-800 text-[11px] font-semibold">
                              Retest Granted (Awaiting Student)
                            </span>
                          ) : sub.status === 'questions_generated' ? (
                            <span className="semantic-status-label px-2.5 py-1 rounded-full semantic-status-surface--success text-[11px] font-semibold flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-full bg-[var(--status-success)] animate-pulse" />
                              Live: {lp?.answeredCount ?? 0}/{lp?.totalQuestions || mt.question_count} Qs • Cam {lp?.cameraActive === false ? 'Off' : 'On'} • Warn {lp?.proctoringWarnings ?? 0}/3
                            </span>
                          ) : (
                            <span className="font-bold text-brand-accent-ink">
                              {sub.status === 'evaluated' ? `Score: ${sub.total_score}/${sub.max_score}` : 'In Progress'}
                            </span>
                          )}
                          {sub.status === 'evaluated' && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const res = await apiRequest<{ message: string }>(
                                    `/api/tnp/mock-interviews/${mt.id}/submissions/${sub.id}/allow-retake`,
                                    { method: 'POST' }
                                  );
                                  showToast(res.message || 'Retest allowed!');
                                  load();
                                } catch (err: any) {
                                  showToast(err.message);
                                }
                              }}
                              className="px-2.5 py-1 rounded-lg bg-brand hover:bg-brand-strong text-brand-on text-[11px] font-semibold cursor-pointer"
                            >
                              Allow Retest
                            </button>
                          )}
                        </div>
                      </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-[11px] text-[#6A6158] pt-1">Awaiting student resume uploads &amp; submissions.</div>
                )}
              </div>
              );
            })}
          </div>
        </div>
      )}

      {/* T12. COHORT HEATMAP & INDUSTRY PROFILER */}
      {activePage === 'results' && <MockResultsPanel onMessage={(m) => showToast(m)} />}
      {activePage === 'heatmap' && <HeatmapPage onMessage={(m) => showToast(m)} onOpenStudent={setSelectedStudentId} />}

      {/* T13. SUPPORT SIGNALS */}
      {activePage === 'support' && (
        <div className="space-y-3">
          <div className="p-3 rounded-xl bg-brand/10 border border-brand/35 text-xs text-brand-ink">
            Advisory Only — Strictly hidden from recruiters. Assign early mentorship 6 months before season.
          </div>
          {supportSignals.map((s: any) => (
            <div key={s.studentId} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex justify-between items-center text-xs">
              <div>
                <div className="text-sm font-bold text-[#17151B]">
                  {s.name} ({s.branch}) — Readiness {s.readiness}%
                </div>
                <div className="text-brand-ink mt-0.5">{s.factors.join(' • ')}</div>
              </div>
              <button
                onClick={() => setSelectedStudentId(s.studentId)}
                className="px-3 py-1.5 rounded-lg bg-brand text-brand-on cursor-pointer"
              >
                Inspect Overview
              </button>
            </div>
          ))}
        </div>
      )}

      {/* T14. FAIRNESS */}
      {activePage === 'privacy_admin' && <PrivacyAdminPanel onMessage={showToast} canReportBreach={false} />}
      {activePage === 'agent_log' && <AgentLogPanel onMessage={showToast} />}
      {activePage === 'question_bank' && <QuestionReviewPanel onMessage={showToast} />}
      {activePage === 'email_drives' && <MailProposalsPanel onMessage={showToast} onChanged={load} />}

      {activePage === 'credentials' && <CredentialsAdminPanel onMessage={showToast} />}
      {activePage === 'at_risk' && <AtRiskPanel onMessage={showToast} />}

      {activePage === 'fairness' && <FairnessPanel onMessage={showToast} canDecide />}

      {activePage === 'analytics' && <PlacementAnalyticsPanel onMessage={showToast} />}
      {activePage === 'leaderboards' && <LeaderboardsPanel />}
      {activePage === 'mentors' && <MentorsAndInterventionsPanel students={students} onMessage={showToast} />}

      {/* T15. REPORTS & EXPORTS */}
      {activePage === 'reports' && <><KpiReportPanel onMessage={showToast} /><AccreditationPanel onMessage={showToast} /><TrainingImpactPanel onMessage={showToast} /></>}
      {activePage === 'reports' && (
        <div className="p-6 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div>
              <h3 className="text-base font-bold text-[#17151B]">NAAC / NIRF Accreditation Reporting Suite</h3>
              <p className="text-xs text-[#6A6158]">One-click auditable export with verified skill coverage & placement KPIs.</p>
            </div>
            <button
              onClick={() => downloadFile('/api/reports/naac-pdf', 'NAAC_NIRF_Placement_Report.pdf')}
              className="px-4 py-2 rounded-xl bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" /> Export NAAC/NIRF PDF
            </button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="text-[#6A6158]">Placement Rate</div>
              <div className="text-xl font-bold text-brand-accent-ink">{kpis.placementRate}%</div>
            </div>
            <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="text-[#6A6158]">Verified Skill Coverage</div>
              <div className="text-xl font-bold text-brand-ink">{kpis.verifiedSkillCoverage}%</div>
            </div>
            <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="text-[#6A6158]">Average Package</div>
              <div className="text-xl font-bold text-[#17151B]">{kpis.avgPackageLpa ?? '—'} LPA</div>
            </div>
            <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="text-[#6A6158]">Shortlist-to-Offer</div>
              <div className="text-xl font-bold text-brand-accent-ink">{kpis.shortlistToOfferRatio == null ? '—' : `${kpis.shortlistToOfferRatio}%`}</div>
            </div>
          </div>
        </div>
      )}

      {/* T15B. GIT VERIFICATION (REPO + PROFILE) */}
      {activePage === 'git_verify' && (
        <GitHubInspector title="T&P Officer — Git Repository & Profile Verification" />
      )}

      {/* T16. AUDIT / FLIGHT RECORDER */}
      {activePage === 'audit' && <AuditTrailPanel logs={auditLogs} onMessage={showToast} />}
    </div>
  );
};
