import React, { useState } from 'react';
import { Pencil, Plus, UserPlus } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import {
  Field,
  Filter,
  FormActions,
  FormError,
  Meter,
  Modal,
  Pill,
  Segmented,
  StatusPill,
  StudentLink,
  StudentMultiSelect,
  Table,
  Td,
  Th,
  fmtDate,
  relative,
  todayIso,
  useSubmit,
} from '../ui';

const post = (path: string, body: any, method = 'POST') => apiRequest(path, { method, body: JSON.stringify(body) });

// ================================================================================================================
// Mentor Allocation & Assignments
// ================================================================================================================
export const AllocationsPage: React.FC<{ filter: Filter }> = () => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/allocations'), []);
  const [status, setStatus] = useState('current');
  const [editing, setEditing] = useState<any>(null);
  const [requesting, setRequesting] = useState<any>(null);
  const [historyOf, setHistoryOf] = useState<any>(null);

  if (loading && !data) return <Loading label="Loading allocations…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const { mentor, allocations } = data;
  const inView = (a: any, v: string) => v === 'all' || (v === 'current' ? ['active', 'paused'].includes(a.status) : ['completed', 'reassigned'].includes(a.status));
  const shown = allocations.filter((a: any) => inView(a, status));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Panel title="Your mentor category">
          <div className="text-[11.5px] space-y-1 text-[#2D2824]">
            <div className="text-sm font-bold text-[#17151B]">{mentor.mentorType}</div>
            <div className="text-[#6A6158]">{CATEGORY_HELP[mentor.mentorType] || ''}</div>
            <div>
              <b>Department:</b> {mentor.department || '—'}
            </div>
            <div className="flex flex-wrap gap-1 pt-1">
              {mentor.skills.length ? mentor.skills.map((s: string) => <Pill key={s} tone="info">{s}</Pill>) : <span className="text-[#7E746A]">No expertise listed (add it under Profile & Settings)</span>}
            </div>
          </div>
        </Panel>
        <Panel title="Capacity">
          <div className="text-[11.5px] text-[#6A6158]">
            {mentor.activeStudents} active of {mentor.maxCapacity} maximum
          </div>
          <Meter value={mentor.workloadPct} />
          <div className="text-[10.5px] text-[#7E746A]">
            Allocations, capacity and reassignment are managed by the T&P cell (and your Department Coordinator for College Mentors). Use “Request change” to ask for one.
          </div>
        </Panel>
        <Panel title="Allocation summary">
          <div className="grid grid-cols-4 gap-2 text-center">
            {['active', 'paused', 'completed', 'reassigned'].map((s) => (
              <div key={s} className="p-2 rounded-xl bg-[#F3EFE7]">
                <div className="text-lg font-bold text-[#17151B]">{allocations.filter((a: any) => a.status === s).length}</div>
                <div className="text-[10px] text-[#6A6158] capitalize">{s}</div>
              </div>
            ))}
          </div>
          <div className="text-[10.5px] text-rose-700">{allocations.filter((a: any) => a.followUpOverdue).length} allocation follow-up(s) overdue</div>
        </Panel>
      </div>

      <Panel
        title="Your assignments"
        actions={
          <Segmented
            value={status}
            onChange={setStatus}
            options={[
              { id: 'current', label: 'Current' },
              { id: 'ended', label: 'Ended' },
              { id: 'all', label: 'All history' },
            ].map((o) => ({ ...o, count: allocations.filter((a: any) => inView(a, o.id)).length }))}
          />
        }
      >
        {shown.length === 0 ? (
          <Empty>No allocations in this view.</Empty>
        ) : (
          <Table
            head={
              <>
                <Th>Student</Th>
                <Th>Assignment</Th>
                <Th>Readiness</Th>
                <Th>Period</Th>
                <Th>Follow-up</Th>
                <Th>Notes</Th>
                <Th>Status</Th>
                <Th />
              </>
            }
          >
            {shown.map((a: any) => (
              <tr key={a.id}>
                <Td>
                  <StudentLink id={a.student_id} name={a.student_name} />
                  <div className="text-[10.5px] text-[#7E746A]">
                    {a.roll_no} • {a.branch}
                  </div>
                </Td>
                <Td>
                  <Pill tone="info">{a.allocation_type || 'General'}</Pill> {a.skill_focus}
                  <div className="text-[10.5px] text-[#7E746A]">{a.programme}</div>
                </Td>
                <Td>
                  <Meter value={a.readiness_score} />
                </Td>
                <Td>
                  {fmtDate(a.started_at || a.created_at, false)}
                  {a.ended_at && <div className="text-[10.5px] text-[#7E746A]">to {fmtDate(a.ended_at, false)}</div>}
                </Td>
                <Td>
                  <span className={a.followUpOverdue ? 'text-rose-700 font-semibold' : ''}>{fmtDate(a.follow_up_date)}</span>
                </Td>
                <Td className="max-w-[220px] text-[#4A433C]">
                  {a.notes || '—'}
                  {a.end_reason && <div className="text-[#6A6158]">Ended: {a.end_reason}</div>}
                  {a.change_request && <div className="text-amber-800 font-semibold">Requested: {a.change_request}</div>}
                </Td>
                <Td>
                  <StatusPill status={a.status} />
                </Td>
                <Td>
                  <div className="flex flex-col gap-1">
                    {['active', 'paused'].includes(a.status) && (
                      <>
                        <Button onClick={() => setEditing(a)}>
                          <Pencil className="w-3 h-3" /> Notes
                        </Button>
                        <Button onClick={() => setRequesting(a)} disabled={!!a.change_request} title={a.change_request ? 'A request is already pending' : ''}>
                          Request change
                        </Button>
                      </>
                    )}
                    <Button onClick={() => setHistoryOf(a)}>History</Button>
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
      {editing && <AllocationModal alloc={editing} onClose={() => setEditing(null)} onDone={reload} />}
      {requesting && <ChangeRequestModal alloc={requesting} onClose={() => setRequesting(null)} onDone={reload} />}
      {historyOf && <AllocationHistoryModal alloc={historyOf} onClose={() => setHistoryOf(null)} />}
    </div>
  );
};

const CATEGORY_HELP: Record<string, string> = {
  'College Mentor': 'Academic guidance and overall student progress.',
  'Industry Mentor': 'Technical guidance, project development and industry-oriented learning.',
  'Training Mentor': 'Aptitude, coding, communication and interview preparation.',
  'External Assessor': 'Independent competency evaluation.',
};

export const AllocationHistoryModal: React.FC<{ alloc: any; onClose: () => void }> = ({ alloc, onClose }) => {
  const history: any[] = alloc.history || (() => {
    try {
      return JSON.parse(alloc.history_json || '[]');
    } catch {
      return [];
    }
  })();
  return (
    <Modal title={`Allocation history: ${alloc.student_name}`} onClose={onClose}>
      <div className="text-[11.5px] space-y-1 mb-3 text-[#4A433C]">
        {alloc.mentor_name && (
          <div>
            <b>Mentor:</b> {alloc.mentor_name} ({alloc.mentor_type})
          </div>
        )}
        <div>
          <b>Assignment:</b> {alloc.allocation_type || 'General'} — {alloc.skill_focus || '—'}
        </div>
        <div>
          <b>Period:</b> {fmtDate(alloc.started_at || alloc.created_at, false)} → {alloc.ended_at ? fmtDate(alloc.ended_at, false) : 'present'}
        </div>
      </div>
      {history.length === 0 ? (
        <Empty>No recorded changes (created before history tracking).</Empty>
      ) : (
        <ol className="relative border-l border-[#CFC4B2] ml-2 space-y-3">
          {history.map((h, i) => (
            <li key={i} className="ml-4 text-[11.5px]">
              <span className="absolute -left-1.5 w-3 h-3 rounded-full bg-brand-accent border-2 border-[#FFFAF4]" />
              <div className="font-semibold text-[#17151B]">{h.event}</div>
              <div className="text-[#6A6158]">
                {fmtDate(h.at)} • {h.by} ({String(h.role || '').replace('_', ' ')})
              </div>
              {h.note && <div className="text-[#4A433C]">{h.note}</div>}
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
};

const AllocationModal: React.FC<{ alloc: any; onClose: () => void; onDone: () => void }> = ({ alloc, onClose, onDone }) => {
  const [form, setForm] = useState({ followUpDate: alloc.follow_up_date || '', skillFocus: alloc.skill_focus || '', notes: alloc.notes || '' });
  const { busy, error, run } = useSubmit();
  return (
    <Modal title={`Working notes: ${alloc.student_name}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => post(`/api/mentor/allocations/${alloc.id}`, form, 'PUT'))) {
            onClose();
            onDone();
          }
        }}
      >
        <Field label="Next follow-up">
          <input type="date" value={form.followUpDate.slice(0, 10)} onChange={(e) => setForm({ ...form, followUpDate: e.target.value })} className={inputClass} />
        </Field>
        <Field label="Mentorship focus">
          <input value={form.skillFocus} onChange={(e) => setForm({ ...form, skillFocus: e.target.value })} className={inputClass} />
        </Field>
        <Field label="Notes">
          <textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputClass} />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Save" />
      </form>
    </Modal>
  );
};

const ChangeRequestModal: React.FC<{ alloc: any; onClose: () => void; onDone: () => void }> = ({ alloc, onClose, onDone }) => {
  const [kind, setKind] = useState('Release');
  const [reason, setReason] = useState('');
  const { busy, error, run } = useSubmit();
  return (
    <Modal title={`Request a change: ${alloc.student_name}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => post(`/api/mentor/allocations/${alloc.id}/change-request`, { kind, reason }))) {
            onClose();
            onDone();
          }
        }}
      >
        <div className="text-[11.5px] text-[#4A433C]">The T&P cell is notified and decides. The allocation stays as it is until they act.</div>
        <Field label="What do you need?">
          <select value={kind} onChange={(e) => setKind(e.target.value)} className={inputClass}>
            <option value="Release">Release me from this student</option>
            <option value="Reassign">Reassign to a better-suited mentor</option>
            <option value="Pause">Pause the mentorship</option>
            <option value="Change focus">Change the skill / project focus</option>
            <option value="Other">Other</option>
          </select>
        </Field>
        <Field label="Reason">
          <textarea required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Send request" />
      </form>
    </Modal>
  );
};

// ================================================================================================================
// Learning & Training Management
// ================================================================================================================
export const LearningPage: React.FC<{ filter: Filter }> = () => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/learning'), []);
  const [creating, setCreating] = useState(false);
  const [enrolling, setEnrolling] = useState<any>(null);
  const [editing, setEditing] = useState<any>(null);
  const [progress, setProgress] = useState<any>(null);

  if (loading && !data) return <Loading label="Loading programmes…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;

  return (
    <div className="space-y-6">
      <Panel
        title="Training programmes"
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus className="w-3.5 h-3.5" /> New programme
          </Button>
        }
      >
        {data.programmes.length === 0 ? (
          <Empty>No programmes yet. Create one to run a workshop, sprint or bootcamp for your students.</Empty>
        ) : (
          <div className="space-y-4">
            {data.programmes.map((p: any) => (
              <div key={p.id} className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-3">
                <div className="flex flex-wrap justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold text-[#17151B] flex items-center gap-2">
                      {p.title} <StatusPill status={p.status} />
                    </div>
                    <div className="text-[11px] text-[#6A6158]">
                      {p.skill_area || '—'} • {p.mode || 'Online'} • {fmtDate(p.scheduled_date)} → {p.end_date ? fmtDate(p.end_date) : 'open-ended'}
                    </div>
                    {p.description && <div className="text-[11.5px] text-[#4A433C] mt-1 max-w-2xl">{p.description}</div>}
                  </div>
                  <div className="flex items-start gap-2">
                    <div className="w-40">
                      <div className="text-[10.5px] text-[#6A6158]">
                        Completion • {p.participants_count} participant(s)
                      </div>
                      <Meter value={p.completion_rate} />
                    </div>
                    <Button onClick={() => setEnrolling(p)}>
                      <UserPlus className="w-3.5 h-3.5" /> Enrol
                    </Button>
                    <Button onClick={() => setEditing(p)}>
                      <Pencil className="w-3 h-3" />
                    </Button>
                  </div>
                </div>
                {p.enrollments.length > 0 && (
                  <Table
                    head={
                      <>
                        <Th>Student</Th>
                        <Th>Progress</Th>
                        <Th>Status</Th>
                        <Th>Notes</Th>
                        <Th />
                      </>
                    }
                  >
                    {p.enrollments.map((e: any) => (
                      <tr key={e.id}>
                        <Td>
                          <StudentLink id={e.student_id} name={e.student_name} />
                        </Td>
                        <Td>
                          <Meter value={e.progress} />
                        </Td>
                        <Td>
                          <StatusPill status={e.status} />
                        </Td>
                        <Td className="text-[#4A433C]">{e.notes || '—'}</Td>
                        <Td>
                          <Button onClick={() => setProgress(e)}>Update</Button>
                        </Td>
                      </tr>
                    ))}
                  </Table>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel title="Student learning plans">
        {data.learningPlans.length === 0 ? (
          <Empty>No active students.</Empty>
        ) : (
          <Table
            head={
              <>
                <Th>Student</Th>
                <Th>Learning tasks</Th>
                <Th>Self-directed</Th>
                <Th>Mentor-assigned</Th>
                <Th>Completion</Th>
                <Th>Open skill gaps</Th>
              </>
            }
          >
            {data.learningPlans.map((p: any) => (
              <tr key={p.studentId}>
                <Td>
                  <StudentLink id={p.studentId} name={p.studentName} />
                </Td>
                <Td>{p.total}</Td>
                <Td>{p.selfDirected}</Td>
                <Td>{p.mentorAssigned}</Td>
                <Td>
                  <Meter value={p.total ? (p.completed * 100) / p.total : null} />
                </Td>
                <Td>
                  <div className="flex flex-wrap gap-1">{p.skills.length ? p.skills.map((s: string) => <Pill key={s}>{s}</Pill>) : '—'}</div>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
      {(creating || editing) && <ProgrammeModal programme={editing} onClose={() => (setCreating(false), setEditing(null))} onDone={reload} />}
      {enrolling && <EnrolModal programme={enrolling} onClose={() => setEnrolling(null)} onDone={reload} />}
      {progress && <EnrolmentModal enrolment={progress} onClose={() => setProgress(null)} onDone={reload} />}
    </div>
  );
};

const ProgrammeModal: React.FC<{ programme?: any; onClose: () => void; onDone: () => void }> = ({ programme, onClose, onDone }) => {
  const [form, setForm] = useState({
    title: programme?.title || '',
    skillArea: programme?.skill_area || '',
    scheduledDate: programme?.scheduled_date?.slice(0, 10) || todayIso(),
    endDate: programme?.end_date?.slice(0, 10) || '',
    status: programme?.status || 'planned',
    mode: programme?.mode || 'Online',
    description: programme?.description || '',
    studentIds: [] as number[],
  });
  const { busy, error, run } = useSubmit();
  const set = (k: string, v: any) => setForm({ ...form, [k]: v });
  return (
    <Modal title={programme ? `Edit programme: ${programme.title}` : 'New training programme'} onClose={onClose} wide>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => (programme ? post(`/api/mentor/programmes/${programme.id}`, form, 'PUT') : post('/api/mentor/programmes', form)), programme ? 'Programme updated.' : 'Programme created.')) {
            onClose();
            onDone();
          }
        }}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Title">
            <input required value={form.title} onChange={(e) => set('title', e.target.value)} className={inputClass} />
          </Field>
          <Field label="Skill area">
            <input value={form.skillArea} onChange={(e) => set('skillArea', e.target.value)} className={inputClass} placeholder="e.g. DSA & System Design" />
          </Field>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Field label="Start">
            <input required type="date" value={form.scheduledDate} onChange={(e) => set('scheduledDate', e.target.value)} className={inputClass} />
          </Field>
          <Field label="End">
            <input type="date" value={form.endDate} onChange={(e) => set('endDate', e.target.value)} className={inputClass} />
          </Field>
          <Field label="Mode">
            <select value={form.mode} onChange={(e) => set('mode', e.target.value)} className={inputClass}>
              {['Online', 'Offline', 'Hybrid'].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </Field>
          <Field label="Status">
            <select value={form.status} onChange={(e) => set('status', e.target.value)} className={inputClass}>
              {['planned', 'active', 'completed', 'cancelled'].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Description">
          <textarea rows={3} value={form.description} onChange={(e) => set('description', e.target.value)} className={inputClass} />
        </Field>
        {!programme && (
          <Field label="Enrol students now (optional)">
            <StudentMultiSelect value={form.studentIds} onChange={(v) => set('studentIds', v)} />
          </Field>
        )}
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel={programme ? 'Save' : 'Create programme'} />
      </form>
    </Modal>
  );
};

const EnrolModal: React.FC<{ programme: any; onClose: () => void; onDone: () => void }> = ({ programme, onClose, onDone }) => {
  const [ids, setIds] = useState<number[]>([]);
  const { busy, error, run } = useSubmit();
  const enrolled = new Set(programme.enrollments.map((e: any) => e.student_id));
  return (
    <Modal title={`Enrol students: ${programme.title}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => post(`/api/mentor/programmes/${programme.id}/enrollments`, { studentIds: ids.filter((i) => !enrolled.has(i)) }))) {
            onClose();
            onDone();
          }
        }}
      >
        <StudentMultiSelect value={ids} onChange={setIds} />
        {enrolled.size > 0 && <div className="text-[10.5px] text-[#7E746A]">{enrolled.size} already enrolled; they are skipped.</div>}
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Enrol" />
      </form>
    </Modal>
  );
};

const EnrolmentModal: React.FC<{ enrolment: any; onClose: () => void; onDone: () => void }> = ({ enrolment, onClose, onDone }) => {
  const [form, setForm] = useState({ status: enrolment.status, progress: enrolment.progress, notes: enrolment.notes || '' });
  const { busy, error, run } = useSubmit();
  return (
    <Modal title={`Progress: ${enrolment.student_name}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => post(`/api/mentor/enrollments/${enrolment.id}`, form, 'PUT'))) {
            onClose();
            onDone();
          }
        }}
      >
        <Field label={`Progress: ${form.progress}%`}>
          <input type="range" min={0} max={100} step={5} value={form.progress} onChange={(e) => setForm({ ...form, progress: Number(e.target.value) })} />
        </Field>
        <Field label="Status">
          <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className={inputClass}>
            {['enrolled', 'in_progress', 'completed', 'dropped'].map((s) => (
              <option key={s} value={s}>
                {s.replace('_', ' ')}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Notes">
          <textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputClass} />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Save" />
      </form>
    </Modal>
  );
};
