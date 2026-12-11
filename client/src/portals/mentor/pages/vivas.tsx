import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CalendarPlus,
  CalendarX,
  ClipboardCheck,
  Code2,
  ExternalLink,
  FileText,
  FolderGit2,
  History,
  ListChecks,
  MessageSquareText,
  Plus,
  Repeat,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import { ProtectedFileLink } from '../../../components/ProtectedFileLink';
import {
  Field,
  Filter,
  FormActions,
  FormError,
  Kpi,
  Modal,
  Pill,
  RubricInput,
  RubricView,
  SearchInput,
  Segmented,
  StudentLink,
  StudentSelect,
  Table,
  Td,
  Th,
  Tone,
  fmtDate,
  parseDate,
  relative,
  todayIso,
  useSubmit,
  ListView,
  SortTh,
} from '../ui';
import { Block, CodeBlock, Fact, Muted, SidePanel, TrendPill, pctText } from './workspace';

const post = (path: string, body: any) => apiRequest(path, { method: 'POST', body: JSON.stringify(body) });

const STAGE_TONE: Record<string, Tone> = {
  scheduled: 'info',
  awaiting: 'warn',
  pending: 'warn',
  follow_up: 'warn',
  completed: 'good',
  rejected: 'bad',
  cancelled: 'neutral',
};
const OUTCOME_TONE: Record<string, Tone> = { passed: 'good', follow_up: 'warn', not_competent: 'bad' };
const OPEN = ['pending', 'scheduled'];

const VIEWS = [
  { id: 'upcoming', label: 'Upcoming', test: (s: any) => s.stage === 'scheduled' },
  { id: 'awaiting', label: 'Awaiting evaluation', test: (s: any) => s.stage === 'awaiting' },
  { id: 'requested', label: 'Requested', test: (s: any) => s.stage === 'pending' },
  { id: 'follow_up', label: 'Follow-up needed', test: (s: any) => s.stage === 'follow_up' },
  { id: 'concluded', label: 'Concluded', test: (s: any) => ['completed', 'rejected'].includes(s.stage) },
  { id: 'cancelled', label: 'Cancelled', test: (s: any) => s.stage === 'cancelled' },
  { id: 'all', label: 'All', test: () => true },
];

const SOURCE_LABEL: Record<string, string> = {
  evidence: 'Evidence item',
  task_submission: 'Task submission',
  attestation: 'Attestation request',
  mock_attempt: 'Mock assessment',
  github: 'GitHub project',
  other: 'Other',
};

