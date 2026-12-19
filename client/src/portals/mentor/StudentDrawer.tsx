import React, { useRef } from 'react';
import { CalendarPlus, ExternalLink, ListPlus, MessageSquarePlus, ShieldCheck, Video, X } from 'lucide-react';
import { LineChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiRequest } from '../../lib/api';
import { Button, ErrorNote, Loading, useApi } from '../../components/admin/ui';
import { ProtectedFileLink } from '../../components/ProtectedFileLink';
import { AttemptCard, STAGE_LABEL, STAGE_TONE, TaskStageBadge, TaskTimeline } from '../../components/tasks/TaskParts';
import { Meter, Pill, StatusPill, Tone, fmtDate, relative, todayIso, useMentor } from './ui';
import { useDialogAccessibility } from '../../components/SharedUi';

const attTone = (status: string): Tone =>
  ({ completed: 'good', rejected: 'bad', resubmission_requested: 'warn', scheduled: 'info' } as Record<string, Tone>)[status] || 'warn';

const SECTIONS = [
  ['overview', 'Student overview'],
  ['academic', 'Academic & technical profile'],
  ['skills', 'Verified skills & competencies'],
  ['attestations', 'Attestations'],
  ['assessments', 'Assessment history'],
  ['interviews', 'Interview evaluation history'],
  ['github', 'Project & GitHub verification'],
  ['tasks', 'Mentorship tasks'],
  ['vivas', 'Walkthrough & viva history'],
  ['progress', 'Progress & readiness analysis'],
  ['feedback', 'Mentor feedback'],
  ['meetings', 'Meetings & follow-ups'],
] as const;

const Section: React.FC<{ id: string; title: string; count?: number; children: React.ReactNode }> = ({ id, title, count, children }) => (
  <section id={`sp-${id}`} className="scroll-mt-4 p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2.5">
    <h3 className="text-[13px] font-bold text-[#17151B] flex items-center gap-2">
      {title} {count !== undefined && <span className="text-[11px] font-semibold text-[#7E746A]">({count})</span>}
    </h3>
    {children}
  </section>
);

const Row: React.FC<{ children: React.ReactNode; tone?: string }> = ({ children, tone = 'bg-[#F3EFE7] border-[#DFD7C8]' }) => (
  <div className={`p-2.5 rounded-lg border text-[11.5px] ${tone}`}>{children}</div>
);

const None: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="text-[11.5px] text-[#7E746A]">{children}</div>;

const Stat: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
    <div className="text-[10.5px] text-[#6A6158]">{label}</div>
    <div className="text-[13px] font-bold text-[#17151B] mt-0.5">{value}</div>
  </div>
);

const Link: React.FC<{ href?: string | null; children?: React.ReactNode }> = ({ href, children }) =>
  href ? (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-ink font-semibold break-all">
      <ExternalLink className="w-3 h-3 shrink-0" /> {children || href}
    </a>
  ) : null;

