import React, { useEffect, useState } from 'react';
import { X, Sparkles, CheckCircle2, AlertTriangle, FileText, GitBranch, Award, Shield, Loader2, Download, ExternalLink, Code2 } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { apiRequest, downloadFile } from '../lib/api';
import { ProtectedFileLink } from './ProtectedFileLink';
import { useHideLostFiles } from '../lib/demoMode';

interface Props {
  studentId: number | null;
  onClose: () => void;
}

/** Clearly distinguish verified, evidence-linked, AI-inferred, and self-declared skills. */
function skillStateLabel(state: string) {
  if (state === 'Verified') return 'Officer/Assessment Verified';
  if (state === 'Evidence-linked') return 'Evidence-linked (Not Verified)';
  if (state === 'Observed') return 'AI-Inferred (Not Verified)';
  if (state === 'Claimed') return 'Self-Declared (Claimed)';
  return state;
}

export const StudentOverviewModal: React.FC<Props> = ({ studentId, onClose }) => {
  const hideLost = useHideLostFiles();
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
    <div className="fixed inset-0 z-50 bg-[#17151B]/55 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-2xl border border-[#CFC4B2] bg-[#FFFAF4] shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-4 bg-[#FFFAF4]/95 backdrop-blur border-b border-[#DFD7C8]">
          <div>
            <h2 className="text-lg font-bold text-[#17151B] flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-brand-ink" />
              Student Full Overview & Groq Skill Percentage Analysis
            </h2>
            <p className="text-xs text-[#6A6158]">
              Evidence-backed competency profile, resume, GitHub verification, interviews & audit trail
            </p>
          </div>
          <div className="flex items-center gap-2">
            {data && !loading && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    downloadFile(
                      `/api/recruiter/candidates/${studentId}/resume.pdf`,
                      `${(data.user?.name || 'Candidate').replace(/\s+/g, '_')}_CampusProof_Resume.pdf`
                    )
                  }
                  className="px-3 py-2 rounded-xl bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Resume PDF
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadFile(
                      `/api/ai/student-overview/${studentId}/document.pdf`,
                      `${(data.user?.name || 'Student').replace(/\s+/g, '_')}_Overview_Dossier.pdf`
                    )
                  }
                  className="px-3 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Download Clean Document (PDF)
                </button>
              </>
            )}
            <button
              onClick={onClose}
              className="p-2 rounded-xl bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[#4A433C] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {loading && (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-[#6A6158]">
              <Loader2 className="w-8 h-8 animate-spin text-brand-ink" />
              <span className="text-sm">Generating Groq AI Overview & Skill Percentages...</span>
            </div>
          )}

          {error && (
            <div className="p-4 rounded-xl bg-rose-600/10 border border-rose-600/35 text-rose-700 text-sm">{error}</div>
          )}

          {data && !loading && (
            <>
              {/* Header Strip */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div className="md:col-span-2 p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                  <div className="text-xl font-bold text-[#17151B]">{data.user?.name}</div>
                  <div className="text-xs text-[#6A6158] mt-0.5">
                    {data.user?.email} • Roll: {data.student?.roll_no}
                  </div>
                  <div className="flex flex-wrap gap-2 mt-3 text-xs">
                    <span className="px-2.5 py-1 rounded-full bg-brand/12 text-brand-ink border border-brand/30">
                      {data.college?.code} — {data.student?.branch}
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-[#EAE3D5] text-[#2D2824]">
                      CGPA: {data.student?.cgpa} | Backlogs: {data.student?.backlogs}
                    </span>
                    <span
                      className={`px-2.5 py-1 rounded-full border ${
                        data.student?.placement_status === 'placed'
                          ? 'bg-brand-accent/12 text-brand-accent-ink border-brand-accent/35'
                          : 'bg-brand/12 text-brand-ink border-brand/30'
                      }`}
                    >
                      {data.student?.placement_status?.toUpperCase()}
                      {data.student?.placed_company ? ` @ ${data.student.placed_company} (${data.student.placed_package_lpa} LPA)` : ''}
                    </span>
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-brand/10 border border-brand/35">
                  <div className="text-xs text-brand-ink">Readiness Score</div>
                  <div className="text-3xl font-extrabold text-[#17151B] mt-1">
                    {data.aiOverview?.overallReadinessPct == null ? '—' : `${data.aiOverview.overallReadinessPct}%`}
                  </div>
                  <div className="text-[11px] text-[#6A6158] mt-1">
                    Recorded score (same value on every dashboard) • {data.aiOverview?.officerVerifiedSkills ?? 0} officer-verified,{' '}
                    {data.aiOverview?.evidenceLinkedSkills ?? 0} evidence-linked skills
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                  <div className="text-xs text-[#6A6158]">GitHub & LeetCode</div>
                  <div className="text-sm font-semibold text-[#17151B] mt-1 truncate">
                    @{data.student?.github_username || 'Not linked'}
                  </div>
                  <div className="text-xs text-brand-accent-ink mt-1">LeetCode Solved: {data.student?.leetcode_solved || 0}</div>
                </div>
              </div>

              {/* Groq AI Executive Overview */}
              <div className="p-4 rounded-xl bg-gradient-to-br from-[#212B36] to-[#11161B] border border-brand/30 space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-brand-ink flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" /> Groq AI Executive Assessment
                </div>
                <p className="text-sm text-[#2D2824] leading-relaxed">{data.aiOverview?.executiveSummary}</p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                  <div className="p-3 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">
                    <div className="text-xs font-semibold text-brand-accent-ink mb-1.5 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Verified Strengths
                    </div>
                    <ul className="text-xs text-[#4A433C] space-y-1">
                      {(data.aiOverview?.strengths || []).map((s: string, i: number) => (
                        <li key={i}>• {s}</li>
                      ))}
                    </ul>
                  </div>
                  {!data.recruiterRestricted && (
                    <div className="p-3 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">
                      <div className="text-xs font-semibold text-brand-ink mb-1.5 flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" /> Risks &amp; Recommended Action
                      </div>
                      <ul className="text-xs text-[#4A433C] space-y-1">
                        {(data.aiOverview?.riskFactors || []).map((r: string, i: number) => (
                          <li key={i}>• {r}</li>
                        ))}
                      </ul>
                      <div className="text-xs text-brand-ink mt-2">
                        <strong>Intervention:</strong> {data.aiOverview?.recommendedIntervention}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* GitHub Profile Info & All Languages Used */}
              {data.githubProfile && (
                <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      {data.githubProfile.avatarUrl && (
                        <img
                          src={data.githubProfile.avatarUrl}
                          alt={data.githubProfile.username}
                          className="w-11 h-11 rounded-full border border-[#CFC4B2]"
                        />
                      )}
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-wider text-brand-accent-ink flex items-center gap-1.5">
                          <GitBranch className="w-3.5 h-3.5" /> GitHub Profile Info
                        </div>
                        <div className="text-sm font-bold text-[#17151B] flex items-center gap-2">
                          <span>{data.githubProfile.name || data.githubProfile.username}</span>
                          <a
                            href={data.githubProfile.profileUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-brand-ink hover:underline"
                          >
                            @{data.githubProfile.username} <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                        {data.githubProfile.bio && <div className="text-xs text-[#4A433C] mt-0.5">{data.githubProfile.bio}</div>}
                        <div className="text-[11px] text-[#6A6158] mt-0.5 flex flex-wrap gap-3">
                          {data.githubProfile.location && <span>Location: {data.githubProfile.location}</span>}
                          {data.githubProfile.company && <span>Company: {data.githubProfile.company}</span>}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs">
                      <span className="px-2.5 py-1 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">
                        Repos: <strong>{data.githubProfile.publicRepos ?? 0}</strong>
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">
                        Stars: <strong>{data.githubProfile.totalStars ?? 0}</strong>
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">
                        Followers: <strong>{data.githubProfile.followers ?? 0}</strong>
                      </span>
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#4A433C] flex items-center gap-1.5 mb-1.5">
                      <Code2 className="w-3.5 h-3.5 text-brand-ink" /> All Languages Used by Student
                    </div>
                    {(data.githubProfile.languages?.length || 0) > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {data.githubProfile.languages.map((lang: any, idx: number) => (
                          <span
                            key={idx}
                            className="px-2.5 py-1 rounded-full bg-brand-accent/12 text-brand-accent-ink border border-brand-accent/25 text-xs font-semibold"
                          >
                            {lang.name} — {lang.percentage}%
                          </span>
                        ))}
                      </div>
                    ) : (
                      <div className="text-xs text-[#6A6158]">No public repository languages detected yet.</div>
                    )}
                  </div>

                  {(data.githubProfile.topRepos?.length || 0) > 0 && (
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#4A433C] mb-1.5">
                        Top Public Repositories
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {data.githubProfile.topRepos.slice(0, 6).map((repo: any, idx: number) => (
                          <a
                            key={idx}
                            href={repo.htmlUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-2.5 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] hover:border-brand/50 transition-colors block"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[#17151B] truncate">{repo.name}</span>
                              <span className="text-[11px] text-[#6A6158] shrink-0">
                                {repo.language || 'Code'} • ★ {repo.stars ?? 0}
                              </span>
                            </div>
                            {repo.description && (
                              <div className="text-[11px] text-[#6A6158] mt-0.5 line-clamp-1">{repo.description}</div>
                            )}
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Groq AI Clean Document Preview */}
              {data.cleanDocument && (
                <div className="p-4 rounded-xl bg-[#FFFAF4] border border-[#CFC4B2] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DFD7C8] pb-2">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wider text-brand-ink flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5" /> Groq Clean Candidate Dossier
                      </div>
                      <div className="text-sm font-bold text-[#17151B] mt-0.5">{data.cleanDocument.documentTitle}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        downloadFile(
                          `/api/ai/student-overview/${studentId}/document.pdf`,
                          `${(data.user?.name || 'Student').replace(/\s+/g, '_')}_Overview_Dossier.pdf`
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" /> Download PDF
                    </button>
                  </div>
                  <p className="text-xs text-[#2D2824] leading-relaxed">{data.cleanDocument.executiveSummary}</p>
                  {data.cleanDocument.githubProfileSummary && (
                    <p className="text-xs text-[#4A433C] leading-relaxed">
                      <strong>GitHub Summary:</strong> {data.cleanDocument.githubProfileSummary}
                    </p>
                  )}
                  {data.cleanDocument.languageProficiencyNarrative && (
                    <p className="text-xs text-[#4A433C] leading-relaxed">
                      <strong>Languages Used:</strong> {data.cleanDocument.languageProficiencyNarrative}
                    </p>
                  )}
                  {data.cleanDocument.placementRecommendation && (
                    <div className="p-2.5 rounded-lg bg-[#F3EFE7] text-xs text-[#17151B]">
                      <strong>Placement Recommendation:</strong> {data.cleanDocument.placementRecommendation}
                    </div>
                  )}
                </div>
              )}

              {/* Skill Percentage Graph + Table */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-[#4A433C] mb-3">
                    Skill Confidence (recorded values)
                  </h4>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.aiOverview?.skillBreakdown || []} layout="vertical" margin={{ left: 10, right: 20 }}>
                        <XAxis type="number" domain={[0, 100]} stroke="#6A6158" fontSize={11} />
                        <YAxis type="category" dataKey="skill" stroke="#4A433C" fontSize={11} width={100} />
                        <Tooltip />
                        <Bar dataKey="percentage" name="Proficiency %" radius={[0, 6, 6, 0]}>
                          {(data.aiOverview?.skillBreakdown || []).map((entry: any, idx: number) => (
                            <Cell
                              key={idx}
                              fill={entry.state === 'Verified' ? 'var(--brand-accent)' : entry.state === 'Evidence-linked' ? 'var(--brand)' : 'var(--status-neutral)'}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-[#4A433C] mb-3">
                    Evidence-Gated Skill Ledger
                  </h4>
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {(data.skills || []).map((sk: any) => (
                      <div key={sk.id} className="p-2.5 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] flex items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-medium text-[#17151B]">{sk.name}</div>
                          <div className="text-[11px] text-[#6A6158]">{sk.source}</div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                            sk.state === 'Verified'
                              ? 'bg-brand-accent/12 text-brand-accent-ink'
                              : sk.state === 'Expired'
                              ? 'bg-rose-600/12 text-rose-700'
                              : 'bg-brand/12 text-brand-ink'
                          }`}
                        >
                          {skillStateLabel(sk.state)} ({sk.confidence}%)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* GitHub Repo Summary + Interviews + Resume */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {data.githubAnalysis && (
                  <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-brand-accent-ink flex items-center gap-1.5">
                      <GitBranch className="w-3.5 h-3.5" /> GitHub Project Verification
                    </div>
                    <div className="text-sm font-semibold text-[#17151B]">{data.githubAnalysis.fullName}</div>
                    <p className="text-xs text-[#4A433C]">{data.githubAnalysis.overview}</p>
                    <div className="text-xs text-brand-accent-ink">
                      Top Committer (main): @{data.githubAnalysis.topMainBranchCommitter?.username} (
                      {data.githubAnalysis.topMainBranchCommitter?.mainBranchCommits} commits) • Contributors: {data.githubAnalysis.totalMembers}
                    </div>
                  </div>
                )}

                <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-brand-ink flex items-center gap-1.5">
                    <Award className="w-3.5 h-3.5" /> Mock Drives & Interviews
                  </div>
                  {(data.driveApplications || []).map((a: any) => (
                    <div key={a.id} className="text-xs p-2 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">
                      <span className="font-semibold text-[#17151B]">{a.company_name}</span> ({a.role_title}) —{' '}
                      <span className="text-brand-ink">{a.stage}</span>
                      {a.interview_slot && <div className="text-[#6A6158]">Slot: {a.interview_slot}</div>}
                    </div>
                  ))}
                  {(data.mockAttempts || []).slice(0, 2).map((m: any) => (
                    <div key={m.id} className="text-xs p-2 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">
                      Mock ({m.target_role}): Apt {m.aptitude_score}/{m.aptitude_total} • Machine {m.machine_score}/{m.machine_total} • Interview {m.interview_score}/{m.interview_total}
                    </div>
                  ))}
                </div>
              </div>

              {data.student?.resume_text && (
                <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#4A433C] flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-brand-ink" /> Student Uploaded Resume &amp; Summary
                    </div>
                    {data.student?.resume_file_url && (
                      String(data.student.resume_file_url).startsWith('http') ? (
                        <a
                          href={data.student.resume_file_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand text-brand-on text-xs font-semibold"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> Open Uploaded Resume
                        </a>
                      ) : (
                        <ProtectedFileLink
                          fileUrl={data.student.resume_file_url}
                          fileAvailable={data.student.resumeAvailable}
                          hideIfMissing={hideLost}
                          label="Download Real Uploaded Resume"
                        />
                      )
                    )}
                  </div>
                  <pre className="text-xs text-[#4A433C] whitespace-pre-wrap font-sans leading-relaxed max-h-40 overflow-y-auto">
                    {data.student.resume_text}
                  </pre>
                </div>
              )}
              {!data.student?.resume_text && data.student?.resume_file_url && (
                <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-[#4A433C] flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-brand-ink" /> Student Uploaded Resume File
                  </div>
                  {String(data.student.resume_file_url).startsWith('http') ? (
                    <a
                      href={data.student.resume_file_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand text-brand-on text-xs font-semibold"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Open Uploaded Resume
                    </a>
                  ) : (
                    <ProtectedFileLink
                      fileUrl={data.student.resume_file_url}
                      fileAvailable={data.student.resumeAvailable}
                          hideIfMissing={hideLost}
                      label="Download Real Uploaded Resume"
                    />
                  )}
                </div>
              )}

              {!data.recruiterRestricted && (
                <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                  <div className="text-xs font-semibold uppercase tracking-wider text-[#4A433C] flex items-center gap-1.5 mb-2">
                    <Shield className="w-3.5 h-3.5 text-brand-accent-ink" /> Recent Audit Trail
                  </div>
                  <div className="space-y-1.5 max-h-32 overflow-y-auto text-xs">
                    {(data.auditLogs || []).map((log: any) => (
                      <div key={log.id} className="flex justify-between text-[#6A6158]">
                        <span>
                          <strong className="text-[#2D2824]">{log.action}</strong> by {log.actor_name} ({log.actor_role})
                        </span>
                        <span className="font-mono text-[10px] text-[#7E746A]">#{log.entry_hash}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