// ================================================================================================================
// List
// ================================================================================================================
export const VivaPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/vivas'), []);
  const [view, setView] = useState<string>(
    filter.status === 'scheduled' ? 'upcoming' : filter.status === 'awaiting' ? 'awaiting' : filter.status || (filter.requestId ? 'all' : 'upcoming'),
  );
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [composing, setComposing] = useState<boolean>(!!filter.compose);
  const [openId, setOpenId] = useState<number | null>(filter.requestId ? Number(filter.requestId) : null);

  if (loading && !data) return <Loading label="Loading sessions…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const sessions: any[] = data.sessions;
  const test = VIEWS.find((v) => v.id === view)?.test || (() => true);
  const needle = q.trim().toLowerCase();
  const shown = sessions
    .filter((s) => test(s) && (!kind || s.request_type === kind))
    .filter((s) => !needle || `${s.student_name} ${s.title} ${s.source_label || ''} ${s.artifact_url || ''}`.toLowerCase().includes(needle))
    .sort((a, b) => {
      const ta = parseDate(a.scheduled_at)?.getTime() ?? 0;
      const tb = parseDate(b.scheduled_at)?.getTime() ?? 0;
      return view === 'upcoming' || view === 'awaiting' ? ta - tb : tb - ta;
    });
  const count = (id: string) => sessions.filter(VIEWS.find((v) => v.id === id)!.test).length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Upcoming sessions" value={count('upcoming')} icon={CalendarClock} tone="info" onClick={() => setView('upcoming')} />
        <Kpi label="Awaiting evaluation" value={count('awaiting')} hint="Held, not yet evaluated" icon={ClipboardCheck} tone="warn" onClick={() => setView('awaiting')} />
        <Kpi label="Follow-up needed" value={count('follow_up')} hint="Schedule the next attempt" icon={Repeat} tone="warn" onClick={() => setView('follow_up')} />
        <Kpi label="Concluded" value={count('concluded')} icon={ListChecks} tone="good" onClick={() => setView('concluded')} />
      </div>
      <Panel
        title="Walkthroughs & vivas"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput value={q} onChange={setQ} placeholder="Student, title, project…" />
            <select value={kind} onChange={(e) => setKind(e.target.value)} className={`${inputClass} w-auto`} aria-label="Session type">
              <option value="">All types</option>
              <option value="viva">Viva</option>
              <option value="walkthrough">Walkthrough</option>
            </select>
            <Button variant="primary" onClick={() => setComposing(true)}>
              <CalendarPlus className="w-3.5 h-3.5" /> Schedule session
            </Button>
          </div>
        }
      >
        <Segmented value={view} onChange={setView} options={VIEWS.map((v) => ({ id: v.id, label: v.label, count: count(v.id) }))} />
        {shown.length === 0 ? (
          <Empty>No sessions in this view.</Empty>
        ) : (
          <ListView items={shown} accessors={{ student: (s: any) => s.student_name, when: (s: any) => s.scheduled_at, attempt: (s: any) => s.attemptNo }}>
            {(lv) => (
              <>
          <Table
            head={
              <>
                <SortTh label="Student" column="student" sort={lv.sort} onSort={lv.toggle} />
                <Th>Session & project</Th>
                <SortTh label="When" column="when" sort={lv.sort} onSort={lv.toggle} />
                <SortTh label="Attempt" column="attempt" sort={lv.sort} onSort={lv.toggle} />
                <Th>Status</Th>
                <Th>Latest result</Th>
              </>
            }
          >
            {lv.items.map((s) => {
              const a = s.latestAttempt;
              return (
                <tr key={s.id} className="hover:bg-[#F3EFE7] cursor-pointer" onClick={() => setOpenId(s.id)}>
                  <Td>
                    <div onClick={(e) => e.stopPropagation()}>
                      <StudentLink id={s.student_id} name={s.student_name} />
                    </div>
                    <div className="text-[10.5px] text-[#7E746A]">{s.branch}</div>
                  </Td>
                  <Td>
                    <div className="font-semibold text-[#17151B]">{s.title}</div>
                    <div className="text-[10.5px] text-[#6A6158]">
                      <span className="capitalize">{s.request_type}</span>
                      {s.source_label && ` • ${s.source_label}`}
                    </div>
                  </Td>
                  <Td>
                    {s.scheduled_at ? (
                      <>
                        {fmtDate(s.scheduled_at)}
                        <div className="text-[10.5px] text-[#7E746A]">{relative(s.scheduled_at)}</div>
                      </>
                    ) : (
                      <Muted>Not scheduled</Muted>
                    )}
                  </Td>
                  <Td>#{s.attemptNo}</Td>
                  <Td>
                    <Pill tone={STAGE_TONE[s.stage] || 'neutral'}>{s.statusLabel}</Pill>
                    {s.reschedule_count > 0 && <div className="text-[10px] text-[#7E746A] mt-0.5">rescheduled ×{s.reschedule_count}</div>}
                  </Td>
                  <Td>
                    {a ? (
                      <div className="space-y-0.5">
                        <b>{pctText(a.score_pct)}</b> <Pill tone={OUTCOME_TONE[a.outcome] || 'neutral'}>{a.outcomeLabel}</Pill>
                        <div>
                          <TrendPill trend={a.trend} delta={a.delta} />
                        </div>
                      </div>
                    ) : s.previousAttempt ? (
                      <Muted>Previous attempt {pctText(s.previousAttempt.score_pct)}</Muted>
                    ) : s.evaluation ? (
                      <span>
                        {s.evaluation.total_score}/{s.evaluation.max_score}
                      </span>
                    ) : (
                      <Muted>—</Muted>
                    )}
                  </Td>
                </tr>
              );
            })}
          </Table>
              {lv.pager}
            </>
          )}
          </ListView>
        )}
      </Panel>
      {composing && <ScheduleVivaModal initialStudent={filter.studentId} onClose={() => setComposing(false)} onDone={reload} />}
      {openId && <VivaWorkspace requestId={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
    </div>
  );
};

