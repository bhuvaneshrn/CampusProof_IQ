import { CodeEditor } from '../components/CodeEditor';
import { DriveAiInterview } from '../components/DriveAiInterview';
import { ProfileResumeCard } from '../components/ProfileResumeCard';
import React, { useEffect, useRef, useState } from 'react';
import { StudentUpcoming, StudentEvents, StudentWorkshops, TargetRolesPage, CompanyFitPage } from './student/StudentExtras';
import { TargetCompaniesPanel } from '../components/TargetCompaniesPanel';
import { StudentCredentialsPanel } from '../components/CredentialsPanel';
import { StudentPrivacyPanel, ProfileSetupCard } from '../components/PrivacyPanels';
import { AccountSettingsPanel } from '../components/AccountSettingsModal';
import {
  LayoutDashboard,
  User,
  FolderCheck,
  Puzzle,
  Target,
  BookOpen,
  ClipboardCheck,
  BarChart3,
  Building2,
  Scale,
  Wrench,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Phone,
  PhoneCall,
  PhoneOff,
  Sparkles,
  Download,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Send,
  Loader2,
  Award,
  Plus,
  RefreshCw,
  Code2,
  History,
  Users,
  CalendarClock,
  LifeBuoy,
  Bell,
  FileText,
  Percent,
  TrendingUp,
  Lightbulb,
  Calendar,
  Ticket,
  Briefcase,
  ShieldCheck,
  ClipboardList,
  FileBarChart,
  Route,
  Video,
  GraduationCap,
  FileCheck2,
  Eye,
  GitBranch,
} from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';
import { LeetCodeSync } from '../components/LeetCodeSync';
import { GitHubOwnership } from '../components/GitHubOwnership';
import { apiRequest, downloadFile } from '../lib/api';
import { ProtectedFileLink } from '../components/ProtectedFileLink';
import { GitHubInspector } from '../components/GitHubInspector';
import { InterviewProctorCamera } from '../components/InterviewProctorCamera';
import { LeaderboardsPanel } from '../components/PlacementOpsPanels';
import { TaskStageBadge } from '../components/tasks/TaskParts';
import { StudentTasksPage } from './student/StudentTasks';
import { StudentAttestations } from './student/StudentAttestations';
import { StudentOverview } from './student/StudentOverview';
import { StudentCoding } from './student/StudentCoding';
import { EvidenceTracker, AppealsList } from './student/StudentEvidence';
import { SkillsGapPage, SkillInventory, ProgressPage } from './student/StudentGrowth';
import { MentorshipPage, EvaluationsPage, SupportPage, NotificationsPage } from './student/StudentPeople';
import { AssessmentHistoryPage, PlacementsPage, MockDriveBoard } from './student/StudentRecords';

/**
 * Each sidebar entry below opens one page with a tab bar. The tab ids are the original page ids, so links, server
 * "next actions" and voice commands that name them still land on the right tab.
 */
export const STUDENT_TAB_SETS: { label: string; icon: React.FC<any>; tabs: { id: string; label: string }[] }[] = [
  { label: 'Career Portfolio', icon: FolderCheck, tabs: [
    { id: 'skills', label: 'Skills & Attestations' }, { id: 'evidence', label: 'Evidence Centre' },
    { id: 'projects', label: 'GitHub Projects' }, { id: 'resume', label: 'Resume' }] },
  { label: 'Target & Gap', icon: Target, tabs: [
    { id: 'target_roles', label: 'Target Roles' }, { id: 'target_companies', label: 'Target Companies' }, { id: 'company_fit', label: 'Company-wise Fit' },
    { id: 'gap', label: 'Skill Gap' }, { id: 'recommendations', label: 'Recommendations' }] },
  { label: 'Events', icon: Calendar, tabs: [
    { id: 'events', label: 'View Events' }, { id: 'event_registrations', label: 'My Registrations' }, { id: 'event_history', label: 'Event History' }] },
  { label: 'Company Drives', icon: Briefcase, tabs: [
    { id: 'drives', label: 'Available Drives' }, { id: 'eligibility', label: 'Eligibility' }, { id: 'applications', label: 'Applications' },
    { id: 'appeals', label: 'Appeals' }, { id: 'outcomes', label: 'Outcomes' }] },
  { label: 'Mock Drives', icon: ClipboardCheck, tabs: [
    { id: 'mock', label: 'Aptitude' }, { id: 'coding', label: 'Coding' }, { id: 'assessments', label: 'Reports & History' }] },
  { label: 'Learning', icon: BookOpen, tabs: [
    { id: 'learning_path', label: 'Learning Path' }, { id: 'learning', label: 'Learning Tasks' }, { id: 'mentorship', label: 'Mentorship' },
    { id: 'evaluations', label: 'Walkthroughs & Vivas' }, { id: 'workshops', label: 'Assigned Workshops' }] },
  { label: 'Privacy & Consent', icon: Lock, tabs: [
    { id: 'privacy', label: 'Privacy Settings' }, { id: 'consent', label: 'Consent Management' }, { id: 'recruiter_access', label: 'Recruiter Access' }] },
];

/** Every tab, flat: used for voice navigation. */
export const PORTFOLIO_TABS = STUDENT_TAB_SETS.flatMap((g) => g.tabs);

export const STUDENT_NAV: { id: string; label: string; icon: React.FC<any>; group: string; subgroup?: string; match?: string[] }[] = [
  { id: 'dashboard', label: 'Home', icon: LayoutDashboard, group: '' },
  { id: 'profile', label: 'Profile', icon: User, group: '' },   // pinned above Help & Support by the shell, not listed in the scrolling nav
  ...STUDENT_TAB_SETS.map((g) => ({ id: g.tabs[0].id, label: g.label, icon: g.icon, group: '', match: g.tabs.map((t) => t.id) })),
];

/** Pages that have no sidebar entry but stay reachable: the bell links to notifications, the floating Ed button to chat/voice. */
export const STUDENT_HIDDEN_PAGES: Record<string, string> = {
  upcoming: 'Upcoming Activities',
  reports: 'Progress',
  notifications: 'Notifications',
  support: 'Support Plans',
  leaderboards: 'Annual Leaderboards',
  chatbot: 'Ed Chat',
  consultant: 'Call Ed (Voice Mentor)',
};

