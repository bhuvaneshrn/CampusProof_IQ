import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  GraduationCap,
  GitBranch,
  Upload,
  Sparkles,
  Lock,
  Mail,
  UserPlus,
  LogIn,
  KeyRound,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { apiRequest, setToken } from '../lib/api';
import { AuthUser, CollegeInfo, GitHubAnalysis } from '../types';

interface Props {
  onAuthenticated: (user: AuthUser, githubAnalysis?: GitHubAnalysis | null) => void;
  initialMode?: 'login' | 'register';
  onReplayIntro?: () => void;
}

const DEMO_ACCOUNTS = [
  { label: 'Student (VPPCOE)', email: 'rahul.sharma@vppcoe.edu', pass: 'Student@123', role: 'student' },
  { label: 'T&P Officer (VPPCOE)', email: 'tnp@vppcoe.edu', pass: 'Tnp@123', role: 'tnp_officer' },
  { label: 'College Admin (VPPCOE)', email: 'collegeadmin@vppcoe.edu', pass: 'College@123', role: 'college_admin' },
  { label: 'College Admin (SPIT)', email: 'collegeadmin@spit.edu', pass: 'College@123', role: 'college_admin' },
  { label: 'University Admin', email: 'univadmin@mtu.edu', pass: 'Univ@123', role: 'university_admin' },
  { label: 'Dept Coordinator', email: 'dept@vppcoe.edu', pass: 'Dept@123', role: 'dept_coordinator' },
  { label: 'Mentor / Assessor', email: 'mentor@vppcoe.edu', pass: 'Mentor@123', role: 'mentor' },
  { label: 'Recruiter', email: 'recruiter@techcorp.io', pass: 'Recruiter@123', role: 'recruiter' },
  { label: 'Main Admin', email: 'mainadmin@campusproof.edu', pass: 'Admin@123', role: 'main_admin' },
];