// ================================================================================================================
// Scheduling
// ================================================================================================================
const ScheduleVivaModal: React.FC<{ initialStudent?: number; onClose: () => void; onDone: () => void }> = ({ initialStudent, onClose, onDone }) => {
  const [form, setForm] = useState({
    studentId: initialStudent ? String(initialStudent) : '',
    requestType: 'walkthrough',
    title: '',
    source: '',
    skillId: '',
    scheduledAt: `${todayIso(2)}T15:00`,
    durationMinutes: '30',
    mode: 'Online',
    location: '',
    artifactUrl: '',
    instructions: '',
  });
  const [sources, setSources] = useState<any[]>([]);
  const [skills, setSkills] = useState<any[]>([]);
  const { busy, error, run } = useSubmit();
  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    setSources([]);
    setSkills([]);
    if (!form.studentId) return;
    apiRequest<any>(`/api/mentor/vivas/sources/${form.studentId}`)
      .then((d) => {
        setSources(d.sources);
        setSkills(d.skills);
      })
      .catch(() => {});
  }, [form.studentId]);

  const chosen = sources.find((s) => `${s.type}:${s.id ?? ''}` === form.source);
  const sourceType = form.source === 'other' || !form.source ? 'other' : chosen?.type;
  const grouped = useMemo(() => {
    const g: Record<string, any[]> = {};
    sources.forEach((s) => (g[s.type] = [...(g[s.type] || []), s]));
    return g;
  }, [sources]);

  return (
    <Modal title="Schedule walkthrough / viva" onClose={onClose} wide>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const body = {
            studentId: form.studentId,
            requestType: form.requestType,
            title: form.title,
            sourceType,
            sourceId: chosen?.id ?? null,
            artifactUrl: form.artifactUrl || chosen?.url || null,
            skillId: form.skillId || null,
            scheduledAt: form.scheduledAt,
            durationMinutes: form.durationMinutes,
            mode: form.mode,
            location: form.location,
            instructions: form.instructions,
          };
          if (await run(() => post('/api/mentor/vivas', body))) {
            onClose();
            onDone();
          }
        }}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Student">
            <StudentSelect required value={form.studentId} onChange={(v) => setForm((f) => ({ ...f, studentId: v, source: '', skillId: '' }))} />
          </Field>
          <Field label="Session type">
            <select value={form.requestType} onChange={(e) => set('requestType', e.target.value)} className={inputClass}>
              <option value="walkthrough">Project / code walkthrough</option>
              <option value="viva">Viva (oral examination)</option>
            </select>
          </Field>
          <Field label="Project or submission" hint="What the student will present and be questioned on." className="md:col-span-2">
            <select value={form.source} onChange={(e) => set('source', e.target.value)} className={inputClass} disabled={!form.studentId}>
              <option value="">{form.studentId ? 'Choose…' : 'Select a student first'}</option>
              {Object.entries(grouped).map(([type, items]) => (
                <optgroup key={type} label={SOURCE_LABEL[type] || type}>
                  {items.map((s) => (
                    <option key={`${s.type}:${s.id ?? ''}`} value={`${s.type}:${s.id ?? ''}`}>
                      {s.label} {s.detail ? `(${s.detail})` : ''}
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value="other">Something else (describe in the title)</option>
            </select>
          </Field>
          <Field label="Title">
            <input required value={form.title} onChange={(e) => set('title', e.target.value)} className={inputClass} placeholder="e.g. Capstone API walkthrough" />
          </Field>
          <Field label="Skill to verify (optional)" hint="Passing the session verifies this skill.">
            <select value={form.skillId} onChange={(e) => set('skillId', e.target.value)} className={inputClass} disabled={!skills.length}>
              <option value="">None</option>
              {skills.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.state})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Date & time">
            <input required type="datetime-local" value={form.scheduledAt} onChange={(e) => set('scheduledAt', e.target.value)} className={inputClass} />
          </Field>
          <Field label="Duration (minutes)">
            <input type="number" min={5} max={480} value={form.durationMinutes} onChange={(e) => set('durationMinutes', e.target.value)} className={inputClass} />
          </Field>
          <Field label="Mode">
            <select value={form.mode} onChange={(e) => set('mode', e.target.value)} className={inputClass}>
              {['Online', 'Offline'].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </Field>
          <Field label="Location / meeting link">
            <input value={form.location} onChange={(e) => set('location', e.target.value)} className={inputClass} />
          </Field>
          <Field label="Project link" hint={chosen?.url ? 'Taken from the chosen project unless you change it.' : undefined} className="md:col-span-2">
            <input value={form.artifactUrl} onChange={(e) => set('artifactUrl', e.target.value)} className={inputClass} placeholder={chosen?.url || 'https://github.com/…'} />
          </Field>
        </div>
        <Field label="Instructions for the student">
          <textarea
            rows={3}
            value={form.instructions}
            onChange={(e) => set('instructions', e.target.value)}
            className={inputClass}
            placeholder="What to prepare, which parts of the code to walk through, what to bring…"
          />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Schedule" />
      </form>
    </Modal>
  );
};

const RescheduleModal: React.FC<{ session: any; onClose: () => void; onDone: () => void }> = ({ session, onClose, onDone }) => {
  const first = session.status === 'pending' || !session.scheduled_at;
  const [form, setForm] = useState({ scheduledAt: `${todayIso(1)}T15:00`, reason: '', mode: session.mode || 'Online', location: session.location || '', instructions: '' });
  const { busy, error, run } = useSubmit();
  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <Modal title={first ? 'Schedule session' : 'Reschedule session'} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => post(`/api/mentor/vivas/${session.id}/reschedule`, form))) {
            onClose();
            onDone();
          }
        }}
      >
        {!first && <Muted>Currently {fmtDate(session.scheduled_at)}.</Muted>}
        <Field label="New date & time">
          <input required type="datetime-local" value={form.scheduledAt} onChange={(e) => set('scheduledAt', e.target.value)} className={inputClass} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Mode">
            <select value={form.mode} onChange={(e) => set('mode', e.target.value)} className={inputClass}>
              {['Online', 'Offline'].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </Field>
          <Field label="Location / link">
            <input value={form.location} onChange={(e) => set('location', e.target.value)} className={inputClass} />
          </Field>
        </div>
        {!first && (
          <Field label="Reason (shown to the student)">
            <input required value={form.reason} onChange={(e) => set('reason', e.target.value)} className={inputClass} />
          </Field>
        )}
        <Field label="Updated instructions (optional)">
          <textarea rows={2} value={form.instructions} onChange={(e) => set('instructions', e.target.value)} className={inputClass} />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel={first ? 'Schedule' : 'Reschedule'} />
      </form>
    </Modal>
  );
};

