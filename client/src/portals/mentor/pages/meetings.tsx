import React, { useState } from 'react';
import { CalendarPlus, CheckCircle2, ChevronDown, ChevronRight, Lock, Repeat, X } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import {
  Field,
  Filter,
  FormActions,
  FormError,
  Kpi,
  Modal,
  Pill,
  SearchInput,
  Segmented,
  StatusPill,
  StudentLink,
  StudentSelect,
  fmtDate,
  relative,
  todayIso,
  useConfirm,
  useSubmit,
  ListView,
} from '../ui';
import { Muted } from './workspace';

const post = (path: string, body: any, method = 'POST') => apiRequest(path, { method, body: JSON.stringify(body) });

const FOLLOW_TONE: Record<string, 'bad' | 'warn' | 'info'> = { overdue: 'bad', due: 'warn', upcoming: 'info' };

// ================================================================================================================
// Meetings & Follow-ups
// ================================================================================================================
export const MeetingsPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/meetings'), []);
  const [view, setView] = useState<string>(filter.view || 'upcoming');
  const [followView, setFollowView] = useState('all');
  const [studentId, setStudentId] = useState<number | null>(filter.studentId ? Number(filter.studentId) : null);
  const [q, setQ] = useState('');
  const [composing, setComposing] = useState<{ parent?: any } | null>(filter.compose ? {} : null);
  const [editing, setEditing] = useState<any>(null);
  const [outcome, setOutcome] = useState<{ meeting: any; edit?: boolean } | null>(null);
  const [closing, setClosing] = useState<any>(null);
  const [settingFollow, setSettingFollow] = useState<any>(null);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const { run } = useSubmit();
  const { confirm, dialog } = useConfirm();

  if (loading && !data) return <Loading label="Loading meetings…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const all: any[] = data.meetings;
  const needle = q.trim().toLowerCase();
  const meetings = all.filter((m) => (!studentId || m.student_id === studentId) && (!needle || `${m.title} ${m.student_name} ${m.meeting_type}`.toLowerCase().includes(needle)));
  const inView = (m: any, v: string) =>
    v === 'all' ||
    (v === 'upcoming' && m.upcoming) ||
    (v === 'past' && m.awaitingNotes) ||
    (v === 'followups' && m.follow_up_status === 'pending') ||
    (v === 'history' && ['completed', 'cancelled', 'missed'].includes(m.status));
  let shown = meetings.filter((m) => inView(m, view));
  if (view === 'followups' && followView !== 'all') shown = shown.filter((m) => m.followUpState === followView);
  if (view === 'upcoming') shown = [...shown].reverse(); // soonest first
  if (view === 'followups') shown = [...shown].sort((a, b) => String(a.follow_up_date).localeCompare(String(b.follow_up_date)));
  const studentName = studentId ? all.find((m) => m.student_id === studentId)?.student_name : null;
  const pendingFollow = meetings.filter((m) => m.follow_up_status === 'pending');
  const byId: Record<number, any> = Object.fromEntries(all.map((m) => [m.id, m]));

  return (
    <div className="space-y-6">
      {dialog}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Upcoming meetings" value={meetings.filter((m) => m.upcoming).length} hint="Scheduled ahead" tone="info" onClick={() => setView('upcoming')} />
        <Kpi label="Awaiting notes" value={meetings.filter((m) => m.awaitingNotes).length} hint="Time passed, no outcome recorded" tone="warn" onClick={() => setView('past')} />
        <Kpi
          label="Pending follow-ups"
          value={pendingFollow.length}
          hint={`${pendingFollow.filter((m) => m.followUpState === 'overdue').length} overdue`}
          tone={pendingFollow.some((m) => m.followUpState === 'overdue') ? 'bad' : 'neutral'}
          onClick={() => setView('followups')}
        />
        <Kpi label="Meetings held" value={meetings.filter((m) => m.status === 'completed').length} hint="Completed with notes" tone="good" onClick={() => setView('history')} />
      </div>

      <Panel
        title="Meetings & follow-ups"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput value={q} onChange={setQ} placeholder="Search title, student…" />
            <Button variant="primary" onClick={() => setComposing({})}>
              <CalendarPlus className="w-3.5 h-3.5" /> Schedule meeting
            </Button>
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { id: 'upcoming', label: 'Upcoming' },
              { id: 'past', label: 'Awaiting notes' },
              { id: 'followups', label: 'Follow-ups' },
              { id: 'history', label: 'History' },
              { id: 'all', label: 'All' },
            ].map((o) => ({ ...o, count: meetings.filter((m) => inView(m, o.id)).length }))}
          />
          {studentId && (
            <Pill tone="info">
              {studentName || 'Student'}
              <button onClick={() => setStudentId(null)} aria-label="Clear student filter" className="cursor-pointer">
                <X className="w-3 h-3" />
              </button>
            </Pill>
          )}
        </div>
        {view === 'followups' && (
          <Segmented
            value={followView}
            onChange={setFollowView}
            options={[
              { id: 'all', label: 'All pending' },
              { id: 'overdue', label: 'Overdue' },
              { id: 'due', label: 'Due today' },
              { id: 'upcoming', label: 'Upcoming' },
            ].map((o) => ({ ...o, count: pendingFollow.filter((m) => o.id === 'all' || m.followUpState === o.id).length }))}
          />
        )}
        <div className="flex items-center gap-1.5 text-[11px] text-[#6A6158]">
          <Lock className="w-3 h-3" /> Discussion notes, student concerns and history are visible only to you. Students receive only the recommendations, action items and
          follow-up date.
        </div>
        {shown.length === 0 ? (
          <Empty>No meetings in this view.</Empty>
        ) : (
          <ListView items={shown}>
            {(lv) => (
              <>
          <div className="space-y-2">
            {lv.items.map((m) => {
              const open = expanded[m.id] ?? view !== 'upcoming';
              const parent = m.parent_meeting_id ? byId[m.parent_meeting_id] : null;
              const children = all.filter((x) => x.parent_meeting_id === m.id);
              return (
                <div key={m.id} className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-[11.5px] space-y-2">
                  <div className="flex flex-wrap justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <button onClick={() => setExpanded({ ...expanded, [m.id]: !open })} aria-label={open ? 'Collapse' : 'Expand'} className="cursor-pointer text-[#6A6158]">
                          {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                        </button>
                        <b className="text-[12.5px] text-[#17151B]">{m.title}</b>
                        <StatusPill status={m.awaitingNotes ? 'Awaiting notes' : m.status} />
                        <Pill>{m.meeting_type}</Pill>
                        {m.follow_up_status === 'pending' && (
                          <Pill tone={FOLLOW_TONE[m.followUpState] || 'warn'}>
                            Follow-up {m.followUpState}: {fmtDate(m.follow_up_date, false)}
                          </Pill>
                        )}
                        {m.follow_up_status === 'done' && <Pill tone="good">Follow-up done</Pill>}
                      </div>
                      <div className="text-[#4A433C]">
                        <StudentLink id={m.student_id} name={m.student_name} /> • {fmtDate(m.scheduled_at)} ({relative(m.scheduled_at)}) • {m.duration_minutes} min • {m.mode}
                        {m.location ? ` • ${m.location}` : ''}
                      </div>
                      {parent && <Muted>Follow-up of “{parent.title}” ({fmtDate(parent.scheduled_at, false)})</Muted>}
                    </div>
                    <div className="flex flex-wrap items-start gap-1.5 shrink-0">
                      {m.status === 'scheduled' && (
                        <>
                          <Button variant={m.awaitingNotes ? 'primary' : undefined} onClick={() => setOutcome({ meeting: m })}>
                            Record outcome
                          </Button>
                          <Button onClick={() => setEditing(m)}>Reschedule / edit</Button>
                          <Button
                            onClick={async () => {
                              const ok = await confirm({
                                title: 'Cancel meeting',
                                message: `Cancel "${m.title}" with ${m.student_name || 'the student'} on ${fmtDate(m.scheduled_at)}? The student is notified. The meeting stays in the record as cancelled.`,
                                confirmLabel: 'Cancel meeting',
                                danger: true,
                              });
                              if (ok !== null && (await run(() => post(`/api/mentor/meetings/${m.id}`, { status: 'cancelled' }, 'PUT'), 'Meeting cancelled.'))) reload();
                            }}
                          >
                            Cancel
                          </Button>
                        </>
                      )}
                      {m.status === 'completed' && <Button onClick={() => setOutcome({ meeting: m, edit: true })}>Edit notes</Button>}
                      {m.follow_up_status === 'pending' && (
                        <>
                          <Button variant="primary" onClick={() => setClosing(m)}>
                            <CheckCircle2 className="w-3.5 h-3.5" /> Mark follow-up done
                          </Button>
                          {!children.some((c) => c.status === 'scheduled') && (
                            <Button onClick={() => setComposing({ parent: m })}>
                              <Repeat className="w-3.5 h-3.5" /> Schedule follow-up meeting
                            </Button>
                          )}
                        </>
                      )}
                      {['completed', 'missed'].includes(m.status) && m.follow_up_status !== 'pending' && m.follow_up_status !== 'done' && (
                        <Button onClick={() => setSettingFollow(m)}>Set follow-up</Button>
                      )}
                    </div>
                  </div>
                  {open && (
                    <div className="pl-6 space-y-2">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        <Note label="Agenda" text={m.agenda} />
                        <Note label="Discussion notes" text={m.notes} priv />
                        <Note label="Student concerns" text={m.student_concerns} priv />
                        <Note label="Mentor recommendations" text={m.recommendations} />
                        <Note label="Action items" text={m.action_items} />
                        {(m.follow_up_date || m.follow_up_notes) && (
                          <Note
                            label="Follow-up"
                            text={[
                              m.follow_up_date && `Due ${fmtDate(m.follow_up_date, false)}`,
                              m.follow_up_completed_at && `completed ${fmtDate(m.follow_up_completed_at)}`,
                              m.follow_up_notes,
                            ]
                              .filter(Boolean)
                              .join(' • ')}
                          />
                        )}
                      </div>
                      {children.length > 0 && (
                        <Muted>
                          Follow-up meetings: {children.map((c) => `${c.title} (${fmtDate(c.scheduled_at, false)}, ${c.status})`).join(' • ')}
                        </Muted>
                      )}
                      {m.history?.length > 0 && (
                        <details>
                          <summary className="cursor-pointer text-brand-ink font-semibold">History ({m.history.length})</summary>
                          <ul className="mt-1.5 space-y-1 border-l-2 border-[#DFD7C8] pl-3">
                            {m.history.map((h: any, i: number) => (
                              <li key={i}>
                                <span className="text-[#7E746A]">{fmtDate(h.at)}</span> • {h.by} • <b>{h.event}</b>
                                {h.note && ` — ${h.note}`}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  )}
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

      {(composing || editing) && (
        <MeetingModal
          meeting={editing}
          parent={composing?.parent}
          initialStudent={composing?.parent?.student_id || studentId || undefined}
          types={data.meetingTypes}
          onClose={() => {
            setComposing(null);
            setEditing(null);
          }}
          onDone={reload}
        />
      )}
      {outcome && <OutcomeModal meeting={outcome.meeting} edit={outcome.edit} onClose={() => setOutcome(null)} onDone={reload} />}
      {closing && <FollowUpModal meeting={closing} onClose={() => setClosing(null)} onDone={reload} />}
      {settingFollow && <SetFollowUpModal meeting={settingFollow} onClose={() => setSettingFollow(null)} onDone={reload} />}
    </div>
  );
};

const Note: React.FC<{ label: string; text?: string | null; priv?: boolean }> = ({ label, text, priv }) => (
  <div className="p-2.5 rounded-lg bg-[#FFFAF4] border border-[#E6DFD2]">
    <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold inline-flex items-center gap-1">
      {label} {priv && <Lock className="w-2.5 h-2.5" aria-label="Private to the mentor" />}
    </div>
    <div className="whitespace-pre-wrap">{text || <span className="text-[#7E746A]">—</span>}</div>
  </div>
);

const MeetingModal: React.FC<{ meeting?: any; parent?: any; initialStudent?: number; types: string[]; onClose: () => void; onDone: () => void }> = ({
  meeting,
  parent,
  initialStudent,
  types,
  onClose,
  onDone,
}) => {
  const [form, setForm] = useState({
    studentId: String(meeting?.student_id || initialStudent || ''),
    title: meeting?.title || (parent ? `Follow-up: ${parent.title}` : ''),
    meetingType: meeting?.meeting_type || (parent ? 'Follow-up' : 'One-on-one'),
    scheduledAt: meeting?.scheduled_at?.slice(0, 16) || `${parent?.follow_up_date?.slice(0, 10) || todayIso(1)}T10:00`,
    durationMinutes: meeting?.duration_minutes || 30,
    mode: meeting?.mode || parent?.mode || 'Online',
    location: meeting?.location || parent?.location || '',
    agenda: meeting?.agenda || (parent?.action_items ? `Review action items: ${parent.action_items}` : ''),
  });
  const { busy, error, run } = useSubmit();
  const set = (k: string, v: any) => setForm({ ...form, [k]: v });
  return (
    <Modal title={meeting ? `Edit: ${meeting.title}` : parent ? `Schedule follow-up meeting with ${parent.student_name}` : 'Schedule meeting'} onClose={onClose} wide>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await run(() =>
            meeting ? post(`/api/mentor/meetings/${meeting.id}`, form, 'PUT') : post('/api/mentor/meetings', { ...form, parentMeetingId: parent?.id }),
          );
          if (ok) {
            onClose();
            onDone();
          }
        }}
      >
        {parent && <Muted>Completing this meeting closes the pending follow-up of “{parent.title}”.</Muted>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {!meeting && !parent && (
            <Field label="Student">
              <StudentSelect required value={form.studentId} onChange={(v) => set('studentId', v)} />
            </Field>
          )}
          <Field label="Title">
            <input required value={form.title} onChange={(e) => set('title', e.target.value)} className={inputClass} />
          </Field>
          <Field label="Type">
            <select value={form.meetingType} onChange={(e) => set('meetingType', e.target.value)} className={inputClass}>
              {types.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="Date & time">
            <input required type="datetime-local" value={form.scheduledAt} onChange={(e) => set('scheduledAt', e.target.value)} className={inputClass} />
          </Field>
          <Field label="Duration (minutes)">
            <input type="number" min={5} max={480} value={form.durationMinutes} onChange={(e) => set('durationMinutes', Number(e.target.value))} className={inputClass} />
          </Field>
          <Field label="Mode">
            <select value={form.mode} onChange={(e) => set('mode', e.target.value)} className={inputClass}>
              {['Online', 'Offline', 'Phone'].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </Field>
          <Field label="Location / link">
            <input value={form.location} onChange={(e) => set('location', e.target.value)} className={inputClass} placeholder="Room or meeting link" />
          </Field>
        </div>
        <Field label="Agenda" hint="Shared with the student in the meeting notification.">
          <textarea rows={3} value={form.agenda} onChange={(e) => set('agenda', e.target.value)} className={inputClass} />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel={meeting ? 'Save' : 'Schedule'} />
      </form>
    </Modal>
  );
};

const OutcomeModal: React.FC<{ meeting: any; edit?: boolean; onClose: () => void; onDone: () => void }> = ({ meeting, edit, onClose, onDone }) => {
  const [form, setForm] = useState({
    status: 'completed',
    notes: meeting.notes || '',
    studentConcerns: meeting.student_concerns || '',
    recommendations: meeting.recommendations || '',
    actionItems: meeting.action_items || '',
    followUpDate: meeting.follow_up_date?.slice(0, 10) || '',
  });
  const { busy, error, run } = useSubmit();
  const set = (k: string, v: any) => setForm({ ...form, [k]: v });
  const held = form.status === 'completed';
  return (
    <Modal title={edit ? `Notes: ${meeting.title}` : `Outcome: ${meeting.title}`} onClose={onClose} wide>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const body: any = { ...form };
          if (edit) delete body.status;
          if (!body.followUpDate || meeting.follow_up_status === 'done') delete body.followUpDate;
          if (await run(() => post(`/api/mentor/meetings/${meeting.id}`, body, 'PUT'), edit ? 'Notes saved.' : 'Outcome recorded.')) {
            onClose();
            onDone();
          }
        }}
      >
        {!edit && (
          <Field label="What happened">
            <select value={form.status} onChange={(e) => set('status', e.target.value)} className={inputClass}>
              <option value="completed">Held (completed)</option>
              <option value="missed">Student did not attend (missed)</option>
            </select>
          </Field>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Discussion notes (private)" hint={held ? 'Required to complete a meeting.' : undefined}>
            <textarea required={held && !edit} rows={4} value={form.notes} onChange={(e) => set('notes', e.target.value)} className={inputClass} />
          </Field>
          <Field label="Student concerns (private)">
            <textarea rows={4} value={form.studentConcerns} onChange={(e) => set('studentConcerns', e.target.value)} className={inputClass} />
          </Field>
          <Field label="Mentor recommendations" hint="Sent to the student when the meeting is completed.">
            <textarea rows={3} value={form.recommendations} onChange={(e) => set('recommendations', e.target.value)} className={inputClass} />
          </Field>
          <Field label="Action items" hint="Sent to the student when the meeting is completed.">
            <textarea rows={3} value={form.actionItems} onChange={(e) => set('actionItems', e.target.value)} className={inputClass} />
          </Field>
        </div>
        {meeting.follow_up_status !== 'done' && (
          <Field label="Follow-up date (optional)" hint="Setting a date creates a pending follow-up.">
            <input type="date" min={meeting.scheduled_at?.slice(0, 10)} value={form.followUpDate} onChange={(e) => set('followUpDate', e.target.value)} className={inputClass} />
          </Field>
        )}
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel={edit ? 'Save notes' : 'Save outcome'} />
      </form>
    </Modal>
  );
};

const FollowUpModal: React.FC<{ meeting: any; onClose: () => void; onDone: () => void }> = ({ meeting, onClose, onDone }) => {
  const [notes, setNotes] = useState('');
  const { busy, error, run } = useSubmit();
  return (
    <Modal title={`Complete follow-up: ${meeting.title}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => post(`/api/mentor/meetings/${meeting.id}`, { followUpStatus: 'done', followUpNotes: notes }, 'PUT'))) {
            onClose();
            onDone();
          }
        }}
      >
        <div className="text-[11.5px] p-2.5 rounded-lg bg-[#F3EFE7] space-y-1">
          <div>
            Due {fmtDate(meeting.follow_up_date, false)} • <StudentLink id={meeting.student_id} name={meeting.student_name} />
          </div>
          {meeting.recommendations && <div>Recommendations: {meeting.recommendations}</div>}
          {meeting.action_items && <div>Action items: {meeting.action_items}</div>}
        </div>
        <Field label="What was done for this follow-up">
          <textarea required rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Mark completed" />
      </form>
    </Modal>
  );
};

const SetFollowUpModal: React.FC<{ meeting: any; onClose: () => void; onDone: () => void }> = ({ meeting, onClose, onDone }) => {
  const [date, setDate] = useState(todayIso(7));
  const { busy, error, run } = useSubmit();
  return (
    <Modal title={`Set follow-up: ${meeting.title}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => post(`/api/mentor/meetings/${meeting.id}`, { followUpDate: date, followUpStatus: 'pending' }, 'PUT'), 'Follow-up set.')) {
            onClose();
            onDone();
          }
        }}
      >
        <Field label="Follow-up date">
          <input required type="date" min={meeting.scheduled_at?.slice(0, 10)} value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Set follow-up" />
      </form>
    </Modal>
  );
};
