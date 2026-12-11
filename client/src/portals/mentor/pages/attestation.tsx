import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CalendarPlus,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileText,
  FlaskConical,
  GitBranch,
  History,
  RotateCcw,
  ShieldCheck,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import { ProtectedFileLink } from '../../../components/ProtectedFileLink';
import {
  Field,
  Filter,
  FormError,
  Pill,
  RubricInput,
  RubricView,
  SearchInput,
  Segmented,
  StatusPill,
  StudentLink,
  Table,
  Td,
  Th,
  Tone,
  fmtDate,
  relative,
  todayIso,
  useMentor,
  useConfirm,
  useSubmit,
  ListView,
  SortTh,
} from '../ui';

const post = (path: string, body: any) => apiRequest(path, { method: 'POST', body: JSON.stringify(body) });

const STATUS_TONE: Record<string, Tone> = {
  pending: 'warn',
  scheduled: 'info',
  resubmission_requested: 'warn',
  completed: 'good',
  rejected: 'bad',
};
const VIEWS = [
  { id: 'pending', label: 'Pending', test: (r: any) => ['pending', 'scheduled'].includes(r.status) },
  { id: 'resubmission_requested', label: 'Resubmission requested', test: (r: any) => r.status === 'resubmission_requested' },
  { id: 'completed', label: 'Approved', test: (r: any) => r.status === 'completed' },
  { id: 'rejected', label: 'Rejected', test: (r: any) => r.status === 'rejected' },
  { id: 'all', label: 'All requests', test: () => true },
];

export const AttStatus: React.FC<{ status: string; label?: string }> = ({ status, label }) => (
  <Pill tone={STATUS_TONE[status] || 'neutral'}>{label || status}</Pill>
);

const EvidenceLink: React.FC<{ e: any; compact?: boolean }> = ({ e, compact }) => (
  <span className="inline-flex flex-wrap items-center gap-1.5">
    {e.source_url && (
      <a href={e.source_url} target="_blank" rel="noreferrer noopener" className="text-brand-ink font-semibold inline-flex items-center gap-0.5 hover:underline">
        <ExternalLink className="w-3 h-3" /> {compact ? 'link' : 'open link'}
      </a>
    )}
    {e.file_url && <ProtectedFileLink fileUrl={e.file_url} fileAvailable={e.fileAvailable} label={compact ? 'file' : 'open file'} />}
  </span>
);