const CancelModal: React.FC<{ session: any; onClose: () => void; onDone: () => void }> = ({ session, onClose, onDone }) => {
  const [reason, setReason] = useState('');
  const { busy, error, run } = useSubmit();
  return (
    <Modal title="Cancel session" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => post(`/api/mentor/vivas/${session.id}/cancel`, { reason }))) {
            onClose();
            onDone();
          }
        }}
      >
        <Muted>
          {session.title} with {session.student_name}. The student is notified with your reason; the session stays in the history.
        </Muted>
        <Field label="Reason">
          <textarea required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Cancel session" danger />
      </form>
    </Modal>
  );
};

const NextAttemptModal: React.FC<{ session: any; onClose: () => void; onDone: (id: number) => void }> = ({ session, onClose, onDone }) => {
  const [form, setForm] = useState({ scheduledAt: `${todayIso(7)}T15:00`, instructions: session.latestAttempt?.recommendations || '' });
  const { busy, error, run } = useSubmit();
  return (
    <Modal title={`Schedule attempt ${session.attemptNo + 1}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          let created: any = null;
          if (await run(async () => (created = await post('/api/mentor/vivas', { previousRequestId: session.id, ...form })))) {
            onClose();
            onDone(created.session.id);
          }
        }}
      >
        <Muted>
          Same student, project and skill as "{session.title}". The new attempt is compared with attempt {session.attemptNo}.
        </Muted>
        <Field label="Date & time">
          <input required type="datetime-local" value={form.scheduledAt} onChange={(e) => setForm((f) => ({ ...f, scheduledAt: e.target.value }))} className={inputClass} />
        </Field>
        <Field label="Instructions">
          <textarea rows={3} value={form.instructions} onChange={(e) => setForm((f) => ({ ...f, instructions: e.target.value }))} className={inputClass} />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Schedule attempt" />
      </form>
    </Modal>
  );
};

// ================================================================================================================
// Workspace
// ================================================================================================================
export const VivaWorkspace: React.FC<{ requestId: number; onClose: () => void; onChanged: () => void }> = ({ requestId, onClose, onChanged }) => {
  const [id, setId] = useState(requestId);
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/mentor/vivas/${id}`), [id]);
  const [modal, setModal] = useState<'reschedule' | 'cancel' | 'next' | null>(null);
  const refresh = () => {
    reload();
    onChanged();
  };
  const s = data?.session;
  const open = s && OPEN.includes(s.status);

  return (
    <SidePanel
      title={s ? `${s.request_type === 'viva' ? 'Viva' : 'Walkthrough'}: ${s.title}` : 'Walkthrough / viva'}
      subtitle={
        s && (
          <>
            <Pill tone={STAGE_TONE[s.stage] || 'neutral'}>{s.statusLabel}</Pill>
            {data.student?.name} • attempt #{s.attemptNo}
            {s.scheduled_at && ` • ${fmtDate(s.scheduled_at)} (${relative(s.scheduled_at)})`}
          </>
        )
      }
      onClose={onClose}
      loading={loading && !data}
      error={error && !data ? error : null}
      onRetry={reload}
    >
      {data && (
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
          <div className="xl:col-span-2 space-y-4">
            <Block
              icon={CalendarClock}
              title="Session"
              right={
                open && s.studentActive ? (
                  <div className="flex gap-1.5">
                    <Button onClick={() => setModal('reschedule')}>{s.status === 'pending' ? 'Schedule' : 'Reschedule'}</Button>
                    <Button onClick={() => setModal('cancel')}>
                      <CalendarX className="w-3.5 h-3.5" /> Cancel
                    </Button>
                  </div>
                ) : ['follow_up', 'rejected'].includes(s.status) && s.studentActive ? (
                  <Button variant="primary" onClick={() => setModal('next')}>
                    <Repeat className="w-3.5 h-3.5" /> Schedule next attempt
                  </Button>
                ) : null
              }
            >
              <div className="grid grid-cols-2 gap-3">
                <Fact label="Student">
                  <StudentLink id={data.student.id} name={data.student.name} />
                </Fact>
                <Fact label="Branch / roll">
                  {data.student.branch} • {data.student.roll_no}
                </Fact>
                <Fact label="Type">{s.request_type === 'viva' ? 'Viva' : 'Walkthrough'}</Fact>
                <Fact label="Mode">{[s.mode, s.location].filter(Boolean).join(' • ') || '—'}</Fact>
                <Fact label="Duration">{s.duration_minutes ? `${s.duration_minutes} min` : '—'}</Fact>
                <Fact label="Skill to verify">{data.skill ? `${data.skill.name} (${data.skill.state})` : 'None'}</Fact>
              </div>
              {s.instructions && (
                <div className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] whitespace-pre-wrap">
                  <b>Instructions:</b> {s.instructions}
                </div>
              )}
              {s.cancel_reason && <div className="text-rose-700">Cancelled: {s.cancel_reason}</div>}
            </Block>
            <SourcePreview source={data.source} />
            <Block icon={History} title="Status history">
              {data.events.length === 0 ? (
                <Muted>No history recorded for this session (created before history was kept).</Muted>
              ) : (
                <ol className="space-y-1.5 border-l-2 border-[#DFD7C8] pl-3">
                  {data.events.map((e: any) => (
                    <li key={e.id}>
                      <div className="font-semibold capitalize">{e.event}</div>
                      <Muted>
                        {fmtDate(e.created_at)} • {e.actor_name}
                        {e.scheduled_from && ` • ${fmtDate(e.scheduled_from)} → ${fmtDate(e.scheduled_to)}`}
                        {!e.scheduled_from && e.scheduled_to && ` • for ${fmtDate(e.scheduled_to)}`}
                      </Muted>
                      {e.note && <div className="text-[#4A433C] whitespace-pre-wrap">{e.note}</div>}
                    </li>
                  ))}
                </ol>
              )}
            </Block>
          </div>
          <div className="xl:col-span-3 space-y-4">
            <AttemptHistory attempts={data.attempts} rubric={data.rubric} scale={data.scale} currentId={s.id} onOpen={setId} sessions={data.sessionsForSubject} />
            {open && s.studentActive && <EvaluateForm data={data} onDone={refresh} />}
            {open && !s.studentActive && <Muted>This student is no longer actively allocated to you; the session can only be viewed.</Muted>}
            {!open && !s.latestAttempt && data.legacyEvaluation && (
              <Block icon={ClipboardCheck} title="Recorded outcome">
                <RubricView rubric={data.rubric} scores={data.legacyEvaluation.rubric} scale={data.scale} />
                {s.outcome_notes && <div>{s.outcome_notes}</div>}
              </Block>
            )}
          </div>
        </div>
      )}
      {modal === 'reschedule' && <RescheduleModal session={s} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'cancel' && <CancelModal session={{ ...s, student_name: data.student.name }} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'next' && (
        <NextAttemptModal
          session={s}
          onClose={() => setModal(null)}
          onDone={(newId) => {
            onChanged();
            setId(newId);
          }}
        />
      )}
    </SidePanel>
  );
};

