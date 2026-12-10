import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, Eye, ExternalLink, FileClock, History, Lock, ShieldCheck, X } from 'lucide-react';
import { FileUnavailableError, ProtectedFile, apiRequest, fetchProtectedFile, saveProtectedFile } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import {
  Field,
  Filter,
  FormActions,
  FormError,
  ListView,
  Modal,
  Pill,
  SearchInput,
  Segmented,
  StatusPill,
  StudentLink,
  Tone,
  downloadCsv,
  fmtDate,
  parseDate,
  relative,
  useMentor,
  usePaged,
  useSubmit,
} from '../ui';

const STATE_TONE: Record<string, Tone> = { Verified: 'good', Claimed: 'neutral', Rejected: 'bad', Expired: 'warn', Pending: 'info' };

// ================================================================================================================
// Evidence Review: every evidence item of the mentor's students, with its file, competencies and decision history
// ================================================================================================================
export const EvidencePage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/evidence'), []);
  const [view, setView] = useState<string>(filter.status || 'Pending');
  const [q, setQ] = useState('');
  const [student, setStudent] = useState<string>(filter.studentId ? String(filter.studentId) : '');
  const [openId, setOpenId] = useState<number | null>(filter.evidenceId ? Number(filter.evidenceId) : null);

  useEffect(() => {
    if (filter.evidenceId) setView('all');
  }, [filter.evidenceId]);

  if (loading && !data) return <Loading label="Loading evidence…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const items: any[] = data.evidence;
  const students = Array.from(new Map(items.map((e) => [e.studentId, e.studentName])).entries()).sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  const base = items.filter(
    (e) =>
      (!student || String(e.studentId) === student) &&
      (!q || `${e.title} ${e.studentName} ${e.type} ${e.competencies.map((c: any) => c.name).join(' ')}`.toLowerCase().includes(q.toLowerCase())),
  );
  const inView = (e: any, v: string) =>
    v === 'all' ? true : v === 'missing' ? e.hasFile && !e.fileAvailable : v === 'Pending' ? e.status === 'Pending' || e.status === 'Needs Info' : e.status === v;
  const views = [
    { id: 'Pending', label: 'Awaiting decision' },
    { id: 'Verified', label: 'Verified' },
    { id: 'Rejected', label: 'Rejected' },
    { id: 'missing', label: 'File missing' },
    { id: 'all', label: 'All evidence' },
  ];
  const shown = base.filter((e) => inView(e, view));
  const open = openId != null ? items.find((e) => e.id === openId) : null;

  return (
    <div className="space-y-6">
      <Panel
        title={`Evidence review (${items.length})`}
        actions={
          <>
            <select value={student} onChange={(e) => setStudent(e.target.value)} className={inputClass} aria-label="Student">
              <option value="">All my students</option>
              {students.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <SearchInput value={q} onChange={setQ} placeholder="Title, skill, student…" />
            <Button
              disabled={!shown.length}
              onClick={() =>
                downloadCsv(
                  `evidence-${new Date().toISOString().slice(0, 10)}.csv`,
                  shown.map((e) => ({
                    Student: e.studentName,
                    'Roll No': e.rollNo || '',
                    Evidence: e.title,
                    Type: e.type,
                    Submitted: e.submittedAt,
                    Status: e.status,
                    Competencies: e.competencies.map((c: any) => c.name).join('; '),
                    'Decided by': e.verifiedBy || '',
                    'Decided at': e.decidedAt || '',
                    File: !e.hasFile ? 'none' : e.fileAvailable ? 'stored' : 'missing',
                  })),
                )
              }
            >
              <Download className="w-3.5 h-3.5" /> CSV
            </Button>
          </>
        }
      >
        <Segmented value={view} onChange={setView} options={views.map((v) => ({ ...v, count: base.filter((e) => inView(e, v.id)).length }))} />
        <div className="text-[11px] text-[#6A6158]">
          Evidence your allocated students submitted, with the competencies it supports. Files open through an access-checked link: only mentors allocated to
          the student, and the student's T&amp;P officers, can open them.
          {!data.canVerify && ' Your mentor category reviews evidence read-only.'}
        </div>
        {data.counts.missingFiles > 0 && view !== 'missing' && (
          <div className="flex items-center gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-600/30 text-[11.5px] text-amber-800">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            {data.counts.missingFiles} evidence item(s) point to a file that is no longer stored. They cannot be verified until the student re-uploads.
            <button className="font-semibold underline cursor-pointer" onClick={() => setView('missing')}>
              Show them
            </button>
          </div>
        )}
        {shown.length === 0 ? (
          <Empty>{items.length ? 'No evidence in this view.' : 'Your students have not submitted any evidence yet.'}</Empty>
        ) : (
          <ListView items={shown}>
            {(lv) => (
              <>
          <div className="space-y-2">
            {lv.items.map((e) => (
              <EvidenceRow key={e.id} e={e} onOpen={() => setOpenId(e.id)} />
            ))}
          </div>
              {lv.pager}
            </>
          )}
          </ListView>
        )}
      </Panel>
      {open && <EvidenceDetail evidence={open} decisions={data.decisions} onClose={() => setOpenId(null)} onSaved={reload} />}
    </div>
  );
};

