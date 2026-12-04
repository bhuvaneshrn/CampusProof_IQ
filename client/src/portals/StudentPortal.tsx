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
  Sparkles,
  Download,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Send,
  Loader2,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { apiRequest, downloadFile } from '../lib/api';
import { GitHubInspector } from '../components/GitHubInspector';

export const STUDENT_NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'profile', label: 'My Profile & Resume', icon: User },
  { id: 'evidence', label: 'Evidence Centre', icon: FolderCheck },
  { id: 'skills', label: 'My Skills', icon: Puzzle },
  { id: 'gap', label: 'Target Role & Gap', icon: Target },
  { id: 'learning', label: 'Learning Path', icon: BookOpen },
  { id: 'mock', label: 'Mock Drive', icon: ClipboardCheck },
  { id: 'reports', label: 'My Reports', icon: BarChart3 },
  { id: 'drives', label: 'My Drives & Eligibility', icon: Building2 },
  { id: 'appeals', label: 'Appeals', icon: Scale },
  { id: 'projects', label: 'My Projects (GitHub)', icon: Wrench },
  { id: 'privacy', label: 'Privacy & Consent', icon: Lock },
  { id: 'chatbot', label: 'AI Study Chatbot', icon: MessageSquare },
  { id: 'consultant', label: 'AI Voice Consultant', icon: Mic },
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
  const [generatingResume, setGeneratingResume] = useState(false);
  const [resumeProvider, setResumeProvider] = useState('');

  // Skills & Evidence state
  const [skillFilter, setSkillFilter] = useState('All');
  const [newSkillName, setNewSkillName] = useState('');
  const [evType, setEvType] = useState('github_repo');
  const [evTitle, setEvTitle] = useState('');
  const [evUrl, setEvUrl] = useState('');
  const [evQr, setEvQr] = useState('');
  const [evSkills, setEvSkills] = useState('');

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
  const [interviewAns, setInterviewAns] = useState<string[]>(['', '', '']);

  // Appeals
  const [appealReason, setAppealReason] = useState('');
  const [appealDriveId, setAppealDriveId] = useState('');
  const [appealEvidenceUrl, setAppealEvidenceUrl] = useState('');

  // AI Chatbot
  const [chatHistory, setChatHistory] = useState<{ role: string; content: string }[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);

  // Voice Consultant (Deepgram + Groq)
  const [recording, setRecording] = useState(false);
  const [consultantTranscript, setConsultantTranscript] = useState('');
  const [consultantReply, setConsultantReply] = useState<any>(null);
  const [consultantLoading, setConsultantLoading] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  };

  const loadDashboard = async () => {
    try {
      const res = await apiRequest('/api/student/dashboard');
      setData(res);
      setResumeDraft(res.profile?.resume_text || '');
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

  const loadChat = async () => {
    const res = await apiRequest('/api/ai/chat/history?mode=chatbot');
    setChatHistory(res.messages || []);
  };

  useEffect(() => {
    loadDashboard();
    loadMockDrives();
    loadChat();
  }, []);

  if (loading || !data) {
    return (
      <div className="p-12 flex items-center justify-center text-slate-400 gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-indigo-400" /> Loading Student Workspace...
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

  const handleGenerateResume = async () => {
    setGeneratingResume(true);
    try {
      const res = await apiRequest('/api/student/resume/generate', {
        method: 'POST',
        body: JSON.stringify({ draftResumeText: resumeDraft, targetRole: selectedRole }),
      });
      setResumeProvider(res.provider);
      showToast('Groq AI generated your evidence-backed resume!');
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
    await apiRequest('/api/student/evidence', {
      method: 'POST',
      body: JSON.stringify({
        type: evType,
        title: evTitle,
        sourceUrl: evUrl,
        qrCodeRef: evQr,
        linkedSkills: evSkills
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    });
    setEvTitle('');
    setEvUrl('');
    setEvQr('');
    setEvSkills('');
    showToast('Evidence submitted to Verification Queue!');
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

  const handleMockSubmit = async () => {
    if (!activeMockId) return;
    const res = await apiRequest(`/api/student/mock-drives/${activeMockId}/submit`, {
      method: 'POST',
      body: JSON.stringify({ aptitudeAnswers: aptAnswers, machineCode, interviewAnswers: interviewAns }),
    });
    showToast(`Mock Drive scored! Check My Reports for breakdown.`);
    await Promise.all([loadMockDrives(), loadDashboard()]);
    onNavigate('reports');
  };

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

  // Deepgram Voice Consultant Recording
  const toggleRecording = async () => {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      audioChunksRef.current = [];
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        setConsultantLoading(true);
        try {
          const fd = new FormData();
          fd.append('audio', blob, 'question.webm');
          if (consultantTranscript) fd.append('transcript', consultantTranscript);
          const res = await apiRequest('/api/ai/consultant/voice', { method: 'POST', body: fd });
          setConsultantReply(res);
          if (res.transcript) setConsultantTranscript(res.transcript);
          if (res.audioDataUrl) {
            new Audio(res.audioDataUrl).play().catch(() => {});
          } else if (res.reply && 'speechSynthesis' in window) {
            window.speechSynthesis.speak(new SpeechSynthesisUtterance(res.reply));
          }
        } catch (err: any) {
          showToast(err.message);
        } finally {
          setConsultantLoading(false);
        }
      };
      mediaRecorderRef.current = mr;
      mr.start();
      setRecording(true);
    } catch {
      showToast('Microphone access denied or unavailable. Type your question below to test Deepgram + Groq!');
    }
  };

  const askConsultantText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consultantTranscript.trim()) return;
    setConsultantLoading(true);
    try {
      const fd = new FormData();
      fd.append('transcript', consultantTranscript);
      const res = await apiRequest('/api/ai/consultant/voice', { method: 'POST', body: fd });
      setConsultantReply(res);
      if (res.audioDataUrl) {
        new Audio(res.audioDataUrl).play().catch(() => {});
      } else if (res.reply && 'speechSynthesis' in window) {
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(res.reply));
      }
    } finally {
      setConsultantLoading(false);
    }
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
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-emerald-600 text-white text-sm font-medium shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          {toast}
        </div>
      )}

      {/* S1. DASHBOARD */}
      {activePage === 'dashboard' && (
        <div className="space-y-6">
          {/* Top Readiness Strip */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl bg-gradient-to-br from-indigo-950/70 to-slate-900 border border-indigo-800/50">
              <div className="text-xs text-indigo-300">Verified Skills</div>
              <div className="text-2xl font-extrabold text-white mt-1">
                {summary.verifiedSkillsCount} <span className="text-sm font-normal text-slate-400">of {summary.totalSkillsCount}</span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Target: {profile.targetRoles?.[0]}</div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
              <div className="text-xs text-slate-400">Open Learning Gaps</div>
              <div className="text-2xl font-extrabold text-amber-300 mt-1">{summary.openGapsCount}</div>
              <div className="text-[11px] text-slate-400 mt-1">Next deadline: {summary.nextDeadline}</div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
              <div className="text-xs text-slate-400">Pending Appeals</div>
              <div className="text-2xl font-extrabold text-cyan-300 mt-1">{summary.pendingAppealsCount}</div>
              <div className="text-[11px] text-slate-400 mt-1">Policy-versioned reviews</div>
            </div>
            <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
              <div className="text-xs text-slate-400">Expiring / Expired Skills</div>
              <div className="text-2xl font-extrabold text-rose-400 mt-1">{summary.expiringSkillsCount}</div>
              <div className="text-[11px] text-slate-400 mt-1">
                GitHub Consent: {profile.consent?.githubReadOnly ? 'Active (Read-Only)' : 'Revoked'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Next Tasks */}
            <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">Next Evidence-Producing Tasks</h3>
                <button onClick={() => onNavigate('learning')} className="text-xs text-indigo-400 hover:underline cursor-pointer">
                  Open Learning Path →
                </button>
              </div>
              {tasks.map((t: any) => (
                <div key={t.id} className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-white">{t.title}</div>
                    <div className="text-xs text-slate-400">Skill: {t.skill_name} • Due: {t.due_date}</div>
                  </div>
                  <button
                    onClick={() => onNavigate('learning')}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium shrink-0 cursor-pointer"
                  >
                    {t.status === 'pending' ? 'Start Task' : t.status}
                  </button>
                </div>
              ))}
            </div>

            {/* Recent Interviews Taken by College & Upcoming Drives */}
            <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">Recent College Interviews & Upcoming Drives</h3>
                <button onClick={() => onNavigate('drives')} className="text-xs text-indigo-400 hover:underline cursor-pointer">
                  All Drives →
                </button>
              </div>
              {recentInterviews.map((ri: any) => (
                <div key={ri.id} className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-800/50">
                  <div className="flex justify-between text-sm font-semibold text-white">
                    <span>{ri.company_name} — {ri.role_title}</span>
                    <span className="text-xs text-emerald-300">{ri.stage}</span>
                  </div>
                  <div className="text-xs text-slate-300 mt-1">{ri.interview_slot || ri.drive_date}</div>
                  {ri.interview_feedback && <div className="text-[11px] text-slate-400 mt-1">{ri.interview_feedback}</div>}
                </div>
              ))}
              {drives.slice(0, 2).map((d: any) => (
                <div key={d.id} className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between">
                  <div>
                    <div className="text-sm font-medium text-white">{d.company_name} ({d.package_lpa} LPA)</div>
                    <div className="text-xs text-slate-400">{d.role_title} • {d.drive_date} • {d.room}</div>
                  </div>
                  <button
                    onClick={() => onNavigate('drives')}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-white cursor-pointer"
                  >
                    Open Drive
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Quick AI Shortcuts */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <button
              onClick={() => onNavigate('profile')}
              className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 hover:border-indigo-500/60 text-left transition cursor-pointer"
            >
              <div className="text-sm font-semibold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-indigo-400" /> Groq AI Resume Builder
              </div>
              <div className="text-xs text-slate-400 mt-1">Upload draft & generate ATS-ready PDF from verified skills.</div>
            </button>
            <button
              onClick={() => onNavigate('chatbot')}
              className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 hover:border-indigo-500/60 text-left transition cursor-pointer"
            >
              <div className="text-sm font-semibold text-white flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-cyan-400" /> AI Study Chatbot
              </div>
              <div className="text-xs text-slate-400 mt-1">Ask Groq AI for study roadmaps, SQL help, and interview prep.</div>
            </button>
            <button
              onClick={() => onNavigate('consultant')}
              className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 hover:border-indigo-500/60 text-left transition cursor-pointer"
            >
              <div className="text-sm font-semibold text-white flex items-center gap-2">
                <Mic className="w-4 h-4 text-emerald-400" /> Deepgram Voice Consultant
              </div>
              <div className="text-xs text-slate-400 mt-1">Speak directly to your AI study & career consultant.</div>
            </button>
          </div>
        </div>
      )}

      {/* S2. MY PROFILE & RESUME */}
      {activePage === 'profile' && (
        <div className="space-y-6">
          <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-white">{data.user.name}</h2>
              <p className="text-xs text-slate-400">
                {data.college?.name} • {profile.branch} • Batch {profile.batch_year} • CGPA {profile.cgpa} • Backlogs {profile.backlogs}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-right">
                <div className="text-xs text-slate-400">Profile Completeness</div>
                <div className="text-sm font-bold text-emerald-400">{profile.profile_completeness}%</div>
              </div>
              <button
                onClick={() => downloadFile('/api/student/resume/pdf', `${data.user.name.replace(/\s+/g, '_')}_Resume.pdf`)}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" /> Download Resume PDF
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Upload Existing Resume + Trigger Groq */}
            <form onSubmit={handleUploadResume} className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Upload className="w-4 h-4 text-indigo-400" /> Upload Resume & Enhance via Groq Resume API
              </h3>
              <input
                type="file"
                accept=".pdf,.txt,.md"
                onChange={(e) => setResumeFile(e.target.files?.[0] || null)}
                className="text-xs text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-indigo-600 file:text-white cursor-pointer"
              />
              <textarea
                rows={7}
                value={resumeDraft}
                onChange={(e) => setResumeDraft(e.target.value)}
                placeholder="Paste your current resume text, achievements, or internship notes..."
                className="w-full p-3 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Save / Upload Draft
                </button>
                <button
                  type="button"
                  onClick={handleGenerateResume}
                  disabled={generatingResume}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
                >
                  {generatingResume ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  Generate Good Resume (Groq API)
                </button>
              </div>
              {resumeProvider && <div className="text-[11px] text-emerald-400">Generated using: {resumeProvider}</div>}
            </form>

            {/* Groq Generated Resume Preview */}
            <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">AI-Generated Evidence-Backed Resume Preview</h3>
                {profile.generatedResume?.atsScore && (
                  <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-semibold">
                    ATS Score: {profile.generatedResume.atsScore}/100
                  </span>
                )}
              </div>
              {profile.generatedResume?.summary ? (
                <div className="p-4 rounded-xl bg-white text-slate-900 text-xs space-y-3 max-h-[420px] overflow-y-auto">
                  <div className="border-b pb-2">
                    <div className="text-base font-bold text-indigo-950">{data.user.name}</div>
                    <div className="text-indigo-700 font-medium">{profile.generatedResume.headline}</div>
                  </div>
                  <p className="leading-relaxed">{profile.generatedResume.summary}</p>
                  <div>
                    <div className="font-bold text-slate-800 uppercase text-[10px]">Verified Skills</div>
                    <div className="text-slate-700 mt-0.5">{(profile.generatedResume.verifiedSkills || []).join(' • ')}</div>
                  </div>
                  <div>
                    <div className="font-bold text-slate-800 uppercase text-[10px]">Verified Projects</div>
                    {(profile.generatedResume.projects || []).map((p: any, i: number) => (
                      <div key={i} className="mt-1">
                        <div className="font-semibold">
                          {p.title} <span className="text-emerald-700">[{p.verificationBadge}]</span>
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
                    <div className="p-2 rounded bg-indigo-50 text-indigo-900">
                      <strong>AI Tips:</strong> {profile.generatedResume.improvementTips.join(' ')}
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-8 rounded-xl bg-slate-950 border border-slate-800 text-center text-xs text-slate-400">
                  Click <strong>Generate Good Resume (Groq API)</strong> to build a polished ATS resume directly from your verified skills, GitHub repos & uploaded draft.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* S3. EVIDENCE CENTRE */}
      {activePage === 'evidence' && (
        <div className="space-y-6">
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-white font-medium">
              Connected Sources:{' '}
              <span className="text-emerald-400">
                GitHub ({profile.github_connected ? `✓ @${profile.github_username}` : 'Not connected'})
              </span>
            </div>
            <div className="text-xs text-slate-400">No GitHub? Submit Certificates (QR/URL), Lab Work, Competitions, or Private Projects.</div>
          </div>

          <form onSubmit={handleSubmitEvidence} className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
            <h3 className="text-sm font-semibold text-white">Submit New Evidence Artifact</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <select
                value={evType}
                onChange={(e) => setEvType(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              >
                <option value="github_repo">GitHub Repository (Read-only)</option>
                <option value="certificate">Certificate (QR / Verification URL)</option>
                <option value="lab_work">Academic Lab Work</option>
                <option value="competition">Hackathon / Competition</option>
                <option value="private_project">Private Project (Mentor Attestation)</option>
              </select>
              <input
                type="text"
                required
                placeholder="Evidence Title"
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
              <input
                type="text"
                placeholder="GitHub / Credential URL"
                value={evUrl}
                onChange={(e) => setEvUrl(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
              <input
                type="text"
                placeholder="QR Reference Code (optional)"
                value={evQr}
                onChange={(e) => setEvQr(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
              <input
                type="text"
                placeholder="Linked Skills (comma-separated, e.g. SQL, Docker)"
                value={evSkills}
                onChange={(e) => setEvSkills(e.target.value)}
                className="md:col-span-2 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>
            <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer">
              Submit Evidence
            </button>
          </form>

          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400">
                <tr>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Title & Source</th>
                  <th className="px-4 py-3">Linked Skills</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">AI Suggestion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {evidence.map((e: any) => (
                  <tr key={e.id}>
                    <td className="px-4 py-3 text-indigo-300 uppercase font-medium">{e.type.replace('_', ' ')}</td>
                    <td className="px-4 py-3 text-white">
                      <div className="font-medium">{e.title}</div>
                      {e.source_url && <div className="text-[11px] text-slate-400 truncate max-w-xs">{e.source_url}</div>}
                    </td>
                    <td className="px-4 py-3 text-slate-300">{(e.linkedSkills || []).join(', ') || '—'}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full ${
                          e.status === 'Verified'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : e.status === 'Rejected'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {e.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-400 max-w-xs">{e.ai_suggestion}</td>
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
                    skillFilter === st ? 'bg-indigo-600 text-white' : 'bg-slate-900 border border-slate-800 text-slate-300'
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
                className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
              />
              <button type="submit" className="px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-medium flex items-center gap-1 cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> Add Claimed
              </button>
            </form>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {skills
              .filter((s: any) => skillFilter === 'All' || s.state === skillFilter)
              .map((s: any) => (
                <div key={s.id} className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-base font-bold text-white">{s.name}</span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                        s.state === 'Verified'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : s.state === 'Expired'
                          ? 'bg-rose-500/20 text-rose-300'
                          : s.state === 'Claimed'
                          ? 'bg-slate-700 text-slate-300'
                          : 'bg-indigo-500/20 text-indigo-300'
                      }`}
                    >
                      {s.state}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400">
                    Source: {s.source} • Confidence: <strong className="text-slate-200">{s.confidence}%</strong>
                  </div>
                  <div className="text-xs text-slate-300">{s.explanation}</div>
                  <div className="text-[11px] text-slate-500 flex justify-between pt-1">
                    <span>Taxonomy: {s.taxonomy_code}</span>
                    <span>Expires: {s.expires_at || 'N/A'}</span>
                  </div>
                  {s.state === 'Expired' && (
                    <button
                      onClick={() => handleReverify(s.id)}
                      className="w-full mt-2 py-1.5 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-300 text-xs font-medium flex items-center justify-center gap-1 cursor-pointer"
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
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-400">Target Role:</span>
              <select
                value={selectedRole}
                onChange={(e) => setSelectedRole(e.target.value)}
                className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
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
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer"
            >
              Generate Evidence-Producing Learning Tasks
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { title: 'Matched (Verified)', items: matchedCols, color: 'border-emerald-800/60 bg-emerald-950/20 text-emerald-300' },
              { title: 'Weak Evidence', items: weakCols, color: 'border-amber-800/60 bg-amber-950/20 text-amber-300' },
              { title: 'Stale / Expired', items: staleCols, color: 'border-rose-800/60 bg-rose-950/20 text-rose-300' },
              { title: 'Missing', items: missingCols, color: 'border-slate-700 bg-slate-900/70 text-slate-300' },
            ].map((col) => (
              <div key={col.title} className={`p-4 rounded-2xl border ${col.color} space-y-3`}>
                <div className="text-sm font-bold">{col.title} ({col.items.length})</div>
                {col.items.length === 0 ? (
                  <div className="text-xs text-slate-500">None in this category.</div>
                ) : (
                  col.items.map((item, idx) => (
                    <div key={idx} className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 space-y-1">
                      <div className="flex justify-between items-center">
                        <span className="text-xs font-semibold text-white">{item.name}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">{item.tag}</span>
                      </div>
                      <div className="text-[11px] text-slate-400">{item.reason}</div>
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
            <h3 className="text-base font-semibold text-white">Personalized AI Learning Path (Evidence-Producing)</h3>
            <button
              onClick={handleGenerateTasks}
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer"
            >
              Refresh Tasks from Skill Gap
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {tasks.map((t: any) => (
              <div key={t.id} className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <span className="text-[10px] uppercase px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300">{t.skill_name}</span>
                    <h4 className="text-sm font-bold text-white mt-1.5">{t.title}</h4>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] ${
                      t.status === 'submitted' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {t.status}
                  </span>
                </div>
                <p className="text-xs text-slate-300">{t.description}</p>
                <div className="text-[11px] text-slate-400">Due: {t.due_date} • Type: {t.task_type}</div>
                {submittingTaskId === t.id ? (
                  <div className="space-y-2 pt-2 border-t border-slate-800">
                    <input
                      type="text"
                      placeholder="GitHub Repo / Submission Link"
                      value={taskUrl}
                      onChange={(e) => setTaskUrl(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                    />
                    <input
                      type="text"
                      placeholder="Implementation note..."
                      value={taskNote}
                      onChange={(e) => setTaskNote(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                    />
                    <div className="flex gap-2">
                      <button
                        onClick={() => handleTaskSubmit(t.id)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium cursor-pointer"
                      >
                        Submit Evidence
                      </button>
                      <button onClick={() => setSubmittingTaskId(null)} className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-300 cursor-pointer">
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    onClick={() => setSubmittingTaskId(t.id)}
                    className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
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
          <div className="flex flex-wrap gap-2">
            {(mockData.mockDrives || []).map((md: any) => (
              <button
                key={md.id}
                onClick={() => setActiveMockId(md.id)}
                className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                  activeMockId === md.id ? 'bg-indigo-600 text-white' : 'bg-slate-900 border border-slate-800 text-slate-300'
                }`}
              >
                {md.title} ({md.target_role})
              </button>
            ))}
          </div>

          {(() => {
            const activeMock = (mockData.mockDrives || []).find((m: any) => m.id === activeMockId);
            if (!activeMock) return null;
            return (
              <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
                  <div>
                    <h3 className="text-base font-bold text-white">{activeMock.title}</h3>
                    <p className="text-xs text-slate-400">Retake Policy: {activeMock.retake_policy}</p>
                  </div>
                  <div className="flex gap-2">
                    {(['aptitude', 'machine', 'interview'] as const).map((r) => (
                      <button
                        key={r}
                        onClick={() => setMockRound(r)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                          mockRound === r ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {r === 'aptitude' ? '1. Aptitude' : r === 'machine' ? '2. Machine Test' : '3. Interview'}
                      </button>
                    ))}
                  </div>
                </div>

                {mockRound === 'aptitude' && (
                  <div className="space-y-4">
                    {(activeMock.aptitudeQuestions || []).map((q: any, idx: number) => (
                      <div key={idx} className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <div className="text-sm font-medium text-white">
                          Q{idx + 1}. {q.q} <span className="text-xs text-indigo-400">[{q.topic}]</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {(q.options || []).map((opt: string, oIdx: number) => (
                            <label
                              key={oIdx}
                              className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 cursor-pointer ${
                                aptAnswers[idx] === oIdx
                                  ? 'bg-indigo-600/20 border-indigo-500 text-white'
                                  : 'bg-slate-900 border-slate-800 text-slate-300'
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
                      <div key={mq.id} className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs">
                        <div className="font-semibold text-white">
                          {mq.title} ({mq.marks} marks)
                        </div>
                        <div className="text-slate-400 mt-1">{mq.prompt}</div>
                      </div>
                    ))}
                    <textarea
                      rows={8}
                      value={machineCode}
                      onChange={(e) => setMachineCode(e.target.value)}
                      className="w-full p-3.5 rounded-xl bg-slate-950 border border-slate-700 font-mono text-xs text-emerald-300"
                    />
                  </div>
                )}

                {mockRound === 'interview' && (
                  <div className="space-y-3">
                    {(activeMock.interviewQuestions || []).map((iq: string, idx: number) => (
                      <div key={idx} className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                        <div className="text-sm font-medium text-white">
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
                          className="w-full p-2.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                        />
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex justify-end pt-2">
                  <button
                    onClick={handleMockSubmit}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer"
                  >
                    Submit All 3 Rounds & Generate Personal Report
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* S8. MY REPORTS */}
      {activePage === 'reports' && (
        <div className="space-y-5">
          <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800">
            <h3 className="text-sm font-semibold text-white mb-3">Mock Drive Improvement Trend</h3>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={[...mockAttempts].reverse()}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="target_role" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} />
                  <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#fff' }} />
                  <Line type="monotone" dataKey="aptitude_score" name="Aptitude (/30)" stroke="#6366f1" strokeWidth={2} />
                  <Line type="monotone" dataKey="machine_score" name="Machine (/20)" stroke="#10b981" strokeWidth={2} />
                  <Line type="monotone" dataKey="interview_score" name="Interview (/20)" stroke="#f59e0b" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="space-y-3">
            {mockAttempts.map((m: any) => (
              <div key={m.id} className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-2">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <div className="text-base font-bold text-white">{m.target_role}</div>
                  <div className="flex gap-2 text-xs">
                    <span className="px-2.5 py-1 rounded bg-indigo-500/20 text-indigo-300">Apt: {m.aptitude_score}/{m.aptitude_total}</span>
                    <span className="px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-300">Machine: {m.machine_score}/{m.machine_total}</span>
                    <span className="px-2.5 py-1 rounded bg-amber-500/20 text-amber-300">Interview: {m.interview_score}/{m.interview_total}</span>
                  </div>
                </div>
                <div className="text-xs text-slate-300">{m.feedback}</div>
                <div className="text-xs text-rose-300">Weak Topics: {(m.weakTopics || []).join(', ') || 'None'}</div>
                <div className="text-[11px] text-slate-400">Reason Codes: {(m.reasonCodes || []).join(' | ')}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* S9. MY DRIVES & ELIGIBILITY */}
      {activePage === 'drives' && (
        <div className="space-y-5">
          {recentInterviews.length > 0 && (
            <div className="p-5 rounded-2xl bg-emerald-950/20 border border-emerald-800/50 space-y-3">
              <h3 className="text-sm font-semibold text-emerald-300">Recent Interviews Taken by College</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {recentInterviews.map((ri: any) => (
                  <div key={ri.id} className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-1">
                    <div className="font-bold text-white">{ri.company_name} — {ri.role_title}</div>
                    <div className="text-emerald-300">Stage: {ri.stage} • {ri.interview_slot || ri.drive_date}</div>
                    <div className="text-slate-400">{ri.interview_feedback}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-4">
            {drives.map((d: any) => {
              const app = applications.find((a: any) => a.drive_id === d.id);
              return (
                <div key={d.id} className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
                  <div className="flex flex-wrap justify-between items-start gap-3">
                    <div>
                      <h3 className="text-base font-bold text-white">
                        {d.company_name} — {d.role_title} ({d.package_lpa} LPA)
                      </h3>
                      <div className="text-xs text-slate-400">
                        {d.drive_date} • {d.room} • Policy {d.policy_version || 'v1.0'} • JD {d.jd_version}
                      </div>
                      <div className="text-xs text-indigo-300 mt-1">
                        Must-Have: {(d.mustHaveSkills || []).join(', ')} | Preferred: {(d.preferredSkills || []).join(', ')}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {app && (
                        <span
                          className={`px-3 py-1 rounded-full text-xs font-semibold ${
                            app.eligible ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                          }`}
                        >
                          {app.eligible ? `Eligible (${app.stage})` : 'Not Eligible'}
                        </span>
                      )}
                      <button
                        onClick={() => handleDriveRegister(d.id)}
                        className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer"
                      >
                        Check Eligibility & Register
                      </button>
                      {app && !app.eligible && (
                        <button
                          onClick={() => {
                            setAppealDriveId(String(d.id));
                            onNavigate('appeals');
                          }}
                          className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold cursor-pointer"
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
                            rr.passed ? 'bg-emerald-950/20 border-emerald-800/40' : 'bg-rose-950/30 border-rose-800/50'
                          }`}
                        >
                          <div className="font-semibold text-white">{rr.rule}</div>
                          <div className="text-[11px] text-slate-300">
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
          <form onSubmit={handleRaiseAppeal} className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-3">
            <h3 className="text-sm font-semibold text-white">Raise New Eligibility / Verification Appeal</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <select
                value={appealDriveId}
                onChange={(e) => setAppealDriveId(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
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
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>
            <textarea
              rows={3}
              required
              placeholder="Explain why you qualify or attach updated verification proof..."
              value={appealReason}
              onChange={(e) => setAppealReason(e.target.value)}
              className="w-full p-3 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
            <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold cursor-pointer">
              Submit Appeal
            </button>
          </form>

          <div className="space-y-3">
            {appeals.map((a: any) => (
              <div key={a.id} className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex flex-wrap justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-white">
                    {a.decision_ref} • <span className="uppercase text-indigo-300">{a.status}</span>
                  </div>
                  <div className="text-xs text-slate-300">{a.reason}</div>
                  {a.officer_reason && <div className="text-xs text-emerald-300">Officer Decision: {a.officer_reason}</div>}
                </div>
                <div className="text-xs text-slate-400">Deadline: {a.deadline}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* S11. MY PROJECTS (GITHUB LIVE VERIFICATION) */}
      {activePage === 'projects' && (
        <div className="space-y-6">
          <GitHubInspector
            initialUrl={profile.github_project_url || 'https://github.com/expressjs/express'}
            studentUsername={profile.github_username || ''}
            title="My Projects — Live GitHub Verification, Contributors & Main Branch Commit Analysis"
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {evidence
              .filter((e: any) => e.type === 'github_repo' || e.type === 'private_project')
              .map((p: any) => (
                <div key={p.id} className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-bold text-white">{p.title}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">{p.security_scan_status}</span>
                  </div>
                  <div className="text-xs text-slate-400">NDA Declared: {p.nda_declared ? 'Yes (Protected from Recruiter code view)' : 'Public / Open'}</div>
                  <button
                    onClick={async () => {
                      await apiRequest(`/api/student/projects/${p.id}/nda`, {
                        method: 'PUT',
                        body: JSON.stringify({ ndaDeclared: !p.nda_declared }),
                      });
                      loadDashboard();
                    }}
                    className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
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
          <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
            <h3 className="text-base font-bold text-white">India DPDP Act 2023 — Consent & Data Principal Controls</h3>
            <p className="text-xs text-slate-400">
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
                  <div key={key} className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-medium text-white">{label}</span>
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
                        active ? 'bg-emerald-600 text-white' : 'bg-rose-600/30 text-rose-300'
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
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" /> Download My Complete Data (DPDP Export)
            </button>
          </div>
        </div>
      )}

      {/* S13. AI STUDY CHATBOT (GROQ CHAT API) */}
      {activePage === 'chatbot' && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 flex flex-col h-[72vh]">
          <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-indigo-400" /> AI Study & Placement Chatbot (Groq Chat API)
              </h3>
              <p className="text-[11px] text-slate-400">
                Grounded in your verified skills, expired proofs, and mock drive weak topics.
              </p>
            </div>
            <div className="flex gap-1.5">
              {['Give me a 7-day SQL improvement plan', 'How can I boost my ATS resume score?', 'Quiz me on Backend interview questions'].map(
                (q) => (
                  <button
                    key={q}
                    onClick={(e) => handleSendChat(e, q)}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300 cursor-pointer"
                  >
                    {q}
                  </button>
                )
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-3">
            {chatHistory.length === 0 && (
              <div className="text-center text-xs text-slate-400 py-12">
                Start a conversation with your Groq AI Study Mentor! Ask about study schedules, SQL/DSA gaps, or project ideas.
              </div>
            )}
            {chatHistory.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[80%] px-4 py-2.5 rounded-2xl text-xs leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user' ? 'bg-indigo-600 text-white' : 'bg-slate-950 border border-slate-800 text-slate-200'
                  }`}
                >
                  {m.content}
                </div>
              </div>
            ))}
            {chatLoading && (
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-400" /> Groq AI is thinking...
              </div>
            )}
          </div>

          <form onSubmit={handleSendChat} className="p-4 border-t border-slate-800 flex gap-2">
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask your study or placement question..."
              className="flex-1 px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
            />
            <button
              type="submit"
              disabled={chatLoading}
              className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Send className="w-4 h-4" /> Send
            </button>
          </form>
        </div>
      )}

      {/* S14. AI VOICE CONSULTANT (DEEPGRAM + GROQ CHAT API) */}
      {activePage === 'consultant' && (
        <div className="p-6 rounded-2xl border border-slate-800 bg-slate-900/70 space-y-6">
          <div>
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <Mic className="w-5 h-5 text-emerald-400" /> AI Voice Consultant (Deepgram STT/TTS + Groq AI)
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Talk directly with your AI Consultant about your study plan and skill improvements. Uses Deepgram API for speech transcription & voice synthesis, paired with Groq Chat API for personalized answers.
            </p>
          </div>

          <div className="flex flex-col items-center justify-center p-8 rounded-2xl bg-slate-950 border border-slate-800 space-y-4">
            <button
              type="button"
              onClick={toggleRecording}
              className={`w-24 h-24 rounded-full flex items-center justify-center transition shadow-xl cursor-pointer ${
                recording
                  ? 'bg-rose-600 animate-pulse text-white'
                  : 'bg-gradient-to-br from-indigo-600 to-emerald-600 hover:scale-105 text-white'
              }`}
            >
              {recording ? <MicOff className="w-9 h-9" /> : <Mic className="w-9 h-9" />}
            </button>
            <div className="text-sm font-semibold text-white">
              {recording ? 'Listening... Click to Stop & Ask Deepgram + Groq' : 'Click Microphone to Speak to AI Consultant'}
            </div>
            {consultantLoading && (
              <div className="text-xs text-indigo-300 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Processing audio via Deepgram & Groq AI...
              </div>
            )}
          </div>

          <form onSubmit={askConsultantText} className="flex gap-2">
            <input
              type="text"
              value={consultantTranscript}
              onChange={(e) => setConsultantTranscript(e.target.value)}
              placeholder="Or type/edit your study improvement question here..."
              className="flex-1 px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
            <button
              type="submit"
              disabled={consultantLoading}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer"
            >
              Ask Consultant
            </button>
          </form>

          {consultantReply && (
            <div className="p-5 rounded-2xl bg-indigo-950/30 border border-indigo-800/50 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-indigo-300 flex items-center gap-1.5">
                  <Volume2 className="w-4 h-4" /> Consultant Response ({consultantReply.chatProvider})
                </span>
                <button
                  onClick={() => {
                    if (consultantReply.audioDataUrl) new Audio(consultantReply.audioDataUrl).play();
                    else if ('speechSynthesis' in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance(consultantReply.reply));
                  }}
                  className="px-3 py-1 rounded-lg bg-indigo-600 text-white text-xs cursor-pointer"
                >
                  Replay Voice
                </button>
              </div>
              <p className="text-sm text-slate-100 leading-relaxed">{consultantReply.reply}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