// ================================================================================================================
// Attestation Requests: management list
// ================================================================================================================
export const AttestationPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/attestations'), []);
  const initial = filter.status === 'scheduled' ? 'pending' : filter.status || (filter.requestId ? 'all' : 'pending');
  const [view, setView] = useState<string>(VIEWS.some((v) => v.id === initial) ? initial : 'all');
  const [q, setQ] = useState('');
  const [studentId, setStudentId] = useState<string>(filter.studentId ? String(filter.studentId) : '');
  const [skill, setSkill] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [openId, setOpenId] = useState<number | null>(filter.requestId ? Number(filter.requestId) : null);

  const reqs: any[] = data?.requests || [];
  const students = useMemo(
    () => Array.from(new Map(reqs.map((r) => [String(r.student_id), r.student_name])).entries()).sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
    [reqs],
  );
  const skills = useMemo(() => Array.from(new Set(reqs.map((r) => r.skillName).filter(Boolean))).sort() as string[], [reqs]);

  if (loading && !data) return <Loading label="Loading attestation requests…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;

  const day = (v: string) => String(v || '').slice(0, 10);
  const base = reqs.filter(
    (r) =>
      (!studentId || String(r.student_id) === studentId) &&
      (!skill || r.skillName === skill) &&
      (!from || day(r.submittedAt || r.created_at) >= from) &&
      (!to || day(r.submittedAt || r.created_at) <= to) &&
      (!q || `${r.title} ${r.student_name} ${r.skillName || ''} ${r.roll_no || ''}`.toLowerCase().includes(q.toLowerCase())),
  );
  const test = VIEWS.find((v) => v.id === view)?.test || (() => true);
  const shown = base
    .filter(test)
    .sort((a, b) =>
      view === 'pending'
        ? String(a.submittedAt || a.created_at).localeCompare(String(b.submittedAt || b.created_at)) // oldest first: fair queue
        : String(b.decided_at || b.submittedAt || b.created_at).localeCompare(String(a.decided_at || a.submittedAt || a.created_at)),
    );
  const filtered = studentId || skill || from || to || q;

  return (
    <Panel title="Attestation requests" actions={<SearchInput value={q} onChange={setQ} placeholder="Student, skill, roll no…" />}>
      <Segmented value={view} onChange={setView} options={VIEWS.map((v) => ({ id: v.id, label: v.label, count: base.filter(v.test).length }))} />
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Student">
          <select value={studentId} onChange={(e) => setStudentId(e.target.value)} className={`${inputClass} w-48`}>
            <option value="">All students</option>
            {students.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Skill / competency">
          <select value={skill} onChange={(e) => setSkill(e.target.value)} className={`${inputClass} w-44`}>
            <option value="">All skills</option>
            {skills.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        <Field label="Requested from">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputClass} />
        </Field>
        <Field label="to">
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputClass} />
        </Field>
        {filtered && (
          <Button
            onClick={() => {
              setStudentId('');
              setSkill('');
              setFrom('');
              setTo('');
              setQ('');
            }}
          >
            <X className="w-3 h-3" /> Clear filters
          </Button>
        )}
      </div>

      {shown.length === 0 ? (
        <Empty>{view === 'pending' ? 'No attestation requests are waiting for you.' : 'No requests match this view.'}</Empty>
      ) : (
        <ListView items={shown} accessors={{ student: (r: any) => r.student_name, skill: (r: any) => r.skillName, requested: (r: any) => r.submittedAt || r.created_at, status: (r: any) => r.status }}>
          {(lv) => (
            <>
        <Table
          head={
            <>
              <SortTh label="Student" column="student" sort={lv.sort} onSort={lv.toggle} />
              <SortTh label="Competency" column="skill" sort={lv.sort} onSort={lv.toggle} />
              <SortTh label="Requested" column="requested" sort={lv.sort} onSort={lv.toggle} />
              <Th>Evidence</Th>
              <SortTh label="Status" column="status" sort={lv.sort} onSort={lv.toggle} />
              <Th>Last decision</Th>
              <Th />
            </>
          }
        >
          {lv.items.map((r) => (
            <tr key={r.id}>
              <Td>
                <StudentLink id={r.student_id} name={r.student_name} />
                <div className="text-[10.5px] text-[#7E746A]">
                  {r.roll_no} • {r.branch}
                </div>
              </Td>
              <Td>
                <div className="font-semibold text-[#17151B]">{r.skillName || r.title}</div>
                {r.skill?.state && <div className="text-[10.5px] text-[#7E746A]">skill record: {r.skill.state}</div>}
              </Td>
              <Td>
                <div>{fmtDate(r.submittedAt || r.created_at, false)}</div>
                <div className="text-[10.5px] text-[#7E746A]">
                  {relative(r.submittedAt || r.created_at)}
                  {r.attempt > 1 && ` • attempt ${r.attempt}`}
                </div>
              </Td>
              <Td className="max-w-[260px]">
                {r.evidenceCount === 0 && !r.artifact_url ? (
                  <span className="text-[11px] text-rose-700">No evidence attached</span>
                ) : (
                  <ul className="space-y-0.5">
                    {r.evidence.map((e: any) => (
                      <li key={e.id} className="text-[11px] flex flex-wrap items-center gap-1.5">
                        <FileText className="w-3 h-3 text-[#7E746A]" />
                        <span className="truncate max-w-[130px]" title={e.title}>
                          {e.title}
                        </span>
                        <EvidenceLink e={e} compact />
                      </li>
                    ))}
                    {r.evidenceCount > r.evidence.length && <li className="text-[10.5px] text-[#7E746A]">+{r.evidenceCount - r.evidence.length} more</li>}
                    {r.artifact_url && (
                      <li className="text-[11px]">
                        <a href={r.artifact_url} target="_blank" rel="noreferrer noopener" className="text-brand-ink font-semibold inline-flex items-center gap-0.5">
                          <GitBranch className="w-3 h-3" /> project
                        </a>
                      </li>
                    )}
                  </ul>
                )}
              </Td>
              <Td>
                <AttStatus status={r.status} label={r.statusLabel} />
                {r.status === 'scheduled' && r.scheduled_at && <div className="text-[10.5px] text-[#7E746A] mt-0.5">{fmtDate(r.scheduled_at)}</div>}
              </Td>
              <Td className="max-w-[200px]">
                {r.lastDecision ? (
                  <div className="text-[11px]">
                    <div className="font-semibold">{r.lastDecision.label}</div>
                    <div className="text-[#7E746A]">
                      {r.lastDecision.actor_name}, {fmtDate(r.lastDecision.created_at, false)}
                    </div>
                  </div>
                ) : (
                  <span className="text-[11px] text-[#7E746A]">—</span>
                )}
              </Td>
              <Td>
                <Button variant={['pending', 'scheduled'].includes(r.status) && r.studentActive ? 'primary' : 'secondary'} onClick={() => setOpenId(r.id)}>
                  <ClipboardCheck className="w-3.5 h-3.5" /> {['pending', 'scheduled'].includes(r.status) && r.studentActive ? 'Review' : 'Open'}
                </Button>
              </Td>
            </tr>
          ))}
        </Table>
            {lv.pager}
          </>
        )}
        </ListView>
      )}
      {openId && <AttestationReview requestId={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
    </Panel>
  );
};

// ================================================================================================================
// Review interface
// ================================================================================================================
const Block: React.FC<{ icon: React.FC<{ className?: string }>; title: string; children: React.ReactNode; right?: React.ReactNode }> = ({
  icon: Icon,
  title,
  children,
  right,
}) => (
  <section className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2.5">
    <div className="flex items-center justify-between gap-2">
      <h4 className="text-[12.5px] font-bold text-[#17151B] inline-flex items-center gap-1.5">
        <Icon className="w-4 h-4 text-brand-ink" /> {title}
      </h4>
      {right}
    </div>
    <div className="text-[11.5px] text-[#2D2824] space-y-2">{children}</div>
  </section>
);

const Muted: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="text-[11px] text-[#7E746A]">{children}</div>;

export const AttestationReview: React.FC<{ requestId: number; onClose: () => void; onChanged: () => void }> = ({ requestId, onClose, onChanged }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/mentor/attestations/${requestId}`), [requestId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const refresh = () => {
    reload();
    onChanged();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex justify-end" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Attestation review"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-6xl h-full bg-[#F3EFE7] border-l border-[#CFC4B2] shadow-2xl flex flex-col"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#DFD7C8] bg-[#FFFAF4]">
          <div>
            <h3 className="text-sm font-bold text-[#17151B]">{data ? `Attestation: ${data.claim.skillName || data.request.title}` : 'Attestation review'}</h3>
            {data && (
              <div className="text-[11px] text-[#6A6158] flex items-center gap-2 mt-0.5">
                <AttStatus status={data.request.status} label={data.request.statusLabel} />
                {data.student.name} • attempt {data.request.attempt}
                {data.request.decided_at && ` • decided by ${data.request.decidedByName || 'mentor'} on ${fmtDate(data.request.decided_at)}`}
              </div>
            )}
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-[#6A6158] hover:bg-[#EAE3D5] cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          {loading && !data ? (
            <Loading label="Loading request…" />
          ) : error && !data ? (
            <ErrorNote message={error} onRetry={reload} />
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
              <div className="xl:col-span-3 space-y-4">
                <ReviewDetails d={data} />
              </div>
              <div className="xl:col-span-2 space-y-4">
                <DecisionPanel d={data} onDone={refresh} />
                <PracticalPanel d={data} onDone={refresh} />
                <HistoryPanel d={data} />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const ReviewDetails: React.FC<{ d: any }> = ({ d }) => {
  const st = d.student;
  const v = d.verification;
  return (
    <>
      <Block icon={User} title="Student">
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          <span>
            <StudentLink id={st.id} name={st.name} />
          </span>
          <span>{st.rollNo}</span>
          <span>
            {st.branch} • {st.academicYear || '—'}
          </span>
          <span>CGPA {st.cgpa ?? '—'}</span>
          <span>Readiness {st.readiness ?? '—'}%</span>
          {st.mentorshipStatus && <StatusPill status={st.mentorshipStatus} />}
        </div>
        <Muted>Verified skills: {(st.verifiedSkills || []).join(', ') || 'none yet'}</Muted>
      </Block>

      <Block icon={ShieldCheck} title="Claimed competency">
        <div className="text-[13px] font-bold text-[#17151B]">{d.claim.skillName || d.claim.title}</div>
        {d.claim.description ? (
          <div className="whitespace-pre-wrap p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">{d.claim.description}</div>
        ) : (
          <Muted>The student did not describe the claim (older request).</Muted>
        )}
        {d.claim.projectUrl && (
          <a href={d.claim.projectUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-brand-ink font-semibold break-all">
            <ExternalLink className="w-3 h-3" /> {d.claim.projectUrl}
          </a>
        )}
      </Block>

      <Block icon={FileText} title={`Submitted evidence (${d.evidence.length})`}>
        {d.evidence.length === 0 ? (
          <div className="flex items-center gap-1.5 text-rose-700">
            <AlertTriangle className="w-3.5 h-3.5" /> No evidence attached to this claim. Consider requesting a resubmission or a practical assessment.
          </div>
        ) : (
          d.evidence.map((e: any) => (
            <div key={e.id} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-1">
              <div className="flex flex-wrap justify-between gap-2">
                <span>
                  <b>{e.title}</b> <span className="text-[#7E746A]">• {e.type} • {fmtDate(e.created_at, false)}</span>
                </span>
                <StatusPill status={e.status} />
              </div>
              <EvidenceLink e={e} />
              {e.linkedSkills?.length > 0 && <Muted>Linked skills: {e.linkedSkills.join(', ')}</Muted>}
              {e.verifier_note && (
                <Muted>
                  {e.verified_by || 'Reviewer'}: {e.verifier_note}
                </Muted>
              )}
            </div>
          ))
        )}
        {d.otherEvidence.length > 0 && (
          <details>
            <summary className="text-[11px] text-brand-ink font-semibold cursor-pointer">Other evidence from this student ({d.otherEvidence.length})</summary>
            <ul className="mt-1.5 space-y-1">
              {d.otherEvidence.map((e: any) => (
                <li key={e.id} className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {e.title} <span className="text-[#7E746A]">({e.type})</span> <StatusPill status={e.status} /> <EvidenceLink e={e} compact />
                </li>
              ))}
            </ul>
          </details>
        )}
      </Block>

      <Block icon={GitBranch} title="Related projects & practical work">
        {d.projects.githubProjectUrl ? (
          <div>
            Profile project:{' '}
            <a href={d.projects.githubProjectUrl} target="_blank" rel="noreferrer noopener" className="text-brand-ink font-semibold break-all">
              {d.projects.githubProjectUrl}
            </a>
            {d.projects.githubUsername && <span className="text-[#7E746A]"> (@{d.projects.githubUsername})</span>}
          </div>
        ) : (
          <Muted>No GitHub project on the profile.</Muted>
        )}
        {d.projects.githubVerifications.length > 0 && (
          <div>
            <div className="font-semibold">Project verifications</div>
            {d.projects.githubVerifications.map((c: any) => (
              <Muted key={c.id}>
                {c.decision} by {c.verifier_name}, {fmtDate(c.created_at, false)} • {c.ownership || 'ownership not recorded'}
                {c.quality_rating ? ` • quality ${c.quality_rating}/5` : ''}
              </Muted>
            ))}
          </div>
        )}
        {d.projects.githubEvidence.length > 0 && (
          <div>
            <div className="font-semibold">GitHub evidence</div>
            {d.projects.githubEvidence.map((e: any) => (
              <div key={e.id} className="flex flex-wrap items-center gap-1.5">
                {e.title} <StatusPill status={e.status} /> <EvidenceLink e={e} compact />
              </div>
            ))}
          </div>
        )}
        <div>
          <div className="font-semibold">Learning tasks on this skill</div>
          {d.projects.tasks.length === 0 ? (
            <Muted>No mentorship or learning-path tasks on this skill.</Muted>
          ) : (
            d.projects.tasks.map((t: any) => (
              <div key={t.id} className="flex flex-wrap items-center gap-1.5">
                {t.title} <StatusPill status={t.status} />
                {t.score != null && <span className="text-[#7E746A]">{t.score}/100</span>}
                {t.submission_url && (
                  <a href={t.submission_url} target="_blank" rel="noreferrer noopener" className="text-brand-ink font-semibold">
                    work
                  </a>
                )}
              </div>
            ))
          )}
        </div>
      </Block>

      <Block icon={Bot} title="AI-generated assessment">
        {d.aiAssessment.length === 0 ? (
          <Muted>No automated assessment is available for this claim. Base the decision on the evidence and, if needed, a practical assessment.</Muted>
        ) : (
          d.aiAssessment.map((a: any, i: number) => (
            <div key={i} className="p-3 rounded-xl bg-brand/8 border border-brand/25 space-y-1">
              <div className="font-semibold">{a.source}</div>
              {a.summary && <div className="whitespace-pre-wrap">{a.summary}</div>}
              {a.facts && (
                <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-[11px]">
                  {Object.entries(a.facts).map(([k, val]) => (
                    <div key={k} className="flex justify-between gap-2">
                      <span className="text-[#6A6158]">{k}</span>
                      <span className="font-semibold text-right">{String(val ?? '—')}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
        <Muted>AI output is advisory. The decision and its record are yours.</Muted>
      </Block>

      <Block icon={ShieldCheck} title="Existing verification status">
        {v ? (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-1">
            <div>
              State: <StatusPill status={v.state} />
            </div>
            <div>Source: {v.source || '—'}</div>
            <div>Confidence: {v.confidence ?? '—'}%</div>
            <div>Proficiency: {v.proficiency_level || '—'}</div>
            <div>Verified by: {v.verified_by || '—'}</div>
            <div>Verified on: {fmtDate(v.verified_at, false)}</div>
            <div>Expires: {fmtDate(v.expires_at, false)}</div>
            {v.explanation && <div className="col-span-full text-[#6A6158]">{v.explanation}</div>}
          </div>
        ) : (
          <Muted>The student has no skill record for this competency yet. Approving creates it as Verified.</Muted>
        )}
      </Block>
    </>
  );
};

const LEVEL_HELP: Record<string, string> = {
  Beginner: 'Can apply it with guidance on simple tasks.',
  Intermediate: 'Applies it independently on typical tasks.',
  Advanced: 'Handles complex problems and explains trade-offs.',
  Expert: 'Can design solutions and guide others.',
};

const DecisionPanel: React.FC<{ d: any; onDone: () => void }> = ({ d, onDone }) => {
  const r = d.request;
  const [mode, setMode] = useState<'approve' | 'resubmit' | 'reject'>('approve');
  const [level, setLevel] = useState<string>('');
  const [confidence, setConfidence] = useState<string>('');
  const [months, setMonths] = useState('');
  const [comments, setComments] = useState('');
  const [basis, setBasis] = useState('');
  const [observations, setObservations] = useState(r.observations || '');
  const [corrections, setCorrections] = useState('');
  const [due, setDue] = useState('');
  const [skillName, setSkillName] = useState(d.claim.skillName || '');
  const { busy, error, setError, run } = useSubmit();
  const { confirm, dialog } = useConfirm();

  if (!r.canDecide) {
    return (
      <Block icon={ClipboardCheck} title="Decision">
        {['completed', 'rejected', 'resubmission_requested'].includes(r.status) ? (
          <>
            <div className="flex items-center gap-2">
              <AttStatus status={r.status} label={r.statusLabel} />
              {r.proficiency_level && <Pill tone="good">{r.proficiency_level}</Pill>}
            </div>
            <div>
              {r.decidedByName || 'Mentor'} • {fmtDate(r.decided_at)}
            </div>
            {r.outcome_notes && <div className="whitespace-pre-wrap">Comments: {r.outcome_notes}</div>}
            {r.corrections && <div className="whitespace-pre-wrap text-amber-800">Corrections: {r.corrections}</div>}
            {r.observations && <div className="whitespace-pre-wrap text-[#6A6158]">Observations: {r.observations}</div>}
            {r.status === 'resubmission_requested' && <Muted>Waiting for the student to resubmit{r.resubmission_due ? ` by ${fmtDate(r.resubmission_due, false)}` : ''}.</Muted>}
          </>
        ) : (
          <Muted>This student is no longer actively allocated to you: read-only.</Muted>
        )}
      </Block>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'approve' && !level) return setError('Choose the proficiency level the student demonstrated.');
    if (mode === 'reject' && !comments.trim()) return setError('Explain why the evidence is insufficient.');
    if (mode === 'reject' && !basis) return setError('Say what the rejection rests on. It cannot rest on an AI or automated signal alone.');
    if (mode === 'resubmit' && !corrections.trim()) return setError('List the corrections or additional evidence required.');
    const body: any = { decision: mode, comments, observations };
    if (mode === 'reject') body.basis = basis;
    if (mode === 'approve') Object.assign(body, { proficiencyLevel: level, confidence: confidence ? Number(confidence) : null, validityMonths: months ? Number(months) : undefined, skillName });
    if (mode === 'resubmit') Object.assign(body, { corrections, resubmissionDue: due || null });
    if (mode !== 'resubmit') {
      const sure = await confirm(
        mode === 'approve'
          ? {
              title: 'Approve attestation',
              message: `Attest ${d.student?.name || 'the student'}'s ${skillName || 'skill'} at ${level} level? The skill becomes Verified on their profile and is visible to recruiters. The decision is final and recorded under your name.`,
              confirmLabel: 'Approve and verify',
            }
          : {
              title: 'Reject attestation',
              message: 'Reject this attestation request? The student sees your reason. The decision is final; they would need to raise a new request.',
              confirmLabel: 'Reject request',
              danger: true,
            },
      );
      if (sure === null) return;
    }
    if (await run(() => post(`/api/mentor/attestations/${r.id}/decision`, body))) onDone();
  };

  return (
    <Block icon={ClipboardCheck} title="Your decision">
      {dialog}
      <form onSubmit={submit} className="space-y-3">
        <Segmented
          value={mode}
          onChange={(v) => {
            setMode(v as any);
            setError('');
          }}
          options={[
            { id: 'approve', label: 'Approve' },
            { id: 'resubmit', label: 'Request resubmission' },
            { id: 'reject', label: 'Reject' },
          ]}
        />
        {mode === 'approve' && (
          <>
            {!d.verification && (
              <Field label="Competency to confirm">
                <input required value={skillName} onChange={(e) => setSkillName(e.target.value)} className={inputClass} />
              </Field>
            )}
            <Field label="Proficiency demonstrated">
              <div className="grid grid-cols-2 gap-1.5">
                {d.proficiencyLevels.map((l: string) => (
                  <button
                    type="button"
                    key={l}
                    onClick={() => setLevel(l)}
                    className={`text-left p-2 rounded-lg border cursor-pointer ${level === l ? 'bg-brand-accent/12 border-brand-accent' : 'bg-[#F3EFE7] border-[#CFC4B2] hover:border-brand'}`}
                  >
                    <div className="text-[11.5px] font-bold text-[#17151B]">{l}</div>
                    <div className="text-[10px] font-normal text-[#6A6158]">{LEVEL_HELP[l]}</div>
                  </button>
                ))}
              </div>
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Confidence % (optional)" hint="Defaults from the level.">
                <input type="number" min={50} max={100} value={confidence} onChange={(e) => setConfidence(e.target.value)} className={inputClass} />
              </Field>
              <Field label="Valid for (months)">
                <input type="number" min={1} max={36} placeholder="University default" value={months} onChange={(e) => setMonths(e.target.value)} className={inputClass} />
              </Field>
            </div>
          </>
        )}
        {mode === 'resubmit' && (
          <>
            <Field label="Corrections / additional evidence required" hint="Shown to the student as a checklist.">
              <textarea rows={4} value={corrections} onChange={(e) => setCorrections(e.target.value)} className={inputClass} placeholder={'Link your own repository\nAdd a test report for the API'} />
            </Field>
            <Field label="Resubmit by (optional)">
              <input type="date" min={todayIso()} value={due} onChange={(e) => setDue(e.target.value)} className={inputClass} />
            </Field>
          </>
        )}
        {mode === 'reject' && (
          <Field label="What is this rejection based on?" hint="Never an AI or automated detection alone.">
            <select required value={basis} onChange={(e) => setBasis(e.target.value)} className={inputClass}>
              <option value="">Choose…</option>
              <option value="mentor_review">I reviewed the evidence and the work myself</option>
              <option value="practical_or_walkthrough">A practical assessment or walkthrough showed it</option>
              <option value="student_could_not_explain">The student could not explain or modify their own submission</option>
              <option value="evidence_missing">The evidence does not support the claim</option>
            </select>
          </Field>
        )}
        <Field label={mode === 'reject' ? 'Reason the evidence is insufficient (shared with the student)' : 'Comments to the student'}>
          <textarea rows={3} value={comments} onChange={(e) => setComments(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Observations (mentor record, not shown to the student)">
          <textarea rows={3} value={observations} onChange={(e) => setObservations(e.target.value)} className={inputClass} />
        </Field>
        <FormError error={error} />
        <div className="flex justify-end">
          <Button type="submit" variant="primary" busy={busy}>
            {mode === 'approve' ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" /> Confirm attestation
              </>
            ) : mode === 'resubmit' ? (
              <>
                <RotateCcw className="w-3.5 h-3.5" /> Send back for resubmission
              </>
            ) : (
              <>
                <XCircle className="w-3.5 h-3.5" /> Reject claim
              </>
            )}
          </Button>
        </div>
        <Muted>
          {mode === 'approve'
            ? 'Saves your decision, marks the skill Verified (Mentor Attestation) with this proficiency on the student profile, and notifies the student.'
            : mode === 'resubmit'
            ? 'The request goes back to the student with your corrections; their next submission returns here as a new attempt.'
            : 'The claim is closed as rejected with your reason. The student can raise a new request later with better evidence.'}
        </Muted>
      </form>
    </Block>
  );
};

