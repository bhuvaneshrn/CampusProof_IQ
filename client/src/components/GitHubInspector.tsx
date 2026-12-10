import React, { useState } from 'react';
import { GitBranch, Users, Code2, Award, ExternalLink, Search, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { apiRequest } from '../lib/api';
import { GitHubAnalysis } from '../types';

interface Props {
  initialUrl?: string;
  studentUsername?: string;
  title?: string;
  compact?: boolean;
  showProfileVerifier?: boolean;
  /** Called with each completed analysis, e.g. so a verification form can save a snapshot of the repository details. */
  onAnalysis?: (analysis: GitHubAnalysis) => void;
}

const COLORS = ['var(--brand)', 'var(--brand-accent)', 'var(--highlight)', 'var(--brand)', 'var(--status-neutral)', 'var(--brand-ink)'];

export const GitHubInspector: React.FC<Props> = ({
  initialUrl = 'https://github.com/expressjs/express',
  studentUsername = '',
  title = 'GitHub Live Verification & Project Analyzer',
  compact = false,
  showProfileVerifier = true,
  onAnalysis,
}) => {
  const [mode, setMode] = useState<'repo' | 'profile'>('repo');
  const [repoUrl, setRepoUrl] = useState(initialUrl);
  const [usernameHint, setUsernameHint] = useState(studentUsername);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<GitHubAnalysis | null>(null);

  const [profileInput, setProfileInput] = useState(studentUsername ? `https://github.com/${studentUsername}` : '');
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileData, setProfileData] = useState<any>(null);

  const handleVerifyProfile = async (e?: React.FormEvent, overrideInput?: string) => {
    if (e) e.preventDefault();
    const target = (overrideInput ?? profileInput).trim();
    if (!target) return;
    setProfileLoading(true);
    setProfileError('');
    try {
      const res = await apiRequest<any>('/api/ai/github/profile', {
        method: 'POST',
        body: JSON.stringify({ profileUrl: target }),
      });
      setProfileData(res);
    } catch (err: any) {
      setProfileError(err.message || 'Failed to verify GitHub profile');
    } finally {
      setProfileLoading(false);
    }
  };

  const handleAnalyze = async (e?: React.FormEvent, overrideUrl?: string) => {
    if (e) e.preventDefault();
    const target = (overrideUrl ?? repoUrl).trim();
    if (!target) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<GitHubAnalysis | { jobId: string }>('/api/ai/github/analyze', {
        method: 'POST',
        headers: { Prefer: 'respond-async' },
        body: JSON.stringify({ repoUrl: target, studentUsername: usernameHint }),
      });
      if ('jobId' in res) {
        const deadline = Date.now() + 240_000;
        while (Date.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 1500));
          const job = await apiRequest<{ status: 'pending' } | { status: 'complete'; analysis: GitHubAnalysis }>(
            '/api/ai/github/jobs/' + res.jobId,
          );
          if (job.status === 'complete') {
            setData(job.analysis);
            onAnalysis?.(job.analysis);
            return;
          }
        }
        throw new Error('Repository analysis timed out. Please try again.');
      }
      setData(res);
      onAnalysis?.(res);
    } catch (err: any) {
      setError(err.message || 'Failed to analyze repository');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-[#17151B] flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-brand-ink" />
            {title}
          </h3>
          <p className="text-xs text-[#6A6158] mt-0.5">
            Inspects username, total contributors, languages %, name-wise commits, top committer on <code className="text-brand-ink">main</code> branch & project overview via GitHub API.
          </p>
        </div>
        {showProfileVerifier && (
          <div className="flex gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setMode('repo')}
              className={`px-3 py-1.5 rounded-xl font-semibold cursor-pointer ${
                mode === 'repo' ? 'bg-brand text-brand-on' : 'bg-[#EAE3D5] text-[#4A433C]'
              }`}
            >
              Verify Git Repo
            </button>
            <button
              type="button"
              onClick={() => setMode('profile')}
              className={`px-3 py-1.5 rounded-xl font-semibold cursor-pointer ${
                mode === 'profile' ? 'bg-brand text-brand-on' : 'bg-[#EAE3D5] text-[#4A433C]'
              }`}
            >
              Git Profile Details
            </button>
          </div>
        )}
        {!compact && mode === 'repo' && (
          <div className="flex gap-1.5 text-xs">
            {['https://github.com/expressjs/express', 'https://github.com/pallets/flask', 'https://github.com/axios/axios'].map(
              (sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => {
                    setRepoUrl(sample);
                    handleAnalyze(undefined, sample);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[#4A433C] border border-[#CFC4B2] transition"
                >
                  {sample.split('/').slice(-2).join('/')}
                </button>
              )
            )}
          </div>
        )}
      </div>

      {showProfileVerifier && mode === 'profile' && (
        <div className="space-y-4">
          <form onSubmit={handleVerifyProfile} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <div className="md:col-span-9">
              <input
                type="text"
                value={profileInput}
                onChange={(e) => setProfileInput(e.target.value)}
                placeholder="https://github.com/username or @username"
                className="w-full px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
              />
            </div>
            <div className="md:col-span-3">
              <button
                type="submit"
                disabled={profileLoading}
                className="w-full h-full py-2 px-4 rounded-xl bg-brand hover:bg-brand-strong disabled:opacity-60 text-brand-on text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
              >
                {profileLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                Verify Profile
              </button>
            </div>
          </form>

          {profileError && (
            <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-600/10 border border-rose-600/35 text-rose-700 text-sm">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {profileError}
            </div>
          )}

          {profileData && (
            <div className="space-y-4 pt-2">
              <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {profileData.avatarUrl && (
                    <img src={profileData.avatarUrl} alt={profileData.username} className="w-12 h-12 rounded-full border border-[#CFC4B2]" />
                  )}
                  <div>
                    <div className="text-base font-bold text-[#17151B] flex items-center gap-2">
                      <span>{profileData.name || profileData.username}</span>
                      <a
                        href={profileData.profileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-medium text-brand-ink hover:underline inline-flex items-center gap-1"
                      >
                        @{profileData.username} <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    {profileData.bio && <div className="text-xs text-[#4A433C] mt-0.5">{profileData.bio}</div>}
                    <div className="text-[11px] text-[#6A6158] mt-1 flex flex-wrap gap-3">
                      {profileData.location && <span>Location: {profileData.location}</span>}
                      {profileData.company && <span>Company: {profileData.company}</span>}
                      {profileData.blog && (
                        <a href={profileData.blog.startsWith('http') ? profileData.blog : `https://${profileData.blog}`} target="_blank" rel="noreferrer" className="text-brand-ink hover:underline">
                          Website: {profileData.blog}
                        </a>
                      )}
                      {profileData.createdAt && (
                        <span>Joined: {String(profileData.createdAt).slice(0, 10)}</span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  <span className="px-2.5 py-1 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">Repos: <strong>{profileData.publicRepos ?? 0}</strong></span>
                  <span className="px-2.5 py-1 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">Stars: <strong>{profileData.totalStars ?? 0}</strong></span>
                  <span className="px-2.5 py-1 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">Followers: <strong>{profileData.followers ?? 0}</strong></span>
                  <span className="px-2.5 py-1 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">Following: <strong>{profileData.following ?? 0}</strong></span>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-[#4A433C]">
                  All Languages Used Across Repositories
                </div>
                {(profileData.languages?.length || 0) > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {profileData.languages.map((lang: any, i: number) => (
                      <span key={i} className="px-2.5 py-1 rounded-full bg-brand-accent/12 text-brand-accent-ink text-xs font-semibold">
                        {lang.name} ({lang.percentage}%)
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-[#6A6158]">No languages detected.</div>
                )}
              </div>

              {(profileData.topRepos?.length || 0) > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-[#4A433C]">
                    Repositories (Click &ldquo;Inspect Commits&rdquo; to view individual commit counts)
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {profileData.topRepos.map((repo: any, idx: number) => (
                      <div key={idx} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#17151B] truncate">{repo.name}</div>
                          <div className="text-[11px] text-[#6A6158] truncate">
                            {repo.language || 'Code'} • ★ {repo.stars ?? 0} • Forks {repo.forks ?? 0}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setMode('repo');
                            setRepoUrl(repo.htmlUrl);
                            setUsernameHint(profileData.username);
                            handleAnalyze(undefined, repo.htmlUrl);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-brand text-brand-on text-xs font-semibold shrink-0 cursor-pointer"
                        >
                          Inspect Commits
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {mode === 'repo' && (
      <>
      <form onSubmit={handleAnalyze} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
        <div className="md:col-span-7">
          <input
            type="text"
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            placeholder="https://github.com/owner/repository or owner/repo"
            className="w-full px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B] placeholder-[#8A7F74] focus:outline-none focus:border-brand"
          />
        </div>
        <div className="md:col-span-3">
          <input
            type="text"
            value={usernameHint}
            onChange={(e) => setUsernameHint(e.target.value)}
            placeholder="Student GitHub username (optional)"
            className="w-full px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B] placeholder-[#8A7F74] focus:outline-none focus:border-brand"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={loading}
            className="w-full h-full py-2 px-4 rounded-xl bg-brand hover:bg-brand-strong disabled:opacity-60 text-brand-on text-sm font-medium flex items-center justify-center gap-2 transition cursor-pointer"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Verify Repo
          </button>
        </div>
      </form>

      {error && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-600/10 border border-rose-600/35 text-rose-700 text-sm">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {data && (
        <div className="space-y-4 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#DFD7C8]">
            <div className="flex items-center gap-2.5">
              <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-brand-accent/10 text-brand-accent-ink border border-brand-accent/35 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {data.live ? 'Live GitHub API Verified' : 'Cached Snapshot (Rate-limit Fallback)'}
              </span>
              <a
                href={data.repoUrl}
                target="_blank"
                rel="noreferrer"
                className="text-sm font-semibold text-brand-ink hover:underline flex items-center gap-1"
              >
                {data.fullName}
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
            <span className="text-xs text-[#6A6158]">
              Branch: <code className="text-[#2D2824]">{data.defaultBranch}</code> • Complexity: <strong className="text-brand-ink">{data.complexityRating}</strong>
            </span>
          </div>

          {/* 4 Key Metrics */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158]">Owner / Student Username</div>
              <div className="text-base font-bold text-[#17151B] mt-1 truncate">@{data.studentUsername || data.ownerUsername}</div>
              <div className="text-[11px] text-brand-ink mt-0.5 flex items-center justify-between gap-2">
                <span>Repo Owner: @{data.ownerUsername}</span>
                {showProfileVerifier && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetUser = data.studentUsername || data.ownerUsername;
                      setMode('profile');
                      setProfileInput(`https://github.com/${targetUser}`);
                      handleVerifyProfile(undefined, `https://github.com/${targetUser}`);
                    }}
                    className="underline font-semibold cursor-pointer"
                  >
                    Git Profile Details →
                  </button>
                )}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158] flex items-center gap-1">
                <Users className="w-3.5 h-3.5 text-brand-accent-ink" /> Total Members Worked
              </div>
              <div className="text-xl font-bold text-[#17151B] mt-1">{data.totalMembers}</div>
              <div className="text-[11px] text-[#6A6158] mt-0.5">Active contributors</div>
            </div>
            <div className="p-3.5 rounded-xl bg-brand-accent/10 border border-brand-accent/35">
              <div className="text-xs text-brand-accent-ink flex items-center gap-1">
                <Award className="w-3.5 h-3.5" /> Top Committer ({data.defaultBranch})
              </div>
              <div className="text-base font-bold text-[#17151B] mt-1 truncate">
                {data.topMainBranchCommitter?.name} (@{data.topMainBranchCommitter?.username})
              </div>
              <div className="text-[11px] text-brand-accent-ink mt-0.5">
                {data.topMainBranchCommitter?.mainBranchCommits} commits pushed to {data.defaultBranch}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="text-xs text-[#6A6158] flex items-center gap-1">
                <Code2 className="w-3.5 h-3.5 text-brand-ink" /> User Commits &amp; Languages
              </div>
              <div className="text-sm font-semibold text-[#17151B] mt-1 truncate">
                {(() => {
                  const target = (data.studentUsername || data.ownerUsername || '').toLowerCase();
                  const match = data.nameWiseCommits.find((c) => c.username.toLowerCase() === target);
                  return match ? `${match.totalCommits} commits (${match.mainBranchCommits} main)` : `${data.studentContributionPercent}%`;
                })()}
              </div>
              <div className="text-[11px] text-[#6A6158] mt-0.5 truncate">
                {data.studentLanguagesUsed.slice(0, 3).join(', ') || data.languages.slice(0, 3).map((l) => l.name).join(', ') || 'N/A'}
              </div>
            </div>
          </div>

          {/* Project Overview */}
          <div className="p-4 rounded-xl bg-brand/8 border border-brand/30">
            <div className="text-xs font-semibold uppercase tracking-wider text-brand-ink mb-1">Project Overview</div>
            <p className="text-sm text-[#2D2824] leading-relaxed">{data.overview}</p>
          </div>

          {/* Languages & Name-wise Commits */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="text-xs font-semibold text-[#4A433C] uppercase tracking-wider mb-3">
                Languages Used in Project
              </div>
              <div className="space-y-2.5">
                {data.languages.map((lang, i) => (
                  <div key={lang.name}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-[#2D2824] font-medium">{lang.name}</span>
                      <span className="text-[#6A6158]">{lang.percentage}%</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-[#EAE3D5] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${lang.percentage}%`, backgroundColor: COLORS[i % COLORS.length] }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="text-xs font-semibold text-[#4A433C] uppercase tracking-wider mb-2">
                Name-wise Commits (Main Branch & Total)
              </div>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.nameWiseCommits.slice(0, 6)} layout="vertical" margin={{ left: 10, right: 20 }}>
                    <XAxis type="number" stroke="#6A6158" fontSize={11} />
                    <YAxis type="category" dataKey="username" stroke="#4A433C" fontSize={11} width={95} />
                    <Tooltip />
                    <Bar dataKey="mainBranchCommits" name="Main Branch Commits" radius={[0, 6, 6, 0]}>
                      {data.nameWiseCommits.slice(0, 6).map((_, idx) => (
                        <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Detailed Contributor Commit Table */}
          <div className="overflow-x-auto rounded-xl border border-[#DFD7C8]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F3EFE7] text-[#6A6158]">
                <tr>
                  <th className="px-3.5 py-2.5">Contributor Name</th>
                  <th className="px-3.5 py-2.5">GitHub Username</th>
                  <th className="px-3.5 py-2.5">Main Branch Commits</th>
                  <th className="px-3.5 py-2.5">Total Commits</th>
                  <th className="px-3.5 py-2.5">Main Branch Lead</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DFD7C8] bg-[#FFFAF4]">
                {data.nameWiseCommits.slice(0, 10).map((c, idx) => (
                  <tr key={c.username + idx} className="hover:bg-[#EAE3D5]/70">
                    <td className="px-3.5 py-2 text-[#2D2824] font-medium">{c.name}</td>
                    <td className="px-3.5 py-2 text-brand-ink">@{c.username}</td>
                    <td className="px-3.5 py-2 text-[#2D2824] font-semibold">{c.mainBranchCommits}</td>
                    <td className="px-3.5 py-2 text-[#6A6158]">{c.totalCommits}</td>
                    <td className="px-3.5 py-2">
                      {idx === 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-brand-accent/12 text-brand-accent-ink border border-brand-accent/35">
                          Most Main Commits
                        </span>
                      ) : (
                        <span className="text-[#7E746A]">Contributor</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
};
