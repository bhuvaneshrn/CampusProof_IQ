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
}

const COLORS = ['#6366f1', '#10b981', '#06b6d4', '#f59e0b', '#ec4899', '#8b5cf6'];

export const GitHubInspector: React.FC<Props> = ({
  initialUrl = 'https://github.com/expressjs/express',
  studentUsername = '',
  title = 'GitHub Live Verification & Project Analyzer',
  compact = false,
}) => {
  const [repoUrl, setRepoUrl] = useState(initialUrl);
  const [usernameHint, setUsernameHint] = useState(studentUsername);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<GitHubAnalysis | null>(null);

  const handleAnalyze = async (e?: React.FormEvent, overrideUrl?: string) => {
    if (e) e.preventDefault();
    const target = (overrideUrl ?? repoUrl).trim();
    if (!target) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<GitHubAnalysis>('/api/ai/github/analyze', {
        method: 'POST',
        body: JSON.stringify({ repoUrl: target, studentUsername: usernameHint }),
      });
      setData(res);
    } catch (err: any) {
      setError(err.message || 'Failed to analyze repository');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-white flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-indigo-400" />
            {title}
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Inspects username, total contributors, languages %, name-wise commits, top committer on <code className="text-indigo-300">main</code> branch & project overview via GitHub API.
          </p>
        </div>
        {!compact && (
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
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition"
                >
                  {sample.split('/').slice(-2).join('/')}
                </button>
              )
            )}
          </div>
        )}
      </div>

      <form onSubmit={handleAnalyze} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
        <div className="md:col-span-7">
          <input
            type="text"
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            placeholder="https://github.com/owner/repository or owner/repo"
            className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>
        <div className="md:col-span-3">
          <input
            type="text"
            value={usernameHint}
            onChange={(e) => setUsernameHint(e.target.value)}
            placeholder="Student GitHub username (optional)"
            className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={loading}
            className="w-full h-full py-2 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-sm font-medium flex items-center justify-center gap-2 transition cursor-pointer"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Verify Repo
          </button>
        </div>
      </form>

      {error && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-950/60 border border-rose-800 text-rose-200 text-sm">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {data && (
        <div className="space-y-4 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
            <div className="flex items-center gap-2.5">
              <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {data.live ? 'Live GitHub API Verified' : 'Cached Snapshot (Rate-limit Fallback)'}
              </span>
              <a
                href={data.repoUrl}
                target="_blank"
                rel="noreferrer"
                className="text-sm font-semibold text-indigo-300 hover:underline flex items-center gap-1"
              >
                {data.fullName}
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
            <span className="text-xs text-slate-400">
              Branch: <code className="text-slate-200">{data.defaultBranch}</code> • Complexity: <strong className="text-amber-300">{data.complexityRating}</strong>
            </span>
          </div>

          {/* 4 Key Metrics */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800">
              <div className="text-xs text-slate-400">Owner / Student Username</div>
              <div className="text-base font-bold text-white mt-1 truncate">@{data.studentUsername || data.ownerUsername}</div>
              <div className="text-[11px] text-indigo-400 mt-0.5">Repo Owner: @{data.ownerUsername}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800">
              <div className="text-xs text-slate-400 flex items-center gap-1">
                <Users className="w-3.5 h-3.5 text-cyan-400" /> Total Members Worked
              </div>
              <div className="text-xl font-bold text-white mt-1">{data.totalMembers}</div>
              <div className="text-[11px] text-slate-400 mt-0.5">Active contributors</div>
            </div>
            <div className="p-3.5 rounded-xl bg-emerald-950/30 border border-emerald-800/50">
              <div className="text-xs text-emerald-300 flex items-center gap-1">
                <Award className="w-3.5 h-3.5" /> Top Committer ({data.defaultBranch})
              </div>
              <div className="text-base font-bold text-white mt-1 truncate">
                {data.topMainBranchCommitter?.name} (@{data.topMainBranchCommitter?.username})
              </div>
              <div className="text-[11px] text-emerald-400 mt-0.5">
                {data.topMainBranchCommitter?.mainBranchCommits} commits pushed to {data.defaultBranch}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800">
              <div className="text-xs text-slate-400 flex items-center gap-1">
                <Code2 className="w-3.5 h-3.5 text-amber-400" /> Student Languages Used
              </div>
              <div className="text-sm font-semibold text-white mt-1 truncate">
                {data.studentLanguagesUsed.slice(0, 3).join(', ') || 'N/A'}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">Est. Contribution: {data.studentContributionPercent}%</div>
            </div>
          </div>

          {/* Project Overview */}
          <div className="p-4 rounded-xl bg-indigo-950/30 border border-indigo-800/40">
            <div className="text-xs font-semibold uppercase tracking-wider text-indigo-300 mb-1">Project Overview</div>
            <p className="text-sm text-slate-200 leading-relaxed">{data.overview}</p>
          </div>

          {/* Languages & Name-wise Commits */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800">
              <div className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-3">
                Languages Used in Project
              </div>
              <div className="space-y-2.5">
                {data.languages.map((lang, i) => (
                  <div key={lang.name}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-200 font-medium">{lang.name}</span>
                      <span className="text-slate-400">{lang.percentage}%</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${lang.percentage}%`, backgroundColor: COLORS[i % COLORS.length] }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800">
              <div className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
                Name-wise Commits (Main Branch & Total)
              </div>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.nameWiseCommits.slice(0, 6)} layout="vertical" margin={{ left: 10, right: 20 }}>
                    <XAxis type="number" stroke="#64748b" fontSize={11} />
                    <YAxis type="category" dataKey="username" stroke="#cbd5e1" fontSize={11} width={95} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#f8fafc', fontSize: '12px' }}
                    />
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
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400">
                <tr>
                  <th className="px-3.5 py-2.5">Contributor Name</th>
                  <th className="px-3.5 py-2.5">GitHub Username</th>
                  <th className="px-3.5 py-2.5">Main Branch Commits</th>
                  <th className="px-3.5 py-2.5">Total Commits</th>
                  <th className="px-3.5 py-2.5">Main Branch Lead</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 bg-slate-900/40">
                {data.nameWiseCommits.slice(0, 10).map((c, idx) => (
                  <tr key={c.username + idx} className="hover:bg-slate-800/40">
                    <td className="px-3.5 py-2 text-slate-200 font-medium">{c.name}</td>
                    <td className="px-3.5 py-2 text-indigo-300">@{c.username}</td>
                    <td className="px-3.5 py-2 text-slate-200 font-semibold">{c.mainBranchCommits}</td>
                    <td className="px-3.5 py-2 text-slate-400">{c.totalCommits}</td>
                    <td className="px-3.5 py-2">
                      {idx === 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          Most Main Commits
                        </span>
                      ) : (
                        <span className="text-slate-500">Contributor</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
