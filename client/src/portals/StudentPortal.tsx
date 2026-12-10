import React, { useEffect, useRef, useState } from 'react';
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
} from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';
import { apiRequest, downloadFile } from '../lib/api';
import { AtsResumeScorer } from '../components/AtsResumeScorer';
import { ProtectedFileLink } from '../components/ProtectedFileLink';
import { GitHubInspector } from '../components/GitHubInspector';
import { InterviewProctorCamera } from '../components/InterviewProctorCamera';
import { LeaderboardsPanel } from '../components/PlacementOpsPanels';

export const STUDENT_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'profile', label: 'My Profile & Resume', icon: User },
  { id: 'evidence', label: 'Evidence Centre', icon: FolderCheck },
  { id: 'skills', label: 'My Skills', icon: Puzzle },
  { id: 'gap', label: 'Target Role & Gap', icon: Target },
  { id: 'learning', label: 'Learning Path', icon: BookOpen },
  { id: 'mock', label: 'Mock Drive', icon: ClipboardCheck },
  { id: 'mock_interview', label: 'AI Mock Interview', icon: Sparkles },
  { id: 'reports', label: 'My Reports', icon: BarChart3 },
  { id: 'leaderboards', label: 'Annual Leaderboards', icon: Award },
  { id: 'drives', label: 'My Drives & Eligibility', icon: Building2 },
  { id: 'appeals', label: 'Appeals', icon: Scale },
  { id: 'projects', label: 'My Projects (GitHub)', icon: Wrench },
  { id: 'privacy', label: 'Privacy & Consent', icon: Lock },
  { id: 'chatbot', label: 'Ed Chat', icon: MessageSquare },
  { id: 'consultant', label: 'Call Ed (Voice Mentor)', icon: Phone },
];