const PracticalPanel: React.FC<{ d: any; onDone: () => void }> = ({ d, onDone }) => {
  const r = d.request;
  const p = d.practical;
  const [mode, setMode] = useState<'schedule' | 'record' | null>(null);
  const [when, setWhen] = useState(p.scheduledAt && /T/.test(p.scheduledAt) ? p.scheduledAt.slice(0, 16) : `${todayIso(2)}T15:00`);
  const [sessionMode, setSessionMode] = useState(p.mode || 'Online');
  const [location, setLocation] = useState(p.location || '');
  const [instructions, setInstructions] = useState(p.instructions || '');
  const [scores, setScores] = useState<Record<string, number>>({});
  const [verdict, setVerdict] = useState('Meets expectations');
  const [observations, setObservations] = useState('');
  const { busy, error, run } = useSubmit();
  const { notify } = useMentor();

  const send = async (body: any) => {
    if (await run(() => post(`/api/mentor/attestations/${r.id}/practical`, body))) {
      setMode(null);
      onDone();
    }
  };

  return (
    <Block
      icon={FlaskConical}
      title="Practical assessment"
      right={p.status !== 'none' && <StatusPill status={p.status === 'completed' ? 'completed' : 'scheduled'} />}
    >
      {p.status === 'none' && <Muted>Optional. Use it when the evidence alone does not show the competency.</Muted>}
      {p.status === 'scheduled' && (
        <div>
          Scheduled {fmtDate(p.scheduledAt)} • {p.mode} {p.location ? `• ${p.location}` : ''}
          {p.instructions && <div className="text-[#6A6158] whitespace-pre-wrap">{p.instructions}</div>}
        </div>
      )}
      {p.evaluation && (
        <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-1.5">
          <div className="font-semibold">
            Result {p.evaluation.total_score}/{p.evaluation.max_score} — {p.evaluation.verdict}
          </div>
          <RubricView rubric={d.rubric} scores={p.evaluation.rubric} scale={d.scale} />
          {p.evaluation.comments && <Muted>{p.evaluation.comments}</Muted>}
        </div>
      )}
      {r.canDecide && !mode && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setMode('schedule')}>
            <CalendarPlus className="w-3.5 h-3.5" /> {p.status === 'scheduled' ? 'Reschedule' : 'Schedule practical'}
          </Button>
          <Button onClick={() => setMode('record')}>
            <FlaskConical className="w-3.5 h-3.5" /> {p.evaluation ? 'Re-record result' : 'Record result'}
          </Button>
        </div>
      )}
      {mode === 'schedule' && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            send({ action: 'schedule', scheduledAt: when, mode: sessionMode, location, instructions });
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            <Field label="Date & time">
              <input required type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className={inputClass} />
            </Field>
            <Field label="Mode">
              <select value={sessionMode} onChange={(e) => setSessionMode(e.target.value)} className={inputClass}>
                {['Online', 'Offline'].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Location / meeting link">
            <input value={location} onChange={(e) => setLocation(e.target.value)} className={inputClass} />
          </Field>
          <Field label="What the student will be asked to do">
            <textarea rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} className={inputClass} />
          </Field>
          <FormError error={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={() => setMode(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" busy={busy}>
              Schedule & notify student
            </Button>
          </div>
        </form>
      )}
      {mode === 'record' && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (Object.keys(scores).length < d.rubric.length) {
              notify('Score every rubric criterion.', 'error');
              return;
            }
            send({ action: 'record', rubric: scores, verdict, observations });
          }}
        >
          <RubricInput rubric={d.rubric} scale={d.scale} value={scores} onChange={setScores} />
          <Field label="Overall verdict">
            <select value={verdict} onChange={(e) => setVerdict(e.target.value)} className={inputClass}>
              {d.verdicts.map((v: string) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </Field>
          <Field label="Observations during the practical">
            <textarea required rows={3} value={observations} onChange={(e) => setObservations(e.target.value)} className={inputClass} />
          </Field>
          <FormError error={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={() => setMode(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" busy={busy}>
              Save result
            </Button>
          </div>
        </form>
      )}
    </Block>
  );
};

const HistoryPanel: React.FC<{ d: any }> = ({ d }) => (
  <Block icon={History} title="Verification history">
    {d.history.length === 0 ? (
      <Muted>No recorded steps yet.</Muted>
    ) : (
      <ol className="relative border-l border-[#DFD7C8] ml-1.5 space-y-2.5">
        {d.history.map((e: any) => (
          <li key={e.id} className="ml-3.5">
            <span className="absolute -left-[5px] mt-1 w-2.5 h-2.5 rounded-full bg-[#FFFAF4] border border-[#CFC4B2]" />
            <div className="font-semibold text-[#17151B]">
              {e.label}
              {e.proficiency_level && <span className="font-normal text-[#6A6158]"> • {e.proficiency_level}</span>}
              {e.score != null && <span className="font-normal text-[#6A6158]"> • {e.score}%</span>}
            </div>
            <Muted>
              {e.actor_name || 'System'} ({String(e.actor_role || '').replace('_', ' ')}) • {fmtDate(e.created_at)}
            </Muted>
            {e.comments && <div className="whitespace-pre-wrap">{e.comments}</div>}
            {e.corrections && <div className="whitespace-pre-wrap text-amber-800">Corrections: {e.corrections}</div>}
            {e.observations && <div className="whitespace-pre-wrap text-[#6A6158]">Observations: {e.observations}</div>}
            {e.snapshot?.attempt > 1 && e.event === 'resubmitted' && <Muted>Attempt {e.snapshot.attempt}</Muted>}
          </li>
        ))}
      </ol>
    )}
    {d.previousRequests.length > 0 && (
      <div className="pt-2 border-t border-[#DFD7C8] space-y-1.5">
        <div className="font-semibold">Earlier requests for this competency</div>
        {d.previousRequests.map((p: any) => (
          <details key={p.id}>
            <summary className="cursor-pointer">
              {p.title} — <AttStatus status={p.status} label={p.statusLabel} /> <span className="text-[#7E746A]">{fmtDate(p.created_at, false)}</span>
            </summary>
            <ul className="mt-1 ml-3 space-y-1">
              {p.events.map((e: any) => (
                <li key={e.id} className="text-[11px]">
                  <b>{e.label}</b> — {e.actor_name}, {fmtDate(e.created_at, false)} {e.comments && `: ${e.comments}`}
                </li>
              ))}
              {p.events.length === 0 && p.outcome_notes && <li className="text-[11px]">{p.outcome_notes}</li>}
            </ul>
          </details>
        ))}
      </div>
    )}
  </Block>
);