export const StudentPortal: React.FC<{ activePage: string; onNavigate: (p: string) => void }> = ({
  activePage,
  onNavigate,
}) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');
  const [evidenceVersion, setEvidenceVersion] = useState(0);
  const [appealVersion, setAppealVersion] = useState(0);

  // Profile / Resume state
  const [resumeDraft, setResumeDraft] = useState('');
  const [profCgpa, setProfCgpa] = useState('');
  const [prof12th, setProf12th] = useState('');
  const [profBacklogs, setProfBacklogs] = useState('');
  const [profBranch, setProfBranch] = useState('CSE');
  const [profDiv, setProfDiv] = useState('A');
  const [profYear, setProfYear] = useState('2026');
  const [profRoles, setProfRoles] = useState('Backend Developer');
  const [profAddress, setProfAddress] = useState('');
  const [profPhone, setProfPhone] = useState('');
  const [profEmail, setProfEmail] = useState('');
  const [profParentPhone, setProfParentPhone] = useState('');
  const [profParentEmail, setProfParentEmail] = useState('');
  const [profSaving, setProfSaving] = useState(false);
  const [generatingResume, setGeneratingResume] = useState(false);
  const [resumeProvider, setResumeProvider] = useState('');
  const [ghProfileInput, setGhProfileInput] = useState('');
  const [ghProfileData, setGhProfileData] = useState<any>(null);
  const [ghProfileSaving, setGhProfileSaving] = useState(false);

  // Skills & Evidence state
  const [skillFilter, setSkillFilter] = useState('All');
  const [newSkillName, setNewSkillName] = useState('');
  const [evType, setEvType] = useState('certificate');
  const [evTitle, setEvTitle] = useState('');
  const [evUrl, setEvUrl] = useState('');
  const [evQr, setEvQr] = useState('');
  const [evSkills, setEvSkills] = useState('');
  const [evFile, setEvFile] = useState<File | null>(null);

  // Target role & Gap
  const [selectedRole, setSelectedRole] = useState('Backend Developer');

  // Mock Drive
  const [mockData, setMockData] = useState<any>(null);
  const [activeMockId, setActiveMockId] = useState<number | null>(null);
  const [mockRound, setMockRound] = useState<'aptitude' | 'machine' | 'interview'>('aptitude');
  const [aptAnswers, setAptAnswers] = useState<Record<number, number>>({});
  const [machineCode, setMachineCode] = useState('SELECT dept_id, emp_name, salary FROM (\n  SELECT *, DENSE_RANK() OVER (PARTITION BY dept_id ORDER BY salary DESC) AS rnk FROM employees\n) t WHERE rnk <= 2;');
  const [codingAnswers, setCodingAnswers] = useState<Record<number, string>>({});
  const [paragraphAnswers, setParagraphAnswers] = useState<Record<number, string>>({});
  const [mockExamActive, setMockExamActive] = useState(false);
  const [mockEscCount, setMockEscCount] = useState(0);
  const [mockEscBanner, setMockEscBanner] = useState('');
  const mockEscRef = React.useRef(0);
  const mockAutoSubmitRef = React.useRef(false);
  const lastEscTsRef = React.useRef(0);
  const [interviewAns, setInterviewAns] = useState<string[]>(['', '', '']);

  // AI interviews that are not part of any mock drive (older, officer-scheduled ones). Drive interviews arrive on each drive.
  const [mockInterviewTests, setMockInterviewTests] = useState<any[]>([]);

  // Appeals
  const [appealReason, setAppealReason] = useState('');
  const [appealDriveId, setAppealDriveId] = useState('');
  const [appealEvidenceUrl, setAppealEvidenceUrl] = useState('');

  // AI Chatbot
  const [chatHistory, setChatHistory] = useState<{ role: string; content: string }[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);

  // Live Voice Call with Ed (Deepgram STT/TTS + Groq)
  const [callStatus, setCallStatus] = useState<'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking'>('idle');
  const [callMuted, setCallMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [callLog, setCallLog] = useState<{ speaker: 'Ed' | 'You'; text: string; time: string }[]>([]);
  const [lastEdAudio, setLastEdAudio] = useState<string | null>(null);

  const callActiveRef = useRef(false);
  const callMutedRef = useRef(false);
  const speakerMutedRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const playbackAudioRef = useRef<HTMLAudioElement | null>(null);
  const discardTurnRef = useRef(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  };

  const loadDashboard = async () => {
    try {
      const res = await apiRequest('/api/student/dashboard');
      setData(res);
      setResumeDraft(res.profile?.resume_text || '');
      if (res.profile?.cgpa != null) setProfCgpa(String(res.profile.cgpa));
      if (res.profile?.twelfth_pct != null) setProf12th(String(res.profile.twelfth_pct));
      if (res.profile?.backlogs != null) setProfBacklogs(String(res.profile.backlogs));
      if (res.profile?.branch) setProfBranch(String(res.profile.branch));
      if (res.profile?.division) setProfDiv(String(res.profile.division));
      if (res.profile?.batch_year) setProfYear(String(res.profile.batch_year));
      if (res.profile?.targetRoles?.length) setProfRoles(res.profile.targetRoles.join(', '));
      if (res.profile?.address) setProfAddress(String(res.profile.address));
      if (res.profile?.phone) setProfPhone(String(res.profile.phone));
      if (res.user?.email) setProfEmail(String(res.user.email));
      if (res.profile?.parent_phone) setProfParentPhone(String(res.profile.parent_phone));
      if (res.profile?.parent_email) setProfParentEmail(String(res.profile.parent_email));
      if (res.profile?.targetRoles?.[0]) setSelectedRole(res.profile.targetRoles[0]);
    } finally {
      setLoading(false);
    }
  };

  const loadMockDrives = async () => {
    const res = await apiRequest('/api/student/mock-drives');
    setMockData(res);
    if (res.mockDrives?.[0] && !activeMockId) {
      setActiveMockId(res.mockDrives[0].id);
    }
  };

  useEffect(() => {
    const onVoice = (e: Event) => {
      const detail = (e as CustomEvent<any>).detail || {};
      if (detail.type === 'refresh') {
        void Promise.all([loadDashboard(), loadMockDrives()]);
      }
    };
    window.addEventListener('cp-voice-action', onVoice);
    return () => window.removeEventListener('cp-voice-action', onVoice);
  }, []);

  const loadChat = async () => {
    const res = await apiRequest('/api/ai/chat/history?mode=chatbot');
    setChatHistory(res.messages || []);
  };

  const loadMockInterviews = async () => {
    try {
      const res = await apiRequest('/api/student/mock-interviews');
      setMockInterviewTests(res.tests || []);
    } catch {}
  };

  const reloadInterviews = async () => {
    await Promise.all([loadMockDrives(), loadMockInterviews()]);
  };

  useEffect(() => {
    loadDashboard();
    loadMockDrives();
    loadMockInterviews();
    loadChat();
    return () => {
      callActiveRef.current = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      try {
        playbackAudioRef.current?.pause();
      } catch {}
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          discardTurnRef.current = true;
          mediaRecorderRef.current.stop();
        }
      } catch {}
      streamRef.current?.getTracks().forEach((t) => t.stop());
      audioCtxRef.current?.close().catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (callStatus === 'idle') return;
    const t = setInterval(() => setCallSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [callStatus]);

  // Exam lock-down (fullscreen, ESC counting). It must run before the loading return below: hooks have to be called
  // in the same order on every render, or React throws "Rendered more hooks than during the previous render".
  // It reaches handleMockSubmit (defined after that return) through a ref.
  const mockSubmitRef = useRef<((auto?: boolean) => Promise<void>) | null>(null);
  useEffect(() => {
    if (!mockExamActive) {
      window.dispatchEvent(new CustomEvent('cp-exam-lock', { detail: false }));
      return;
    }
    window.dispatchEvent(new CustomEvent('cp-exam-lock', { detail: true }));
    mockEscRef.current = 0;
    mockAutoSubmitRef.current = false;
    setMockEscCount(0);
    setMockEscBanner('');

    if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }

    const recordEscExit = () => {
      if (mockAutoSubmitRef.current) return;
      const now = Date.now();
      if (now - lastEscTsRef.current < 800) return;
      lastEscTsRef.current = now;
      const next = mockEscRef.current + 1;
      mockEscRef.current = next;
      setMockEscCount(next);
      if (next >= 2) {
        mockAutoSubmitRef.current = true;
        setMockEscBanner('2/2 ESC / Fullscreen exits detected! Auto-submitting exam and RED-FLAGGING your attempt...');
        void mockSubmitRef.current?.(true);
      } else {
        setMockEscBanner('Warning 1/2: You pressed ESC or exited Fullscreen! One more ESC will AUTO-SUBMIT and RED-FLAG your exam.');
      }
    };

    const onFsChange = () => {
      if (!document.fullscreenElement && mockExamActive && !mockAutoSubmitRef.current) {
        recordEscExit();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mockExamActive && !mockAutoSubmitRef.current) {
        recordEscExit();
      }
    };

    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('keydown', onKeyDown);
      window.dispatchEvent(new CustomEvent('cp-exam-lock', { detail: false }));
    };
  }, [mockExamActive]);

  // Ed is off limits during a mock exam: hang up any call in progress (the orb is also hidden below).
  const endCallRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (mockExamActive && callActiveRef.current) endCallRef.current();
  }, [mockExamActive]);

  if (loading || !data) {
    return (
      <div className="p-12 flex items-center justify-center text-[#6A6158] gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-brand-ink" /> Loading Student Workspace...
      </div>
    );
  }

  const { profile, summary, skills, tasks, evidence, drives, recentInterviews, applications, appeals, mockAttempts, roleCatalog } =
    data;

  const handleUploadResume = async (e: React.FormEvent) => {
    e.preventDefault();
    const fd = new FormData();
    fd.append('resumeText', resumeDraft);
    const res = await apiRequest('/api/student/resume/upload', { method: 'POST', body: fd });
    setResumeDraft(res.resumeText || resumeDraft);
    showToast('Notes saved!');
    loadDashboard();
  };

  const formatConversationalParagraphs = (raw: string): string[] => {
    if (!raw) return [];
    let txt = raw
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/^\s*\|[\s\-:|]+\|\s*$/gm, '')
      .replace(/^\s*\|/gm, '')
      .replace(/\|\s*$/gm, '')
      .replace(/\s*\|\s*/g, ' — ')
      .replace(/^#{1,6}\s*/gm, '')
      .replace(/\*\*/g, '')
      .replace(/\*([^*\n]+)\*/g, '$1')
      .replace(/__/g, '')
      .replace(/`/g, '')
      .replace(/^\s*[-*•]\s+/gm, '')
      .replace(/^\s*\d+\.\s+/gm, '');
    return txt
      .split(/\n{2,}/)
      .map((p) => p.replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim())
      .filter(Boolean);
  };

  const handleGenerateResume = async () => {
    setGeneratingResume(true);
    try {
      const res = await apiRequest('/api/student/resume/generate', {
        method: 'POST',
        body: JSON.stringify({ draftResumeText: resumeDraft, targetRole: selectedRole }),
      });
      setResumeProvider(res.provider);
      showToast('Your evidence-backed ATS resume is ready!');
      await loadDashboard();
    } catch (err: any) {
      const msg = err?.message || 'Could not generate the resume.';
      if (/consent|AI profiling/i.test(msg)) {
        showToast('Generating an AI resume needs your consent. Opening Privacy settings: turn on "AI profiling".');
        onNavigate('consent');
      } else {
        showToast(msg);
      }
    } finally {
      setGeneratingResume(false);
    }
  };

  const handleAddSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSkillName.trim()) return;
    await apiRequest('/api/student/skills', { method: 'POST', body: JSON.stringify({ name: newSkillName }) });
    setNewSkillName('');
    showToast('Claimed skill added. Attach proof to verify!');
    loadDashboard();
  };

  const handleReverify = async (id: number) => {
    try {
      await apiRequest(`/api/student/skills/${id}/reverify`, { method: 'POST' });
      showToast('Re-verification request sent to your mentor. Track it under Mentor attestations.');
      loadDashboard();
    } catch (err: any) {
      showToast(err?.message || 'Could not request re-verification.');
    }
  };

  const handleSubmitEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    const fd = new FormData();
    fd.append('type', evType);
    fd.append('title', evTitle);
    if (evUrl) fd.append('sourceUrl', evUrl);
    if (evQr) fd.append('qrCodeRef', evQr);
    fd.append(
      'linkedSkills',
      JSON.stringify(
        evSkills
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );
    if (evFile) fd.append('file', evFile);
    if (evFile && evFile.size > 5 * 1024 * 1024) {
      showToast('The file is larger than the 5 MB upload limit.');
      return;
    }
    try {
      await apiRequest('/api/student/evidence', { method: 'POST', body: fd });
    } catch (err: any) {
      showToast(err?.message || 'Upload failed. Nothing was saved.');
      return;
    }
    setEvTitle('');
    setEvUrl('');
    setEvQr('');
    setEvSkills('');
    setEvFile(null);
    (e.target as HTMLFormElement).reset();
    showToast('Evidence submitted. It is now pending verification.');
    setEvidenceVersion((v) => v + 1);
    loadDashboard();
  };

  const handleGenerateTasks = async (role?: string) => {
    try {
      const res = await apiRequest('/api/student/learning-path/generate', {
        method: 'POST',
        body: JSON.stringify({ targetRole: role || selectedRole }),
      });
      showToast(res.message);
      loadDashboard();
    } catch (err: any) {
      showToast(err?.message || 'Could not generate learning tasks.');
    }
  };

  const handleMockRegister = async (mockDriveId: number) => {
    try {
      const res = await apiRequest(`/api/student/mock-drives/${mockDriveId}/register`, { method: 'POST' });
      showToast(res.message);
      await Promise.all([loadMockDrives(), loadDashboard()]);
    } catch (err: any) {
      showToast(err.message);
    }
  };

  const handleMockSubmit = async (flaggedByEsc = false, flaggedByCam = false) => {
    if (!activeMockId) return;
    const currentMock = (mockData?.mockDrives || []).find((m: any) => m.id === activeMockId);
    const codingSubmissions = (currentMock?.codingQuestions || []).map((cq: any, idx: number) => ({
      questionId: cq.id || idx + 1,
      language: 'python',
      code: codingAnswers[idx] ?? cq.starterCode ?? '',
    }));
    const parAnsList = (currentMock?.paragraphQuestions || []).map((_: any, idx: number) => paragraphAnswers[idx] || '');
    const isFlagged = flaggedByEsc || flaggedByCam;
    const procStatus = flaggedByCam ? 'COPY' : flaggedByEsc ? 'RED_FLAGGED' : 'CLEAN';
    try {
      const res = await apiRequest(`/api/student/mock-drives/${activeMockId}/submit`, {
        method: 'POST',
        body: JSON.stringify({
          aptitudeAnswers: aptAnswers,
          machineCode,
          codingSubmissions,
          paragraphAnswers: parAnsList,
          interviewAnswers: interviewAns,
          escCount: flaggedByEsc ? 2 : mockEscRef.current,
          proctoringFlagged: isFlagged,
          proctoringStatus: procStatus,
        }),
      });
      const att = res?.attempt;
      showToast(
        flaggedByCam
          ? 'PROCTOR COPY FLAG: Exam auto-submitted after 3 camera/movement warnings.'
          : flaggedByEsc
          ? 'RED FLAGGED: Exam auto-submitted after 2 ESC / Fullscreen exits.'
          : att
          ? `Scored on-the-spot! Aptitude ${att.aptitude_score}/30 • Machine ${att.machine_score}/20 • AI Interview ${att.interview_score}/20`
          : `Mock Drive scored! Check My Reports for breakdown.`
      );
      setMockExamActive(false);
      setMockEscCount(0);
      setMockEscBanner('');
      mockEscRef.current = 0;
      window.dispatchEvent(new CustomEvent('cp-exam-lock', { detail: false }));
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      }
      await Promise.all([loadMockDrives(), loadDashboard()]);
      onNavigate('reports');
    } catch (err: any) {
      showToast(err.message || 'Submission failed');
    }
  };
  mockSubmitRef.current = handleMockSubmit;

  const handleRaiseAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/student/appeals', {
        method: 'POST',
        body: JSON.stringify({
          driveId: appealDriveId || null,
          reason: appealReason,
          supportingEvidenceUrl: appealEvidenceUrl,
        }),
      });
    } catch (err: any) {
      showToast(err?.message || 'Could not submit the appeal.');
      return;
    }
    setAppealReason('');
    setAppealEvidenceUrl('');
    setAppealDriveId('');
    showToast('Appeal submitted to your T&P Officer.');
    setAppealVersion((v) => v + 1);
    loadDashboard();
  };

  const handleSendChat = async (e: React.FormEvent, preset?: string) => {
    e.preventDefault();
    const msg = (preset ?? chatInput).trim();
    if (!msg) return;
    setChatHistory((prev) => [...prev, { role: 'user', content: msg }]);
    setChatInput('');
    setChatLoading(true);
    try {
      const res = await apiRequest('/api/ai/chat', { method: 'POST', body: JSON.stringify({ message: msg }) });
      setChatHistory((prev) => [...prev, { role: 'assistant', content: res.reply }]);
    } finally {
      setChatLoading(false);
    }
  };

  // Live Voice Call with Ed (Hands-Free Two-Way Call)
  const appendCallLine = (speaker: 'Ed' | 'You', text: string) => {
    if (!text.trim()) return;
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setCallLog((prev) => [...prev, { speaker, text, time }]);
  };

  const stopPlayback = () => {
    if (playbackAudioRef.current) {
      try {
        playbackAudioRef.current.onended = null;
        playbackAudioRef.current.onerror = null;
        playbackAudioRef.current.pause();
      } catch {}
      playbackAudioRef.current = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  };

  const endCallWithEd = () => {
    callActiveRef.current = false;
    discardTurnRef.current = true;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    stopPlayback();
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    } catch {}
    mediaRecorderRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    analyserRef.current = null;
    setCallStatus('idle');
    setMicLevel(0);
    setCallMuted(false);
    callMutedRef.current = false;
  };

  endCallRef.current = endCallWithEd;

  const playEdAudioAndListen = (audioDataUrl: string | null, replyText: string) => {
    if (!callActiveRef.current) return;
    setLastEdAudio(audioDataUrl);
    setCallStatus('speaking');
    stopPlayback();

    const onDone = () => {
      if (callActiveRef.current) beginListeningTurn();
    };

    if (speakerMutedRef.current) {
      setTimeout(onDone, 900);
      return;
    }

    if (audioDataUrl) {
      const audio = new Audio(audioDataUrl);
      playbackAudioRef.current = audio;
      audio.onended = onDone;
      audio.onerror = onDone;
      audio.play().catch(() => {
        if ('speechSynthesis' in window && replyText) {
          const u = new SpeechSynthesisUtterance(replyText);
          u.onend = onDone;
          u.onerror = onDone;
          window.speechSynthesis.speak(u);
        } else {
          onDone();
        }
      });
    } else if ('speechSynthesis' in window && replyText) {
      const u = new SpeechSynthesisUtterance(replyText);
      u.onend = onDone;
      u.onerror = onDone;
      window.speechSynthesis.speak(u);
    } else {
      setTimeout(onDone, 1000);
    }
  };

  const beginListeningTurn = () => {
    const stream = streamRef.current;
    if (!callActiveRef.current || !stream) return;

    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        discardTurnRef.current = true;
        mediaRecorderRef.current.stop();
      }
    } catch {}

    discardTurnRef.current = false;
    setCallStatus('listening');

    const mr = new MediaRecorder(stream);
    audioChunksRef.current = [];
    const turnStartedAt = Date.now();
    let spokeDetected = false;
    let lastSpeechAt = Date.now();

    mr.ondataavailable = (ev) => {
      if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
    };

    mr.onstop = async () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      setMicLevel(0);
      if (discardTurnRef.current || !callActiveRef.current) return;

      const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
      if (blob.size < 1200) {
        beginListeningTurn();
        return;
      }

      setCallStatus('thinking');
      try {
        const fd = new FormData();
        fd.append('audio', blob, 'call-turn.webm');
        const res = await apiRequest('/api/ai/consultant/voice', { method: 'POST', body: fd });
        if (!callActiveRef.current) return;
        if (res.transcript) appendCallLine('You', res.transcript);
        if (res.reply) appendCallLine('Ed', res.reply);
        playEdAudioAndListen(res.audioDataUrl || null, res.reply || '');
      } catch (err: any) {
        showToast(err.message);
        if (callActiveRef.current) beginListeningTurn();
      }
    };

    mediaRecorderRef.current = mr;
    mr.start(250);

    const analyser = analyserRef.current;
    if (analyser) {
      const dataArr = new Uint8Array(analyser.fftSize);
      const tick = () => {
        if (!callActiveRef.current || mr.state !== 'recording') return;
        analyser.getByteTimeDomainData(dataArr);
        let sumSq = 0;
        for (let i = 0; i < dataArr.length; i++) {
          const norm = (dataArr[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / dataArr.length);
        const level = callMutedRef.current ? 0 : Math.min(100, Math.round(rms * 360));
        setMicLevel(level);

        const now = Date.now();
        if (!callMutedRef.current && rms > 0.025) {
          spokeDetected = true;
          lastSpeechAt = now;
        }
        if (spokeDetected && now - lastSpeechAt >= 1350 && now - turnStartedAt >= 900) {
          mr.stop();
          return;
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    }
  };

  const finishSpeakingNow = () => {
    const mr = mediaRecorderRef.current;
    if (mr && mr.state === 'recording') {
      discardTurnRef.current = false;
      mr.stop();
    }
  };

  const interruptEdAndSpeak = () => {
    if (!callActiveRef.current) return;
    stopPlayback();
    beginListeningTurn();
  };

  const toggleCallMicMute = () => {
    const next = !callMutedRef.current;
    callMutedRef.current = next;
    setCallMuted(next);
    streamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const toggleSpeakerMute = () => {
    const next = !speakerMutedRef.current;
    speakerMutedRef.current = next;
    setSpeakerMuted(next);
    if (next) stopPlayback();
  };

  const startCallWithEd = async () => {
    if (callActiveRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;

      callActiveRef.current = true;
      callMutedRef.current = false;
      setCallMuted(false);
      setCallSeconds(0);
      setCallLog([]);
      setCallStatus('connecting');

      const fd = new FormData();
      fd.append('greeting', 'true');
      const res = await apiRequest('/api/ai/consultant/voice', { method: 'POST', body: fd });
      if (!callActiveRef.current) return;
      if (res.reply) appendCallLine('Ed', res.reply);
      playEdAudioAndListen(res.audioDataUrl || null, res.reply || '');
    } catch (err: any) {
      endCallWithEd();
      showToast(err?.message || 'Microphone permission is required to call Ed.');
    }
  };

  const formatCallTime = (secs: number) => {
    const m = String(Math.floor(secs / 60)).padStart(2, '0');
    const s = String(secs % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <div className="space-y-6">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-brand-accent text-brand-accent-on text-sm font-medium shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          {toast}
        </div>
      )}

      {(() => {
        const set = STUDENT_TAB_SETS.find((g) => g.tabs.some((t) => t.id === activePage));
        if (!set || mockExamActive) return null;   // no way out of a running exam through the tabs
        return (
          <div role="tablist" aria-label={set.label} className="flex gap-1 overflow-x-auto p-1 rounded-2xl bg-[#F3EFE7] border border-[#DFD7C8]">
            {set.tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={activePage === t.id}
                onClick={() => onNavigate(t.id)}
                className={`min-h-10 px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap cursor-pointer ${activePage === t.id ? 'bg-brand text-brand-on shadow-sm' : 'text-[#4A433C] hover:bg-[#EAE3D5]'}`}
              >
                {t.label}
              </button>
            ))}
          </div>
        );
      })()}

      {/* S1. DASHBOARD */}
      {activePage === 'dashboard' && <StudentOverview onToast={showToast} onNavigate={onNavigate} />}

      {/* S2. MY PROFILE & RESUME */}
      {(activePage === 'profile' || activePage === 'resume') && (
        <div className="space-y-6">
          {activePage === 'profile' && <ProfileSetupCard onMessage={showToast} />}
          <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-[#17151B]">{data.user.name}</h2>
              <p className="text-xs text-[#6A6158]">
                {data.college?.name} • {profile.branch} • Batch {profile.batch_year} • CGPA {profile.cgpa} • 12th {profile.twelfth_pct ?? 78}% • Backlogs {profile.backlogs}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-right">
                <div className="text-xs text-[#6A6158]">Profile Completeness</div>
                <div className="text-sm font-bold text-brand-accent-ink">{profile.profile_completeness}%</div>
              </div>
              <button
                onClick={() => downloadFile('/api/student/resume/pdf', `${data.user.name.replace(/\s+/g, '_')}_Resume.pdf`)}
                className="px-4 py-2 rounded-xl bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-xs font-semibold flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" /> Download Resume PDF
              </button>
              <button
                onClick={() => downloadFile('/api/student/resume/latex', `${data.user.name.replace(/\s+/g, '_')}_Resume.tex`)}
                className="px-4 py-2 rounded-xl bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[#17151B] text-xs font-semibold flex items-center gap-2 cursor-pointer"
                title="LaTeX source of the same ATS-friendly resume. Compile it on Overleaf or with pdflatex."
              >
                <Download className="w-4 h-4" /> LaTeX (.tex)
              </button>
            </div>
          </div>

          {/* Academic & Interested Role Profile Settings (Synced with Recruiter Search & Drive Eligibility) */}
          {activePage === 'profile' && (<form
            onSubmit={async (e) => {
              e.preventDefault();
              setProfSaving(true);
              try {
                const rolesArr = profRoles.split(',').map((s) => s.trim()).filter(Boolean);
                await apiRequest('/api/student/profile', {
                  method: 'PUT',
                  body: JSON.stringify({
                    branch: profBranch,
                    division: profDiv,
                    batchYear: profYear,
                    cgpa: profCgpa !== '' ? Number(profCgpa) : undefined,
                    twelfthPct: prof12th !== '' ? Number(prof12th) : undefined,
                    backlogs: profBacklogs !== '' ? Number(profBacklogs) : undefined,
                    targetRoles: rolesArr.length ? rolesArr : undefined,
                    address: profAddress,
                    phone: profPhone,
                    email: profEmail,
                    parentPhone: profParentPhone,
                    parentEmail: profParentEmail,
                  }),
                });
                showToast('Profile academic details & interested roles saved and synced!');
                await Promise.all([loadDashboard(), loadMockDrives()]);
              } catch (err: any) {
                showToast(err.message || 'Failed to save profile');
              } finally {
                setProfSaving(false);
              }
            }}
            className="glass-card p-5 rounded-2xl space-y-3"
          >
            <div className="text-sm font-semibold text-[#17151B]">
              Academic &amp; Interested Role Settings (Synced with Recruiter Search &amp; Eligibility)
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-[11px] text-[#6A6158] mb-1">Department / Branch</label>
                <select value={profBranch} onChange={(e) => setProfBranch(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs">
                  <option value="CSE">CSE</option>
                  <option value="IT">IT</option>
                  <option value="AIDS">AIDS</option>
                  <option value="EXTC">EXTC</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6A6158] mb-1">Division</label>
                <select value={profDiv} onChange={(e) => setProfDiv(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs">
                  <option value="A">Div A</option>
                  <option value="B">Div B</option>
                  <option value="C">Div C</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6A6158] mb-1">Batch Year</label>
                <input value={profYear} onChange={(e) => setProfYear(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs" />
              </div>
              <div>
                <label className="block text-[11px] text-[#6A6158] mb-1">Current CGPA (0–10)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="10"
                  value={profCgpa}
                  onChange={(e) => setProfCgpa(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6A6158] mb-1">12th Marks (%)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  value={prof12th}
                  onChange={(e) => setProf12th(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6A6158] mb-1">Active Backlogs</label>
                <input
                  type="number"
                  min="0"
                  value={profBacklogs}
                  onChange={(e) => setProfBacklogs(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6A6158] mb-1">Interested Roles (comma-separated)</label>
                <input
                  type="text"
                  placeholder="Backend Developer, Cloud Engineer"
                  value={profRoles}
                  onChange={(e) => setProfRoles(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6A6158] mb-1">Student Email ID</label>
                <input
                  type="email"
                  placeholder="student@example.test"
                  value={profEmail}
                  onChange={(e) => setProfEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6A6158] mb-1">Student Phone No.</label>
                <input
                  type="tel"
                  placeholder="+91 98XXXXXXXX"
                  value={profPhone}
                  onChange={(e) => setProfPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] text-[#6A6158] mb-1">Residential Address</label>
                <input
                  type="text"
                  placeholder="Full residential address"
                  value={profAddress}
                  onChange={(e) => setProfAddress(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6A6158] mb-1">Parent Phone No.</label>
                <input
                  type="tel"
                  placeholder="+91 98XXXXXXXX"
                  value={profParentPhone}
                  onChange={(e) => setProfParentPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6A6158] mb-1">Parent Email ID</label>
                <input
                  type="email"
                  placeholder="parent@example.com"
                  value={profParentEmail}
                  onChange={(e) => setProfParentEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={profSaving}
                className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {profSaving ? 'Saving...' : 'Save & Sync Profile'}
              </button>
            </div>
          </form>)}

          {activePage === 'profile' && (
            <section aria-labelledby="account-portal-title" className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
              <h3 id="account-portal-title" className="text-sm font-semibold text-[#17151B]">My Account &amp; Portal Settings</h3>
              <AccountSettingsPanel user={{ name: data.user.name, email: data.user.email, roleLabel: 'student', collegeCode: data.college?.code, department: profile.branch }} />
            </section>
          )}

          {activePage === 'resume' && (<div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* One-Click Evidence-Backed Resume Builder (with Optional Import) */}
            <form onSubmit={handleUploadResume} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#17151B] flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-brand-ink" /> One-Click Evidence-Backed Resume Builder
                </h3>
                <button
                  type="button"
                  onClick={handleGenerateResume}
                  disabled={generatingResume}
                  className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold flex items-center gap-2 cursor-pointer"
                >
                  {generatingResume ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  Generate Smart ATS Resume
                </button>
              </div>
              <p className="text-xs text-[#6A6158]">
                Generates a verified, evidence-backed ATS resume directly from your GitHub, LeetCode, projects, and verified skills — no PDF upload required.
              </p>
              {resumeProvider && <div className="text-[11px] text-brand-accent-ink">Resume tailored from your verified skills profile.</div>}

              <details className="pt-2 border-t border-[#DFD7C8] space-y-3">
                <summary className="text-xs font-semibold text-[#4A433C] cursor-pointer select-none">
                  Add Evidence Notes (Optional, text only)
                </summary>
                <div className="pt-2 space-y-3">
                  <textarea
                    rows={5}
                    value={resumeDraft}
                    onChange={(e) => setResumeDraft(e.target.value)}
                    placeholder="Paste optional resume notes or internship details..."
                    className="w-full p-3 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[#17151B] text-xs font-semibold cursor-pointer"
                  >
                    Save Notes
                  </button>
                </div>
              </details>
            </form>

            {/* Groq Generated Resume Preview */}
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#17151B]">AI-Generated Evidence-Backed Resume Preview</h3>
                {profile.generatedResume?.atsScore && (
                  <span className="px-2.5 py-1 rounded-full bg-brand/12 text-brand-ink text-xs font-semibold">
                    ATS Score: {profile.generatedResume.atsScore}/100
                  </span>
                )}
              </div>
              {profile.generatedResume?.summary ? (
                <div className="p-4 rounded-xl bg-[#FFFAF4] text-[#17151B] text-xs space-y-3 max-h-[420px] overflow-y-auto">
                  <div className="border-b pb-2">
                    <div className="text-base font-bold text-[#17151B]">{data.user.name}</div>
                    <div className="text-brand-ink font-medium">{profile.generatedResume.headline}</div>
                  </div>
                  <p className="leading-relaxed">{profile.generatedResume.summary}</p>
                  <div>
                    <div className="font-bold text-[#17151B] uppercase text-[10px]">Verified Skills</div>
                    <div className="text-[#4A433C] mt-0.5">{(profile.generatedResume.verifiedSkills || []).join(' • ')}</div>
                  </div>
                  <div>
                    <div className="font-bold text-[#17151B] uppercase text-[10px]">Verified Projects</div>
                    {(profile.generatedResume.projects || []).map((p: any, i: number) => (
                      <div key={i} className="mt-1">
                        <div className="font-semibold">
                          {p.title} <span className="text-brand-accent-ink">[{p.verificationBadge}]</span>
                        </div>
                        <ul className="list-disc ml-4">
                          {(p.highlights || []).map((h: string, j: number) => (
                            <li key={j}>{h}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                  {profile.generatedResume.improvementTips?.length > 0 && (
                    <div className="p-2 rounded bg-[#F3EFE7] text-[#17151B]">
                      <strong>AI Tips:</strong> {profile.generatedResume.improvementTips.join(' ')}
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-8 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-center text-xs text-[#6A6158]">
                  Click <strong>Generate Smart ATS Resume</strong> to build a polished resume directly from your verified skills, GitHub repos &amp; uploaded draft.
                </div>
              )}
            </div>
          </div>)}

          {activePage === 'resume' && <ProfileResumeCard showToast={showToast} onChanged={loadDashboard} />}
        </div>
      )}

      {/* S3. EVIDENCE CENTRE */}
      {activePage === 'evidence' && (
        <div className="space-y-6">
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-[#17151B] font-medium">
              Connected Sources:{' '}
              <span className="text-brand-accent-ink">
                GitHub account ({profile.github_connected ? `connected as @${profile.github_username}` : 'not connected'})
              </span>
            </div>
            <div className="text-xs text-[#6A6158]">No GitHub? Submit Certificates (QR/URL), Lab Work, Competitions, or Private Projects.</div>
          </div>

          <form onSubmit={handleSubmitEvidence} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
            <h3 className="text-sm font-semibold text-[#17151B]">
              Upload Certificate, Marksheet, Lab Work or Any Document (Verified by College Admin & T&P)
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <select
                value={evType}
                onChange={(e) => setEvType(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
              >
                <option value="certificate">Certificate (PDF / Image / URL)</option>
                <option value="marksheet">Marksheet / Academic Transcript</option>
                <option value="other_document">Any Other Document (Offer Letter, ID, NOC)</option>
                <option value="github_repo">GitHub Repository (Read-only)</option>
                <option value="lab_work">Academic Lab Work</option>
                <option value="competition">Hackathon / Competition Proof</option>
                <option value="private_project">Private Project (Mentor Attestation)</option>
              </select>
              <input
                type="text"
                required
                placeholder="Document / Certificate Title"
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
              />
              <input
                type="text"
                placeholder="Google Drive / Verification / GitHub URL"
                value={evUrl}
                onChange={(e) => setEvUrl(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
              />
              <input
                type="text"
                placeholder="QR / Credential ID (optional)"
                value={evQr}
                onChange={(e) => setEvQr(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
              />
              <input
                type="text"
                placeholder="Linked Skills (comma-separated, e.g. Python, SQL)"
                value={evSkills}
                onChange={(e) => setEvSkills(e.target.value)}
                className="md:col-span-2 px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
              />
            </div>

            <div className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex flex-wrap items-center justify-between gap-3">
              <label className="text-xs text-[#4A433C] flex items-center gap-2">
                <Upload className="w-4 h-4 text-brand-ink" />
                Attach File (PDF, PNG, JPG, DOC, TXT — max 5 MB):
              </label>
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.txt,.md"
                onChange={(e) => setEvFile(e.target.files?.[0] || null)}
                className="text-xs text-[#4A433C] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-brand file:text-white cursor-pointer"
              />
            </div>

            <button type="submit" className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold cursor-pointer">
              Upload & Submit for Verification
            </button>
          </form>

          <EvidenceTracker onToast={showToast} onNavigate={onNavigate} refreshKey={evidenceVersion} />
        </div>
      )}

      {/* S4. MY SKILLS */}
      {activePage === 'skills' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {['All', 'Verified', 'Evidence-linked', 'Observed', 'Claimed', 'Expired'].map((st) => (
                <button
                  key={st}
                  onClick={() => setSkillFilter(st)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                    skillFilter === st ? 'bg-brand text-brand-on' : 'bg-[#FFFAF4] border border-[#DFD7C8] text-[#4A433C]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <form onSubmit={handleAddSkill} className="flex gap-2">
              <input
                type="text"
                placeholder="Add claimed skill (e.g. Redis)"
                value={newSkillName}
                onChange={(e) => setNewSkillName(e.target.value)}
                className="px-3 py-1.5 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
              />
              <button type="submit" className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium flex items-center gap-1 cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> Add Claimed
              </button>
            </form>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {skills
              .filter((s: any) => skillFilter === 'All' || s.state === skillFilter)
              .map((s: any) => (
                <div key={s.id} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-base font-bold text-[#17151B]">{s.name}</span>
                    <span
                      className={`semantic-status-label px-2.5 py-0.5 rounded-full font-semibold ${
                        s.state === 'Verified'
                          ? 'semantic-status-surface--success'
                          : s.state === 'Expired'
                          ? 'semantic-status-surface--error'
                          : 'semantic-status-surface--neutral'
                      }`}
                    >
                      {s.state}
                    </span>
                  </div>
                  <div className="text-xs text-[#6A6158]">
                    Source: {s.source} • Confidence: <strong className="text-[#2D2824]">{s.confidence}%</strong>
                    {s.proficiency_level && (
                      <>
                        {' '}• Proficiency: <strong className="text-[#2D2824]">{s.proficiency_level}</strong>
                      </>
                    )}
                  </div>
                  {s.verified_by && s.state === 'Verified' && (
                    <div className="text-[11px] text-[#6A6158]">
                      Verified by {s.verified_by}
                      {s.verified_at ? ` on ${s.verified_at}` : ''}
                    </div>
                  )}
                  <div className="text-xs text-[#4A433C]">{s.explanation}</div>
                  <div className="text-[11px] text-[#7E746A] flex justify-between pt-1">
                    <span>Standards mapping: see Portable credentials below</span>
                    <span>Expires: {s.expires_at || 'N/A'}</span>
                  </div>
                  {s.state === 'Expired' && (
                    <button
                      onClick={() => handleReverify(s.id)}
                      className="w-full mt-2 py-1.5 rounded-lg bg-brand/12 hover:bg-brand/20 border border-brand/35 text-brand-ink text-xs font-medium flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Request Re-verification
                    </button>
                  )}
                </div>
              ))}
          </div>

          <SkillInventory key={evidenceVersion} />

          <StudentAttestations onToast={showToast} onChanged={loadDashboard} />
        </div>
      )}

      {/* S5. TARGET ROLE & SKILL GAP (server-computed; same definition as every other view) */}
      {activePage === 'skills' && <div className="px-1"><StudentCredentialsPanel onMessage={showToast} /></div>}
      {activePage === 'target_roles' && <TargetRolesPage onToast={showToast} onNavigate={onNavigate} onChanged={loadDashboard} />}
      {activePage === 'target_companies' && <div className="px-1"><TargetCompaniesPanel onMessage={showToast} /></div>}
      {activePage === 'company_fit' && <CompanyFitPage onToast={showToast} onNavigate={onNavigate} />}
      {activePage === 'gap' && <SkillsGapPage view="gap" onToast={showToast} onNavigate={onNavigate} onGenerateTasks={handleGenerateTasks} />}
      {activePage === 'recommendations' && <SkillsGapPage view="recommendations" onToast={showToast} onNavigate={onNavigate} onGenerateTasks={handleGenerateTasks} />}

      {/* HOME extras */}
      {activePage === 'upcoming' && <StudentUpcoming onToast={showToast} onNavigate={onNavigate} />}

      {/* EVENTS (no backend yet: shows the missing integration instead of invented data) */}
      {['events', 'event_registrations', 'event_history'].includes(activePage) && <StudentEvents view={activePage} onToast={showToast} onNavigate={onNavigate} />}

      {/* LEARNING extras */}
      {activePage === 'workshops' && <StudentWorkshops onToast={showToast} onNavigate={onNavigate} />}
      {activePage === 'learning_path' && <StudentTasksPage mode="path" onToast={showToast} onChanged={loadDashboard} onGenerate={handleGenerateTasks} />}

      {/* S6. LEARNING TASKS (mentor-assigned + learning path) */}
      {activePage === 'learning' && <StudentTasksPage mode="tasks" onToast={showToast} onChanged={loadDashboard} onGenerate={handleGenerateTasks} />}

      {/* S7. MOCK DRIVE */}
      {(activePage === 'mock' || activePage === 'mock_ai') && mockData && (
        <div className="space-y-5">
          {/* Mock drives grouped by academic year / month, with eligibility basis, registration and attendance */}
          {!mockExamActive && activePage === 'mock' && (
            <MockDriveBoard
              mockData={mockData}
              activeId={activeMockId}
              onRegister={(id) => void handleMockRegister(id)}
              onOpen={(id) => {
                setActiveMockId(id);
                setMockExamActive(true);
              }}
            />
          )}

          {!mockExamActive && activePage === 'mock_ai' && (
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-[#17151B]">AI interviews in your mock drives</h3>
                <p className="text-xs text-[#6A6158]">Each AI mock interview belongs to a college mock drive. Register for the drive on the Aptitude page, then attempt its interview here. Feedback and reports are under Reports &amp; History.</p>
              </div>
              {(mockData.mockDrives || []).filter((md: any) => md.aiInterview).length === 0 && mockInterviewTests.length === 0 && (
                <div className="p-6 rounded-xl border border-dashed border-[#CFC4B2] text-center text-xs text-[#6A6158]">No AI mock interviews have been scheduled for you yet.</div>
              )}
              {(mockData.mockDrives || []).filter((md: any) => md.aiInterview).map((md: any) => (
                <details key={md.id} className="rounded-xl border border-[#DFD7C8] bg-[#F3EFE7] p-3">
                  <summary className="text-xs font-semibold text-[#17151B] cursor-pointer">{md.title} • {md.scheduledDate}</summary>
                  <div className="pt-3">
                    <DriveAiInterview
                      test={md.aiInterview}
                      hasResume={Boolean(profile?.resume_text || profile?.resume_file_url)}
                      cameraAllowed={profile?.cameraProctoringAllowed !== false}
                      showToast={showToast}
                      onChanged={reloadInterviews}
                      onGoToProfile={() => onNavigate('resume')}
                    />
                  </div>
                </details>
              ))}
            </div>
          )}

          {!mockExamActive && activePage === 'mock_ai' && mockInterviewTests.length > 0 && (
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-[#17151B]">Other AI interviews scheduled by your T&amp;P Officer</h3>
                <p className="text-xs text-[#6A6158]">Not tied to a mock drive. New AI interviews appear inside the drive they belong to.</p>
              </div>
              {mockInterviewTests.map((t: any) => (
                <details key={t.id} className="rounded-xl border border-[#DFD7C8] bg-[#F3EFE7] p-3">
                  <summary className="text-xs font-semibold text-[#17151B] cursor-pointer">{t.title} • {t.scheduled_at}</summary>
                  <div className="pt-3">
                    <DriveAiInterview
                      test={t}
                      hasResume={Boolean(profile?.resume_text || profile?.resume_file_url)}
                      cameraAllowed={profile?.cameraProctoringAllowed !== false}
                      showToast={showToast}
                      onChanged={reloadInterviews}
                      onGoToProfile={() => onNavigate('resume')}
                    />
                  </div>
                </details>
              ))}
            </div>
          )}

          {mockExamActive && mockEscBanner && (
            <div className="p-4 rounded-2xl bg-rose-600/20 border-2 border-rose-500 text-rose-200 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs font-bold">{mockEscBanner} (ESC Count: {mockEscCount}/2)</div>
              <button
                onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})}
                className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer"
              >
                Re-enter Fullscreen
              </button>
            </div>
          )}

          {(() => {
            const activeMock = (mockData.mockDrives || []).find((m: any) => m.id === activeMockId);
            if (!activeMock || !mockExamActive) return null;
            return (
              <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
                {profile?.cameraProctoringAllowed !== false ? (
                  <InterviewProctorCamera
                    active={mockExamActive}
                    testId={activeMock.id}
                    onWarning={(cnt, reason) => showToast(`Camera Proctoring Warning ${cnt}/3: ${reason}`)}
                    onAutoSubmitCopy={(_cnt, reason) => {
                      showToast(`Camera Violation (${reason}) — Auto-submitting & marking COPY!`);
                      void handleMockSubmit(false, true);
                    }}
                  />
                ) : (
                  <div className="p-3 rounded-xl bg-emerald-600/10 border border-emerald-600/30 text-xs text-emerald-700 font-semibold">
                    Non-Camera Mode Active (Under-18 / Minor Protection — behavioural camera monitoring is disabled until guardian consent is verified).
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DFD7C8] pb-3">
                  <div>
                    <h3 className="text-base font-bold text-[#17151B]">
                      {activeMock.title} ({activeMock.roundsCount || 3} Rounds)
                    </h3>
                    <p className="text-xs text-[#6A6158]">
                      Schedule: {activeMock.scheduledDate} at {activeMock.scheduledTime || '10:00 AM'} • Duration: {activeMock.durationMinutes || 60} mins
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(['aptitude', 'machine', 'interview'] as const).map((r) => (
                      <button
                        key={r}
                        onClick={() => setMockRound(r)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                          mockRound === r ? 'bg-brand text-brand-on' : 'bg-[#EAE3D5] text-[#4A433C]'
                        }`}
                      >
                        {r === 'aptitude' ? '1. MCQ / Aptitude' : r === 'machine' ? '2. Coding & Machine' : '3. Paragraph & Interview'}
                      </button>
                    ))}
                  </div>
                </div>

                {mockRound === 'aptitude' && (
                  <div className="space-y-4">
                    {(activeMock.aptitudeQuestions || []).map((q: any, idx: number) => (
                      <div key={idx} className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
                        <div className="text-sm font-medium text-[#17151B]">
                          Q{idx + 1}. {q.q} <span className="text-xs text-brand-ink">[{q.topic}]</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {(q.options || []).map((opt: string, oIdx: number) => (
                            <label
                              key={oIdx}
                              className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 cursor-pointer ${
                                aptAnswers[idx] === oIdx
                                  ? 'bg-brand/12 border-brand text-white'
                                  : 'bg-[#FFFAF4] border-[#DFD7C8] text-[#4A433C]'
                              }`}
                            >
                              <input
                                type="radio"
                                name={`apt-${idx}`}
                                checked={aptAnswers[idx] === oIdx}
                                onChange={() => setAptAnswers((p) => ({ ...p, [idx]: oIdx }))}
                              />
                              {opt}
                            </label>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {mockRound === 'machine' && (
                  <div className="space-y-3">
                    {(activeMock.machineQuestions || []).map((mq: any) => (
                      <div key={mq.id} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-xs">
                        <div className="font-semibold text-[#17151B]">
                          {mq.title} ({mq.marks} marks)
                        </div>
                        <div className="text-[#6A6158] mt-1">{mq.prompt}</div>
                      </div>
                    ))}
                    <CodeEditor
                      ariaLabel="Machine round code"
                      height={300}
                      language={
                        /\b(sql|select|query|postgres)/i.test(
                          (activeMock.machineQuestions || []).map((mq: any) => `${mq.title} ${mq.prompt}`).join(' ') + ' ' + machineCode,
                        )
                          ? 'sql'
                          : 'python'
                      }
                      value={machineCode}
                      onChange={setMachineCode}
                    />
                    {(activeMock.codingQuestions || []).length > 0 && (
                      <div className="space-y-3 pt-2 border-t border-[#DFD7C8]">
                        <div className="text-xs font-bold text-brand-ink">AI-Generated Coding Assessment Questions</div>
                        {(activeMock.codingQuestions || []).map((cq: any, idx: number) => (
                          <div key={cq.id || idx} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2 text-xs">
                            <div className="font-semibold text-[#17151B]">{cq.title} ({cq.difficulty})</div>
                            <div className="text-[#4A433C]">{cq.prompt}</div>
                            {cq.sampleInput && (
                              <div className="text-[11px] font-mono text-[#6A6158]">Sample: {cq.sampleInput} → {cq.sampleOutput}</div>
                            )}
                            <CodeEditor
                              ariaLabel={`Code for coding question ${idx + 1}`}
                              height={220}
                              language="python"
                              value={codingAnswers[idx] ?? cq.starterCode ?? ''}
                              onChange={(v) => setCodingAnswers((prev) => ({ ...prev, [idx]: v }))}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {mockRound === 'interview' && (
                  <div className="space-y-4">
                    {(activeMock.paragraphQuestions || []).length > 0 && (
                      <div className="space-y-3 pb-3 border-b border-[#DFD7C8]">
                        <div className="text-xs font-bold text-brand-ink">Paragraph / Descriptive Questions</div>
                        {(activeMock.paragraphQuestions || []).map((pq: any, idx: number) => (
                          <div key={pq.id || idx} className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
                            <div className="text-sm font-semibold text-[#17151B]">
                              P{idx + 1}. {pq.title} ({pq.maxMarks || 15} marks)
                            </div>
                            <div className="text-xs text-[#4A433C]">{pq.prompt}</div>
                            <textarea
                              rows={4}
                              placeholder="Write your detailed paragraph response..."
                              value={paragraphAnswers[idx] || ''}
                              onChange={(e) => setParagraphAnswers({ ...paragraphAnswers, [idx]: e.target.value })}
                              className="w-full p-2.5 rounded-lg bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
                            />
                          </div>
                        ))}
                      </div>
                    )}
                    {(activeMock.interviewQuestions || []).map((iq: string, idx: number) => (
                      <div key={idx} className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
                        <div className="text-sm font-medium text-[#17151B]">
                          Q{idx + 1}. {iq}
                        </div>
                        <textarea
                          rows={2}
                          placeholder="Type your structured technical answer..."
                          value={interviewAns[idx] || ''}
                          onChange={(e) => {
                            const copy = [...interviewAns];
                            copy[idx] = e.target.value;
                            setInterviewAns(copy);
                          }}
                          className="w-full p-2.5 rounded-lg bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
                        />
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex justify-end pt-2">
                  <button
                    onClick={() => void handleMockSubmit(false)}
                    className="px-5 py-2.5 rounded-xl bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-sm font-semibold cursor-pointer"
                  >
                    Submit All Rounds &amp; Exit Exam
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* S8. MY PROGRESS */}
      {activePage === 'reports' && (
        <div className="space-y-5">
          <ProgressPage onToast={showToast} onNavigate={onNavigate} />
          <LeaderboardsPanel />
        </div>
      )}

      {activePage === 'leaderboards' && <LeaderboardsPanel />}

      {/* S9. RECRUITMENT DRIVES & ELIGIBILITY */}
      {activePage === 'drives' && <PlacementsPage view="available" onToast={showToast} onNavigate={onNavigate} />}
      {activePage === 'eligibility' && <PlacementsPage view="eligibility" onToast={showToast} onNavigate={onNavigate} />}
      {activePage === 'applications' && <PlacementsPage view="applications" onToast={showToast} onNavigate={onNavigate} />}
      {activePage === 'outcomes' && <PlacementsPage view="outcomes" onToast={showToast} onNavigate={onNavigate} />}

      {/* S10. APPEALS */}
      {activePage === 'appeals' && (
        <div className="space-y-5">
          <form onSubmit={handleRaiseAppeal} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
            <h3 className="text-sm font-semibold text-[#17151B]">Raise an eligibility appeal (evidence decisions are appealed from the Evidence Centre)</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <select
                value={appealDriveId}
                onChange={(e) => setAppealDriveId(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
              >
                <option value="">General Skill / Eligibility Appeal</option>
                {drives.map((d: any) => (
                  <option key={d.id} value={d.id}>
                    {d.company_name} — {d.role_title}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Supporting Evidence URL (GitHub / Certificate)"
                value={appealEvidenceUrl}
                onChange={(e) => setAppealEvidenceUrl(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
              />
            </div>
            <textarea
              rows={3}
              required
              placeholder="Explain why you qualify or attach updated verification proof..."
              value={appealReason}
              onChange={(e) => setAppealReason(e.target.value)}
              className="w-full p-3 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
            />
            <button type="submit" className="px-4 py-2 rounded-xl bg-brand text-brand-on text-xs font-semibold cursor-pointer">
              Submit Appeal
            </button>
          </form>

          <AppealsList onToast={showToast} onNavigate={onNavigate} refreshKey={appealVersion} />
        </div>
      )}

      {/* New student workspace pages */}
      {activePage === 'coding' && <StudentCoding onToast={showToast} onNavigate={onNavigate} />}
      {activePage === 'assessments' && <AssessmentHistoryPage onToast={showToast} onNavigate={onNavigate} />}
      {activePage === 'mentorship' && (
        <div className="space-y-5">
          <MentorshipPage onToast={showToast} onNavigate={onNavigate} />
          <SupportPage onToast={showToast} onNavigate={onNavigate} />
        </div>
      )}
      {activePage === 'evaluations' && <EvaluationsPage onToast={showToast} onNavigate={onNavigate} />}
      {activePage === 'support' && <SupportPage onToast={showToast} onNavigate={onNavigate} />}
      {activePage === 'notifications' && <NotificationsPage onToast={showToast} onNavigate={onNavigate} />}

      {/* S11. MY PROJECTS (GITHUB LIVE VERIFICATION) */}
      {activePage === 'projects' && (
        <div className="space-y-6">
          <GitHubOwnership username={profile.github_username} verifiedUsername={profile.github_verified_username} onMessage={showToast} onDone={loadDashboard} />
          <LeetCodeSync initialUsername={profile.leetcode_username || ''} solved={profile.leetcode_solved} source={profile.leetcode_source} syncedAt={profile.leetcode_synced_at} onMessage={showToast} onDone={loadDashboard} />
          <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#17151B]">Link GitHub Profile &amp; Sync Languages</h3>
                <p className="text-xs text-[#6A6158] mt-0.5">
                  Add your GitHub profile URL so T&amp;P Officers see your full GitHub profile, repositories, and all languages you use.
                </p>
              </div>
              {profile.github_username && (
                <span className="px-2.5 py-1 rounded-full bg-brand-accent/12 text-brand-accent-ink text-xs font-semibold">
                  Linked: @{profile.github_username}
                </span>
              )}
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const val = ghProfileInput.trim() || (profile.github_username ? `https://github.com/${profile.github_username}` : '');
                if (!val) return;
                setGhProfileSaving(true);
                try {
                  const res = await apiRequest<any>('/api/student/github/profile', {
                    method: 'POST',
                    body: JSON.stringify({ profileUrl: val }),
                  });
                  setGhProfileData(res.profile);
                  showToast(res.message || 'GitHub profile linked!');
                  loadDashboard();
                } catch (err: any) {
                  showToast(err.message || 'Could not link GitHub profile.');
                } finally {
                  setGhProfileSaving(false);
                }
              }}
              className="flex flex-wrap gap-2"
            >
              <input
                type="text"
                value={ghProfileInput || (profile.github_username ? `https://github.com/${profile.github_username}` : '')}
                onChange={(e) => setGhProfileInput(e.target.value)}
                placeholder="https://github.com/your-username"
                className="flex-1 min-w-[240px] px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
              />
              <button
                type="submit"
                disabled={ghProfileSaving}
                className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {ghProfileSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                {ghProfileSaving ? 'Syncing Profile...' : 'Save & Sync GitHub Profile'}
              </button>
            </form>

            {(() => {
              const ghProf =
                ghProfileData ||
                evidence.find((e: any) => e.type === 'github_profile' && e.githubAnalysis)?.githubAnalysis;
              if (!ghProf || !ghProf.username) return null;
              return (
                <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      {ghProf.avatarUrl && (
                        <img src={ghProf.avatarUrl} alt={ghProf.username} className="w-10 h-10 rounded-full border border-[#CFC4B2]" />
                      )}
                      <div>
                        <div className="text-sm font-bold text-[#17151B]">
                          {ghProf.name} <span className="text-[#6A6158] font-normal">(@{ghProf.username})</span>
                        </div>
                        {ghProf.bio && <div className="text-[#4A433C]">{ghProf.bio}</div>}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      <span className="px-2.5 py-1 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">Repos: <strong>{ghProf.publicRepos ?? 0}</strong></span>
                      <span className="px-2.5 py-1 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">Stars: <strong>{ghProf.totalStars ?? 0}</strong></span>
                      <span className="px-2.5 py-1 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">Followers: <strong>{ghProf.followers ?? 0}</strong></span>
                    </div>
                  </div>
                  {(ghProf.languages?.length || 0) > 0 && (
                    <div>
                      <div className="text-[10px] font-bold uppercase text-[#6A6158] mb-1">Languages Used Across Repositories</div>
                      <div className="flex flex-wrap gap-1.5">
                        {ghProf.languages.map((l: any, idx: number) => (
                          <span key={idx} className="px-2.5 py-1 rounded-full bg-brand-accent/12 text-brand-accent-ink text-[11px] font-medium">
                            {l.name} ({l.percentage}%)
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          <GitHubInspector
            initialUrl={profile.github_project_url || 'https://github.com/expressjs/express'}
            studentUsername={profile.github_username || ''}
            title="My Projects — Live GitHub Verification, Contributors & Main Branch Commit Analysis"
            showProfileVerifier={false}
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {evidence
              .filter((e: any) => e.type === 'github_repo' || e.type === 'private_project')
              .map((p: any) => (
                <div key={p.id} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-bold text-[#17151B]">{p.title}</span>
                    <span className="semantic-status-label semantic-status-surface--neutral text-[11px] px-2 py-0.5 rounded">{p.security_scan_status}</span>
                  </div>
                  <div className="text-xs text-[#6A6158]">NDA Declared: {p.nda_declared ? 'Yes (Protected from Recruiter code view)' : 'Public / Open'}</div>
                  <button
                    onClick={async () => {
                      await apiRequest(`/api/student/projects/${p.id}/nda`, {
                        method: 'PUT',
                        body: JSON.stringify({ ndaDeclared: !p.nda_declared }),
                      });
                      loadDashboard();
                    }}
                    className="px-3 py-1 rounded-lg bg-[#EAE3D5] hover:bg-[#DFD7C8] text-xs text-[#2D2824] cursor-pointer"
                  >
                    Toggle NDA Scope
                  </button>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* S12. PRIVACY & CONSENT CENTRE */}
      {activePage === 'privacy' && <StudentPrivacyPanel view="settings" onMessage={showToast} />}
      {activePage === 'consent' && <StudentPrivacyPanel view="consent" onMessage={showToast} />}
      {activePage === 'recruiter_access' && <StudentPrivacyPanel view="recruiter" onMessage={showToast} />}

      {/* S13. ED CHAT (CONVERSATIONAL MENTOR) */}
      {activePage === 'chatbot' && (
        <div className="rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4] flex flex-col h-[72vh]">
          <div className="px-5 py-3.5 border-b border-[#DFD7C8] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#17151B] flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-brand-ink" /> Ed Chat — Study &amp; Placement Mentor
              </h3>
              <p className="text-[11px] text-[#6A6158]">
                Chat with Ed like a personal mentor about your skills, study routine, or upcoming interviews.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['Give me a 7-day SQL improvement plan', 'How can I boost my resume score?', 'Give me 2 quick SQL interview tips'].map(
                (q) => (
                  <button
                    key={q}
                    onClick={(e) => handleSendChat(e, q)}
                    className="px-2.5 py-1 rounded-lg bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[11px] text-[#4A433C] cursor-pointer"
                  >
                    {q}
                  </button>
                )
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {chatHistory.length === 0 && (
              <div className="text-center text-xs text-[#6A6158] py-12">
                Hey! I&apos;m Ed. Send me a message below to talk through your study schedule, SQL or DSA gaps, or interview prep.
              </div>
            )}
            {chatHistory.map((m, i) => (
              <div key={i} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                <span className={`text-[10px] font-semibold mb-1 px-1 ${m.role === 'user' ? 'text-brand-ink' : 'text-brand-accent-ink'}`}>
                  {m.role === 'user' ? 'You' : 'Ed'}
                </span>
                <div
                  className={`max-w-[78%] px-4 py-3 rounded-2xl text-[13px] leading-relaxed space-y-2.5 ${
                    m.role === 'user' ? 'bg-brand text-brand-on' : 'bg-[#F3EFE7] border border-[#DFD7C8] text-[#17151B]'
                  }`}
                >
                  {m.role === 'user' ? (
                    <p>{m.content}</p>
                  ) : (
                    formatConversationalParagraphs(m.content).map((para, pIdx) => (
                      <p key={pIdx} className="leading-relaxed">
                        {para}
                      </p>
                    ))
                  )}
                </div>
              </div>
            ))}
            {chatLoading && (
              <div className="flex items-center gap-2 text-xs text-[#6A6158]">
                <Loader2 className="w-4 h-4 animate-spin text-brand-ink" /> Ed is typing...
              </div>
            )}
          </div>

          <form onSubmit={handleSendChat} className="p-4 border-t border-[#DFD7C8] flex gap-2">
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Message Ed..."
              className="flex-1 px-4 py-2.5 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B] focus:outline-none focus:border-brand"
            />
            <button
              type="submit"
              disabled={chatLoading}
              className="px-5 py-2.5 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-sm font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Send className="w-4 h-4" /> Send
            </button>
          </form>
        </div>
      )}

      {/* S14. LIVE VOICE CALL WITH ED (REVOLVING GEMINI/CHATGPT-STYLE ORB — NO TEXT BOX) */}
      {activePage === 'consultant' && (
        <div className="max-w-3xl mx-auto space-y-5">
          {/* Phone Call Stage */}
          <div className="rounded-3xl border border-[#DFD7C8] bg-[#17151B] text-[#FFFAF4] p-8 shadow-xl flex flex-col items-center justify-between min-h-[450px] relative overflow-hidden">
            {/* Top Status Strip */}
            <div className="w-full flex items-center justify-between text-xs z-10">
              <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#24202B] border border-[#363040] text-[#D8D1C7]">
                <span
                  className={`w-2 h-2 rounded-full ${
                    callStatus === 'idle'
                      ? 'bg-[#8C8277]'
                      : callStatus === 'listening'
                      ? 'bg-brand-accent animate-ping'
                      : 'bg-brand animate-pulse'
                  }`}
                />
                {callStatus === 'idle'
                  ? 'Ed • Ready to Talk'
                  : callStatus === 'connecting'
                  ? 'Connecting to Ed...'
                  : callStatus === 'listening'
                  ? callMuted
                    ? 'Mic Muted — Listening Paused'
                    : 'Ed is Listening...'
                  : callStatus === 'thinking'
                  ? 'Ed is Thinking...'
                  : 'Ed is Speaking...'}
              </span>
              <span className="font-mono text-xs text-brand font-semibold">
                {callStatus === 'idle' ? 'ED VOICE' : formatCallTime(callSeconds)}
              </span>
            </div>

            {/* Revolving ChatGPT / Gemini Style Glowing Ed Orb */}
            <div className="my-8 flex flex-col items-center space-y-6 z-10">
              <div className="relative w-44 h-44 flex items-center justify-center">
                {/* Outer Revolving Energy Halo */}
                <div
                  className={`absolute inset-0 rounded-full ed-orb-ring-rev opacity-80 blur-[1px]`}
                  style={{
                    background:
                      callStatus === 'listening' && !callMuted
                        ? 'conic-gradient(from 0deg, var(--brand-accent), var(--brand), transparent, var(--brand-accent))'
                        : 'conic-gradient(from 0deg, var(--brand), var(--brand-ink), var(--brand-accent), transparent, var(--brand))',
                    padding: '2px',
                    transform:
                      callStatus === 'listening' && !callMuted
                        ? `scale(${1 + Math.min(0.28, micLevel / 180)})`
                        : undefined,
                  }}
                />
                {/* Soft Outer Glow */}
                <div
                  className="absolute inset-2 rounded-full blur-xl opacity-55 transition-transform duration-150"
                  style={{
                    background:
                      callStatus === 'listening' && !callMuted
                        ? 'radial-gradient(circle, color-mix(in srgb, var(--brand-accent) 70%, transparent) 0%, color-mix(in srgb, var(--brand) 35%, transparent) 60%, transparent 100%)'
                        : 'radial-gradient(circle, color-mix(in srgb, var(--brand) 75%, transparent) 0%, color-mix(in srgb, var(--brand-ink) 40%, transparent) 60%, transparent 100%)',
                    transform:
                      callStatus === 'listening' && !callMuted
                        ? `scale(${1 + Math.min(0.35, micLevel / 130)})`
                        : callStatus === 'speaking'
                        ? 'scale(1.18)'
                        : 'scale(1)',
                  }}
                />
                {/* Main Revolving Liquid Gradient Sphere */}
                <div
                  className={`relative w-32 h-32 shadow-2xl flex items-center justify-center overflow-hidden border border-white/25 transition-transform duration-150 ${
                    callStatus === 'speaking' || callStatus === 'thinking' || callStatus === 'connecting'
                      ? 'ed-orb-spin-fast'
                      : 'ed-orb-spin-slow'
                  }`}
                  style={{
                    background:
                      callStatus === 'listening' && !callMuted
                        ? 'conic-gradient(from 45deg, var(--brand-accent) 0%, color-mix(in srgb, var(--brand-accent) 55%, white) 28%, var(--brand) 58%, #17151B 82%, var(--brand-accent) 100%)'
                        : 'conic-gradient(from 0deg, var(--brand) 0%, color-mix(in srgb, var(--brand) 60%, white) 25%, var(--brand-accent) 52%, var(--brand-ink) 78%, var(--brand) 100%)',
                    transform:
                      callStatus === 'listening' && !callMuted
                        ? `scale(${1 + Math.min(0.22, micLevel / 190)})`
                        : undefined,
                  }}
                >
                  {/* Inner Luminous Highlight Swirl */}
                  <div
                    className="w-20 h-20 rounded-full blur-md opacity-75"
                    style={{
                      background: 'radial-gradient(circle at 30% 30%, #FFFAF4 0%, transparent 70%)',
                    }}
                  />
                </div>
                {/* Crisp Center Label (non-rotating so Ed stays readable!) */}
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  {callStatus === 'thinking' || callStatus === 'connecting' ? (
                    <Loader2 className="w-7 h-7 animate-spin text-white drop-shadow" />
                  ) : (
                    <span className="text-2xl font-extrabold tracking-tight text-white drop-shadow-md">Ed</span>
                  )}
                </div>
              </div>

              {/* Animated Equalizer Bars while Ed is Speaking or Listening */}
              {callStatus !== 'idle' && (
                <div className="flex items-center justify-center gap-1.5 h-6">
                  {[0, 120, 240, 80, 180].map((delay, idx) => (
                    <span
                      key={idx}
                      className={`w-1.5 rounded-full origin-center ${
                        callStatus === 'speaking'
                          ? 'bg-brand h-6 ed-voice-bar'
                          : callStatus === 'listening' && !callMuted
                          ? 'bg-brand-accent transition-all duration-75'
                          : 'bg-[#4A433C] h-2'
                      }`}
                      style={
                        callStatus === 'speaking'
                          ? { animationDelay: `${delay}ms` }
                          : callStatus === 'listening' && !callMuted
                          ? { height: `${Math.max(6, Math.min(24, 6 + micLevel * (idx % 2 === 0 ? 0.25 : 0.16)))}px` }
                          : undefined
                      }
                    />
                  ))}
                </div>
              )}

              <div className="text-center space-y-1">
                <h3 className="text-xl font-extrabold text-[#FFFAF4]">Ed — Voice Mentor</h3>
                <p className="text-xs text-[#B8AFA6] max-w-md">
                  {callStatus === 'idle'
                    ? 'Tap Call Ed to start a real-time hands-free voice call. Talk naturally with Ed about your study plan, mock drives, or placement prep.'
                    : callStatus === 'listening'
                    ? 'Speak naturally — Ed listens automatically and replies when you pause.'
                    : callStatus === 'speaking'
                    ? 'Ed is speaking — tap Interrupt & Speak anytime to cut in.'
                    : 'Ed is preparing a response...'}
                </p>
              </div>
            </div>

            {/* Phone Call Action Bar */}
            {callStatus === 'idle' ? (
              <button
                type="button"
                onClick={startCallWithEd}
                className="px-8 py-4 rounded-full bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-sm font-bold flex items-center gap-2.5 shadow-xl hover:scale-105 transition cursor-pointer"
              >
                <PhoneCall className="w-5 h-5" /> Call Ed Now
              </button>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={toggleCallMicMute}
                  title={callMuted ? 'Unmute Mic' : 'Mute Mic'}
                  className={`px-4 py-3 rounded-full text-xs font-semibold flex items-center gap-2 border transition cursor-pointer ${
                    callMuted
                      ? 'bg-brand border-brand text-brand-on'
                      : 'bg-[#24202B] hover:bg-[var(--primary)] border-[#3D3747] text-[#FFFAF4]'
                  }`}
                >
                  {callMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4 text-brand-accent-ink" />}
                  {callMuted ? 'Unmute' : 'Mute'}
                </button>

                {callStatus === 'listening' && (
                  <button
                    type="button"
                    onClick={finishSpeakingNow}
                    className="px-5 py-3 rounded-full bg-brand hover:bg-brand-strong text-brand-on text-xs font-bold flex items-center gap-1.5 shadow cursor-pointer"
                  >
                    <Send className="w-4 h-4" /> Send Voice
                  </button>
                )}

                {callStatus === 'speaking' && (
                  <button
                    type="button"
                    onClick={interruptEdAndSpeak}
                    className="px-5 py-3 rounded-full bg-brand hover:bg-brand-strong text-brand-on text-xs font-bold flex items-center gap-1.5 shadow cursor-pointer"
                  >
                    <Mic className="w-4 h-4" /> Interrupt &amp; Speak
                  </button>
                )}

                <button
                  type="button"
                  onClick={toggleSpeakerMute}
                  title={speakerMuted ? 'Turn Speaker On' : 'Mute Speaker'}
                  className="px-4 py-3 rounded-full bg-[#24202B] hover:bg-[var(--primary)] border border-[#3D3747] text-[#FFFAF4] text-xs font-semibold flex items-center gap-2 cursor-pointer"
                >
                  {speakerMuted ? <VolumeX className="w-4 h-4 text-brand" /> : <Volume2 className="w-4 h-4 text-brand-accent-ink" />}
                  {speakerMuted ? 'Speaker Off' : 'Speaker On'}
                </button>

                {lastEdAudio && (
                  <button
                    type="button"
                    onClick={() => new Audio(lastEdAudio).play().catch(() => {})}
                    className="px-4 py-3 rounded-full bg-[#24202B] hover:bg-[var(--primary)] border border-[#3D3747] text-[#FFFAF4] text-xs font-semibold cursor-pointer"
                  >
                    Replay
                  </button>
                )}

                <button
                  type="button"
                  onClick={endCallWithEd}
                  className="px-6 py-3 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-2 shadow-lg cursor-pointer"
                >
                  <PhoneOff className="w-4 h-4" /> End Call
                </button>
              </div>
            )}
          </div>

          {/* Read-Only Live Call Captions */}
          {callLog.length > 0 && (
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-brand-ink">
                Live Call Captions (Voice Transcript)
              </div>
              <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                {callLog.map((entry, idx) => (
                  <div
                    key={idx}
                    className={`p-3 rounded-xl text-xs border ${
                      entry.speaker === 'Ed'
                        ? 'bg-[#F3EFE7] border-[#DFD7C8] text-[#17151B]'
                        : 'bg-brand-accent/10 border-brand-accent/30 text-[#17151B]'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-0.5">
                      <span className={`font-bold ${entry.speaker === 'Ed' ? 'text-brand-ink' : 'text-brand-accent-ink'}`}>
                        {entry.speaker}
                      </span>
                      <span className="text-[10px] text-[#7E746A]">{entry.time}</span>
                    </div>
                    <p className="leading-relaxed">{entry.text}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Floating Persistent Revolving Ed Voice Orb (visible across all student pages when on call or quick-launch) */}
      {activePage !== 'consultant' && !mockExamActive && (
        <div className="fixed bottom-5 right-5 z-40 flex items-center gap-2.5 px-3 py-2 rounded-full bg-[#17151B]/95 border border-[#363040] text-[#FFFAF4] shadow-2xl backdrop-blur">
          <button
            type="button"
            onClick={() => (callStatus === 'idle' ? (onNavigate('consultant'), startCallWithEd()) : onNavigate('consultant'))}
            className="min-h-11 flex items-center gap-2.5 cursor-pointer group"
            title={callStatus === 'idle' ? 'Call Ed (Voice Mentor)' : 'Open Ed Voice Call'}
          >
            <div className="relative w-10 h-10 flex items-center justify-center shrink-0">
              <div
                className={`w-10 h-10 rounded-full shadow-lg ${
                  callStatus === 'speaking' || callStatus === 'thinking' || callStatus === 'connecting'
                    ? 'ed-orb-spin-fast'
                    : 'ed-orb-spin-slow'
                }`}
                style={{
                  background:
                    callStatus === 'listening' && !callMuted
                      ? 'conic-gradient(from 45deg, var(--brand-accent) 0%, color-mix(in srgb, var(--brand-accent) 55%, white) 30%, var(--brand) 65%, var(--brand-accent) 100%)'
                      : 'conic-gradient(from 0deg, var(--brand) 0%, color-mix(in srgb, var(--brand) 60%, white) 28%, var(--brand-accent) 55%, var(--brand-ink) 82%, var(--brand) 100%)',
                }}
              />
              <span className="absolute text-[11px] font-extrabold text-white drop-shadow pointer-events-none">
                Ed
              </span>
            </div>
            <div className="text-left pr-1">
              <div className="text-xs font-bold text-[#FFFAF4] group-hover:text-brand transition">
                {callStatus === 'idle'
                  ? 'Talk to Ed'
                  : callStatus === 'listening'
                  ? 'Ed Listening...'
                  : callStatus === 'speaking'
                  ? 'Ed Speaking...'
                  : 'Ed Thinking...'}
              </div>
              <div className="text-[10px] text-[#B8AFA6] font-mono">
                {callStatus === 'idle' ? 'Voice Call' : formatCallTime(callSeconds)}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('chatbot')}
            aria-label="Chat with Ed"
            title="Chat with Ed"
            className="p-2 rounded-full bg-[#24202B] hover:bg-[var(--primary)] text-brand-accent-ink cursor-pointer min-h-9 min-w-9 flex items-center justify-center"
          >
            <MessageSquare className="w-4 h-4" />
          </button>

          {callStatus !== 'idle' && (
            <>
              <button
                type="button"
                onClick={toggleCallMicMute}
                className={`p-2 rounded-full cursor-pointer ${
                  callMuted ? 'bg-brand text-brand-on' : 'bg-[#24202B] hover:bg-[var(--primary)] text-brand-accent-ink'
                }`}
                title={callMuted ? 'Unmute' : 'Mute'}
              >
                {callMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={endCallWithEd}
                className="p-2 rounded-full bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                title="End Call"
              >
                <PhoneOff className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
