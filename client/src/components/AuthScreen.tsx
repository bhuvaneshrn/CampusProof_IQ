import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  GraduationCap,
  GitBranch,
  Lock,
  Mail,
  UserPlus,
  LogIn,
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

interface DemoAccount {
  label: string;
  email: string;
  role: string;
}

export const AuthScreen: React.FC<Props> = ({
  onAuthenticated,
  initialMode = 'login',
  onReplayIntro,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [colleges, setColleges] = useState<CollegeInfo[]>([]);
  const [departments, setDepartments] = useState<{ id: number; college_id: number; name: string; code: string }[]>([]);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);
  const [demoPassword, setDemoPassword] = useState('');

  // Login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginGithubUrl, setLoginGithubUrl] = useState('');

  // Register state (Student self-registration)
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regCollegeId, setRegCollegeId] = useState('1');
  const [regCollegeCode, setRegCollegeCode] = useState('');
  const [regBranch, setRegBranch] = useState('CSE');
  const [regCgpa, setRegCgpa] = useState('8.2');
  const [regBacklogs, setRegBacklogs] = useState('0');
  const [regBatchYear, setRegBatchYear] = useState('2026');
  const [regDivision, setRegDivision] = useState('');
  const [regTwelfth, setRegTwelfth] = useState('');
  const [regTargetRole, setRegTargetRole] = useState('Backend Developer');
  const [regGithubUsername, setRegGithubUsername] = useState('');
  const [regGithubUrl, setRegGithubUrl] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiRequest<{
      colleges: CollegeInfo[];
      departments: any[];
      demoAccounts?: DemoAccount[];
      demoAccountPassword?: string | null;
    }>('/api/auth/colleges')
      .then((res) => {
        setColleges(res.colleges || []);
        setDepartments(res.departments || []);
        setDemoAccounts(res.demoAccounts || []);
        setDemoPassword(res.demoAccountPassword || '');
        if (res.colleges?.[0]) setRegCollegeId(String(res.colleges[0].id));
      })
      .catch(() => {});
  }, []);

  const performLogin = async (targetEmail: string, targetPassword: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<any>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: targetEmail,
          password: targetPassword,
          githubProjectUrl: loginGithubUrl.trim() || undefined,
        }),
      });
      setToken(res.token);
      onAuthenticated(res.user, res.githubAnalysis);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    await performLogin(email, password);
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
      if (colleges.length > 0) fd.append('collegeId', regCollegeId);
      else fd.append('collegeCode', regCollegeCode.trim());
      fd.append('branch', regBranch);
      fd.append('cgpa', regCgpa);
      fd.append('backlogs', regBacklogs);
      fd.append('batchYear', regBatchYear);
      fd.append('division', regDivision);
      fd.append('twelfthPct', regTwelfth);
      fd.append('targetRole', regTargetRole);
      fd.append('githubUsername', regGithubUsername);
      fd.append('githubProjectUrl', regGithubUrl);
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
    <div className="min-h-screen bg-[var(--page-background)] text-[var(--text-main)] flex flex-col lg:flex-row">
      {/* Left Brand / Overview Panel */}
      <div className="lg:w-5/12 bg-[#17151B] p-8 lg:p-12 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-[#2E2A34]">
        <div>
          <div className="flex items-center gap-3 mb-5">
            <img
              src="/pvppcoe-tpo-logo.png"
              alt="PVPPCOE T.P.O. Logo"
              className="w-14 h-14 rounded-2xl object-contain bg-white p-1 border border-brand/40 shadow-lg"
            />
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-brand/15 border border-brand/40 text-[#FF9770] text-xs font-semibold">
              <ShieldCheck className="w-4 h-4 text-brand" />
              PVPPCOE T.P.O. • Agentic Placement Intelligence
            </div>
          </div>
          <h1 className="text-[28px] font-bold tracking-tight text-[#FFFAF4]">
            CampusProof <span className="text-brand">IQ</span>
          </h1>
          <p className="text-[var(--text-secondary)] mt-3 text-sm leading-relaxed">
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
                <div className="text-xs font-semibold text-brand">{title}</div>
                <div className="text-xs text-[#C7BFB5] mt-0.5">{desc}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-8 pt-6 border-t border-[#2E2A34] text-xs text-[var(--text-secondary)] flex items-center justify-between">
          <span>India DPDP Act 2023 Compliant</span>
          <span className="text-[var(--text-secondary)] font-semibold">ESCO • O*NET • NSQF</span>
        </div>
      </div>

      {/* Right Auth Panel */}
      <div className="lg:w-7/12 p-6 lg:p-12 flex items-center justify-center overflow-y-auto">
        <div className="w-full max-w-xl space-y-6">
          {onReplayIntro && (
            <button
              type="button"
              onClick={onReplayIntro}
              className="text-xs font-semibold text-brand-ink hover:underline cursor-pointer"
            >
              ↺ Replay CampusProof IQ Intro Video
            </button>
          )}
          {/* Tabs */}
          <div role="tablist" aria-label="Authentication options" className="grid grid-cols-2 p-1 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8]">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              aria-controls="authentication-panel"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`py-2.5 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
                mode === 'login' ? 'bg-brand text-brand-on' : 'text-[#6A6158] hover:text-[#17151B]'
              }`}
            >
              <LogIn className="w-4 h-4" /> Sign In (All 8 Roles)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              aria-controls="authentication-panel"
              onClick={() => {
                setMode('register');
                setError('');
              }}
              className={`py-2.5 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
                mode === 'register' ? 'bg-brand text-brand-on' : 'text-[#6A6158] hover:text-[#17151B]'
              }`}
            >
              <UserPlus className="w-4 h-4" /> Student Self-Register
            </button>
          </div>

          {error && (
            <div id="authentication-error" role="alert" aria-live="assertive" className="p-3.5 rounded-xl bg-rose-600/10 border border-rose-600/35 text-rose-700 text-sm flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}

          {mode === 'login' ? (
            <div className="space-y-5">
              <form id="authentication-panel" role="tabpanel" aria-label="Sign in" onSubmit={handleLogin} className="cp-panel p-6 space-y-4">
                <div>
                  <label htmlFor="login-email" className="block text-xs font-medium text-[#4A433C] mb-1.5">Email Address</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#7E746A] absolute left-3.5 top-3" />
                    <input
                      id="login-email"
                      type="email"
                      autoComplete="email"
                      aria-describedby={error ? 'authentication-error' : undefined}
                      required
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                      }}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B] focus:outline-none focus:border-brand"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-xs font-medium text-[#4A433C] mb-1.5">Password</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#7E746A] absolute left-3.5 top-3" />
                    <input
                      id="login-password"
                      type="password"
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B] focus:outline-none focus:border-brand"
                    />
                  </div>
                </div>

                {/* Optional GitHub Project Link during Login for Students */}
                <div>
                  <label htmlFor="login-github" className="block text-xs font-medium text-[#4A433C] mb-1.5 flex items-center gap-1.5">
                    <GitBranch className="w-3.5 h-3.5 text-brand-ink" />
                    GitHub Project Link (Optional — Students can link & auto-verify on login)
                  </label>
                  <input
                    id="login-github"
                    type="text"
                    value={loginGithubUrl}
                    onChange={(e) => setLoginGithubUrl(e.target.value)}
                    placeholder="e.g. https://github.com/expressjs/express"
                    className="w-full px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B] placeholder-[#8A7F74] focus:outline-none focus:border-brand"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  aria-busy={loading}
                  className="w-full py-2.5 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                  Sign In
                </button>
              </form>

              {demoAccounts.length > 0 && (
                <section className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3" aria-label="Public demo accounts">
                  <div>
                    <h2 className="text-sm font-bold text-[#17151B]">Explore the public demo</h2>
                    <p className="text-xs text-[#6A6158] mt-1">
                      Isolated sample data only. The shared demo password is public and grants access to every listed role.
                    </p>
                    <p className="text-xs text-[#4A433C] mt-2">
                      Demo password: <code className="font-mono font-semibold">{demoPassword}</code>
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {demoAccounts.map((account) => (
                      <button
                        key={account.email}
                        type="button"
                        disabled={loading}
                        aria-label={`Sign in as ${account.label}`}
                        onClick={() => {
                          setEmail(account.email);
                          setPassword(demoPassword);
                          void performLogin(account.email, demoPassword);
                        }}
                        className="text-left px-3 py-2 rounded-xl border border-[#DFD7C8] bg-[#F3EFE7] hover:border-brand disabled:opacity-60"
                      >
                        <span className="block text-xs font-semibold text-[#17151B]">{account.label}</span>
                        <span className="block text-[10px] text-[#6A6158]">{account.email}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          ) : (
            <form id="authentication-panel" role="tabpanel" aria-label="Student registration" onSubmit={handleRegister} className="cp-panel p-6 space-y-3.5">
              <div className="text-xs text-brand-ink flex items-center gap-1.5">
                <GraduationCap className="w-4 h-4" />
                Students can create their own account, attach GitHub project link, and upload their resume.
              </div>
              <div className="cp-form-grid">
                <input
                  type="text"
                  required
                  aria-label="Full name"
                  autoComplete="name"
                  placeholder="Full Name"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
                <input
                  type="email"
                  required
                  aria-label="College email"
                  autoComplete="email"
                  placeholder="College Email"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
                <input
                  type="password"
                  required
                  aria-label="Registration password"
                  autoComplete="new-password"
                  minLength={6}
                  placeholder="Password (min 6 chars)"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
                {colleges.length > 0 ? (
                  <select
                    aria-label="College"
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
                ) : (
                  <input
                    type="text"
                    required
                    aria-label="College code"
                    placeholder="College code (ask your placement cell)"
                    value={regCollegeCode}
                    onChange={(e) => setRegCollegeCode(e.target.value)}
                    className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                  />
                )}
                <select
                  aria-label="Department or branch"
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
                  aria-label="Target role"
                  placeholder="Target Role (e.g. Backend Developer)"
                  value={regTargetRole}
                  onChange={(e) => setRegTargetRole(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
                <input
                  type="number"
                  aria-label="CGPA"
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
                  aria-label="Active backlogs"
                  min="0"
                  placeholder="Active Backlogs (0)"
                  value={regBacklogs}
                  onChange={(e) => setRegBacklogs(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
                <input
                  type="number"
                  min="2000"
                  max="2100"
                  aria-label="Batch year"
                  placeholder="Batch year (e.g. 2026)"
                  value={regBatchYear}
                  onChange={(e) => setRegBatchYear(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
                <input
                  type="text"
                  maxLength={10}
                  aria-label="Division"
                  placeholder="Division (e.g. A)"
                  value={regDivision}
                  onChange={(e) => setRegDivision(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  aria-label="12th marks percentage"
                  placeholder="12th marks % (e.g. 78)"
                  value={regTwelfth}
                  onChange={(e) => setRegTwelfth(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  aria-label="GitHub username"
                  placeholder="GitHub Username (optional)"
                  value={regGithubUsername}
                  onChange={(e) => setRegGithubUsername(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
                <input
                  type="text"
                  aria-label="GitHub project link"
                  placeholder="GitHub Project Link (optional)"
                  value={regGithubUrl}
                  onChange={(e) => setRegGithubUrl(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
                />
              </div>

              <p className="text-xs text-[#6A6158]">
                No resume upload needed. Your profile fills itself from GitHub, LeetCode, projects and certificates, and your resume is generated from it in one click.
              </p>

              <button
                type="submit"
                disabled={loading}
                aria-busy={loading}
                className="w-full py-2.5 rounded-xl bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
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