const SourcePreview: React.FC<{ source: any }> = ({ source }) => {
  const ev = source.evidence;
  const sub = source.submission;
  return (
    <Block icon={FolderGit2} title="Project / submission under review">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone="info">{SOURCE_LABEL[source.type] || source.type}</Pill>
        {source.label && <b>{source.label}</b>}
      </div>
      {source.url &&
        (source.url.startsWith('/api/files/') ? (
          <ProtectedFileLink fileUrl={source.url} label="Open uploaded file" />
        ) : (
          <a href={source.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-ink font-semibold break-all">
            <ExternalLink className="w-3 h-3" /> {source.url}
          </a>
        ))}
      {ev && (
        <div className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] space-y-1">
          <div>
            <b>{ev.title}</b> • {ev.type} • {ev.status}
          </div>
          {ev.file_url && <ProtectedFileLink fileUrl={ev.file_url} fileAvailable={ev.fileAvailable} label="Open uploaded file" />}
          {ev.linkedSkills?.length > 0 && <Muted>Skills: {ev.linkedSkills.join(', ')}</Muted>}
          {ev.verifier_note && <Muted>Verifier note: {ev.verifier_note}</Muted>}
        </div>
      )}
      {sub && (
        <div className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] space-y-1">
          <div>
            <b>{sub.task_title}</b> • {sub.skill_name} • attempt {sub.attempt_no} • submitted {fmtDate(sub.submitted_at)}
          </div>
          {sub.submission_note && <div className="whitespace-pre-wrap">{sub.submission_note}</div>}
          {sub.submission_url && (
            <a href={sub.submission_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-ink font-semibold break-all">
              <ExternalLink className="w-3 h-3" /> {sub.submission_url}
            </a>
          )}
          {sub.file_url && <ProtectedFileLink fileUrl={sub.file_url} fileAvailable={sub.fileAvailable} label={sub.file_name || 'Open submitted file'} />}
          {sub.decision && <Muted>Task review: {sub.decision}{sub.feedback ? ` — ${sub.feedback}` : ''}</Muted>}
        </div>
      )}
      {source.attestation && (
        <div className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] space-y-1">
          <div>
            <b>{source.attestation.skill_name || source.attestation.title}</b> • {source.attestation.statusLabel}
          </div>
          {source.attestation.description && <div className="whitespace-pre-wrap">{source.attestation.description}</div>}
        </div>
      )}
      {source.attempt && (
        <div className="space-y-2">
          <Muted>
            {source.attempt.driveTitle || 'Mock assessment'} • attempt #{source.attempt.id} • {fmtDate(source.attempt.createdAt)} • machine score{' '}
            {pctText(source.attempt.machine.pct)}
          </Muted>
          {source.attempt.code.length === 0 ? (
            <Muted>No submitted code was recorded for this attempt.</Muted>
          ) : (
            source.attempt.code.map((c: any, i: number) => (
              <div key={i} className="space-y-1">
                <div className="font-semibold whitespace-pre-wrap">{c.question}</div>
                <CodeBlock code={c.code} language={c.language} />
              </div>
            ))
          )}
        </div>
      )}
      {source.githubCheck && (
        <div className="p-2.5 rounded-lg bg-brand/10 border border-brand/30 space-y-0.5">
          <div>
            <Code2 className="w-3.5 h-3.5 inline" /> GitHub check: <b>{source.githubCheck.decision}</b> by {source.githubCheck.verifier_name} on{' '}
            {fmtDate(source.githubCheck.created_at, false)}
          </div>
          {source.githubCheck.ownership && <Muted>Ownership: {source.githubCheck.ownership}</Muted>}
          {source.githubCheck.observations && <div>{source.githubCheck.observations}</div>}
        </div>
      )}
      {!source.url && !ev && !sub && !source.attestation && !source.attempt && <Muted>No project is linked to this session.</Muted>}
    </Block>
  );
};