export const StudentPortal: React.FC<{ activePage: string; onNavigate: (p: string) => void }> = ({
  activePage,
  onNavigate,
}) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');

  // Profile / Resume state
  const [resumeDraft, setResumeDraft] = useState('');
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [resumeGdriveUrl, setResumeGdriveUrl] = useState('');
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

  // Learning Path submission
  const [submittingTaskId, setSubmittingTaskId] = useState<number | null>(null);
  const [taskUrl, setTaskUrl] = useState('');
  const [taskNote, setTaskNote] = useState('');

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

  // Resume-Based AI Mock Interview Tests (Scheduled by T&P Officer)
  const [mockInterviewTests, setMockInterviewTests] = useState<any[]>([]);
  const [miResumeFiles, setMiResumeFiles] = useState<Record<number, File | null>>({});
  const [miResumeText, setMiResumeText] = useState('');
  const [miAnswers, setMiAnswers] = useState<Record<number, string[]>>({});
  const miAnswersRef = useRef<Record<number, string[]>>({});
  miAnswersRef.current = miAnswers;
  const miProgressTimerRef = useRef<Record<number, number>>({});
  const miWarningsRef = useRef<Record<number, { count: number; reason: string }>>({});
  const [miBusyId, setMiBusyId] = useState<number | null>(null);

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
      if (!miResumeText && res.studentResumeText) {
        setMiResumeText(res.studentResumeText);
      }
      const initAns: Record<number, string[]> = {};
      for (const t of res.tests || []) {
        if (t.submission?.answers?.length) {
          initAns[t.id] = t.submission.answers;
        } else if (t.submission?.questions?.length) {
          initAns[t.id] = Array(t.submission.questions.length).fill('');
        }
      }
      if (Object.keys(initAns).length) {
        setMiAnswers((prev) => ({ ...initAns, ...prev }));
      }
    } catch {}
  };

  const pushMockProgress = (
    testId: number,
    answers: string[],
    totalQuestions: number,
    warningsCount?: number,
    warningReason?: string
  ) => {
    const answeredCount = answers.filter((a) => String(a || '').trim().length > 0).length;
    const prevWarn = miWarningsRef.current[testId] || { count: 0, reason: '' };
    const wCount = warningsCount !== undefined ? warningsCount : prevWarn.count;
    const wReason = warningReason !== undefined ? warningReason : prevWarn.reason;
    if (warningsCount !== undefined) {
      miWarningsRef.current[testId] = { count: wCount, reason: wReason };
    }
    if (miProgressTimerRef.current[testId]) {
      window.clearTimeout(miProgressTimerRef.current[testId]);
    }
    miProgressTimerRef.current[testId] = window.setTimeout(() => {
      void apiRequest(`/api/student/mock-interviews/${testId}/progress`, {
        method: 'POST',
        body: JSON.stringify({
          answeredCount,
          totalQuestions,
          proctoringWarnings: wCount,
          lastWarningReason: wReason,
          cameraActive: true,
        }),
      }).catch(() => {});
    }, warningsCount !== undefined ? 50 : 1200);
  };

  const submitMockInterviewTest = async (
    testId: number,
    answers: string[],
    proctoring?: { flagged: boolean; warnings: number; reason: string; events: string[] }
  ) => {
    setMiBusyId(testId);
    try {
      const res = await apiRequest<{
        evaluation: any;
        totalScore: number;
        maxScore: number;
      }>(`/api/student/mock-interviews/${testId}/submit`, {
        method: 'POST',
        body: JSON.stringify({
          answers,
          proctoringFlagged: Boolean(proctoring?.flagged),
          proctoringWarnings: proctoring?.warnings || 0,
          proctoringReason: proctoring?.reason || '',
          proctoringEvents: proctoring?.events || [],
        }),
      });
      setMockInterviewTests((prev) =>
        prev.map((item) =>
          item.id === testId
            ? {
                ...item,
                submission: {
                  ...(item.submission || {}),
                  status: 'evaluated',
                  total_score: res.totalScore,
                  max_score: res.maxScore,
                  evaluation: res.evaluation,
                  answers,
                },
              }
            : item
        )
      );
      if (proctoring?.flagged) {
        showToast(
          `3/3 Proctoring warnings! Interview auto-submitted (${res.totalScore}/${res.maxScore}) and MARKED AS COPY.`
        );
      } else {
        showToast(`Scored ${res.totalScore}/${res.maxScore} on-the-spot by Groq AI!`);
      }
      void loadMockInterviews();
    } catch (err: any) {
      showToast(err.message);
    } finally {
      setMiBusyId(null);
    }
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
    if (resumeFile) fd.append('resume', resumeFile);
    const res = await apiRequest('/api/student/resume/upload', { method: 'POST', body: fd });
    setResumeDraft(res.resumeText || resumeDraft);
    showToast('Resume uploaded & saved!');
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
    await apiRequest(`/api/student/skills/${id}/reverify`, { method: 'POST' });
    showToast('Re-verification request queued for Mentor & T&P.');
    loadDashboard();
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

    await apiRequest('/api/student/evidence', {
      method: 'POST',
      body: fd,
    });
    setEvTitle('');
    setEvUrl('');
    setEvQr('');
    setEvSkills('');
    setEvFile(null);
    showToast('Document / evidence uploaded and queued for College Admin & T&P verification!');
    loadDashboard();
  };

  const handleGenerateTasks = async () => {
    const res = await apiRequest('/api/student/learning-path/generate', {
      method: 'POST',
      body: JSON.stringify({ targetRole: selectedRole }),
    });
    showToast(res.message);
    loadDashboard();
  };

  const handleTaskSubmit = async (id: number) => {
    await apiRequest(`/api/student/learning-path/${id}/submit`, {
      method: 'POST',
      body: JSON.stringify({ submissionUrl: taskUrl, submissionNote: taskNote }),
    });
    setSubmittingTaskId(null);
    setTaskUrl('');
    setTaskNote('');
    showToast('Learning task proof submitted!');
    loadDashboard();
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

  const handleDriveRegister = async (driveId: number) => {
    const res = await apiRequest(`/api/student/drives/${driveId}/register`, { method: 'POST' });
    showToast(res.eligible ? 'Eligible! Registered for drive.' : 'Not eligible per current policy — see rule table or raise appeal.');
    loadDashboard();
  };

  const handleRaiseAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/student/appeals', {
      method: 'POST',
      body: JSON.stringify({
        driveId: appealDriveId || null,
        reason: appealReason,
        supportingEvidenceUrl: appealEvidenceUrl,
      }),
    });
    setAppealReason('');
    setAppealEvidenceUrl('');
    showToast('Appeal submitted to T&P Officer.');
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

  // Compute Target Role Gap columns
  const roleReqs = roleCatalog?.[selectedRole] || { mustHave: ['Node.js', 'SQL'], preferred: ['Docker'] };
  const allRoleSkills = [
    ...roleReqs.mustHave.map((n: string) => ({ name: n, tag: 'Must-Have' })),
    ...roleReqs.preferred.map((n: string) => ({ name: n, tag: 'Preferred' })),
  ];
  const matchedCols: any[] = [];
  const missingCols: any[] = [];
  const weakCols: any[] = [];
  const staleCols: any[] = [];
  for (const rs of allRoleSkills) {
    const found = skills.find((s: any) => s.name.toLowerCase() === rs.name.toLowerCase());
    if (!found) missingCols.push({ ...rs, reason: 'No skill record or evidence submitted yet.' });
    else if (found.state === 'Verified') matchedCols.push({ ...rs, reason: `Verified via ${found.source}` });
    else if (found.state === 'Expired') staleCols.push({ ...rs, reason: `Expired on ${found.expires_at}. Needs refresh.` });
    else weakCols.push({ ...rs, reason: `State is '${found.state}' — needs full verification.` });
  }

  return (
    <div className="space-y-6">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-brand-accent text-brand-accent-on text-sm font-medium shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          {toast}
        </div>
      )}

      {/* S1. DASHBOARD */}
      {activePage === 'dashboard' && (
        <div className="space-y-6">
          {/* Top Readiness Strip */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="glass-card p-4 rounded-2xl border border-brand/35">
              <div className="text-xs text-brand-ink">Readiness &amp; Officer-Verified Skills</div>
              <div className="dashboard-metric text-[#17151B] mt-1">
                {summary.readinessScore ?? profile.readiness_score}% <span className="text-sm font-normal text-[#6A6158]">({summary.verifiedSkillsCount} verified / {summary.evidenceLinkedSkillsCount ?? 0} linked)</span>
              </div>
              <div className="text-[11px] text-[#6A6158] mt-1">Verified Docs: {summary.verifiedEvidenceCount ?? 0} • Target: {profile.targetRoles?.[0]}</div>
            </div>
            <div className="glass-card p-4 rounded-2xl">
              <div className="text-xs text-[#6A6158]">Open Learning Gaps</div>
              <div className="dashboard-metric text-brand-ink mt-1">{summary.openGapsCount}</div>
              <div className="text-[11px] text-[#6A6158] mt-1">
                {data?.learningGaps ? `${data.learningGaps.missingSkillsCount} missing + ${data.learningGaps.weakEvidenceSkillsCount} weak evidence` : `Next deadline: ${summary.nextDeadline}`}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Pending Appeals</div>
              <div className="dashboard-metric text-brand-accent-ink mt-1">{summary.pendingAppealsCount}</div>
              <div className="text-[11px] text-[#6A6158] mt-1">Policy-versioned reviews</div>
            </div>
            <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Expiring / Expired Skills</div>
              <div className="dashboard-metric text-rose-700 mt-1">{summary.expiringSkillsCount}</div>
              <div className="text-[11px] text-[#6A6158] mt-1">
                GitHub Consent: {profile.consent?.githubReadOnly ? 'Active (Read-Only)' : 'Revoked'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Next Tasks */}
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#17151B]">Next Evidence-Producing Tasks</h3>
                <button onClick={() => onNavigate('learning')} className="text-xs text-brand-ink hover:underline cursor-pointer">
                  Open Learning Path →
                </button>
              </div>
              {tasks.map((t: any) => (
                <div key={t.id} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-[#17151B]">{t.title}</div>
                    <div className="text-xs text-[#6A6158]">Skill: {t.skill_name} • Due: {t.due_date}</div>
                  </div>
                  <button
                    onClick={() => onNavigate('learning')}
                    className="px-3 py-1.5 rounded-lg bg-brand hover:bg-brand-strong text-brand-on text-xs font-medium shrink-0 cursor-pointer"
                  >
                    {t.status === 'pending' ? 'Start Task' : t.status}
                  </button>
                </div>
              ))}
            </div>

            {/* Recent Interviews Taken by College & Upcoming Drives */}
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#17151B]">Recent College Interviews & Upcoming Drives</h3>
                <button onClick={() => onNavigate('drives')} className="text-xs text-brand-ink hover:underline cursor-pointer">
                  All Drives →
                </button>
              </div>
              {recentInterviews.map((ri: any) => (
                <div key={ri.id} className="p-3 rounded-xl bg-brand-accent/10 border border-brand-accent/35">
                  <div className="flex justify-between text-sm font-semibold text-[#17151B]">
                    <span>{ri.company_name} — {ri.role_title}</span>
                    <span className="text-xs text-brand-accent-ink">{ri.stage}</span>
                  </div>
                  <div className="text-xs text-[#4A433C] mt-1">{ri.interview_slot || ri.drive_date}</div>
                  {ri.interview_feedback && <div className="text-[11px] text-[#6A6158] mt-1">{ri.interview_feedback}</div>}
                </div>
              ))}
              {drives.slice(0, 2).map((d: any) => (
                <div key={d.id} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex items-center justify-between">
                  <div>
                    <div className="text-sm font-medium text-[#17151B]">{d.company_name} ({d.package_lpa} LPA)</div>
                    <div className="text-xs text-[#6A6158]">{d.role_title} • {d.drive_date} • {d.room}</div>
                  </div>
                  <button
                    onClick={() => onNavigate('drives')}
                    className="px-3 py-1.5 rounded-lg bg-[#EAE3D5] hover:bg-[#DFD7C8] text-xs text-[#17151B] cursor-pointer"
                  >
                    Open Drive
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* College Mock Drives Registration Strip */}
          {data.mockDrives?.length > 0 && (
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#17151B]">Upcoming College Mock Drives (Register & Practice)</h3>
                <button onClick={() => onNavigate('mock')} className="text-xs text-brand-ink hover:underline cursor-pointer">
                  Open Mock Drive Simulator →
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {data.mockDrives.slice(0, 4).map((md: any) => (
                  <div key={md.id} className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-[#17151B]">{md.title}</div>
                      <div className="text-xs text-[#6A6158]">
                        {md.target_role} • <strong className="text-brand-ink">{md.roundsCount} Rounds</strong> • {md.scheduledDate}
                      </div>
                    </div>
                    {md.isRegistered ? (
                      <span className="px-3 py-1 rounded-full bg-brand-accent/12 text-brand-accent-ink text-xs font-semibold shrink-0">
                        Registered ✓
                      </span>
                    ) : (
                      <button
                        onClick={() => handleMockRegister(md.id)}
                        className="px-3 py-1.5 rounded-lg bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold shrink-0 cursor-pointer"
                      >
                        Register
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Quick AI Shortcuts */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <button
              onClick={() => onNavigate('profile')}
              className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] hover:border-brand/60 text-left transition cursor-pointer"
            >
              <div className="text-sm font-semibold text-[#17151B] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-brand-ink" /> AI Resume Builder
              </div>
              <div className="text-xs text-[#6A6158] mt-1">Upload draft & generate ATS-ready PDF from verified skills.</div>
            </button>
            <button
              onClick={() => onNavigate('chatbot')}
              className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] hover:border-brand/60 text-left transition cursor-pointer"
            >
              <div className="text-sm font-semibold text-[#17151B] flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-brand-accent-ink" /> Ed Chat
              </div>
              <div className="text-xs text-[#6A6158] mt-1">Message Ed directly for study roadmaps, SQL help &amp; interview prep.</div>
            </button>
            <button
              onClick={() => onNavigate('consultant')}
              className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] hover:border-brand/60 text-left transition cursor-pointer"
            >
              <div className="text-sm font-semibold text-[#17151B] flex items-center gap-2">
                <PhoneCall className="w-4 h-4 text-brand-accent-ink" /> Call Ed (AI Voice Mentor)
              </div>
              <div className="text-xs text-[#6A6158] mt-1">Start a real-time hands-free voice call with Ed.</div>
            </button>
          </div>
        </div>
      )}

      {/* S2. MY PROFILE & RESUME */}
      {activePage === 'profile' && (
        <div className="space-y-6">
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
            </div>
          </div>

          {/* Academic & Interested Role Profile Settings (Synced with Recruiter Search & Drive Eligibility) */}
          <form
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
                    targetRoles: rolesArr.length ? rolesArr : ['Backend Developer'],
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
          </form>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Upload Existing Resume + Trigger Groq */}
            <form onSubmit={handleUploadResume} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
              <h3 className="text-sm font-semibold text-[#17151B] flex items-center gap-2">
                <Upload className="w-4 h-4 text-brand-ink" /> Upload Resume &amp; Enhance with AI
              </h3>
              <input
                type="file"
                accept=".pdf,.txt,.md"
                onChange={(e) => setResumeFile(e.target.files?.[0] || null)}
                className="text-xs text-[#4A433C] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-brand file:text-white cursor-pointer"
              />
              <textarea
                rows={7}
                value={resumeDraft}
                onChange={(e) => setResumeDraft(e.target.value)}
                placeholder="Paste your current resume text, achievements, or internship notes..."
                className="w-full p-3 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[#17151B] text-xs font-semibold cursor-pointer"
                >
                  Save / Upload Draft
                </button>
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
              {resumeProvider && <div className="text-[11px] text-brand-accent-ink">Resume tailored from your verified skills profile.</div>}
              <div className="pt-3 border-t border-[#DFD7C8] space-y-2">
                <div className="text-xs font-semibold text-[#17151B]">Or Submit Google Drive Resume Link (for T&amp;P Verification)</div>
                <div className="flex gap-2">
                  <input
                    type="url"
                    placeholder="https://drive.google.com/file/d/..."
                    value={resumeGdriveUrl}
                    onChange={(e) => setResumeGdriveUrl(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!resumeGdriveUrl.trim()) return;
                      try {
                        const res = await apiRequest<any>('/api/student/resume/gdrive', {
                          method: 'POST',
                          body: JSON.stringify({ gdriveUrl: resumeGdriveUrl.trim() }),
                        });
                        showToast(res.message || 'Google Drive resume link submitted!');
                        setResumeGdriveUrl('');
                        loadDashboard();
                      } catch (err: any) {
                        showToast(err.message);
                      }
                    }}
                    className="px-3 py-2 rounded-xl bg-brand-accent text-brand-accent-on text-xs font-semibold cursor-pointer shrink-0"
                  >
                    Submit GDrive Link
                  </button>
                </div>
              </div>
            </form>

            {/* Groq Generated Resume Preview */}
            <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#17151B]">AI-Generated Evidence-Backed Resume Preview</h3>
                {profile.generatedResume?.atsScore && (
                  <span className="px-2.5 py-1 rounded-full bg-brand-accent/12 text-brand-accent-ink text-xs font-semibold">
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
          </div>

          <AtsResumeScorer
            title="ATS Score Any Resume"
            subtitle="Upload any PDF/TXT/MD resume or paste any resume text to get an instant ATS score — independent of your logged-in profile."
            showToast={showToast}
          />
        </div>
      )}

      {/* S3. EVIDENCE CENTRE */}
      {activePage === 'evidence' && (
        <div className="space-y-6">
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-[#17151B] font-medium">
              Connected Sources:{' '}
              <span className="text-brand-accent-ink">
                GitHub ({profile.github_connected ? `✓ @${profile.github_username}` : 'Not connected'})
              </span>
            </div>
            <div className="text-xs text-[#6A6158]">No GitHub? Submit Certificates (QR/URL), Lab Work, Competitions, or Private Projects.</div>
          </div>

          <form onSubmit={handleSubmitEvidence} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
            <h3 className="text-sm font-semibold text-[#17151B]">
              Upload Certificate, Resume, Marksheet or Any Document (Verified by College Admin & T&P)
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <select
                value={evType}
                onChange={(e) => setEvType(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
              >
                <option value="certificate">Certificate (PDF / Image / URL)</option>
                <option value="resume">Resume (PDF / DOCX / TXT)</option>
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
                Attach File (PDF, PNG, JPG, DOC, TXT — max 15MB):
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

          <div className="overflow-x-auto rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F3EFE7] text-[#6A6158]">
                <tr>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Title & Uploaded File / Link</th>
                  <th className="px-4 py-3">Linked Skills</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Verifier Note / AI Info</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DFD7C8]">
                {evidence.map((e: any) => (
                  <tr key={e.id}>
                    <td className="px-4 py-3 text-brand-ink uppercase font-medium">{e.type.replace('_', ' ')}</td>
                    <td className="px-4 py-3 text-[#17151B] space-y-1">
                      <div className="font-medium">{e.title}</div>
                      {e.file_url && (
                        <div>
                          <ProtectedFileLink fileUrl={e.file_url} />
                        </div>
                      )}
                      {e.source_url && <div className="text-[11px] text-[#6A6158] truncate max-w-xs">{e.source_url}</div>}
                    </td>
                    <td className="px-4 py-3 text-[#4A433C]">{(e.linkedSkills || []).join(', ') || '—'}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full ${
                          e.status === 'Verified'
                            ? 'bg-brand-accent/12 text-brand-accent-ink'
                            : e.status === 'Rejected'
                            ? 'bg-rose-600/12 text-rose-700'
                            : 'bg-brand/12 text-brand-ink'
                        }`}
                      >
                        {e.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[#6A6158] max-w-xs">
                      {e.verifier_note ? (
                        <span className="text-[#2D2824]">
                          <strong>{e.verified_by}:</strong> {e.verifier_note}
                        </span>
                      ) : (
                        e.ai_suggestion
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                        s.state === 'Verified'
                          ? 'bg-brand-accent/12 text-brand-accent-ink'
                          : s.state === 'Expired'
                          ? 'bg-rose-600/12 text-rose-700'
                          : s.state === 'Claimed'
                          ? 'bg-[#DFD7C8] text-[#4A433C]'
                          : 'bg-brand/12 text-brand-ink'
                      }`}
                    >
                      {s.state}
                    </span>
                  </div>
                  <div className="text-xs text-[#6A6158]">
                    Source: {s.source} • Confidence: <strong className="text-[#2D2824]">{s.confidence}%</strong>
                  </div>
                  <div className="text-xs text-[#4A433C]">{s.explanation}</div>
                  <div className="text-[11px] text-[#7E746A] flex justify-between pt-1">
                    <span>Taxonomy: {s.taxonomy_code}</span>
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
        </div>
      )}

      {/* S5. TARGET ROLE & SKILL GAP */}
      {activePage === 'gap' && (
        <div className="space-y-5">
          <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xs text-[#6A6158]">Target Role:</span>
              <select
                value={selectedRole}
                onChange={(e) => setSelectedRole(e.target.value)}
                className="px-3 py-1.5 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
              >
                {Object.keys(roleCatalog || {}).map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <button
              onClick={handleGenerateTasks}
              className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold cursor-pointer"
            >
              Generate Evidence-Producing Learning Tasks
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { title: 'Matched (Verified)', items: matchedCols, color: 'border-brand-accent/35 bg-brand-accent/10 text-brand-accent-ink' },
              { title: 'Weak Evidence', items: weakCols, color: 'border-brand/40 bg-brand/10 text-brand-ink' },
              { title: 'Stale / Expired', items: staleCols, color: 'border-rose-600/35 bg-rose-600/10 text-rose-700' },
              { title: 'Missing', items: missingCols, color: 'border-[#CFC4B2] bg-[#FFFAF4] text-[#4A433C]' },
            ].map((col) => (
              <div key={col.title} className={`p-4 rounded-2xl border ${col.color} space-y-3`}>
                <div className="text-sm font-bold">{col.title} ({col.items.length})</div>
                {col.items.length === 0 ? (
                  <div className="text-xs text-[#7E746A]">None in this category.</div>
                ) : (
                  col.items.map((item, idx) => (
                    <div key={idx} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-1">
                      <div className="flex justify-between items-center">
                        <span className="text-xs font-semibold text-[#17151B]">{item.name}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#EAE3D5] text-[#4A433C]">{item.tag}</span>
                      </div>
                      <div className="text-[11px] text-[#6A6158]">{item.reason}</div>
                    </div>
                  ))
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* S6. LEARNING PATH */}
      {activePage === 'learning' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="text-base font-semibold text-[#17151B]">Personalized AI Learning Path (Evidence-Producing)</h3>
            <button
              onClick={handleGenerateTasks}
              className="px-3.5 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold cursor-pointer"
            >
              Refresh Tasks from Skill Gap
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {tasks.map((t: any) => (
              <div key={t.id} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <span className="text-[10px] uppercase px-2 py-0.5 rounded bg-brand/12 text-brand-ink">{t.skill_name}</span>
                    <h4 className="text-sm font-bold text-[#17151B] mt-1.5">{t.title}</h4>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] ${
                      t.status === 'submitted' ? 'bg-brand-accent/12 text-brand-accent-ink' : 'bg-brand/12 text-brand-ink'
                    }`}
                  >
                    {t.status}
                  </span>
                </div>
                <p className="text-xs text-[#4A433C]">{t.description}</p>
                <div className="text-[11px] text-[#6A6158]">Due: {t.due_date} • Type: {t.task_type}</div>
                {submittingTaskId === t.id ? (
                  <div className="space-y-2 pt-2 border-t border-[#DFD7C8]">
                    <input
                      type="text"
                      placeholder="GitHub Repo / Submission Link"
                      value={taskUrl}
                      onChange={(e) => setTaskUrl(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
                    />
                    <input
                      type="text"
                      placeholder="Implementation note..."
                      value={taskNote}
                      onChange={(e) => setTaskNote(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
                    />
                    <div className="flex gap-2">
                      <button
                        onClick={() => handleTaskSubmit(t.id)}
                        className="px-3 py-1.5 rounded-lg bg-brand-accent text-brand-accent-on text-xs font-medium cursor-pointer"
                      >
                        Submit Evidence
                      </button>
                      <button onClick={() => setSubmittingTaskId(null)} className="px-3 py-1.5 rounded-lg bg-[#EAE3D5] text-xs text-[#4A433C] cursor-pointer">
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    onClick={() => setSubmittingTaskId(t.id)}
                    className="px-3.5 py-1.5 rounded-lg bg-brand hover:bg-brand-strong text-brand-on text-xs font-medium cursor-pointer"
                  >
                    Submit Proof Link
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* S7. MOCK DRIVE */}
      {activePage === 'mock' && mockData && (
        <div className="space-y-5">
          {/* Mock Drives List with Registration & Rounds Info */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {!mockExamActive && (mockData.mockDrives || []).map((md: any) => (
              <div
                key={md.id}
                onClick={() => setActiveMockId(md.id)}
                className={`p-4 rounded-2xl border transition cursor-pointer space-y-2.5 ${
                  activeMockId === md.id
                    ? 'bg-brand/10 border-brand'
                    : 'bg-[#FFFAF4] border-[#DFD7C8] hover:border-[#B9AC98]'
                }`}
              >
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <div className="text-sm font-bold text-[#17151B]">{md.title}</div>
                    <div className="text-xs text-[#6A6158] mt-0.5">
                      {md.driveCategory || 'College Mock Drive'} • Role: <strong className="text-brand-ink">{md.target_role}</strong> •{' '}
                      <strong className="text-brand-accent-ink">{md.roundsCount || 3} Round(s)</strong> • Date: {md.scheduledDate || '2026-12-20'}
                    </div>
                    {(md.minCgpa != null || md.minTwelfthPct != null) && (
                      <div className="text-[11px] mt-1 flex flex-wrap gap-2">
                        {md.minCgpa != null && <span className="px-2 py-0.5 rounded bg-[#F3EFE7] border border-[#DFD7C8]">Min CGPA: <b>{md.minCgpa}</b></span>}
                        {md.minTwelfthPct != null && <span className="px-2 py-0.5 rounded bg-[#F3EFE7] border border-[#DFD7C8]">Min 12th: <b>{md.minTwelfthPct}%</b></span>}
                        <span className={`px-2 py-0.5 rounded font-bold ${md.eligible === false ? 'bg-rose-500/15 text-rose-700' : 'bg-emerald-500/15 text-brand-accent-ink'}`}>
                          {md.eligible === false ? 'Ineligible (Strict Criteria)' : 'Eligible ✓'}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    {md.eligible === false ? (
                      <span className="px-2.5 py-1 rounded-full bg-rose-500/15 text-rose-700 text-xs font-semibold">
                        Locked (Ineligible)
                      </span>
                    ) : md.isRegistered ? (
                      <button
                        onClick={() => {
                          setActiveMockId(md.id);
                          setMockExamActive(true);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold cursor-pointer shadow-sm"
                      >
                        Start Fullscreen Exam
                      </button>
                    ) : (
                      <button
                        onClick={() => handleMockRegister(md.id)}
                        className="px-3 py-1.5 rounded-xl bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-xs font-semibold cursor-pointer"
                      >
                        Register for Mock Drive
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(md.roundsConfig || ['Aptitude', 'Machine Test', 'Interview']).map((rName: string, idx: number) => (
                    <span key={idx} className="px-2 py-0.5 rounded bg-[#F3EFE7] border border-[#DFD7C8] text-[11px] text-[#4A433C]">
                      Round {idx + 1}: {rName}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>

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
                <InterviewProctorCamera
                  active={mockExamActive}
                  testId={activeMock.id}
                  onWarning={(cnt, reason) => showToast(`Camera Proctoring Warning ${cnt}/3: ${reason}`)}
                  onAutoSubmitCopy={(_cnt, reason) => {
                    showToast(`Camera Violation (${reason}) — Auto-submitting & marking COPY!`);
                    void handleMockSubmit(false, true);
                  }}
                />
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
                    <textarea
                      rows={8}
                      value={machineCode}
                      onChange={(e) => setMachineCode(e.target.value)}
                      className="w-full p-3.5 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] font-mono text-xs text-brand-accent-ink"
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
                            <textarea
                              rows={5}
                              value={codingAnswers[idx] ?? cq.starterCode ?? ''}
                              onChange={(e) => setCodingAnswers({ ...codingAnswers, [idx]: e.target.value })}
                              className="w-full p-2.5 rounded-lg bg-[#FFFAF4] border border-[#CFC4B2] font-mono text-xs text-[#17151B]"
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

      {/* S7B. RESUME-BASED AI MOCK INTERVIEW TEST */}
      {activePage === 'mock_interview' && (
        <div className="space-y-5">
          <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-1">
            <h3 className="text-base font-bold text-[#17151B] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-brand-ink" /> Resume-Based Mock Interview Tests
            </h3>
            <p className="text-xs text-[#6A6158]">
              Upload your resume for any scheduled test below. Personalized interview questions are generated directly from your resume, and your answers are automatically checked and scored out of 100.
            </p>
          </div>

          {mockInterviewTests.length === 0 ? (
            <div className="p-8 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-center text-xs text-[#6A6158]">
              No mock interview tests have been scheduled for you yet. Check back once your T&amp;P Officer schedules one.
            </div>
          ) : (
            mockInterviewTests.map((t: any) => {
              const sub = t.submission;
              const questions = sub?.questions || [];
              const evalData = sub?.evaluation;
              const currentAnswers = miAnswers[t.id] || Array(questions.length).fill('');
              return (
                <div key={t.id} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
                  <div className="flex flex-wrap justify-between items-start gap-3">
                    <div>
                      <div className="text-base font-bold text-[#17151B]">{t.title}</div>
                      <div className="text-xs text-[#6A6158] mt-0.5">
                        Role: <strong className="text-brand-ink">{t.target_role}</strong> • Scheduled: {t.scheduled_at} •{' '}
                        {t.question_count} Questions • {t.duration_minutes} mins
                      </div>
                      {t.instructions && <div className="text-xs text-[#4A433C] mt-1">{t.instructions}</div>}
                    </div>
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-bold ${
                        sub?.status === 'evaluated'
                          ? 'bg-brand-accent/12 text-brand-accent-ink'
                          : questions.length > 0
                          ? 'bg-brand/12 text-brand-ink'
                          : 'bg-[#EAE3D5] text-[#4A433C]'
                      }`}
                    >
                      {t.status === 'ended' && sub?.status !== 'evaluated'
                        ? 'Exam Ended by T&P Officer'
                        : sub?.status === 'evaluated'
                        ? evalData?.proctoringFlagged || evalData?.proctoringStatus === 'COPY'
                          ? `MARKED AS COPY • Score: ${sub.total_score}/${sub.max_score}`
                          : `Scored: ${sub.total_score}/${sub.max_score}`
                        : sub?.status === 'retake_granted'
                        ? 'Retest Granted — 1 Strict Attempt'
                        : questions.length > 0
                        ? 'Strict Attempt In Progress'
                        : 'Pending Resume Upload (1 Attempt Only)'}
                    </span>
                  </div>

                  {t.status === 'ended' && sub?.status !== 'evaluated' && (
                    <div className="p-3 rounded-xl bg-[#17151B]/10 border border-[#17151B]/30 text-xs text-[#17151B] font-semibold">
                      This exam has been ended by your T&amp;P Officer. Submissions are closed.
                    </div>
                  )}

                  {t.status !== 'ended' && sub?.status === 'retake_granted' && (
                    <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-xs text-amber-900 font-semibold">
                      Retest Authorized by {evalData?.retakeGrantedBy || 'T&P Officer'} — You have been granted 1 new strict attempt. Upload/confirm your resume below to begin.
                    </div>
                  )}

                  {/* Step 1: Upload / Confirm Resume & Generate Questions (Locked once questions are generated) */}
                  {t.status !== 'ended' && sub?.status !== 'evaluated' && (questions.length === 0 || sub?.status === 'retake_granted') && (
                    <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-3">
                      <div className="text-xs font-bold text-[#17151B]">
                        Step 1: Upload Your Resume (PDF / TXT) or Paste Resume Summary
                      </div>
                      <input
                        type="file"
                        accept=".pdf,.txt,.md,.doc,.docx"
                        onChange={(e) => setMiResumeFiles((p) => ({ ...p, [t.id]: e.target.files?.[0] || null }))}
                        className="text-xs text-[#4A433C] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-brand file:text-white cursor-pointer"
                      />
                      <textarea
                        rows={3}
                        value={miResumeText}
                        onChange={(e) => setMiResumeText(e.target.value)}
                        placeholder="Paste or edit your resume text / projects / skills here (or upload a PDF above)..."
                        className="w-full p-2.5 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
                      />
                      <button
                        type="button"
                        disabled={miBusyId === t.id}
                        onClick={async () => {
                          setMiBusyId(t.id);
                          try {
                            const fd = new FormData();
                            fd.append('resumeText', miResumeText);
                            if (miResumeFiles[t.id]) fd.append('resume', miResumeFiles[t.id] as File);
                            const res = await apiRequest(`/api/student/mock-interviews/${t.id}/start`, {
                              method: 'POST',
                              body: fd,
                            });
                            setMiAnswers((prev) => ({
                              ...prev,
                              [t.id]: Array((res.submission?.questions || []).length).fill(''),
                            }));
                            showToast('Personalized interview questions generated from your resume!');
                            await loadMockInterviews();
                          } catch (err: any) {
                            showToast(err.message);
                          } finally {
                            setMiBusyId(null);
                          }
                        }}
                        className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold flex items-center gap-2 cursor-pointer"
                      >
                        {miBusyId === t.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                        Upload Resume &amp; Start Strict Mock Interview (1 Attempt)
                      </button>
                    </div>
                  )}

                  {/* Step 2: Answer Generated Questions (Camera Proctored) */}
                  {t.status !== 'ended' && questions.length > 0 && sub?.status !== 'evaluated' && (
                    <div className="space-y-3">
                      <InterviewProctorCamera
                        active={activePage === 'mock_interview' && t.status !== 'ended' && questions.length > 0 && sub?.status !== 'evaluated'}
                        testId={t.id}
                        onWarning={(count, reason) => {
                          showToast(`Proctoring Warning ${count}/3: ${reason}`);
                          const latestAns = miAnswersRef.current[t.id] || Array(questions.length).fill('');
                          pushMockProgress(t.id, latestAns, questions.length, count, reason);
                        }}
                        onAutoSubmitCopy={(count, reason, events) => {
                          const latestAns = miAnswersRef.current[t.id] || Array(questions.length).fill('');
                          void submitMockInterviewTest(t.id, latestAns, {
                            flagged: true,
                            warnings: count,
                            reason,
                            events,
                          });
                        }}
                      />
                      <div className="text-xs font-bold text-[#17151B] flex flex-wrap items-center justify-between gap-2">
                        <span>Step 2: Answer All {questions.length} Resume-Tailored Questions</span>
                        <span className="text-[11px] font-semibold text-brand-ink">
                          Strict Mode: 1 Attempt • Camera Proctored • Copy/Paste Disabled
                        </span>
                      </div>
                      {questions.map((q: any, qIdx: number) => (
                        <div key={q.id || qIdx} className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="px-2 py-0.5 rounded bg-brand/12 text-brand-ink text-[10px] font-bold uppercase">
                              {q.category || 'Technical'}
                            </span>
                            <span className="text-[11px] font-semibold text-[#6A6158]">{q.maxMarks || 20} Marks</span>
                          </div>
                          <div className="text-sm font-semibold text-[#17151B]">
                            Q{qIdx + 1}. {q.question}
                          </div>
                          <textarea
                            rows={3}
                            placeholder="Write your detailed answer with architecture, trade-offs, and metrics (paste disabled)..."
                            value={currentAnswers[qIdx] || ''}
                            onPaste={(e) => {
                              e.preventDefault();
                              showToast('Paste is disabled during strict AI Mock Interview.');
                            }}
                            onCopy={(e) => e.preventDefault()}
                            onCut={(e) => e.preventDefault()}
                            onChange={(e) => {
                              const nextArr = [...currentAnswers];
                              nextArr[qIdx] = e.target.value;
                              setMiAnswers((prev) => ({ ...prev, [t.id]: nextArr }));
                              pushMockProgress(t.id, nextArr, questions.length);
                            }}
                            className="w-full p-2.5 rounded-lg bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
                          />
                        </div>
                      ))}

                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={miBusyId === t.id}
                          onClick={() => void submitMockInterviewTest(t.id, currentAnswers)}
                          className="px-5 py-2.5 rounded-xl bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-xs font-bold flex items-center gap-2 cursor-pointer"
                        >
                          {miBusyId === t.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Submit Answers for AI Evaluation &amp; Score
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Step 3: Evaluation & Score Report */}
                  {sub?.status === 'evaluated' && evalData && (
                    <div
                      className={`p-4 rounded-xl border space-y-3 ${
                        evalData.proctoringFlagged || evalData.proctoringStatus === 'COPY'
                          ? 'bg-rose-500/10 border-rose-500/40'
                          : 'bg-brand-accent/10 border-brand-accent/35'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold uppercase tracking-wider text-brand-accent-ink">
                            Mock Interview Result — {evalData.readinessVerdict}
                          </div>
                          <div className="text-2xl font-extrabold text-[#17151B]">
                            {sub.total_score} / {sub.max_score}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {evalData.hadCopyCase && (evalData.isRetest || (evalData.retakeCount || 0) > 0) && (
                            <span className="px-2.5 py-1 rounded-full bg-amber-600 text-white text-[11px] font-bold">
                              COPY CASE RETEST{evalData.retakeCount ? ` (#${evalData.retakeCount})` : ''}
                            </span>
                          )}
                          {(evalData.proctoringFlagged || evalData.proctoringStatus === 'COPY') && (
                            <span className="px-2.5 py-1 rounded-full bg-rose-600 text-white text-[11px] font-bold">
                              MARKED AS COPY ({evalData.proctoringWarnings || 3}/3 Warnings)
                            </span>
                          )}
                          <span className="px-2.5 py-1 rounded-full bg-brand-accent/15 text-brand-accent-ink text-[11px] font-semibold">
                            {String(evalData.provider || '').startsWith('groq')
                              ? 'Scored On-the-Spot by Groq AI'
                              : 'Instant AI Evaluation'}
                          </span>
                        </div>
                      </div>
                      {(evalData.proctoringFlagged || evalData.proctoringStatus === 'COPY') && (
                        <div className="p-2.5 rounded-lg bg-rose-600/10 border border-rose-600/30 text-xs text-rose-800 font-medium">
                          Auto-submitted after 3/3 camera proctoring warnings: {evalData.proctoringReason || 'Face turned away or looking down detected.'}
                        </div>
                      )}
                      <div className="text-[11px] text-[#6A6158] font-medium">
                        Attempt Locked (1/1 Used) — Only your T&amp;P Officer can authorize a retest.
                      </div>
                      <p className="text-xs text-[#17151B] leading-relaxed">{evalData.overallFeedback}</p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="p-3 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">
                          <div className="font-bold text-brand-accent-ink mb-1">Strengths</div>
                          <ul className="space-y-1 text-[#2D2824]">
                            {(evalData.strengths || []).map((s: string, i: number) => (
                              <li key={i}>• {s}</li>
                            ))}
                          </ul>
                        </div>
                        <div className="p-3 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">
                          <div className="font-bold text-brand-ink mb-1">Areas to Improve</div>
                          <ul className="space-y-1 text-[#2D2824]">
                            {(evalData.improvements || []).map((s: string, i: number) => (
                              <li key={i}>• {s}</li>
                            ))}
                          </ul>
                        </div>
                      </div>

                      <div className="space-y-2 pt-1">
                        <div className="text-xs font-bold text-[#17151B]">Per-Question Breakdown</div>
                        {(evalData.questionEvaluations || []).map((qe: any, idx: number) => (
                          <div key={idx} className="p-3 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-1">
                            <div className="flex justify-between font-semibold text-[#17151B]">
                              <span>Q{idx + 1}. {questions[idx]?.question}</span>
                              <span className="text-brand-accent-ink shrink-0 ml-2">{qe.score}/{qe.maxMarks}</span>
                            </div>
                            <div className="text-[#6A6158]">Your Answer: {sub.answers?.[idx] || '(blank)'}</div>
                            <div className="text-brand-ink">Feedback: {qe.feedback}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* S8. MY REPORTS */}
      {activePage === 'reports' && (
        <div className="space-y-5">
          <div className="glass-card p-5 rounded-2xl">
            <h3 className="text-sm font-semibold text-[#17151B] mb-3">Mock Drive Improvement Trend (Aptitude / Machine / Interview)</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={[...mockAttempts].reverse()}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#DFD7C8" />
                  <XAxis dataKey="target_role" stroke="#6A6158" fontSize={11} />
                  <YAxis stroke="#6A6158" fontSize={11} domain={[0, 30]} />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="aptitude_score" name="Aptitude (/30)" stroke="var(--brand)" strokeWidth={2.5} dot={{ r: 4 }} />
                  <Line type="monotone" dataKey="machine_score" name="Machine Test (/20)" stroke="var(--brand-accent)" strokeWidth={2.5} dot={{ r: 4 }} />
                  <Line type="monotone" dataKey="interview_score" name="AI Interview (/20)" stroke="var(--highlight)" strokeWidth={2.5} dot={{ r: 4 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="space-y-3">
            {mockAttempts.map((m: any) => (
              <div key={m.id} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <div className="text-base font-bold text-[#17151B]">{m.target_role}</div>
                  <div className="flex gap-2 text-xs">
                    <span className="px-2.5 py-1 rounded bg-brand/12 text-brand-ink">Apt: {m.aptitude_score}/{m.aptitude_total}</span>
                    <span className="px-2.5 py-1 rounded bg-brand-accent/12 text-brand-accent-ink">Machine: {m.machine_score}/{m.machine_total}</span>
                    <span className="px-2.5 py-1 rounded bg-brand/12 text-brand-ink">Interview: {m.interview_score}/{m.interview_total}</span>
                  </div>
                </div>
                <div className="text-xs text-[#4A433C]">{m.feedback}</div>
                <div className="text-xs text-rose-700">Weak Topics: {(m.weakTopics || []).join(', ') || 'None'}</div>
                <div className="text-[11px] text-[#6A6158]">Reason Codes: {(m.reasonCodes || []).join(' | ')}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activePage === 'leaderboards' && <LeaderboardsPanel />}

      {/* S9. MY DRIVES & ELIGIBILITY */}
      {activePage === 'drives' && (
        <div className="space-y-5">
          {recentInterviews.length > 0 && (
            <div className="p-5 rounded-2xl bg-brand-accent/10 border border-brand-accent/35 space-y-3">
              <h3 className="text-sm font-semibold text-brand-accent-ink">Recent Interviews Taken by College</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {recentInterviews.map((ri: any) => (
                  <div key={ri.id} className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-xs space-y-1">
                    <div className="font-bold text-[#17151B]">{ri.company_name} — {ri.role_title}</div>
                    <div className="text-brand-accent-ink">Stage: {ri.stage} • {ri.interview_slot || ri.drive_date}</div>
                    <div className="text-[#6A6158]">{ri.interview_feedback}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-4">
            {drives.map((d: any) => {
              const app = applications.find((a: any) => a.drive_id === d.id);
              return (
                <div key={d.id} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
                  <div className="flex flex-wrap justify-between items-start gap-3">
                    <div>
                      <h3 className="text-base font-bold text-[#17151B]">
                        {d.company_name} — {d.role_title} ({d.package_lpa} LPA)
                      </h3>
                      <div className="text-xs text-[#6A6158]">
                        {d.drive_date} • {d.room} • Policy {d.policy_version || 'v1.0'} • JD {d.jd_version}
                      </div>
                      <div className="text-xs text-brand-ink mt-1">
                        Must-Have: {(d.mustHaveSkills || []).join(', ')} | Preferred: {(d.preferredSkills || []).join(', ')}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {app && (
                        <span
                          className={`px-3 py-1 rounded-full text-xs font-semibold ${
                            app.eligible ? 'bg-brand-accent/12 text-brand-accent-ink' : 'bg-rose-600/12 text-rose-700'
                          }`}
                        >
                          {app.eligible ? `Eligible (${app.stage})` : 'Not Eligible'}
                        </span>
                      )}
                      <button
                        onClick={() => handleDriveRegister(d.id)}
                        className="px-3.5 py-1.5 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold cursor-pointer"
                      >
                        Check Eligibility & Register
                      </button>
                      {app && !app.eligible && (
                        <button
                          onClick={() => {
                            setAppealDriveId(String(d.id));
                            onNavigate('appeals');
                          }}
                          className="px-3 py-1.5 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold cursor-pointer"
                        >
                          Appeal
                        </button>
                      )}
                    </div>
                  </div>

                  {app?.ruleResults?.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-2">
                      {app.ruleResults.map((rr: any, idx: number) => (
                        <div
                          key={idx}
                          className={`p-2.5 rounded-xl border text-xs ${
                            rr.passed ? 'bg-brand-accent/10 border-brand-accent/30' : 'bg-rose-600/10 border-rose-600/30'
                          }`}
                        >
                          <div className="font-semibold text-[#17151B]">{rr.rule}</div>
                          <div className="text-[11px] text-[#4A433C]">
                            Actual: {rr.actual} • <strong>{rr.passed ? 'PASS' : 'FAIL'}</strong>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* S10. APPEALS */}
      {activePage === 'appeals' && (
        <div className="space-y-5">
          <form onSubmit={handleRaiseAppeal} className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
            <h3 className="text-sm font-semibold text-[#17151B]">Raise New Eligibility / Verification Appeal</h3>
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

          <div className="space-y-3">
            {appeals.map((a: any) => (
              <div key={a.id} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-[#17151B]">
                    {a.decision_ref} • <span className="uppercase text-brand-ink">{a.status}</span>
                  </div>
                  <div className="text-xs text-[#4A433C]">{a.reason}</div>
                  {a.officer_reason && <div className="text-xs text-brand-accent-ink">Officer Decision: {a.officer_reason}</div>}
                </div>
                <div className="text-xs text-[#6A6158]">Deadline: {a.deadline}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* S11. MY PROJECTS (GITHUB LIVE VERIFICATION) */}
      {activePage === 'projects' && (
        <div className="space-y-6">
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
                    <span className="text-[11px] px-2 py-0.5 rounded bg-brand-accent/12 text-brand-accent-ink">{p.security_scan_status}</span>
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
      {activePage === 'privacy' && (
        <div className="space-y-5">
          <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
            <h3 className="text-base font-bold text-[#17151B]">India DPDP Act 2023 — Consent & Data Principal Controls</h3>
            <p className="text-xs text-[#6A6158]">
              You control read-only GitHub ingestion, AI skill profiling, and recruiter visibility. Withdrawing consent immediately stops external sharing.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {[
                ['githubReadOnly', 'GitHub Read-Only Ingestion'],
                ['recruiterVisible', 'Visible to Approved Recruiters'],
                ['aiProfiling', 'AI Gap-Bridging & Resume Assistance'],
              ].map(([key, label]) => {
                const active = profile.consent?.[key] !== false;
                return (
                  <div key={key} className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex items-center justify-between">
                    <span className="text-xs font-medium text-[#17151B]">{label}</span>
                    <button
                      onClick={async () => {
                        await apiRequest('/api/student/privacy', {
                          method: 'PUT',
                          body: JSON.stringify({ [key]: !active }),
                        });
                        showToast('Consent preferences updated & logged to audit trail.');
                        loadDashboard();
                      }}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        active ? 'bg-brand-accent text-brand-accent-on' : 'bg-rose-600/12 text-rose-700'
                      }`}
                    >
                      {active ? 'Active' : 'Withdrawn'}
                    </button>
                  </div>
                );
              })}
            </div>
            <button
              onClick={() => downloadFile('/api/student/privacy/export', 'My_CampusProof_DPDP_Data.json')}
              className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" /> Download My Complete Data (DPDP Export)
            </button>
          </div>
        </div>
      )}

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
                      : 'bg-[#24202B] hover:bg-[#322D3B] border-[#3D3747] text-[#FFFAF4]'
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
                  className="px-4 py-3 rounded-full bg-[#24202B] hover:bg-[#322D3B] border border-[#3D3747] text-[#FFFAF4] text-xs font-semibold flex items-center gap-2 cursor-pointer"
                >
                  {speakerMuted ? <VolumeX className="w-4 h-4 text-brand" /> : <Volume2 className="w-4 h-4 text-brand-accent-ink" />}
                  {speakerMuted ? 'Speaker Off' : 'Speaker On'}
                </button>

                {lastEdAudio && (
                  <button
                    type="button"
                    onClick={() => new Audio(lastEdAudio).play().catch(() => {})}
                    className="px-4 py-3 rounded-full bg-[#24202B] hover:bg-[#322D3B] border border-[#3D3747] text-[#FFFAF4] text-xs font-semibold cursor-pointer"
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
      {activePage !== 'consultant' && (
        <div className="fixed bottom-5 right-5 z-40 flex items-center gap-2.5 px-3 py-2 rounded-full bg-[#17151B]/95 border border-[#363040] text-[#FFFAF4] shadow-2xl backdrop-blur">
          <button
            type="button"
            onClick={() => (callStatus === 'idle' ? (onNavigate('consultant'), startCallWithEd()) : onNavigate('consultant'))}
            className="flex items-center gap-2.5 cursor-pointer group"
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

          {callStatus !== 'idle' && (
            <>
              <button
                type="button"
                onClick={toggleCallMicMute}
                className={`p-2 rounded-full cursor-pointer ${
                  callMuted ? 'bg-brand text-brand-on' : 'bg-[#24202B] hover:bg-[#322D3B] text-brand-accent-ink'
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
