import React, { useState } from 'react';
import { ExternalLink, GitBranch, History, ShieldCheck, Star } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import { GitHubInspector } from '../../../components/GitHubInspector';
import { Field, Filter, FormActions, FormError, ListView, Modal, Pill, SearchInput, Segmented, StatusPill, StudentLink, Tone, fmtDate, useSubmit } from '../ui';

const post = (path: string, body: any) => apiRequest(path, { method: 'POST', body: JSON.stringify(body) });
const TONE: Record<string, Tone> = { Verified: 'good', 'Needs Info': 'warn', Rejected: 'bad', Pending: 'info', 'Not submitted': 'neutral' };

// ================================================================================================================
// GitHub Project Verification
// ================================================================================================================
export const GitHubPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/github'), []);
  const [view, setView] = useState<string>(filter.status || 'all');
  const [q, setQ] = useState('');
  const [inspecting, setInspecting] = useState<any>(null);
  const [analyses, setAnalyses] = useState<Record<number, any>>({});
  const [verifying, setVerifying] = useState<{ student: any; evidence?: any } | null>(null);
  const [quick, setQuick] = useState<any>(null);
  const [history, setHistory] = useState<any>(null);

  if (loading && !data) return <Loading label="Loading GitHub projects…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const students: any[] = data.students;
  const statusOf = (s: any) => s.verification?.status || 'Not submitted';
  const views = ['all', 'Pending', 'Needs Info', 'Verified', 'Rejected', 'Not submitted'];
  const base = students.filter((s) => !q || `${s.name} ${s.githubUsername || ''} ${s.githubProjectUrl || ''}`.toLowerCase().includes(q.toLowerCase()));
  const shown = base.filter((s) => view === 'all' || statusOf(s) === view);

  return (
    <div className="space-y-6">
      <Panel title="Student projects" actions={<SearchInput value={q} onChange={setQ} placeholder="Student, username, repo…" />}>
        <Segmented
          value={view}
          onChange={setView}
          options={views.map((v) => ({ id: v, label: v === 'all' ? 'All students' : v, count: v === 'all' ? base.length : base.filter((s) => statusOf(s) === v).length }))}
        />
        <div className="text-[11px] text-[#6A6158]">
          Inspect the repository, check who wrote the code, then record your verification. Verified projects mark their linked skills Verified and show on the
          student profile with your ownership and quality assessment.
        </div>
        {shown.length === 0 ? (
          <Empty>No students in this view.</Empty>
        ) : (
          <ListView items={shown}>
            {(lv) => (
              <>
          <div className="space-y-2.5">
            {lv.items.map((s) => {
              const v = s.verification || {};
              return (
                <div key={s.id} className={`p-4 rounded-xl border text-[11.5px] space-y-2 ${inspecting?.id === s.id ? 'bg-brand/10 border-brand/40' : 'bg-[#F3EFE7] border-[#DFD7C8]'}`}>
                  <div className="flex flex-wrap justify-between gap-3 items-start">
                    <div className="space-y-0.5">
                      <div>
                        <StudentLink id={s.id} name={s.name} /> <span className="text-[#7E746A]">• {s.branch}</span>
                      </div>
                      <div className="text-[#4A433C]">
                        {s.githubUsername ? `@${s.githubUsername}` : 'No GitHub username'} • {s.githubConnected ? 'GitHub connected' : 'not connected'}
                      </div>
                      {s.githubProjectUrl ? (
                        <a href={s.githubProjectUrl} target="_blank" rel="noreferrer noopener" className="text-brand-ink font-semibold inline-flex items-center gap-1 break-all">
                          <ExternalLink className="w-3 h-3" /> {s.githubProjectUrl}
                        </a>
                      ) : (
                        <div className="text-[#7E746A]">No project link on the profile.</div>
                      )}
                    </div>
                    <div className="text-right space-y-1">
                      <Pill tone={TONE[statusOf(s)] || 'neutral'}>{statusOf(s)}</Pill>
                      {v.ownership && <div className="text-[10.5px] text-[#4A433C]">{v.ownership}</div>}
                      {v.qualityRating && (
                        <div className="text-[10.5px] text-[#4A433C] inline-flex items-center gap-0.5">
                          <Star className="w-3 h-3" /> quality {v.qualityRating}/5
                        </div>
                      )}
                      {v.by && (
                        <div className="text-[10.5px] text-[#7E746A]">
                          {v.by}
                          {v.at ? `, ${fmtDate(v.at, false)}` : ''}
                        </div>
                      )}
                    </div>
                  </div>

                  {s.evidence.length > 0 && (
                    <ul className="space-y-1.5">
                      {s.evidence.map((e: any) => (
                        <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">
                          <span>
                            <b>{e.title}</b> <span className="text-[#7E746A]">• skills: {(e.linkedSkills || []).join(', ') || '—'}</span>
                            {e.analysis?.studentContributionPercent != null && (
                              <span className="text-[#7E746A]"> • student commits {e.analysis.studentContributionPercent}%</span>
                            )}
                            {e.verifier_note && <span className="text-[#6A6158]"> • note: {e.verifier_note}</span>}
                          </span>
                          <span className="flex items-center gap-2">
                            {e.source_url && (
                              <a href={e.source_url} target="_blank" rel="noreferrer noopener" className="text-brand-ink font-semibold">
                                repo
                              </a>
                            )}
                            <StatusPill status={e.status} />
                            {s.active && (
                              <>
                                <Button onClick={() => setQuick(e)}>Quick decision</Button>
                                <Button variant="primary" onClick={() => setVerifying({ student: s, evidence: e })}>
                                  <ShieldCheck className="w-3 h-3" /> Verify
                                </Button>
                              </>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {(s.githubProjectUrl || s.evidence.length > 0) && (
                      <Button variant={inspecting?.id === s.id ? 'primary' : 'secondary'} onClick={() => setInspecting(inspecting?.id === s.id ? null : s)}>
                        <GitBranch className="w-3.5 h-3.5" /> {inspecting?.id === s.id ? 'Hide repository analysis' : 'Inspect repository'}
                      </Button>
                    )}
                    {s.active && s.githubProjectUrl && !s.evidence.some((e: any) => (e.source_url || '').toLowerCase() === s.githubProjectUrl.toLowerCase()) && (
                      <Button variant="primary" onClick={() => setVerifying({ student: s })}>
                        <ShieldCheck className="w-3.5 h-3.5" /> Verify profile project
                      </Button>
                    )}
                    {s.history.length > 0 && (
                      <Button onClick={() => setHistory(s)}>
                        <History className="w-3.5 h-3.5" /> Verification history ({s.history.length})
                      </Button>
                    )}
                    {!s.active && <span className="text-[11px] text-[#7E746A] self-center">Not actively allocated to you: read-only.</span>}
                  </div>
                </div>
              );
            })}
          </div>
              {lv.pager}
            </>
          )}
          </ListView>
        )}
      </Panel>
      {inspecting && (
        <GitHubInspector
          key={inspecting.id}
          initialUrl={inspecting.githubProjectUrl || inspecting.evidence[0]?.source_url}
          studentUsername={inspecting.githubUsername || ''}
          title={`Contribution analysis: ${inspecting.name}`}
          onAnalysis={(a) => setAnalyses((prev) => ({ ...prev, [inspecting.id]: a }))}
        />
      )}
      {verifying && (
        <VerifyProjectModal
          student={verifying.student}
          evidence={verifying.evidence}
          liveAnalysis={analyses[verifying.student.id]}
          ownershipOptions={data.ownershipOptions}
          onClose={() => setVerifying(null)}
          onDone={reload}
        />
      )}
      {quick && <EvidenceDecisionModal evidence={quick} onClose={() => setQuick(null)} onDone={reload} />}
      {history && <HistoryModal student={history} onClose={() => setHistory(null)} />}
    </div>
  );
};

const RepoFacts: React.FC<{ a: any }> = ({ a }) => {
  if (!a || !Object.keys(a).length) return <div className="text-[11px] text-[#7E746A]">No repository analysis yet. Use “Inspect repository” to fetch live details first.</div>;
  const facts: [string, React.ReactNode][] = [
    ['Repository', a.fullName || a.repoUrl],
    ['Default branch', a.defaultBranch],
    ['Stars / forks', `${a.stars ?? '—'} / ${a.forks ?? '—'}`],
    ['Contributors', a.totalMembers],
    ['Student share of commits', a.studentContributionPercent != null ? `${a.studentContributionPercent}%` : '—'],
    ['Top committer (main)', a.topMainBranchCommitter ? `@${a.topMainBranchCommitter.username} (${a.topMainBranchCommitter.mainBranchCommits})` : '—'],
    ['Complexity', a.complexityRating],
    ['Languages', (a.languages || []).slice(0, 4).map((l: any) => `${l.name} ${l.percentage}%`).join(', ') || '—'],
    ['Skills detected', (a.mappedSkills || []).join(', ') || '—'],
    ['Data', a.live === false ? 'fallback (GitHub API unavailable)' : 'live GitHub API'],
  ];
  return (
    <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-1.5">
      {a.description && <div className="text-[11.5px] text-[#2D2824]">{a.description}</div>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 text-[11px]">
        {facts.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2">
            <span className="text-[#6A6158]">{k}</span>
            <span className="font-semibold text-right">{v ?? '—'}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

const VerifyProjectModal: React.FC<{
  student: any;
  evidence?: any;
  liveAnalysis?: any;
  ownershipOptions: string[];
  onClose: () => void;
  onDone: () => void;
}> = ({ student, evidence, liveAnalysis, ownershipOptions, onClose, onDone }) => {
  const repoUrl = evidence?.source_url || student.githubProjectUrl;
  const matchesLive = liveAnalysis && repoUrl && String(liveAnalysis.repoUrl || '').toLowerCase().replace(/\/$/, '') === repoUrl.toLowerCase().replace(/\/$/, '');
  const analysis = matchesLive ? liveAnalysis : evidence?.analysis || {};
  const suggested: string[] = Array.from(new Set([...(evidence?.linkedSkills || []), ...((analysis?.mappedSkills as string[]) || [])]));
  const [decision, setDecision] = useState('Verified');
  const [ownership, setOwnership] = useState('');
  const [quality, setQuality] = useState(0);
  const [skills, setSkills] = useState<string[]>(evidence?.linkedSkills || []);
  const [extra, setExtra] = useState('');
  const [observations, setObservations] = useState('');
  const [comments, setComments] = useState('');
  const { busy, error, run } = useSubmit();
  const options = Array.from(new Set([...suggested, ...(student.skills || [])]));
  const toggle = (k: string) => setSkills(skills.includes(k) ? skills.filter((x) => x !== k) : [...skills, k]);

  return (
    <Modal title={`Verify project: ${student.name}`} onClose={onClose} wide>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const allSkills = [...skills, ...extra.split(',').map((x) => x.trim()).filter(Boolean)];
          const body = {
            studentId: student.id,
            evidenceId: evidence?.id,
            repoUrl,
            decision,
            ownership: ownership || null,
            qualityRating: quality || null,
            skills: allSkills,
            observations,
            comments,
            analysis: matchesLive ? liveAnalysis : null,
          };
          if (await run(() => post('/api/mentor/github/verify', body))) {
            onClose();
            onDone();
          }
        }}
      >
        <div className="text-[11.5px]">
          <a href={repoUrl} target="_blank" rel="noreferrer noopener" className="text-brand-ink font-semibold break-all inline-flex items-center gap-1">
            <ExternalLink className="w-3 h-3" /> {repoUrl}
          </a>
          {!matchesLive && liveAnalysis && <div className="text-[10.5px] text-amber-700">The last inspected repository is a different one; showing the stored analysis.</div>}
        </div>
        <RepoFacts a={analysis} />
        <Segmented
          value={decision}
          onChange={setDecision}
          options={[
            { id: 'Verified', label: 'Verified' },
            { id: 'Needs Info', label: 'Needs more information' },
            { id: 'Rejected', label: 'Rejected' },
          ]}
        />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label={`Student's ownership${decision === 'Verified' ? '' : ' (optional)'}`}>
            <select required={decision === 'Verified'} value={ownership} onChange={(e) => setOwnership(e.target.value)} className={inputClass}>
              <option value="">Choose…</option>
              {ownershipOptions.map((o) => (
                <option key={o} disabled={decision === 'Verified' && o === 'Not demonstrated'}>
                  {o}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Project quality">
            <div className="flex gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  type="button"
                  key={n}
                  aria-label={`${n} of 5`}
                  onClick={() => setQuality(quality === n ? 0 : n)}
                  className={`w-8 h-8 rounded-lg border text-[11px] font-bold cursor-pointer ${quality >= n ? 'bg-brand-accent text-brand-accent-on border-brand-accent' : 'bg-[#F3EFE7] border-[#CFC4B2] text-[#4A433C]'}`}
                >
                  {n}
                </button>
              ))}
            </div>
          </Field>
        </div>
        <Field label="Skills this project demonstrates" hint={decision === 'Verified' ? 'These become Verified on the student profile.' : undefined}>
          <div className="flex flex-wrap gap-1.5">
            {options.map((k) => (
              <button
                type="button"
                key={k}
                onClick={() => toggle(k)}
                className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold cursor-pointer ${skills.includes(k) ? 'bg-brand-accent/15 border-brand-accent text-brand-accent-ink' : 'bg-[#F3EFE7] border-[#CFC4B2] text-[#4A433C]'}`}
              >
                {k}
              </button>
            ))}
            {options.length === 0 && <span className="text-[11px] font-normal text-[#7E746A]">No suggestions. Add skills below.</span>}
          </div>
          <input value={extra} onChange={(e) => setExtra(e.target.value)} className={inputClass} placeholder="Other skills, comma separated" />
        </Field>
        <Field label="Observations (your record of what you checked)">
          <textarea rows={3} value={observations} onChange={(e) => setObservations(e.target.value)} className={inputClass} placeholder="Commits on main, code structure, tests, walkthrough answers…" />
        </Field>
        <Field label={decision === 'Verified' ? 'Comments to the student (optional)' : 'What is missing / why (shared with the student)'}>
          <textarea required={decision !== 'Verified'} rows={2} value={comments} onChange={(e) => setComments(e.target.value)} className={inputClass} />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Save verification" danger={decision === 'Rejected'} />
      </form>
    </Modal>
  );
};

const HistoryModal: React.FC<{ student: any; onClose: () => void }> = ({ student, onClose }) => (
  <Modal title={`Project verification history: ${student.name}`} onClose={onClose} wide>
    <div className="space-y-2.5">
      {student.history.map((c: any) => (
        <div key={c.id} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-[11.5px] space-y-1">
          <div className="flex flex-wrap justify-between gap-2">
            <span>
              <Pill tone={TONE[c.decision] || 'neutral'}>{c.decision}</Pill> <b className="ml-1">{c.verifier_name}</b>{' '}
              <span className="text-[#7E746A]">{fmtDate(c.created_at)}</span>
            </span>
            <span className="text-[#4A433C]">
              {c.ownership || 'ownership not recorded'}
              {c.quality_rating ? ` • quality ${c.quality_rating}/5` : ''}
              {c.contribution_pct != null ? ` • ${c.contribution_pct}% of commits` : ''}
            </span>
          </div>
          <div className="text-[#4A433C] break-all">{c.repo_url}</div>
          {c.skills?.length > 0 && <div className="text-[#6A6158]">Skills: {c.skills.join(', ')}</div>}
          {c.observations && <div className="whitespace-pre-wrap">Observations: {c.observations}</div>}
          {c.comments && <div className="whitespace-pre-wrap text-[#6A6158]">Comments: {c.comments}</div>}
        </div>
      ))}
    </div>
  </Modal>
);

const EvidenceDecisionModal: React.FC<{ evidence: any; onClose: () => void; onDone: () => void }> = ({ evidence, onClose, onDone }) => {
  const [decision, setDecision] = useState('Verified');
  const [note, setNote] = useState('');
  const { busy, error, run } = useSubmit();
  return (
    <Modal title={`Quick decision: ${evidence.title}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => post(`/api/mentor/evidence/${evidence.id}/decide`, { decision, note }))) {
            onClose();
            onDone();
          }
        }}
      >
        <Segmented
          value={decision}
          onChange={setDecision}
          options={[
            { id: 'Verified', label: 'Verified' },
            { id: 'Needs Info', label: 'Needs info' },
            { id: 'Rejected', label: 'Rejected' },
          ]}
        />
        {decision === 'Verified' && (
          <div className="text-[11px] text-brand-accent-ink">Verifying marks the linked skills ({(evidence.linkedSkills || []).join(', ') || 'none'}) as Verified.</div>
        )}
        <Field label={decision === 'Verified' ? 'Note (optional)' : 'What is missing (required)'}>
          <textarea required={decision !== 'Verified'} rows={3} value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Save decision" danger={decision === 'Rejected'} />
      </form>
    </Modal>
  );
};
