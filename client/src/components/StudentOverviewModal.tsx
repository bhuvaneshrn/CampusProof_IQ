import React, { useEffect, useState } from 'react';
import { X, Sparkles, CheckCircle2, AlertTriangle, FileText, GitBranch, Award, Shield, Loader2 } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { apiRequest } from '../lib/api';

interface Props {
  studentId: number | null;
  onClose: () => void;
}

export const StudentOverviewModal: React.FC<Props> = ({ studentId, onClose }) => {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!studentId) return;
    setLoading(true);
    setError('');
    apiRequest(`/api/ai/student-overview/${studentId}`)
      .then(setData)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [studentId]);

  if (!studentId) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-4 bg-slate-900/95 backdrop-blur border-b border-slate-800">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-indigo-400" />
              Student Full Overview & Groq Skill Percentage Analysis
            </h2>
            <p className="text-xs text-slate-400">
              Evidence-backed competency profile, resume, GitHub verification, interviews & audit trail
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {loading && (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-400">
              <Loader2 className="w-8 h-8 animate-spin text-indigo-400" />
              <span className="text-sm">Generating Groq AI Overview & Skill Percentages...</span>
            </div>
          )}

          {error && (
            <div className="p-4 rounded-xl bg-rose-950/60 border border-rose-800 text-rose-200 text-sm">{error}</div>
          )}

          {data && !loading && (
            <>
              {/* Header Strip */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div className="md:col-span-2 p-4 rounded-xl bg-slate-950 border border-slate-800">
                  <div className="text-xl font-bold text-white">{data.user?.name}</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {data.user?.email} • Roll: {data.student?.roll_no}
                  </div>
                  <div className="flex flex-wrap gap-2 mt-3 text-xs">
                    <span className="px-2.5 py-1 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                      {data.college?.code} — {data.student?.branch}
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-slate-800 text-slate-200">
                      CGPA: {data.student?.cgpa} | Backlogs: {data.student?.backlogs}
                    </span>
                    <span
                      className={`px-2.5 py-1 rounded-full border ${
                        data.student?.placement_status === 'placed'
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                          : 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                      }`}
                    >
                      {data.student?.placement_status?.toUpperCase()}
                      {data.student?.placed_company ? ` @ ${data.student.placed_company} (${data.student.placed_package_lpa} LPA)` : ''}
                    </span>
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-indigo-950/40 border border-indigo-800/50">
                  <div className="text-xs text-indigo-300">Overall Readiness</div>
                  <div className="text-3xl font-extrabold text-white mt-1">{data.aiOverview?.overallReadinessPct}%</div>
                  <div className="text-[11px] text-slate-400 mt-1">Provider: {data.aiOverview?.provider}</div>
                </div>
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">
                  <div className="text-xs text-slate-400">GitHub & LeetCode</div>
                  <div className="text-sm font-semibold text-white mt-1 truncate">
                    @{data.student?.github_username || 'Not linked'}
                  </div>
                  <div className="text-xs text-emerald-400 mt-1">LeetCode Solved: {data.student?.leetcode_solved || 0}</div>
                </div>
              </div>

              {/* Groq AI Executive Overview */}
              <div className="p-4 rounded-xl bg-gradient-to-br from-indigo-950/60 to-slate-950 border border-indigo-800/40 space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" /> Groq AI Executive Assessment
                </div>
                <p className="text-sm text-slate-200 leading-relaxed">{data.aiOverview?.executiveSummary}</p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                  <div className="p-3 rounded-lg bg-slate-900/70 border border-slate-800">
                    <div className="text-xs font-semibold text-emerald-300 mb-1.5 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Verified Strengths
                    </div>
                    <ul className="text-xs text-slate-300 space-y-1">
                      {(data.aiOverview?.strengths || []).map((s: string, i: number) => (
                        <li key={i}>• {s}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-900/70 border border-slate-800">
                    <div className="text-xs font-semibold text-amber-300 mb-1.5 flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" /> Risks & Recommended Action
                    </div>
                    <ul className="text-xs text-slate-300 space-y-1">
                      {(data.aiOverview?.riskFactors || []).map((r: string, i: number) => (
                        <li key={i}>• {r}</li>
                      ))}
                    </ul>
                    <div className="text-xs text-indigo-300 mt-2">
                      <strong>Intervention:</strong> {data.aiOverview?.recommendedIntervention}
                    </div>
                  </div>
                </div>
              </div>

              {/* Skill Percentage Graph + Table */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300 mb-3">
                    Skill Proficiency Percentages (Groq AI + Evidence)
                  </h4>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.aiOverview?.skillBreakdown || []} layout="vertical" margin={{ left: 10, right: 20 }}>
                        <XAxis type="number" domain={[0, 100]} stroke="#64748b" fontSize={11} />
                        <YAxis type="category" dataKey="skill" stroke="#cbd5e1" fontSize={11} width={100} />
                        <Tooltip
                          contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#f8fafc', fontSize: '12px' }}
                        />
                        <Bar dataKey="percentage" name="Proficiency %" radius={[0, 6, 6, 0]}>
                          {(data.aiOverview?.skillBreakdown || []).map((entry: any, idx: number) => (
                            <Cell
                              key={idx}
                              fill={entry.percentage >= 80 ? '#10b981' : entry.percentage >= 60 ? '#6366f1' : '#f59e0b'}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300 mb-3">
                    Evidence-Gated Skill Ledger
                  </h4>
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {(data.skills || []).map((sk: any) => (
                      <div key={sk.id} className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-medium text-white">{sk.name}</div>
                          <div className="text-[11px] text-slate-400">{sk.source} • {sk.taxonomy_code}</div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                            sk.state === 'Verified'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : sk.state === 'Expired'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {sk.state} ({sk.confidence}%)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* GitHub Repo Summary + Interviews + Resume */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {data.githubAnalysis && (
                  <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                      <GitBranch className="w-3.5 h-3.5" /> GitHub Project Verification
                    </div>
                    <div className="text-sm font-semibold text-white">{data.githubAnalysis.fullName}</div>
                    <p className="text-xs text-slate-300">{data.githubAnalysis.overview}</p>
                    <div className="text-xs text-emerald-300">
                      Top Committer (main): @{data.githubAnalysis.topMainBranchCommitter?.username} (
                      {data.githubAnalysis.topMainBranchCommitter?.mainBranchCommits} commits) • Contributors: {data.githubAnalysis.totalMembers}
                    </div>
                  </div>
                )}

                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                    <Award className="w-3.5 h-3.5" /> Mock Drives & Interviews
                  </div>
                  {(data.driveApplications || []).map((a: any) => (
                    <div key={a.id} className="text-xs p-2 rounded-lg bg-slate-900 border border-slate-800">
                      <span className="font-semibold text-white">{a.company_name}</span> ({a.role_title}) —{' '}
                      <span className="text-indigo-300">{a.stage}</span>
                      {a.interview_slot && <div className="text-slate-400">Slot: {a.interview_slot}</div>}
                    </div>
                  ))}
                  {(data.mockAttempts || []).slice(0, 2).map((m: any) => (
                    <div key={m.id} className="text-xs p-2 rounded-lg bg-slate-900 border border-slate-800">
                      Mock ({m.target_role}): Apt {m.aptitude_score}/{m.aptitude_total} • Machine {m.machine_score}/{m.machine_total} • Interview {m.interview_score}/{m.interview_total}
                    </div>
                  ))}
                </div>
              </div>

              {data.student?.resume_text && (
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5 mb-2">
                    <FileText className="w-3.5 h-3.5 text-indigo-400" /> Student Resume Text / Summary
                  </div>
                  <pre className="text-xs text-slate-300 whitespace-pre-wrap font-sans leading-relaxed max-h-40 overflow-y-auto">
                    {data.student.resume_text}
                  </pre>
                </div>
              )}

              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5 mb-2">
                  <Shield className="w-3.5 h-3.5 text-emerald-400" /> Recent Audit Trail
                </div>
                <div className="space-y-1.5 max-h-32 overflow-y-auto text-xs">
                  {(data.auditLogs || []).map((log: any) => (
                    <div key={log.id} className="flex justify-between text-slate-400">
                      <span>
                        <strong className="text-slate-200">{log.action}</strong> by {log.actor_name} ({log.actor_role})
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">#{log.entry_hash}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