const AttemptHistory: React.FC<{ attempts: any[]; rubric: any[]; scale: number; currentId: number; onOpen: (id: number) => void; sessions: any[] }> = ({
  attempts,
  rubric,
  scale,
  currentId,
  onOpen,
  sessions,
}) => {
  const [open, setOpen] = useState<number | null>(attempts.length ? attempts[attempts.length - 1].id : null);
  const unevaluated = sessions.filter((x) => !attempts.some((a) => a.request_id === x.id));
  return (
    <Block icon={History} title={`Attempt history (${attempts.length})`}>
      {attempts.length === 0 ? (
        <Muted>No attempt at this project has been evaluated yet.</Muted>
      ) : (
        <Table
          head={
            <>
              <Th>#</Th>
              <Th>Date</Th>
              <Th>Previous</Th>
              <Th>Score</Th>
              <Th>Change</Th>
              <Th>Outcome</Th>
            </>
          }
        >
          {attempts.map((a) => (
            <React.Fragment key={a.id}>
              <tr className={`cursor-pointer ${a.request_id === currentId ? 'bg-brand/5' : 'hover:bg-[#F3EFE7]'}`} onClick={() => setOpen(open === a.id ? null : a.id)}>
                <Td>{a.attempt_no}</Td>
                <Td>{fmtDate(a.created_at)}</Td>
                <Td>{pctText(a.previous_score_pct)}</Td>
                <Td>
                  <b>{pctText(a.score_pct)}</b>
                  <div className="text-[10px] text-[#7E746A]">
                    {a.total_score}/{a.max_score}
                  </div>
                </Td>
                <Td>
                  <TrendPill trend={a.trend} delta={a.delta} />
                </Td>
                <Td>
                  <Pill tone={OUTCOME_TONE[a.outcome] || 'neutral'}>{a.outcomeLabel}</Pill>
                </Td>
              </tr>
              {open === a.id && (
                <tr>
                  <td colSpan={6} className="px-3 py-3 bg-[#F3EFE7] text-[11.5px] space-y-2">
                    <div className="space-y-2">
                      <div className="flex flex-wrap justify-between gap-2">
                        <Muted>
                          Evaluated by {a.evaluator_name} • verdict {a.verdict}
                        </Muted>
                        {a.request_id !== currentId && (
                          <button className="text-brand-ink font-semibold cursor-pointer" onClick={() => onOpen(a.request_id)}>
                            Open that session →
                          </button>
                        )}
                      </div>
                      <RubricView rubric={rubric} scores={a.rubric} scale={scale} />
                      <ol className="list-decimal pl-5 space-y-1">
                        {a.questions.map((q: any, i: number) => (
                          <li key={i}>
                            <b>{q.question}</b>
                            {q.rating != null && <span className="text-[#7E746A]"> ({q.rating}/{scale})</span>}
                            <div className="whitespace-pre-wrap text-[#4A433C]">{q.answer}</div>
                            {q.notes && <Muted>{q.notes}</Muted>}
                          </li>
                        ))}
                      </ol>
                      {a.code_notes && (
                        <div>
                          <b>Code review:</b> {a.code_notes}
                        </div>
                      )}
                      <div>
                        <b>Observations:</b> {a.observations}
                      </div>
                      {a.strengths && (
                        <div>
                          <b>Strengths:</b> {a.strengths}
                        </div>
                      )}
                      {a.recommendations && (
                        <div>
                          <b>Recommendations:</b> {a.recommendations}
                        </div>
                      )}
                      {a.comments && (
                        <div>
                          <b>Comments:</b> {a.comments}
                        </div>
                      )}
                    </div>
                  </td>
                </tr>
              )}
            </React.Fragment>
          ))}
        </Table>
      )}
      {unevaluated.length > 0 && (
        <Muted>
          Sessions without an evaluation:{' '}
          {unevaluated.map((x, i) => (
            <span key={x.id}>
              {i > 0 && ', '}
              {x.id === currentId ? (
                <b>this one ({x.statusLabel})</b>
              ) : (
                <button className="text-brand-ink font-semibold cursor-pointer" onClick={() => onOpen(x.id)}>
                  {fmtDate(x.scheduled_at, false)} ({x.statusLabel})
                </button>
              )}
            </span>
          ))}
        </Muted>
      )}
    </Block>
  );
};

type QA = { question: string; answer: string; rating: number | null; notes: string };