/** One page with everything about a student, so the mentor never has to piece it together across modules. */
export const StudentDrawer: React.FC<{ studentId: number; onClose: () => void }> = ({ studentId, onClose }) => {
  const drawerRef = useDialogAccessibility<HTMLElement>(true, onClose);
  const { navigate, can } = useMentor();
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/mentor/students/${studentId}`), [studentId]);
  const body = useRef<HTMLDivElement>(null);
  const jump = (id: string) => body.current?.querySelector(`#sp-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const p = data?.profile;
  const s = data?.summary;
  const active = s?.allocationStatus === 'active';
  const pendingAtt = data?.attestations || [];
  const counts: Record<string, number | undefined> = data
    ? {
        skills: data.skills.length,
        attestations: pendingAtt.length,
        assessments: data.attempts.length,
        interviews: data.interviews.length,
        github: data.github.evidence.length,
        tasks: data.tasks.length,
        vivas: data.vivas.length,
        feedback: data.feedback.length,
        meetings: data.meetings.length,
      }
    : {};

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex justify-end" onClick={onClose}>
      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Student profile"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-6xl h-full flex flex-col bg-[#F3EFE7] border-l border-[#CFC4B2] shadow-2xl"
      >
        <header className="bg-[#FFFAF4] border-b border-[#DFD7C8] px-5 py-3.5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-base font-bold text-[#17151B] flex items-center gap-2">
              {p?.name || 'Student profile'} {s && <Pill tone={s.needsSupport ? 'bad' : 'good'}>{s.mentorshipStatus}</Pill>}
            </div>
            {p && (
              <div className="text-[11px] text-[#6A6158]">
                {p.rollNo} • {p.branch} • {p.academicYear || `Batch ${p.batchYear}`} • {p.email}
                {p.phone ? ` • ${p.phone}` : ''}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {data &&
              (active ? (
                <>
                  {can('mentorship') && (
                    <>
                      <Button onClick={() => navigate('meetings', { studentId, compose: true })}>
                        <CalendarPlus className="w-3.5 h-3.5" /> Meeting
                      </Button>
                      <Button onClick={() => navigate('tasks', { studentId, compose: true })}>
                        <ListPlus className="w-3.5 h-3.5" /> Task
                      </Button>
                    </>
                  )}
                  {can('evaluation') && (
                    <Button onClick={() => navigate('walkthrough', { studentId, compose: true })}>
                      <Video className="w-3.5 h-3.5" /> Viva
                    </Button>
                  )}
                  {can('verification') && (
                    <Button onClick={() => navigate('skills', { studentId })}>
                      <ShieldCheck className="w-3.5 h-3.5" /> Assess skills
                    </Button>
                  )}
                  <Button onClick={() => navigate('reports', { studentId, compose: true })}>
                    <MessageSquarePlus className="w-3.5 h-3.5" /> Feedback
                  </Button>
                  <Button onClick={() => navigate('reports', { studentId, tab: 'student' })}>Student report</Button>
                </>
              ) : (
                <Pill tone="warn">Allocation {s?.allocationStatus || 'ended'}: read-only</Pill>
              ))}
            <button onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-[#6A6158] hover:bg-[#EAE3D5] cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        <div className="flex-1 flex min-h-0">
          <nav aria-label="Profile sections" className="hidden md:block w-56 shrink-0 overflow-y-auto border-r border-[#DFD7C8] bg-[#FFFAF4] p-2 space-y-0.5">
            {SECTIONS.map(([id, label]) => (
              <button
                key={id}
                onClick={() => jump(id)}
                className="w-full text-left px-2.5 py-1.5 rounded-lg text-[11.5px] text-[#4A433C] hover:bg-[#EAE3D5] hover:text-[#17151B] cursor-pointer flex justify-between gap-2"
              >
                <span>{label}</span>
                {counts[id] !== undefined && <span className="text-[10.5px] text-[#7E746A]">{counts[id]}</span>}
              </button>
            ))}
          </nav>

          <div ref={body} className="flex-1 overflow-y-auto p-4 space-y-4">
            {loading && <Loading label="Loading student…" />}
            {error && <ErrorNote message={error} onRetry={reload} />}
            {data && (
              <>
                {/* 1 */}
                <Section id="overview" title="Student overview">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <Stat label="Readiness" value={<Meter value={p.readiness} />} />
                    <Stat label="Verified skills" value={s.verifiedSkills.length} />
                    <Stat label="Pending verifications" value={s.pendingSkillVerifications} />
                    <Stat label="Open / to-review tasks" value={`${s.activeTasks} / ${s.submittedTasks}`} />
                    <Stat label="Latest assessment" value={s.latestAssessmentPct == null ? '—' : `${s.latestAssessmentPct}%`} />
                    <Stat label="Latest interview" value={s.latestInterviewScore || '—'} />
                    <Stat label="Placement" value={p.placementStatus + (p.placedCompany ? ` — ${p.placedCompany}` : '')} />
                    <Stat label="Last interaction" value={s.lastInteraction ? relative(s.lastInteraction) : 'None yet'} />
                  </div>
                  {s.supportFlags.length > 0 && (
                    <Row tone="bg-amber-500/10 border-amber-600/30">
                      <b>Needs support:</b> {s.supportFlags.join(' • ')}
                    </Row>
                  )}
                  <div className="text-[11.5px] space-y-1">
                    <div className="font-semibold text-[#2D2824]">Your allocations ({s.mentorCategory})</div>
                    {data.allocations.map((a: any) => (
                      <Row key={a.id}>
                        <div className="flex flex-wrap justify-between gap-2">
                          <span>
                            <Pill tone="info">{a.allocation_type || 'General'}</Pill> <b>{a.skill_focus || '—'}</b>
                            {a.programme && <span className="text-[#6A6158]"> • {a.programme}</span>}
                          </span>
                          <span className="flex items-center gap-2 text-[#6A6158]">
                            since {fmtDate(a.started_at || a.created_at, false)}
                            {a.ended_at && ` → ${fmtDate(a.ended_at, false)}`} <StatusPill status={a.status} />
                          </span>
                        </div>
                        {a.end_reason && <div className="text-[#6A6158]">Reason: {a.end_reason}</div>}
                      </Row>
                    ))}
                    {s.coMentors.length > 0 && (
                      <div className="text-[#4A433C]">
                        <b>Other mentors:</b> {s.coMentors.map((c: any) => `${c.name} (${c.type}${c.focus ? `: ${c.focus}` : ''})`).join(' • ')}
                      </div>
                    )}
                  </div>
                </Section>

                {/* 2 */}
                <Section id="academic" title="Academic & technical profile">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <Stat label="Department" value={p.branch} />
                    <Stat label="Academic year" value={p.academicYear || '—'} />
                    <Stat label="Batch" value={p.batchYear} />
                    <Stat label="CGPA" value={p.cgpa} />
                    <Stat label="Backlogs" value={p.backlogs} />
                    <Stat label="12th %" value={p.twelfthPct ?? '—'} />
                    <Stat label="LeetCode solved" value={p.leetcodeSolved ?? '—'} />
                    <Stat label="Profile completeness" value={`${p.profileCompleteness ?? 0}%`} />
                  </div>
                  <div className="text-[11.5px] space-y-1">
                    <div>
                      <b>Target roles:</b> {(p.targetRoles || []).join(', ') || '—'}
                    </div>
                    <div>
                      <b>GitHub:</b> {p.githubUsername ? `@${p.githubUsername}` : '—'} {p.githubConnected ? '(connected)' : '(not connected)'} •{' '}
                      <b>Resume:</b> {p.hasResume ? 'on file' : 'missing'}
                    </div>
                    {data.otherEvidence.length > 0 && (
                      <div className="space-y-1 pt-1">
                        <div className="font-semibold">Other evidence</div>
                        {data.otherEvidence.map((e: any) => (
                          <div key={e.id} className="flex flex-wrap items-center gap-2">
                            <button onClick={() => navigate('evidence', { evidenceId: e.id })} className="font-semibold hover:underline cursor-pointer">
                              {e.title}
                            </button>{' '}
                            <span className="text-[#7E746A]">({e.type})</span> <StatusPill status={e.status} />
                            {e.createdAt && <span className="text-[#7E746A]">{fmtDate(e.createdAt, false)}</span>}
                            <Link href={e.sourceUrl}>link</Link>
                            {e.fileUrl && <ProtectedFileLink fileUrl={e.fileUrl} fileAvailable={e.fileAvailable} label="file" />}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </Section>

                {/* 3 */}
                <Section id="skills" title="Verified skills & competencies" count={data.skills.length}>
                  {data.skills.length === 0 ? (
                    <None>No skills recorded.</None>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5">
                      {data.skills.map((k: any) => (
                        <Row key={k.id} tone={k.state === 'Verified' ? 'bg-brand-accent/8 border-brand-accent/30' : undefined}>
                          <div className="flex justify-between gap-2">
                            <b className="text-[#17151B]">{k.name}</b>
                            <StatusPill status={k.state} />
                          </div>
                          <div className="text-[#6A6158]">
                            {k.source} • confidence {k.confidence}%{k.verified_by && ` • by ${k.verified_by} on ${fmtDate(k.verified_at)}`}
                            {k.expires_at && ` • expires ${fmtDate(k.expires_at)}`}
                          </div>
                        </Row>
                      ))}
                    </div>
                  )}
                </Section>

                {/* 4 */}
                <Section id="attestations" title="Attestations & verification history" count={data.attestations.length}>
                  {data.attestations.length === 0 ? (
                    <None>No attestation requests.</None>
                  ) : (
                    data.attestations.map((r: any) => (
                      <Row key={r.id}>
                        <div className="flex justify-between gap-2">
                          <span>
                            <b>{r.skillName || r.title}</b>
                            {r.proficiency_level && <span className="text-[#6A6158]"> • {r.proficiency_level}</span>}
                            {Number(r.attempt_count || 1) > 1 && <span className="text-[#6A6158]"> • attempt {r.attempt_count}</span>}
                          </span>
                          <Pill tone={attTone(r.status)}>{r.statusLabel || r.status}</Pill>
                        </div>
                        <div className="text-[#6A6158]">
                          Requested {fmtDate(r.created_at, false)}
                          {r.decided_at && ` • decided ${fmtDate(r.decided_at)}`}
                          {r.status === 'scheduled' && r.scheduled_at && ` • practical ${fmtDate(r.scheduled_at)}`}
                        </div>
                        {r.outcome_notes && <div className="text-[#4A433C]">{r.outcome_notes}</div>}
                        {r.history?.length > 0 && (
                          <details>
                            <summary className="text-[11px] text-brand-ink font-semibold cursor-pointer">History ({r.history.length})</summary>
                            <ul className="mt-1.5 space-y-1">
                              {r.history.map((e: any) => (
                                <li key={e.id} className="text-[11px] text-[#4A433C]">
                                  <b>{e.label}</b> — {e.actor_name || 'System'}, {fmtDate(e.created_at)}
                                  {e.proficiency_level && ` • ${e.proficiency_level}`}
                                  {e.comments && <div className="text-[#6A6158]">{e.comments}</div>}
                                  {e.corrections && <div className="text-amber-800 whitespace-pre-wrap">{e.corrections}</div>}
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                        <button onClick={() => navigate('attestation', { requestId: r.id, status: 'all' })} className="text-brand-ink font-semibold cursor-pointer">
                          {active && ['pending', 'scheduled'].includes(r.status) ? 'Review & decide →' : 'Open review →'}
                        </button>
                      </Row>
                    ))
                  )}
                </Section>

                {/* 5 */}
                <Section id="assessments" title="Assessment history" count={data.attempts.length}>
                  {data.attempts.length === 0 ? (
                    <None>No mock assessments taken.</None>
                  ) : (
                    data.attempts.map((a: any) => (
                      <Row key={a.id}>
                        <div className="flex flex-wrap justify-between gap-2">
                          <span>
                            <b>{a.driveTitle || `Attempt #${a.id}`}</b> <span className="text-[#6A6158]">• {a.targetRole} • {fmtDate(a.createdAt, false)}</span>
                          </span>
                          <span className="flex items-center gap-2">
                            <span className="text-[#6A6158]">automated</span> <b className="text-[#17151B]">{a.pct ?? '—'}%</b>
                            {a.review && (
                              <>
                                <span className="text-[#6A6158]">mentor</span> <b className="text-[#17151B]">{a.review.mentor_pct}%</b>
                              </>
                            )}
                          </span>
                        </div>
                        <div className="text-[#6A6158]">
                          {(a.rounds || []).map((r: any) => `${r.label} ${r.score}/${r.total}`).join(' • ')}
                          {a.weakTopics.length > 0 && ` • weak: ${a.weakTopics.join(', ')}`}
                          {a.proctoring && a.proctoring !== 'CLEAN' && ` • proctoring ${a.proctoring}`}
                        </div>
                        {a.review ? (
                          <div className="text-brand-ink">
                            Mentor evaluation v{a.review.version} ({a.review.mentor_name}): {a.review.mentor_score}/{a.review.mentor_max} — {a.review.final_result}
                            {a.review.weaknesses && <span className="text-[#6A6158]"> • weaknesses: {a.review.weaknesses}</span>}
                          </div>
                        ) : a.evaluation ? (
                          <div className="text-brand-ink">
                            Your rubric: {a.evaluation.total_score}/{a.evaluation.max_score} — {a.evaluation.verdict}
                          </div>
                        ) : null}
                        <button onClick={() => navigate('assessment', { attemptId: a.id, status: 'all' })} className="text-brand-ink font-semibold cursor-pointer">
                          {a.review || a.evaluation || !active ? 'Open evaluation →' : 'Evaluate →'}
                        </button>
                      </Row>
                    ))
                  )}
                </Section>

                {/* 6 */}
                <Section id="interviews" title="Interview evaluation history" count={data.interviews.length + (data.interviewReports || []).length}>
                  {(data.interviewReports || []).map((r: any) => (
                    <Row key={`report-${r.id}`}>
                      <div className="flex flex-wrap justify-between gap-2">
                        <span>
                          <b>{r.title}</b> <span className="text-[#6A6158]">• mentor rubric report • {fmtDate(r.interview_date || r.created_at, false)} • {r.mentor_name}</span>
                        </span>
                        <span className="flex items-center gap-2">
                          <b>{r.overall_pct}%</b>
                          <Pill tone={r.readiness === 'Interview ready' ? 'good' : r.readiness === 'Not ready' ? 'bad' : r.readiness === 'Nearly ready' ? 'info' : 'warn'}>
                            {r.readiness}
                          </Pill>
                          {r.delta != null && (
                            <span className={r.delta > 0 ? 'text-brand-accent-ink' : r.delta < 0 ? 'text-rose-700' : 'text-[#6A6158]'}>
                              {r.delta > 0 ? '+' : ''}
                              {r.delta} pts
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="text-[#6A6158]">Recommendations: {r.recommendations}</div>
                      <button onClick={() => navigate('rubric', { reportId: r.id })} className="text-brand-ink font-semibold cursor-pointer">
                        Open report →
                      </button>
                    </Row>
                  ))}
                  {data.interviews.length === 0 ? (
                    !(data.interviewReports || []).length && <None>No mock interviews taken.</None>
                  ) : (
                    data.interviews.map((x: any) => (
                      <Row key={x.id}>
                        <div className="flex flex-wrap justify-between gap-2">
                          <span>
                            <b>{x.title || `Interview #${x.id}`}</b> <span className="text-[#6A6158]">• {x.targetRole} • {fmtDate(x.createdAt, false)}</span>
                          </span>
                          <span className="flex items-center gap-2">
                            <b>
                              AI {x.score}/{x.maxScore}
                            </b>
                            {x.aiVerdict && <Pill tone="info">{x.aiVerdict}</Pill>}
                            {x.proctoring === 'COPY' && <Pill tone="bad">Proctoring flagged</Pill>}
                          </span>
                        </div>
                        {x.aiFeedback && <div className="text-[#4A433C]">{x.aiFeedback}</div>}
                        {x.improvements.length > 0 && <div className="text-[#6A6158]">Improve: {x.improvements.join('; ')}</div>}
                        {x.evaluation && (
                          <div className="text-brand-ink">
                            Your rubric: {x.evaluation.total_score}/{x.evaluation.max_score} — {x.evaluation.verdict}
                          </div>
                        )}
                      </Row>
                    ))
                  )}
                </Section>

                {/* 7 */}
                <Section id="github" title="Project & GitHub verification" count={data.github.evidence.length}>
                  <div className="text-[11.5px]">
                    {data.github.username ? `@${data.github.username}` : 'No GitHub username'} • {data.github.connected ? 'connected' : 'not connected'}{' '}
                    {data.github.projectUrl && (
                      <>
                        • <Link href={data.github.projectUrl} />
                      </>
                    )}
                  </div>
                  {data.github.verification && (
                    <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                      <span className="font-semibold">Project verification:</span>
                      <StatusPill status={data.github.verification.status} />
                      {data.github.verification.ownership && <Pill>{data.github.verification.ownership}</Pill>}
                      {data.github.verification.qualityRating && <Pill>Quality {data.github.verification.qualityRating}/5</Pill>}
                      {data.github.verification.by && (
                        <span className="text-[#6A6158]">
                          by {data.github.verification.by}
                          {data.github.verification.at ? `, ${fmtDate(data.github.verification.at)}` : ''}
                        </span>
                      )}
                    </div>
                  )}
                  {data.github.history?.length > 0 && (
                    <details>
                      <summary className="text-[11px] text-brand-ink font-semibold cursor-pointer">Verification history ({data.github.history.length})</summary>
                      <ul className="mt-1.5 space-y-1.5">
                        {data.github.history.map((c: any) => (
                          <li key={c.id} className="text-[11px] text-[#4A433C]">
                            <b>{c.decision}</b> — {c.verifier_name}, {fmtDate(c.created_at)} • {c.repo_url}
                            {c.ownership && ` • ${c.ownership}`}
                            {c.quality_rating && ` • quality ${c.quality_rating}/5`}
                            {c.contribution_pct != null && ` • ${c.contribution_pct}% of commits`}
                            {c.observations && <div className="text-[#6A6158]">Observations: {c.observations}</div>}
                            {c.comments && <div className="text-[#6A6158]">Comments: {c.comments}</div>}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {data.github.evidence.length === 0 ? (
                    <None>No GitHub project evidence submitted.</None>
                  ) : (
                    data.github.evidence.map((e: any) => (
                      <Row key={e.id}>
                        <div className="flex flex-wrap justify-between gap-2">
                          <span>
                            <b>{e.title}</b> <span className="text-[#6A6158]">• skills: {(e.linkedSkills || []).join(', ') || '—'}</span>
                          </span>
                          <StatusPill status={e.status} />
                        </div>
                        <Link href={e.sourceUrl} />
                        {e.analysis?.topMainBranchCommitter && (
                          <div className="text-[#6A6158]">
                            Top committer @{e.analysis.topMainBranchCommitter.username} ({e.analysis.topMainBranchCommitter.mainBranchCommits} commits) •{' '}
                            {e.analysis.totalMembers} contributors
                          </div>
                        )}
                        {e.verifierNote && (
                          <div className="text-[#6A6158]">
                            {e.verifiedBy}: {e.verifierNote}
                          </div>
                        )}
                      </Row>
                    ))
                  )}
                  {active && (
                    <button onClick={() => navigate('github')} className="text-[11.5px] text-brand-ink font-semibold cursor-pointer">
                      Open GitHub verification →
                    </button>
                  )}
                </Section>

                {/* 8 */}
                <Section id="tasks" title="Mentorship tasks" count={data.tasks.length}>
                  {data.progress.tasks && data.progress.tasks.total > 0 && (
                    <div className="flex flex-wrap gap-1.5 mb-1">
                      <Pill tone="good">Completed {data.progress.tasks.completed}/{data.progress.tasks.total}</Pill>
                      {data.progress.tasks.awaitingReview > 0 && <Pill tone="warn">To review {data.progress.tasks.awaitingReview}</Pill>}
                      {data.progress.tasks.overdue > 0 && <Pill tone="bad">Overdue {data.progress.tasks.overdue}</Pill>}
                      {data.progress.tasks.onTimePct != null && <Pill>On time {data.progress.tasks.onTimePct}%</Pill>}
                      {data.progress.tasks.averageScore != null && <Pill>Avg score {data.progress.tasks.averageScore}</Pill>}
                    </div>
                  )}
                  {data.tasks.length === 0 ? (
                    <None>No tasks.</None>
                  ) : (
                    data.tasks.map((t: any) => (
                      <Row key={t.id}>
                        <div className="flex flex-wrap justify-between gap-2">
                          <b>{t.title}</b>
                          <span className="inline-flex items-center gap-1.5">
                            {t.attempts > 1 && <span className="text-[10.5px] text-[#7E746A]">attempt {t.attempts}</span>}
                            <TaskStageBadge task={t} />
                          </span>
                        </div>
                        <div className="text-[#6A6158]">
                          {t.skill_name} • {String(t.task_type).replace('_', ' ')} • due {fmtDate(t.due_date, false)} •{' '}
                          {t.assignedByMe ? 'assigned by you' : t.mentor_id ? `by ${t.mentorName || 'another mentor'}` : 'learning path'}
                          {t.score != null && ` • score ${t.score}/100`}
                        </div>
                        {t.latestSubmission && <AttemptCard sub={t.latestSubmission} current />}
                        {t.history?.length > 0 && (
                          <details>
                            <summary className="text-[11px] text-brand-ink font-semibold cursor-pointer">Full history ({t.history.length} events)</summary>
                            <div className="mt-2">
                              <TaskTimeline history={t.history} />
                            </div>
                          </details>
                        )}
                      </Row>
                    ))
                  )}
                </Section>

                {/* 9 */}
                <Section id="vivas" title="Walkthrough & viva history" count={data.vivas.length}>
                  {data.vivas.length === 0 ? (
                    <None>No walkthroughs or vivas.</None>
                  ) : (
                    data.vivas.map((v: any) => (
                      <Row key={v.id}>
                        <div className="flex flex-wrap justify-between gap-2">
                          <span>
                            <Pill tone="info">{v.request_type}</Pill> <b>{v.title}</b>
                          </span>
                          <StatusPill status={v.statusLabel || v.status} />
                        </div>
                        <div className="text-[#6A6158]">
                          attempt #{v.attemptNo || 1} {v.source_label && `• ${v.source_label}`} • {fmtDate(v.scheduled_at)} {v.mode && `• ${v.mode}`} {v.location && `• ${v.location}`}
                        </div>
                        {v.evaluation && (
                          <div className="text-brand-ink">
                            Rubric {v.evaluation.total_score}/{v.evaluation.max_score} — {v.evaluation.verdict}
                          </div>
                        )}
                        {v.latestAttempt && (
                          <div className="text-brand-ink">
                            Attempt {v.latestAttempt.attempt_no}: {v.latestAttempt.score_pct}% — {v.latestAttempt.outcomeLabel}
                            {v.latestAttempt.previous_score_pct != null && ` (previous ${v.latestAttempt.previous_score_pct}%, ${v.latestAttempt.trendLabel?.toLowerCase()})`}
                          </div>
                        )}
                        {(v.outcome_notes || v.rubric_notes) && <div className="text-[#4A433C]">{v.outcome_notes || v.rubric_notes}</div>}
                        <button onClick={() => navigate('walkthrough', { requestId: v.id })} className="text-brand-ink font-semibold cursor-pointer">
                          Open session →
                        </button>
                      </Row>
                    ))
                  )}
                </Section>

                {/* 10 */}
                <Section id="progress" title="Progress & readiness analysis">
                  <button onClick={() => navigate('progress', { studentId })} className="text-[11.5px] text-brand-ink font-semibold cursor-pointer">
                    Open full progress record: before vs after mentorship, competencies, history →
                  </button>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    <div className="space-y-2 text-[11.5px]">
                      <div className="font-semibold">Skill states</div>
                      <div className="flex flex-wrap gap-1.5">
                        {Object.entries(data.progress.skillStates).map(([k, v]) => (
                          <StatusPill key={k} status={`${k}: ${v}`} />
                        ))}
                      </div>
                      <div className="font-semibold pt-1">Task status</div>
                      <div className="flex flex-wrap gap-1.5">
                        {Object.keys(data.progress.taskStatus).length ? (
                          Object.entries(data.progress.taskStatus).map(([k, v]) => <Pill key={k} tone={STAGE_TONE[k] || 'neutral'}>{`${STAGE_LABEL[k] || k}: ${v}`}</Pill>)
                        ) : (
                          <None>No tasks.</None>
                        )}
                      </div>
                      {data.progress.enrollments.length > 0 && (
                        <>
                          <div className="font-semibold pt-1">Training programmes</div>
                          {data.progress.enrollments.map((e: any) => (
                            <div key={e.id} className="flex items-center gap-2">
                              <span className="w-40 truncate">{e.programme_title}</span>
                              <div className="flex-1">
                                <Meter value={e.progress} />
                              </div>
                              <StatusPill status={e.status} />
                            </div>
                          ))}
                        </>
                      )}
                    </div>
                    <div className="h-40">
                      <div className="text-[11.5px] font-semibold">Assessment trend</div>
                      {data.progress.assessmentTrend.length ? (
                        <ResponsiveContainer width="100%" height="88%">
                          <LineChart data={data.progress.assessmentTrend.map((t: any) => ({ ...t, label: fmtDate(t.at, false) }))}>
                            <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                            <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} width={28} />
                            <Tooltip formatter={(v: any) => `${v}%`} />
                            <Line type="monotone" dataKey="pct" stroke={s.declining ? '#e11d48' : 'var(--brand-accent)'} strokeWidth={2} />
                          </LineChart>
                        </ResponsiveContainer>
                      ) : (
                        <None>No assessments yet.</None>
                      )}
                    </div>
                  </div>
                  {data.progress.interventions.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11.5px] font-semibold">Interventions</div>
                      {data.progress.interventions.map((iv: any) => (
                        <Row key={iv.id}>
                          <div className="flex justify-between gap-2">
                            <span>
                              <b>{iv.reason}</b> • readiness {iv.readiness_before}% → {iv.readiness_after ?? '…'}%
                            </span>
                            <StatusPill status={iv.status} />
                          </div>
                          {iv.learning_gaps && <div>Gaps: {iv.learning_gaps}</div>}
                          {iv.action_plan && <div className="text-[#4A433C]">Actions: {iv.action_plan}</div>}
                          {iv.follow_up_date && iv.status !== 'Completed' && <div className="text-[#6A6158]">Follow-up {fmtDate(iv.follow_up_date, false)}</div>}
                          {iv.history.length > 0 && (
                            <div className="text-[10.5px] text-[#7E746A]">
                              {iv.history.map((h: any) => `${fmtDate(h.at, false)} ${h.status}: ${h.note}`).join(' • ')}
                            </div>
                          )}
                        </Row>
                      ))}
                    </div>
                  )}
                </Section>

                {/* 11 */}
                <Section id="feedback" title="Mentor feedback" count={data.feedback.length}>
                  {data.feedback.length === 0 ? (
                    <None>No feedback recorded yet.</None>
                  ) : (
                    data.feedback.map((f: any) => (
                      <Row key={f.id}>
                        <div className="flex justify-between gap-2">
                          <span>
                            <Pill tone="info">{f.category}</Pill> {f.rating && <b>{f.rating}/5</b>}
                          </span>
                          <span className="text-[#7E746A]">
                            {fmtDate(f.created_at, false)} • {f.shared_with_student ? 'shared' : 'private'}
                          </span>
                        </div>
                        {f.strengths && <div>Strengths: {f.strengths}</div>}
                        {f.improvements && <div>Improve: {f.improvements}</div>}
                        {f.comments && <div className="text-[#4A433C]">{f.comments}</div>}
                      </Row>
                    ))
                  )}
                </Section>

                {/* 12 */}
                <Section id="meetings" title="Meetings & follow-ups" count={data.meetings.length}>
                  <button onClick={() => navigate('meetings', { studentId, view: 'all' })} className="text-[11.5px] text-brand-ink font-semibold cursor-pointer">
                    Manage this student's meetings →
                  </button>
                  {data.meetings.length === 0 ? (
                    <None>No meetings yet.</None>
                  ) : (
                    data.meetings.map((m: any) => (
                      <Row key={m.id}>
                        <div className="flex flex-wrap justify-between gap-2">
                          <span>
                            <b>{m.title}</b> <span className="text-[#6A6158]">• {m.meeting_type}</span>
                          </span>
                          <span className="flex items-center gap-1.5">
                            {m.follow_up_status === 'pending' && (
                              <Pill tone={(m.follow_up_date || '').slice(0, 10) < todayIso() ? 'bad' : 'warn'}>Follow-up {fmtDate(m.follow_up_date, false)}</Pill>
                            )}
                            {m.follow_up_status === 'done' && <Pill tone="good">Follow-up done</Pill>}
                            <StatusPill status={m.status} />
                          </span>
                        </div>
                        <div className="text-[#6A6158]">
                          {fmtDate(m.scheduled_at)} • {m.duration_minutes} min • {m.mode}
                        </div>
                        {m.notes && <div>Notes (private): {m.notes}</div>}
                        {m.student_concerns && <div>Concerns (private): {m.student_concerns}</div>}
                        {m.recommendations && <div>Recommendations: {m.recommendations}</div>}
                        {m.action_items && <div>Action items: {m.action_items}</div>}
                        {m.follow_up_notes && <div className="text-[#4A433C]">Follow-up: {m.follow_up_notes}</div>}
                      </Row>
                    ))
                  )}
                </Section>
              </>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
};