const FileState: React.FC<{ e: any }> = ({ e }) => {
  if (!e.hasFile) return e.sourceUrl ? <Pill tone="neutral">link only</Pill> : <Pill tone="neutral">no file</Pill>;
  if (!e.fileAvailable)
    return (
      <Pill tone="bad" title={e.fileProblem || undefined}>
        file missing
      </Pill>
    );
  return <Pill tone="info">{e.fileKind === 'other' ? 'file' : e.fileKind}</Pill>;
};

const EvidenceRow: React.FC<{ e: any; onOpen: () => void }> = ({ e, onOpen }) => (
  <div className="p-3 rounded-xl border bg-[#F3EFE7] border-[#DFD7C8] text-[11.5px] flex flex-wrap justify-between gap-3 items-start">
    <div className="space-y-1 min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={onOpen} className="font-bold text-[#17151B] hover:underline cursor-pointer text-left">
          {e.title}
        </button>
        <span className="text-[#7E746A]">({e.type.replace(/_/g, ' ')})</span>
        <FileState e={e} />
        {e.nda && (
          <Pill tone="warn" title="The student declared this work is under NDA: do not share it outside the review.">
            <Lock className="w-3 h-3 inline" /> NDA
          </Pill>
        )}
      </div>
      <div className="text-[#4A433C]">
        <StudentLink id={e.studentId} name={e.studentName} /> {e.rollNo && <span className="text-[#7E746A]">• {e.rollNo}</span>} • submitted{' '}
        {fmtDate(e.submittedAt)} <span className="text-[#7E746A]">({relative(e.submittedAt)})</span>
      </div>
      <div className="flex flex-wrap gap-1">
        {e.competencies.length ? (
          e.competencies.map((c: any) => (
            <Pill key={c.name} tone={STATE_TONE[c.state] || 'neutral'} title={c.state ? `Skill state: ${c.state}` : 'Not on the student skill list'}>
              {c.name}
              {c.proficiency ? ` • ${c.proficiency}` : ''}
            </Pill>
          ))
        ) : (
          <span className="text-[#7E746A]">No linked competency</span>
        )}
      </div>
    </div>
    <div className="text-right space-y-1">
      <StatusPill status={e.status} />
      {e.verifiedBy && (
        <div className="text-[10.5px] text-[#7E746A]">
          {e.verifiedBy}
          {e.decidedAt ? `, ${fmtDate(e.decidedAt, false)}` : ''}
        </div>
      )}
      <div className="flex gap-1.5 justify-end">
        <Button onClick={onOpen}>
          <Eye className="w-3.5 h-3.5" /> {e.canDecide && e.status !== 'Verified' ? 'Review' : 'Open'}
        </Button>
      </div>
    </div>
  </div>
);

// ----------------------------------------------------------------------------------------------------------------
// detail: preview, download, decide, decision history and audit trail
// ----------------------------------------------------------------------------------------------------------------
const EvidenceDetail: React.FC<{ evidence: any; decisions: string[]; onClose: () => void; onSaved: () => void }> = ({ evidence: e, decisions, onClose, onSaved }) => {
  const { navigate } = useMentor();
  const [tab, setTab] = useState<'evidence' | 'history' | 'audit'>('evidence');
  const [deciding, setDeciding] = useState(false);
  return (
    <Modal title={`${e.title} • ${e.studentName}`} onClose={onClose} wide>
      <div className="space-y-4 text-[11.5px]">
        <Segmented
          value={tab}
          onChange={(v) => setTab(v as any)}
          options={[
            { id: 'evidence', label: 'Evidence' },
            { id: 'history', label: 'Decisions', count: e.history.length },
            { id: 'audit', label: 'Audit trail' },
          ]}
        />
        {tab === 'evidence' && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Info label="Student">
                <StudentLink id={e.studentId} name={e.studentName} />
              </Info>
              <Info label="Submitted">{fmtDate(e.submittedAt)}</Info>
              <Info label="Status">
                <StatusPill status={e.status} />
              </Info>
              <Info label="Decided by">{e.verifiedBy ? `${e.verifiedBy}${e.decidedAt ? `, ${fmtDate(e.decidedAt)}` : ''}` : '—'}</Info>
            </div>
            <div>
              <div className="font-semibold text-[#2D2824] mb-1">Competencies this evidence supports</div>
              {e.competencies.length ? (
                <ul className="space-y-1">
                  {e.competencies.map((c: any) => (
                    <li key={c.name} className="flex flex-wrap items-center gap-2">
                      <b>{c.name}</b>
                      <Pill tone={STATE_TONE[c.state] || 'neutral'}>{c.state || 'not on skill list'}</Pill>
                      {c.proficiency && <span className="text-[#7E746A]">{c.proficiency}</span>}
                      {c.skillId && e.studentActive && (
                        <button className="text-brand-ink font-semibold cursor-pointer" onClick={() => navigate('skills', { studentId: e.studentId })}>
                          assess skill
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="text-[#7E746A]">The student did not link a competency to this evidence.</div>
              )}
            </div>
            {e.verifierNote && (
              <div className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8]">
                <b>Reviewer note:</b> {e.verifierNote}
              </div>
            )}
            {e.aiSuggestion && <div className="text-[#6A6158]">Automated pre-check: {e.aiSuggestion} (advisory only)</div>}
            {e.securityScan && e.securityScan !== 'clean' && <div className="text-amber-800">Security scan: {e.securityScan}</div>}
            {e.nda && <div className="text-amber-800">Declared under NDA: review only, do not share outside the platform.</div>}
            {e.sourceUrl && (
              <a href={e.sourceUrl} target="_blank" rel="noreferrer noopener" className="text-brand-ink font-semibold inline-flex items-center gap-1 break-all">
                <ExternalLink className="w-3 h-3" /> {e.sourceUrl}
              </a>
            )}
            <FilePreview e={e} />
            {e.isGithub && (
              <div className="text-[#6A6158]">
                Repository evidence: inspect commit ownership on{' '}
                <button className="text-brand-ink font-semibold cursor-pointer" onClick={() => navigate('github', {})}>
                  GitHub Project Verification
                </button>
                .
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              {e.canDecide ? (
                <Button variant="primary" onClick={() => setDeciding(true)}>
                  <ShieldCheck className="w-3.5 h-3.5" /> Record decision
                </Button>
              ) : (
                <span className="text-[#7E746A] self-center">
                  {!e.studentActive ? 'Not actively allocated to you: read-only.' : 'Your mentor category cannot verify evidence.'}
                </span>
              )}
            </div>
          </>
        )}
        {tab === 'history' && <DecisionHistory history={e.history} />}
        {tab === 'audit' && <AuditTrail targetType="evidence" targetId={String(e.id)} compact />}
      </div>
      {deciding && (
        <DecideModal
          e={e}
          decisions={decisions}
          onClose={() => setDeciding(false)}
          onSaved={() => {
            setDeciding(false);
            onSaved();
          }}
        />
      )}
    </Modal>
  );
};

const Info: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <div className="text-[10px] uppercase tracking-wide font-bold text-[#7E746A]">{label}</div>
    <div className="text-[#17151B]">{children}</div>
  </div>
);

/** Loads the file through the access-checked signed link and shows PDFs, images and text inline. */
const FilePreview: React.FC<{ e: any }> = ({ e }) => {
  const [file, setFile] = useState<ProtectedFile | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [message, setMessage] = useState('');

  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  if (!e.hasFile) return null;
  if (!e.fileAvailable)
    return (
      <div role="alert" className="flex items-start gap-2 p-3 rounded-lg bg-rose-600/10 border border-rose-600/30 text-rose-700">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <div>
          <b>The uploaded file cannot be opened.</b> {e.fileProblem || 'It is not stored on the server.'} The evidence record and its history are kept; it
          cannot be verified until a file is available again.
        </div>
      </div>
    );

  const load = async (): Promise<ProtectedFile | null> => {
    if (file) return file;
    setState('loading');
    setMessage('');
    try {
      const f = await fetchProtectedFile(e.fileUrl);
      setFile(f);
      if (f.type.startsWith('text/')) setText((await f.blob.text()).slice(0, 200_000));
      else setUrl(URL.createObjectURL(f.blob));
      setState('idle');
      return f;
    } catch (err: any) {
      setState('error');
      setMessage(err instanceof FileUnavailableError ? err.message : err?.message || 'The file could not be loaded.');
      return null;
    }
  };
  const download = async () => {
    const f = await load();
    if (f) saveProtectedFile(f, e.fileName || 'evidence');
  };
  const shown = !!(url || text !== null);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-[#2D2824]">Uploaded file</span>
        <span className="text-[#7E746A] break-all">{e.fileName}</span>
        {e.previewable && !shown && (
          <Button onClick={load} busy={state === 'loading'}>
            <Eye className="w-3.5 h-3.5" /> Preview
          </Button>
        )}
        {shown && (
          <Button
            onClick={() => {
              if (url) URL.revokeObjectURL(url);
              setUrl(null);
              setText(null);
              setFile(null);
            }}
          >
            <X className="w-3.5 h-3.5" /> Hide preview
          </Button>
        )}
        <Button onClick={download} busy={state === 'loading' && !e.previewable}>
          <Download className="w-3.5 h-3.5" /> Download
        </Button>
        {!e.previewable && <span className="text-[#7E746A]">No in-browser preview for this file type.</span>}
      </div>
      {state === 'error' && (
        <div role="alert" className="p-2.5 rounded-lg bg-rose-600/10 border border-rose-600/30 text-rose-700">
          {message}
        </div>
      )}
      {url && file?.type.startsWith('image/') && <img src={url} alt={e.title} className="max-h-[60vh] rounded-lg border border-[#DFD7C8] mx-auto" />}
      {url && file?.type === 'application/pdf' && (
        <iframe src={url} title={e.title} className="w-full h-[60vh] rounded-lg border border-[#DFD7C8] bg-white" />
      )}
      {url && file && !file.type.startsWith('image/') && file.type !== 'application/pdf' && (
        <div className="text-[#7E746A]">This file type cannot be shown here; use Download.</div>
      )}
      {text !== null && <pre className="max-h-[50vh] overflow-auto p-3 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] text-[11px] whitespace-pre-wrap">{text}</pre>}
    </div>
  );
};

const DecisionHistory: React.FC<{ history: any[] }> = ({ history }) =>
  history.length ? (
    <ol className="space-y-2">
      {[...history].reverse().map((h, i) => (
        <li key={i} className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8]">
          <div className="flex flex-wrap justify-between gap-2">
            <span>
              <b>{h.decision}</b>
              {h.from && h.to && (
                <span className="text-[#6A6158]">
                  {' '}
                  ({h.from} → {h.to})
                </span>
              )}
            </span>
            <span className="text-[#7E746A]">
              {h.by || 'Unknown'} • {fmtDate(h.at)}
            </span>
          </div>
          {h.note && <div className="text-[#4A433C] mt-0.5">{h.note}</div>}
        </li>
      ))}
    </ol>
  ) : (
    <Empty>No decision recorded on this evidence yet.</Empty>
  );

const DecideModal: React.FC<{ e: any; decisions: string[]; onClose: () => void; onSaved: () => void }> = ({ e, decisions, onClose, onSaved }) => {
  const { busy, error, setError, run } = useSubmit();
  const [decision, setDecision] = useState(decisions[0]);
  const [note, setNote] = useState('');
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (decision !== 'Verified' && !note.trim()) return setError('Explain the decision so the student knows what to change.');
    const done = await run(
      () => apiRequest(`/api/mentor/evidence/${e.id}/decide`, { method: 'POST', body: JSON.stringify({ decision, note: note.trim() || undefined }) }),
      `Evidence marked ${decision}.`,
    );
    if (done) onSaved();
  };
  return (
    <Modal title={`Decision: ${e.title}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Decision">
          <select value={decision} onChange={(x) => setDecision(x.target.value)} className={inputClass}>
            {decisions.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </Field>
        <Field label={decision === 'Verified' ? 'Note (optional)' : 'Reason (required)'} hint="Shown to the student with the decision and kept in the audit trail.">
          <textarea value={note} onChange={(x) => setNote(x.target.value)} rows={3} className={`${inputClass} w-full`} />
        </Field>
        {decision === 'Verified' && e.competencies.length > 0 && (
          <div className="text-[11px] text-[#6A6158]">Verifying also marks the linked skills ({e.competencies.map((c: any) => c.name).join(', ')}) as evidenced.</div>
        )}
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Save decision" danger={decision === 'Rejected'} />
      </form>
    </Modal>
  );
};

// ================================================================================================================
// Audit trail: who did what, when, with previous and updated values
// ================================================================================================================
const FIELD_LABELS: Record<string, string> = {
  status: 'Status',
  score: 'Score',
  state: 'Skill state',
  dueDate: 'Due date',
  due_date: 'Due date',
  readiness: 'Readiness',
  confidence: 'Confidence',
  priority: 'Priority',
  title: 'Title',
  description: 'Description',
  notes: 'Notes',
  scheduled_at: 'Scheduled for',
  follow_up_date: 'Follow-up date',
  final_result: 'Final result',
};

const show = (v: any) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export const ChangeList: React.FC<{ changes: Record<string, any> }> = ({ changes }) => {
  const keys = Object.keys(changes || {});
  if (!keys.length) return null;
  return (
    <ul className="mt-1 space-y-0.5">
      {keys.map((k) => {
        const c = changes[k] || {};
        const label = FIELD_LABELS[k] || k.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase());
        return (
          <li key={k} className="text-[11px] text-[#4A433C]">
            <span className="font-semibold">{label}:</span>{' '}
            {c.private ? (
              <span className="text-[#7E746A] italic">changed (private, content not logged)</span>
            ) : 'from' in c || 'to' in c ? (
              <>
                <span className="line-through text-[#7E746A]">{show(c.from)}</span> → <span>{show(c.to)}</span>
              </>
            ) : (
              show(c)
            )}
          </li>
        );
      })}
    </ul>
  );
};

/** Audit entries for one record (targetType + targetId), one student, or everything the mentor may see. */
export const AuditTrail: React.FC<{ targetType?: string; targetId?: string; studentId?: number | string; compact?: boolean }> = ({
  targetType,
  targetId,
  studentId,
  compact,
}) => {
  const qs = new URLSearchParams(
    Object.entries({ targetType, targetId, studentId: studentId ? String(studentId) : undefined }).filter(([, v]) => v) as [string, string][],
  ).toString();
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/mentor/audit-trail${qs ? `?${qs}` : ''}`), [qs]);
  if (loading && !data) return <Loading label="Loading audit trail…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  return <AuditList entries={data.entries} compact={compact} />;
};

const AuditList: React.FC<{ entries: any[]; compact?: boolean }> = ({ entries, compact }) =>
  entries.length ? (
    <ol className="space-y-1.5">
      {entries.map((a) => (
        <li key={a.id} className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] text-[11.5px]">
          <div className="flex flex-wrap justify-between gap-2">
            <span>
              <b>{a.label}</b>
              {!compact && (
                <span className="text-[#6A6158]">
                  {' '}
                  • {a.targetLabel} #{a.targetId}
                  {a.studentName ? ` • ${a.studentName}` : ''}
                </span>
              )}
            </span>
            <span className="text-[#7E746A]">
              {a.actor || 'System'}
              {a.actorRole ? ` (${a.actorRole.replace(/_/g, ' ')})` : ''}
              {a.mine ? ' • you' : ''} • {fmtDate(a.at)}
            </span>
          </div>
          <ChangeList changes={a.changes} />
          {a.summary && <div className="text-[11px] text-[#6A6158] mt-0.5">{a.summary}</div>}
        </li>
      ))}
    </ol>
  ) : (
    <Empty>No recorded actions yet.</Empty>
  );

const AUDIT_GROUPS: { id: string; label: string; types: string[] }[] = [
  { id: 'evidence', label: 'Evidence', types: ['evidence', 'github_verification'] },
  { id: 'attestation', label: 'Attestations & vivas', types: ['mentor_request', 'skill'] },
  { id: 'evaluation', label: 'Scores & evaluations', types: ['mock_attempt', 'interview_review', 'interview_submission'] },
  { id: 'task', label: 'Tasks', types: ['learning_task'] },
  { id: 'meeting', label: 'Meetings & follow-ups', types: ['mentor_meeting', 'student_intervention', 'mentor_feedback'] },
];

export const AuditTrailPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const [studentId, setStudentId] = useState<string>(filter.studentId ? String(filter.studentId) : '');
  const [group, setGroup] = useState<string>('all');
  const [who, setWho] = useState<string>('all');
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useApi<any>(
    () => apiRequest(`/api/mentor/audit-trail${studentId ? `?studentId=${studentId}` : ''}`),
    [studentId],
  );
  const entries: any[] = data?.entries || [];
  const students = useMemo(
    () => Array.from(new Map(entries.filter((e) => e.studentId).map((e) => [e.studentId, e.studentName])).entries()),
    [entries],
  );
  const shown = entries.filter(
    (e) =>
      (group === 'all' || AUDIT_GROUPS.find((g) => g.id === group)?.types.includes(e.targetType)) &&
      (who === 'all' || (who === 'mine' ? e.mine : !e.mine)) &&
      (!q || `${e.label} ${e.actor} ${e.studentName} ${e.summary} ${e.targetLabel}`.toLowerCase().includes(q.toLowerCase())),
  );
  const { items: pageEntries, pager } = usePaged(shown, 50);

  if (loading && !data) return <Loading label="Loading audit trail…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  return (
    <Panel
      title={`Audit trail (${shown.length})`}
      actions={
        <>
          <select value={studentId} onChange={(e) => setStudentId(e.target.value)} className={inputClass} aria-label="Student">
            <option value="">All my students</option>
            {students.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <SearchInput value={q} onChange={setQ} placeholder="Action, person, note…" />
          <Button
            disabled={!shown.length}
            onClick={() =>
              downloadCsv(
                `audit-trail-${new Date().toISOString().slice(0, 10)}.csv`,
                shown.map((e) => ({
                  When: e.at,
                  Action: e.label,
                  'Done by': e.actor || '',
                  Role: e.actorRole || '',
                  Record: `${e.targetLabel} #${e.targetId}`,
                  Student: e.studentName || '',
                  Changes: Object.entries(e.changes || {})
                    .map(([k, c]: [string, any]) => (c?.private ? `${k}: changed (private)` : `${k}: ${show(c?.from)} -> ${show(c?.to)}`))
                    .join('; '),
                  Details: e.summary || '',
                })),
              )
            }
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </Button>
        </>
      }
    >
      <div className="text-[11px] text-[#6A6158] flex items-start gap-1.5">
        <FileClock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        Every review, decision, score, task change, viva, interview evaluation, meeting and follow-up on your students, with who did it, when, and the previous
        and updated values. Entries are append-only and cannot be edited. Private notes are recorded as changed without their content; other mentors' meetings
        and feedback stay private to them.
      </div>
      <div className="flex flex-wrap gap-2">
        <Segmented
          value={group}
          onChange={setGroup}
          options={[{ id: 'all', label: 'All' }, ...AUDIT_GROUPS].map((g) => ({
            id: g.id,
            label: g.label,
            count: g.id === 'all' ? entries.length : entries.filter((e) => (g as any).types.includes(e.targetType)).length,
          }))}
        />
        <Segmented
          value={who}
          onChange={setWho}
          options={[
            { id: 'all', label: 'Everyone' },
            { id: 'mine', label: 'By me' },
            { id: 'others', label: 'By others' },
          ]}
        />
      </div>
      {shown.length === 0 ? (
        <Empty>{entries.length ? 'No entries match these filters.' : 'No recorded actions on your students yet.'}</Empty>
      ) : (
        <>
          <AuditByDay entries={pageEntries} />
          {pager}
        </>
      )}
    </Panel>
  );
};

const AuditByDay: React.FC<{ entries: any[] }> = ({ entries }) => {
  const days: [string, any[]][] = [];
  entries.forEach((a) => {
    const key = parseDate(a.at)?.toDateString() || 'Date not recorded';
    const last = days[days.length - 1];
    if (last && last[0] === key) last[1].push(a);
    else days.push([key, [a]]);
  });
  return (
    <div className="space-y-4">
      {days.map(([day, list]) => (
        <div key={day}>
          <div className="text-[11px] font-bold text-[#7E746A] uppercase tracking-wide mb-1.5 flex items-center gap-1">
            <History className="w-3 h-3" /> {day} <span className="font-semibold normal-case">({list.length})</span>
          </div>
          <AuditList entries={list} />
        </div>
      ))}
    </div>
  );
};