export const AuthScreen: React.FC<Props> = ({
  onAuthenticated,
  initialMode = 'login',
  onReplayIntro,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [colleges, setColleges] = useState<CollegeInfo[]>([]);
  const [departments, setDepartments] = useState<{ id: number; college_id: number; name: string; code: string }[]>([]);

  // Login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [demoAccountsEnabled, setDemoAccountsEnabled] = useState(false);
  const [loginGithubUrl, setLoginGithubUrl] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaCode, setMfaCode] = useState('');

  // Register state (Student self-registration)
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regCollegeId, setRegCollegeId] = useState('1');
  const [regBranch, setRegBranch] = useState('CSE');
  const [regCgpa, setRegCgpa] = useState('8.2');
  const [regBacklogs, setRegBacklogs] = useState('0');
  const [regTargetRole, setRegTargetRole] = useState('Backend Developer');
  const [regGithubUsername, setRegGithubUsername] = useState('');
  const [regGithubUrl, setRegGithubUrl] = useState('');
  const [regResumeFile, setRegResumeFile] = useState<File | null>(null);
  const [regResumeText, setRegResumeText] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiRequest<{ colleges: CollegeInfo[]; departments: any[]; demoAccountsEnabled?: boolean }>('/api/auth/colleges')
      .then((res) => {
        setColleges(res.colleges || []);
        setDepartments(res.departments || []);
        setDemoAccountsEnabled(Boolean(res.demoAccountsEnabled));
        if (res.colleges?.[0]) setRegCollegeId(String(res.colleges[0].id));
      })
      .catch(() => {});
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<any>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          mfaCode: mfaRequired ? mfaCode : undefined,
          githubProjectUrl: loginGithubUrl.trim() || undefined,
        }),
      });
      if (res.mfaRequired) {
        setMfaRequired(true);
        setMfaCode(res.demoOtpHint || '');
        setLoading(false);
        return;
      }
      setToken(res.token);
      onAuthenticated(res.user, res.githubAnalysis);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('name', regName);
      fd.append('email', regEmail);
      fd.append('password', regPassword);
      fd.append('collegeId', regCollegeId);
      fd.append('branch', regBranch);
      fd.append('cgpa', regCgpa);
      fd.append('backlogs', regBacklogs);
      fd.append('targetRole', regTargetRole);
      fd.append('githubUsername', regGithubUsername);
      fd.append('githubProjectUrl', regGithubUrl);
      fd.append('resumeText', regResumeText);
      if (regResumeFile) {
        fd.append('resume', regResumeFile);
      }
      const res = await apiRequest<any>('/api/auth/register', {
        method: 'POST',
        body: fd,
      });
      setToken(res.token);
      onAuthenticated(res.user, res.githubAnalysis);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const filteredDepts = departments.filter((d) => String(d.college_id) === String(regCollegeId));

  return (
    <div className="min-h-screen bg-[#F3EFE7] text-[#17151B] flex flex-col lg:flex-row">
      {/* Left Brand / Overview Panel */}
      <div className="lg:w-5/12 bg-[#17151B] p-8 lg:p-12 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-[#2E2A34]">
        <div>
          <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full bg-[#F05A28]/15 border border-[#F05A28]/40 text-[#FF9770] text-xs font-semibold mb-6">
            <ShieldCheck className="w-4 h-4 text-[#F05A28]" />
            Multi-Tenant Agentic Placement Intelligence
          </div>
          <h1 className="text-3xl lg:text-4xl font-extrabold tracking-tight text-[#FFFAF4]">
            CampusProof <span className="text-[#F05A28]">IQ</span>
          </h1>
          <p className="text-[#D8D1C7] mt-3 text-sm leading-relaxed">
            Evidence-based Verified Skill Graphs, AI Gap-Bridging Paths, Declarative Eligibility Rules, and Auditable Campus Hiring Workflows.
          </p>

          <div className="mt-8 space-y-3">
            {[
              ['Zero Unverified Claims', 'Skills show state: Claimed → Observed → Evidence-linked → Verified → Expired.'],
              ['GitHub Live Verification', 'Username, team contributors, languages %, name-wise commits & top main-branch committer.'],
              ['Groq AI Resume + Deepgram Consultant', 'Dual Groq API keys for ATS Resumes & Study Chat + Deepgram Voice Consultant.'],
              ['8 Roles & Strict Tenant Isolation', 'Students self-register; College/University/Main Admins manage all role accounts.'],
            ].map(([title, desc]) => (
              <div key={title} className="p-3.5 rounded-xl bg-[#211E26] border border-[#342F3B]">
                <div className="text-xs font-semibold text-[#F05A28]">{title}</div>
                <div className="text-xs text-[#C7BFB5] mt-0.5">{desc}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-8 pt-6 border-t border-[#2E2A34] text-xs text-[#A8A096] flex items-center justify-between">
          <span>India DPDP Act 2023 Compliant</span>
          <span className="text-[#1F7A4D] font-semibold">ESCO • O*NET • NSQF</span>
        </div>
      </div>

      {/* Right Auth Panel */}
      <div className="lg:w-7/12 p-6 lg:p-12 flex items-center justify-center overflow-y-auto">
        <div className="w-full max-w-xl space-y-6">
          {onReplayIntro && (
            <button
              type="button"
              onClick={onReplayIntro}
              className="text-xs font-semibold text-[#BF3B0B] hover:underline cursor-pointer"
            >
              ↺ Replay CampusProof IQ Intro Video
            </button>
          )}
          {/* Tabs */}
          <div className="grid grid-cols-2 p-1 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8]">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`py-2.5 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
                mode === 'login' ? 'bg-[#F05A28] text-white' : 'text-[#6A6158] hover:text-[#17151B]'
              }`}
            >
              <LogIn className="w-4 h-4" /> Sign In (All 8 Roles)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError('');
              }}
              className={`py-2.5 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
                mode === 'register' ? 'bg-[#F05A28] text-white' : 'text-[#6A6158] hover:text-[#17151B]'
              }`}
            >
              <UserPlus className="w-4 h-4" /> Student Self-Register
            </button>
          </div>

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-600/10 border border-rose-600/35 text-rose-700 text-sm flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}

          {mode === 'login' ? (
            <div className="space-y-5">
              <form onSubmit={handleLogin} className="p-6 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#4A433C] mb-1.5">Email Address</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#7E746A] absolute left-3.5 top-3" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        setMfaRequired(false);
                      }}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B] focus:outline-none focus:border-[#F05A28]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#4A433C] mb-1.5">Password</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#7E746A] absolute left-3.5 top-3" />
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B] focus:outline-none focus:border-[#F05A28]"
                    />
                  </div>
                </div>

                {/* Optional GitHub Project Link during Login for Students */}
                <div>
                  <label className="block text-xs font-medium text-[#4A433C] mb-1.5 flex items-center gap-1.5">
                    <GitBranch className="w-3.5 h-3.5 text-[#BF3B0B]" />
                    GitHub Project Link (Optional — Students can link & auto-verify on login)
                  </label>
                  <input
                    type="text"
                    value={loginGithubUrl}
                    onChange={(e) => setLoginGithubUrl(e.target.value)}
                    placeholder="e.g. https://github.com/expressjs/express"
                    className="w-full px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B] placeholder-[#8A7F74] focus:outline-none focus:border-[#F05A28]"
                  />
                </div>

                {mfaRequired && (
                  <div className="p-4 rounded-xl bg-[#F05A28]/10 border border-[#F05A28]/40 space-y-2">
                    <div className="text-xs font-semibold text-[#BF3B0B] flex items-center gap-1.5">
                      <KeyRound className="w-4 h-4" /> Authenticator Verification Required
                    </div>
                    <input
                      type="text"
                      required
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value)}
                      placeholder="Enter 6-digit authenticator code"
                      autoComplete="one-time-code"
                      inputMode="numeric"
                      className="w-full px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#F05A28] text-sm text-[#17151B]"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 rounded-xl bg-[#F05A28] hover:bg-[#D94A1A] text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                  {mfaRequired ? 'Verify MFA & Enter Portal' : 'Sign In'}
                </button>
              </form>

              {demoAccountsEnabled && (
                <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2.5">
                  <div className="text-xs font-semibold text-[#4A433C] flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#BF3B0B]" />
                    1-Click Demo Credentials (Click any role to auto-fill)
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {DEMO_ACCOUNTS.map((acc) => (
                      <button
                        key={acc.email}
                        type="button"
                        onClick={() => {
                          setEmail(acc.email);
                          setPassword(acc.pass);
                          setMfaRequired(false);
                          setError('');
                        }}
                        className={`text-left px-2.5 py-2 rounded-xl border text-xs transition cursor-pointer ${
                          email === acc.email
                            ? 'bg-[#F05A28]/12 border-[#F05A28] text-[#BF3B0B]'
                            : 'bg-[#F3EFE7] border-[#DFD7C8] text-[#4A433C] hover:border-[#B9AC98]'
                        }`}
                      >
                        <div className="font-semibold truncate">{acc.label}</div>
                        <div className="text-[10px] text-[#6A6158] truncate">{acc.email}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleRegister} className="p-6 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3.5">
              <div className="text-xs text-[#BF3B0B] flex items-center gap-1.5">
                <GraduationCap className="w-4 h-4" />
                Students can create their own account, attach GitHub project link, and upload their resume.
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Full Name"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
                <input
                  type="email"
                  required
                  placeholder="College Email"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="Password (min 6 chars)"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
                <select
                  value={regCollegeId}
                  onChange={(e) => setRegCollegeId(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                >
                  {colleges.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} — {c.name}
                    </option>
                  ))}
                </select>
                <select
                  value={regBranch}
                  onChange={(e) => setRegBranch(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                >
                  {(filteredDepts.length ? filteredDepts : [{ code: 'CSE' }, { code: 'IT' }, { code: 'AIDS' }]).map((d) => (
                    <option key={d.code} value={d.code}>
                      Branch: {d.code}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Target Role (e.g. Backend Developer)"
                  value={regTargetRole}
                  onChange={(e) => setRegTargetRole(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="10"
                  placeholder="CGPA (e.g. 8.2)"
                  value={regCgpa}
                  onChange={(e) => setRegCgpa(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Active Backlogs (0)"
                  value={regBacklogs}
                  onChange={(e) => setRegBacklogs(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="GitHub Username (optional)"
                  value={regGithubUsername}
                  onChange={(e) => setRegGithubUsername(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
                <input
                  type="text"
                  placeholder="GitHub Project Link (optional)"
                  value={regGithubUrl}
                  onChange={(e) => setRegGithubUrl(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
              </div>

              <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
                <label className="text-xs text-[#4A433C] font-medium flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5 text-[#BF3B0B]" />
                  Upload Existing Resume (PDF/TXT) or Paste Draft (Groq AI will enhance it)
                </label>
                <input
                  type="file"
                  accept=".pdf,.txt,.md"
                  onChange={(e) => setRegResumeFile(e.target.files?.[0] || null)}
                  className="text-xs text-[#6A6158] file:mr-3 file:py-1 file:px-3 file:rounded-lg file:border-0 file:bg-[#F05A28] file:text-white cursor-pointer"
                />
                <textarea
                  rows={2}
                  placeholder="Or paste resume summary / experience here..."
                  value={regResumeText}
                  onChange={(e) => setRegResumeText(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-xl bg-[#1F7A4D] hover:bg-[#17613C] text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                Create Student Account
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