const EvaluateForm: React.FC<{ data: any; onDone: () => void }> = ({ data, onDone }) => {
  const s = data.session;
  const [questions, setQuestions] = useState<QA[]>([{ question: '', answer: '', rating: null, notes: '' }]);
  const [rubric, setRubric] = useState<Record<string, number>>({});
  const [form, setForm] = useState({
    verdict: data.verdicts[1],
    outcome: 'passed',
    proficiencyLevel: '',
    codeNotes: '',
    observations: '',
    strengths: '',
    recommendations: '',
    comments: '',
    basis: '',
  });
  const [live, setLive] = useState({ task: '', outcome: '', notes: '' });
  const [coh, setCoh] = useState({ assessment: '', notes: '' });
  const brief = useApi<any>(() => apiRequest(`/api/mentor/integrity/brief?studentId=${s.student_id}${data.skill ? `&skill=${encodeURIComponent(data.skill.name)}` : ''}`), [s.id]);
  const { busy, error, setError, run } = useSubmit();
  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));
  const setQ = (i: number, patch: Partial<QA>) => setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const total = data.rubric.reduce((n: number, c: any) => n + (rubric[c.key] ?? 0), 0);
  const max = data.rubric.length * data.scale;
  const pct = Math.round((total * 1000) / max) / 10;
  const prev = s.previousAttempt;

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (data.rubric.some((c: any) => rubric[c.key] === undefined)) return setError('Score every rubric criterion.');
        if (form.outcome === 'not_competent' && !form.basis) return setError('Say what the decision rests on. It cannot rest on an AI or automated signal alone.');
        const body: any = { ...form, basis: form.basis || undefined, proficiencyLevel: form.proficiencyLevel || null, questions, rubric };
        if (live.outcome) body.liveModification = live;
        if (coh.assessment) body.coherence = coh;
        if (await run(() => post(`/api/mentor/vivas/${s.id}/evaluate`, body))) onDone();
      }}
    >
      <Block
        icon={MessageSquareText}
        title="Technical questions & answers"
        right={
          <Button type="button" onClick={() => setQuestions((qs) => [...qs, { question: '', answer: '', rating: null, notes: '' }])}>
            <Plus className="w-3.5 h-3.5" /> Add question
          </Button>
        }
      >
        {questions.map((q, i) => (
          <div key={i} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
            <div className="flex items-center justify-between">
              <b>Question {i + 1}</b>
              {questions.length > 1 && (
                <button type="button" aria-label={`Remove question ${i + 1}`} onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))} className="text-[#7E746A] hover:text-rose-700 cursor-pointer">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <input required value={q.question} onChange={(e) => setQ(i, { question: e.target.value })} className={inputClass} placeholder="What you asked" />
            <textarea required rows={2} value={q.answer} onChange={(e) => setQ(i, { answer: e.target.value })} className={inputClass} placeholder="The student's answer (or “No answer”)" />
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-[#6A6158]">Answer quality</span>
              {Array.from({ length: data.scale + 1 }, (_, n) => (
                <button
                  type="button"
                  key={n}
                  aria-pressed={q.rating === n}
                  onClick={() => setQ(i, { rating: q.rating === n ? null : n })}
                  className={`w-7 h-7 rounded-lg text-[11px] font-bold border cursor-pointer ${
                    q.rating === n ? 'bg-brand-accent text-brand-accent-on border-brand-accent' : 'bg-[#FFFAF4] border-[#CFC4B2] text-[#4A433C] hover:border-brand'
                  }`}
                >
                  {n}
                </button>
              ))}
              <input value={q.notes} onChange={(e) => setQ(i, { notes: e.target.value })} className={`${inputClass} flex-1 min-w-[160px]`} placeholder="Note (optional)" />
            </div>
          </div>
        ))}
      </Block>

      <Block icon={Code2} title="Repository brief (advisory)">
        {brief.loading && <Muted>Preparing the brief…</Muted>}
        {brief.data && (
          <div className="space-y-2">
            <Muted>{brief.data.coherence.note}</Muted>
            {!brief.data.githubConsent && <Muted>The student has not allowed their GitHub data to be read, so there is no repository analysis.</Muted>}
            <ul className="space-y-1">
              {brief.data.coherence.checks.map((c: any) => (
                <li key={c.key} className="text-[12px]">
                  <b className={c.status === 'concern' ? 'text-amber-800' : c.status === 'supports' ? 'text-brand-accent-ink' : 'text-[#6A6158]'}>
                    {c.status === 'concern' ? 'Ask about' : c.status === 'supports' ? 'Supports' : 'Cannot tell'}
                  </b>{' '}
                  · {c.label}: {c.detail}
                </li>
              ))}
            </ul>
            <div className="text-[12px]"><b>Questions about this repository</b>
              <ol className="list-decimal ml-5">{brief.data.plan.questions.map((q: string, i: number) => <li key={i}>{q}</li>)}</ol>
            </div>
            <div className="text-[12px]"><b>Live modification ({brief.data.plan.liveModification.timeBoxMinutes} min):</b> {brief.data.plan.liveModification.task}
              <div className="text-[#6A6158]">{brief.data.plan.liveModification.guidance}</div></div>
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Live modification result">
            <select value={live.outcome} onChange={(e) => setLive({ ...live, outcome: e.target.value, task: live.task || brief.data?.plan?.liveModification?.task || '' })} className={inputClass}>
              <option value="">Not run</option>
              {['completed', 'partial', 'not_completed', 'not_attempted'].map((o) => <option key={o} value={o}>{o.replace('_', ' ')}</option>)}
            </select>
          </Field>
          <Field label="Does the work cohere with what the student says?">
            <select value={coh.assessment} onChange={(e) => setCoh({ ...coh, assessment: e.target.value })} className={inputClass}>
              <option value="">Not assessed</option>
              {['coherent', 'partly_coherent', 'incoherent'].map((o) => <option key={o} value={o}>{o.replace('_', ' ')}</option>)}
            </select>
          </Field>
        </div>
        {live.outcome && <textarea rows={2} value={live.notes} onChange={(e) => setLive({ ...live, notes: e.target.value })} className={inputClass} placeholder="What the student did in the live modification" />}
        {coh.assessment && <textarea rows={2} value={coh.notes} onChange={(e) => setCoh({ ...coh, notes: e.target.value })} className={inputClass} placeholder="What you saw that supports this judgement" />}
      </Block>

      <Block icon={Code2} title="Code review">
        {data.source.url || data.source.attempt || data.source.submission ? (
          <Muted>Open the project from the panel on the left while the student walks you through it.</Muted>
        ) : (
          <Muted>No project link on this session.</Muted>
        )}
        <textarea rows={3} value={form.codeNotes} onChange={(e) => set('codeNotes', e.target.value)} className={inputClass} placeholder="What you saw in the code: structure, quality, authorship signals…" />
      </Block>

      <Block icon={ClipboardCheck} title="Evaluation" right={<b className="text-[12px]">{total}/{max} ({pct}%)</b>}>
        <RubricInput rubric={data.rubric} scale={data.scale} value={rubric} onChange={setRubric} />
        {prev && (
          <Muted>
            Previous attempt #{prev.attempt_no}: {pctText(prev.score_pct)} ({prev.outcomeLabel}) on {fmtDate(prev.created_at, false)}.
          </Muted>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Overall verdict">
            <select value={form.verdict} onChange={(e) => set('verdict', e.target.value)} className={inputClass}>
              {data.verdicts.map((v: string) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </Field>
          <Field label="Outcome">
            <select value={form.outcome} onChange={(e) => set('outcome', e.target.value)} className={inputClass}>
              {Object.entries(data.outcomes).map(([k, v]) => (
                <option key={k} value={k}>
                  {String(v)}
                </option>
              ))}
            </select>
          </Field>
          {data.skill && form.outcome === 'passed' && (
            <Field label={`Proficiency for ${data.skill.name}`} hint="Left empty, it follows from the score.">
              <select value={form.proficiencyLevel} onChange={(e) => set('proficiencyLevel', e.target.value)} className={inputClass}>
                <option value="">From the score</option>
                {data.proficiencyLevels.map((p: string) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </Field>
          )}
        </div>
        {form.outcome === 'not_competent' && (
          <Field label="What is this decision based on?" hint="Never an AI or automated detection alone.">
            <select required value={form.basis} onChange={(e) => set('basis', e.target.value)} className={inputClass}>
              <option value="">Choose…</option>
              {Object.entries(brief.data?.adverseBases || { mentor_review: 'I reviewed the evidence and the work myself', practical_or_walkthrough: 'A practical assessment or walkthrough showed it', student_could_not_explain: 'The student could not explain or modify their own submission', evidence_missing: 'The evidence does not support the claim' }).map(([k, v]) => <option key={k} value={k}>{String(v)}</option>)}
            </select>
          </Field>
        )}
        <Field label="Observations (practical understanding, ability to explain)">
          <textarea required rows={3} value={form.observations} onChange={(e) => set('observations', e.target.value)} className={inputClass} />
        </Field>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Strengths">
            <textarea rows={2} value={form.strengths} onChange={(e) => set('strengths', e.target.value)} className={inputClass} />
          </Field>
          <Field label={`Improvement recommendations${form.outcome !== 'passed' ? ' (required)' : ''}`}>
            <textarea rows={2} required={form.outcome !== 'passed'} value={form.recommendations} onChange={(e) => set('recommendations', e.target.value)} className={inputClass} />
          </Field>
        </div>
        <Field label="Comments for the student">
          <textarea rows={2} value={form.comments} onChange={(e) => set('comments', e.target.value)} className={inputClass} />
        </Field>
        <Muted>
          Saving records attempt #{s.attemptNo}, updates the session status
          {data.skill ? `, ${form.outcome === 'passed' ? 'verifies' : 'annotates'} the skill ${data.skill.name}` : ''} and adds the result to the student's
          feedback record.
        </Muted>
        <FormError error={error} />
        <div className="flex justify-end">
          <Button type="submit" variant="primary" busy={busy}>
            <FileText className="w-3.5 h-3.5" /> Record evaluation
          </Button>
        </div>
      </Block>
    </form>
  );
};
