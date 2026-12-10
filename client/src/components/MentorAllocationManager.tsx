import React, { useMemo, useState } from 'react';
import { ArrowRightLeft, CheckCircle2, History, Pause, Play, Plus, Settings2, Square, UserPlus, XCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from './admin/ui';
import {
  Field,
  FormActions,
  FormError,
  MentorContext,
  Meter,
  Modal,
  Pill,
  SearchInput,
  Segmented,
  StatusPill,
  Table,
  Td,
  Th,
  fmtDate,
  todayIso,
  useSubmit,
} from '../portals/mentor/ui';
import { AllocationHistoryModal } from '../portals/mentor/pages/mentorship';

const post = (path: string, body: any, method = 'POST') => apiRequest(path, { method, body: JSON.stringify(body) });

/**
 * Mentor allocation & assignment management for the T&P Officer / College Admin, and (scoped by the backend to their
 * department and the college policy) the Department Coordinator. Mentors never see this.
 */
export const MentorAllocationManager: React.FC<{ students: any[]; onMessage?: (m: string) => void; onChanged?: () => void }> = ({
  students,
  onMessage,
  onChanged,
}) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/tnp/mentors'), []);
  const [tab, setTab] = useState('mentors');
  const [allocFilter, setAllocFilter] = useState<{ mentorId?: number; status?: string }>({});
  const refresh = () => {
    reload();
    onChanged?.();
  };

  const ctx = { navigate: () => {}, openStudent: () => {}, openSettings: () => {}, notify: (m: string) => onMessage?.(m), can: () => true };
  if (loading && !data) return <Loading label="Loading mentor allocation…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const viewer = data.viewer;
  const pendingRecs = data.allocations.filter((a: any) => a.status === 'recommended').length;
  const changeReqs = data.allocations.filter((a: any) => a.change_request && ['active', 'paused'].includes(a.status)).length;

  return (
    <MentorContext.Provider value={ctx}>
      <div className="space-y-4">
        {!viewer.isOfficer && (
          <div className="p-3 rounded-xl bg-brand/10 border border-brand/30 text-[11.5px] text-[#2D2824]">
            You manage mentor allocation for <b>{viewer.department}</b> students.{' '}
            {viewer.canAssignDirectly
              ? 'You can assign College Mentors of your department directly; other mentors are sent to the T&P cell as recommendations.'
              : 'Your college requires T&P approval: every allocation you make is sent as a recommendation.'}
          </div>
        )}
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { id: 'mentors', label: 'Mentors & workload', count: data.mentors.length },
            { id: 'allocations', label: 'Allocations', count: data.allocations.filter((a: any) => ['active', 'paused'].includes(a.status)).length },
            { id: 'students', label: 'By student' },
            { id: 'assign', label: viewer.isOfficer ? 'Assign' : 'Assign / recommend' },
            ...(pendingRecs || viewer.isOfficer ? [{ id: 'recommendations', label: 'Recommendations', count: pendingRecs }] : []),
            ...(viewer.isOfficer ? [{ id: 'settings', label: 'Profiles & policy' }] : []),
          ]}
        />
        {changeReqs > 0 && viewer.isOfficer && (
          <button
            onClick={() => {
              setAllocFilter({ status: 'requests' });
              setTab('allocations');
            }}
            className="w-full text-left p-3 rounded-xl bg-amber-500/10 border border-amber-600/30 text-[11.5px] text-amber-900 font-semibold cursor-pointer"
          >
            {changeReqs} mentor change request(s) waiting for a decision →
          </button>
        )}

        {tab === 'mentors' && (
          <MentorRoster
            data={data}
            onViewStudents={(id) => {
              setAllocFilter({ mentorId: id, status: 'current' });
              setTab('allocations');
            }}
            onDone={refresh}
          />
        )}
        {tab === 'allocations' && <AllocationsTable key={JSON.stringify(allocFilter)} data={data} initial={allocFilter} onDone={refresh} />}
        {tab === 'students' && <ByStudent data={data} students={students} />}
        {tab === 'assign' && <AssignForm data={data} students={students} onDone={refresh} />}
        {tab === 'recommendations' && <Recommendations data={data} onDone={refresh} />}
        {tab === 'settings' && <ProfilesAndPolicy data={data} onDone={refresh} />}
      </div>
    </MentorContext.Provider>
  );
};

// ----------------------------------------------------------------------------------------------------------------
const MentorRoster: React.FC<{ data: any; onViewStudents: (id: number) => void; onDone: () => void }> = ({ data, onViewStudents, onDone }) => {
  const [category, setCategory] = useState('all');
  const [editing, setEditing] = useState<any>(null);
  const mentors = data.mentors.filter((m: any) => category === 'all' || m.mentor_type === category);
  return (
    <Panel
      title="Mentors & workload"
      actions={
        <Segmented
          value={category}
          onChange={setCategory}
          options={[{ id: 'all', label: 'All' }, ...data.categories.map((c: any) => ({ id: c.name, label: c.name, count: data.mentors.filter((m: any) => m.mentor_type === c.name).length }))]}
        />
      }
    >
      {category !== 'all' && <div className="text-[11px] text-[#6A6158]">{data.categories.find((c: any) => c.name === category)?.description}</div>}
      {mentors.length === 0 ? (
        <Empty>No mentors in this category.</Empty>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {mentors.map((m: any) => (
            <div key={m.id} className={`p-4 rounded-xl border space-y-2 text-[11.5px] ${m.status === 'inactive' ? 'opacity-60 bg-[#EAE3D5]' : 'bg-[#F3EFE7] border-[#DFD7C8]'}`}>
              <div className="flex justify-between gap-2">
                <div>
                  <div className="text-[13px] font-bold text-[#17151B]">{m.name}</div>
                  <div className="text-[#6A6158]">
                    {m.department || '—'} • {m.linkedAccount ? `login: ${m.linkedAccount.name}` : 'no portal login linked'}
                  </div>
                </div>
                <div className="text-right space-y-1">
                  <Pill tone="info">{m.mentor_type}</Pill>
                  {m.status === 'inactive' && <Pill>inactive</Pill>}
                </div>
              </div>
              <div>
                <div className="flex justify-between text-[10.5px] text-[#6A6158]">
                  <span>
                    {m.assignedStudentsCount} / {m.max_capacity} students
                  </span>
                  <span>{m.capacityLeft} places left</span>
                </div>
                <Meter value={m.workloadPct} />
              </div>
              <div className="flex flex-wrap gap-1">
                {m.skills.map((s: string) => (
                  <Pill key={s}>{s}</Pill>
                ))}
              </div>
              {m.overdueFollowUps > 0 && <div className="text-rose-700 font-semibold">{m.overdueFollowUps} overdue follow-up(s)</div>}
              <div className="flex gap-2 justify-end">
                <Button onClick={() => onViewStudents(m.id)}>View students</Button>
                {data.viewer.isOfficer && <Button onClick={() => setEditing(m)}>Edit</Button>}
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && <MentorProfileModal mentor={editing} data={data} onClose={() => setEditing(null)} onDone={onDone} />}
    </Panel>
  );
};

// ----------------------------------------------------------------------------------------------------------------
const AllocationsTable: React.FC<{ data: any; initial: { mentorId?: number; status?: string }; onDone: () => void }> = ({ data, initial, onDone }) => {
  const [status, setStatus] = useState(initial.status || 'current');
  const [mentorId, setMentorId] = useState<string>(initial.mentorId ? String(initial.mentorId) : '');
  const [category, setCategory] = useState('');
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const [acting, setActing] = useState<{ alloc: any; mode: 'pause' | 'resume' | 'complete' | 'reassign' } | null>(null);
  const [historyOf, setHistoryOf] = useState<any>(null);

  const inView = (a: any, v: string) =>
    v === 'all' ||
    (v === 'current' && ['active', 'paused'].includes(a.status)) ||
    (v === 'requests' && a.change_request && ['active', 'paused'].includes(a.status)) ||
    (v === 'recommended' && a.status === 'recommended') ||
    (v === 'ended' && ['completed', 'reassigned', 'declined'].includes(a.status));
  const base = data.allocations.filter(
    (a: any) =>
      (!mentorId || String(a.mentor_id) === mentorId) &&
      (!category || a.mentor_type === category) &&
      (!type || (a.allocation_type || 'General') === type) &&
      (!q || `${a.student_name} ${a.roll_no} ${a.mentor_name} ${a.skill_focus}`.toLowerCase().includes(q.toLowerCase())),
  );
  const shown = base.filter((a: any) => inView(a, status));

  return (
    <Panel
      title="Allocations"
      actions={
        <>
          <SearchInput value={q} onChange={setQ} placeholder="Student, mentor, focus…" />
          <select value={mentorId} onChange={(e) => setMentorId(e.target.value)} className={inputClass}>
            <option value="">All mentors</option>
            {data.mentors.map((m: any) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <select value={category} onChange={(e) => setCategory(e.target.value)} className={inputClass}>
            <option value="">All categories</option>
            {data.categories.map((c: any) => (
              <option key={c.name}>{c.name}</option>
            ))}
          </select>
          <select value={type} onChange={(e) => setType(e.target.value)} className={inputClass}>
            <option value="">All types</option>
            {data.allocationTypes.map((t: string) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </>
      }
    >
      <Segmented
        value={status}
        onChange={setStatus}
        options={[
          { id: 'current', label: 'Current' },
          { id: 'requests', label: 'Change requests' },
          { id: 'recommended', label: 'Recommended' },
          { id: 'ended', label: 'Ended' },
          { id: 'all', label: 'All history' },
        ].map((o) => ({ ...o, count: base.filter((a: any) => inView(a, o.id)).length }))}
      />
      {shown.length === 0 ? (
        <Empty>No allocations in this view.</Empty>
      ) : (
        <Table
          head={
            <>
              <Th>Student</Th>
              <Th>Mentor</Th>
              <Th>Assignment</Th>
              <Th>Period</Th>
              <Th>Assigned by</Th>
              <Th>Status</Th>
              <Th />
            </>
          }
        >
          {shown.map((a: any) => (
            <tr key={a.id}>
              <Td>
                <b className="text-[#17151B]">{a.student_name}</b>
                <div className="text-[10.5px] text-[#7E746A]">
                  {a.roll_no} • {a.branch} • readiness {a.readiness_score}%
                </div>
              </Td>
              <Td>
                {a.mentor_name}
                <div className="text-[10.5px] text-[#7E746A]">{a.mentor_type}</div>
              </Td>
              <Td className="max-w-[220px]">
                <Pill tone="info">{a.allocation_type || 'General'}</Pill> {a.skill_focus}
                {a.programme && <div className="text-[10.5px] text-[#7E746A]">{a.programme}</div>}
                {a.change_request && <div className="text-amber-800 font-semibold text-[11px]">Mentor asks: {a.change_request}</div>}
                {a.end_reason && <div className="text-[10.5px] text-[#6A6158]">Reason: {a.end_reason}</div>}
              </Td>
              <Td>
                {fmtDate(a.startedAt, false)}
                {a.ended_at && <div className="text-[10.5px] text-[#7E746A]">to {fmtDate(a.ended_at, false)}</div>}
                {a.followUpOverdue && <div className="text-[10.5px] text-rose-700 font-semibold">follow-up overdue</div>}
              </Td>
              <Td>
                {a.assignedByName || '—'}
                {a.recommendedByName && <div className="text-[10.5px] text-[#7E746A]">recommended by {a.recommendedByName}</div>}
              </Td>
              <Td>
                <StatusPill status={a.status} />
              </Td>
              <Td>
                <div className="flex flex-col gap-1">
                  {a.status === 'active' && (
                    <>
                      <Button onClick={() => setActing({ alloc: a, mode: 'reassign' })}>
                        <ArrowRightLeft className="w-3 h-3" /> Reassign
                      </Button>
                      <Button onClick={() => setActing({ alloc: a, mode: 'pause' })}>
                        <Pause className="w-3 h-3" /> Pause
                      </Button>
                      <Button onClick={() => setActing({ alloc: a, mode: 'complete' })}>
                        <Square className="w-3 h-3" /> End
                      </Button>
                    </>
                  )}
                  {a.status === 'paused' && (
                    <>
                      <Button onClick={() => setActing({ alloc: a, mode: 'resume' })}>
                        <Play className="w-3 h-3" /> Resume
                      </Button>
                      <Button onClick={() => setActing({ alloc: a, mode: 'complete' })}>
                        <Square className="w-3 h-3" /> End
                      </Button>
                    </>
                  )}
                  <Button onClick={() => setHistoryOf(a)}>
                    <History className="w-3 h-3" /> History
                  </Button>
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {acting && <AllocationActionModal data={data} {...acting} onClose={() => setActing(null)} onDone={onDone} />}
      {historyOf && <AllocationHistoryModal alloc={historyOf} onClose={() => setHistoryOf(null)} />}
    </Panel>
  );
};

const AllocationActionModal: React.FC<{ data: any; alloc: any; mode: 'pause' | 'resume' | 'complete' | 'reassign'; onClose: () => void; onDone: () => void }> = ({
  data,
  alloc,
  mode,
  onClose,
  onDone,
}) => {
  const [reason, setReason] = useState(mode === 'reassign' && alloc.change_request ? `Mentor request — ${alloc.change_request}` : '');
  const [mentorId, setMentorId] = useState('');
  const [override, setOverride] = useState(false);
  const { busy, error, run } = useSubmit();
  const title = { pause: 'Pause allocation', resume: 'Resume allocation', complete: 'End allocation', reassign: 'Reassign student' }[mode];
  const candidates = data.mentors.filter((m: any) => m.id !== alloc.mentor_id && m.status !== 'inactive' && (data.viewer.isOfficer || m.assignableByMe));
  const chosen = data.mentors.find((m: any) => String(m.id) === mentorId);

  return (
    <Modal title={`${title}: ${alloc.student_name}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await run(() =>
            mode === 'reassign'
              ? post(`/api/tnp/allocations/${alloc.id}/reassign`, { mentorId: Number(mentorId), reason, overrideCapacity: override })
              : post(`/api/tnp/allocations/${alloc.id}`, { status: { pause: 'paused', resume: 'active', complete: 'completed' }[mode], reason, overrideCapacity: override }, 'PUT'),
          );
          if (ok) {
            onClose();
            onDone();
          }
        }}
      >
        <div className="text-[11.5px] text-[#4A433C]">
          Currently: {alloc.mentor_name} ({alloc.mentor_type}) • {alloc.allocation_type || 'General'}: {alloc.skill_focus}
        </div>
        {mode === 'reassign' && (
          <Field label="New mentor" hint="The current allocation is closed as 'reassigned' and kept in the history.">
            <select required value={mentorId} onChange={(e) => setMentorId(e.target.value)} className={inputClass}>
              <option value="">Choose…</option>
              {candidates.map((m: any) => (
                <option key={m.id} value={m.id} disabled={m.capacityLeft <= 0 && !data.viewer.isOfficer}>
                  {m.name} ({m.mentor_type}) — {m.capacityLeft} places left
                </option>
              ))}
            </select>
          </Field>
        )}
        {chosen && chosen.capacityLeft <= 0 && <div className="text-[11px] text-rose-700">{chosen.name} is at capacity.</div>}
        {mode !== 'resume' && (
          <Field label="Reason (kept in the allocation history; the mentor is notified)">
            <textarea required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} />
          </Field>
        )}
        {data.viewer.isOfficer && (mode === 'reassign' || mode === 'resume') && (
          <label className="flex items-center gap-2 text-[11.5px]">
            <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /> Override capacity if the mentor is full
          </label>
        )}
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel={title} danger={mode === 'complete'} />
      </form>
    </Modal>
  );
};

// ----------------------------------------------------------------------------------------------------------------
const ByStudent: React.FC<{ data: any; students: any[] }> = ({ data, students }) => {
  const [q, setQ] = useState('');
  const [only, setOnly] = useState('all');
  const scoped = data.viewer.isOfficer ? students : students.filter((s) => String(s.branch).toLowerCase() === String(data.viewer.department).toLowerCase());
  const byStudent = useMemo(() => {
    const map: Record<number, any[]> = {};
    data.allocations.filter((a: any) => ['active', 'paused'].includes(a.status)).forEach((a: any) => (map[a.student_id] ||= []).push(a));
    return map;
  }, [data]);
  const rows = scoped.filter(
    (s) =>
      (!q || `${s.name} ${s.roll_no}`.toLowerCase().includes(q.toLowerCase())) &&
      (only === 'all' || (only === 'none' ? !(byStudent[s.id] || []).length : (byStudent[s.id] || []).length > 1)),
  );
  return (
    <Panel
      title="Mentors by student"
      actions={
        <>
          <SearchInput value={q} onChange={setQ} placeholder="Student…" />
          <Segmented
            value={only}
            onChange={setOnly}
            options={[
              { id: 'all', label: 'All', count: scoped.length },
              { id: 'none', label: 'No mentor', count: scoped.filter((s) => !(byStudent[s.id] || []).length).length },
              { id: 'multi', label: 'Several mentors', count: scoped.filter((s) => (byStudent[s.id] || []).length > 1).length },
            ]}
          />
        </>
      }
    >
      {rows.length === 0 ? (
        <Empty>No students in this view.</Empty>
      ) : (
        <Table
          head={
            <>
              <Th>Student</Th>
              <Th>Readiness</Th>
              <Th>Mentors (category • type • focus)</Th>
            </>
          }
        >
          {rows.map((s) => (
            <tr key={s.id}>
              <Td>
                <b className="text-[#17151B]">{s.name}</b>
                <div className="text-[10.5px] text-[#7E746A]">
                  {s.roll_no} • {s.branch}
                </div>
              </Td>
              <Td>
                <Meter value={s.readiness_score} />
              </Td>
              <Td>
                {(byStudent[s.id] || []).length === 0 ? (
                  <span className="text-rose-700 font-semibold">No mentor assigned</span>
                ) : (
                  <div className="space-y-0.5">
                    {byStudent[s.id].map((a: any) => (
                      <div key={a.id} className="text-[11px]">
                        <b>{a.mentor_name}</b> <span className="text-[#6A6158]">{a.mentor_type}</span> • <Pill tone="info">{a.allocation_type || 'General'}</Pill> {a.skill_focus}
                        {a.status === 'paused' && <Pill>paused</Pill>}
                      </div>
                    ))}
                  </div>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </Panel>
  );
};

// ----------------------------------------------------------------------------------------------------------------
const AssignForm: React.FC<{ data: any; students: any[]; onDone: () => void }> = ({ data, students, onDone }) => {
  const viewer = data.viewer;
  const [form, setForm] = useState({
    mentorId: '',
    studentIds: [] as number[],
    allocationType: 'General',
    skillFocus: '',
    programme: '',
    followUpDate: todayIso(14),
    notes: '',
    recommend: false,
    overrideCapacity: false,
  });
  const [q, setQ] = useState('');
  const { busy, error, run } = useSubmit();
  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));
  const mentor = data.mentors.find((m: any) => String(m.id) === form.mentorId);
  const eligible = viewer.isOfficer ? students : students.filter((s) => String(s.branch).toLowerCase() === String(viewer.department).toLowerCase());
  const shownStudents = eligible.filter((s) => !q || `${s.name} ${s.roll_no}`.toLowerCase().includes(q.toLowerCase()));
  const direct = viewer.isOfficer || (viewer.canAssignDirectly && mentor?.assignableByMe && !form.recommend);
  const over = mentor && direct && form.studentIds.length > mentor.capacityLeft;

  return (
    <Panel title={viewer.isOfficer ? 'Assign a mentor' : 'Assign or recommend a mentor'}>
      <form
        className="grid grid-cols-1 lg:grid-cols-2 gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await run(() => post('/api/tnp/mentors/allocate', { ...form, mentorId: Number(form.mentorId) }));
          if (ok) {
            setForm((f) => ({ ...f, studentIds: [], notes: '' }));
            onDone();
          }
        }}
      >
        <div className="space-y-3">
          <Field label="Mentor">
            <select required value={form.mentorId} onChange={(e) => set('mentorId', e.target.value)} className={inputClass}>
              <option value="">Choose a mentor…</option>
              {data.categories.map((c: any) => (
                <optgroup key={c.name} label={c.name}>
                  {data.mentors
                    .filter((m: any) => m.mentor_type === c.name && m.status !== 'inactive')
                    .map((m: any) => (
                      <option key={m.id} value={m.id}>
                        {m.name} • {m.department || '—'} • {m.capacityLeft}/{m.max_capacity} free{!viewer.isOfficer && !m.assignableByMe ? ' (recommend only)' : ''}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </Field>
          {mentor && (
            <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-[11.5px] space-y-1">
              <div>
                <b>{mentor.mentor_type}:</b> {data.categories.find((c: any) => c.name === mentor.mentor_type)?.description}
              </div>
              <Meter value={mentor.workloadPct} />
              <div className="text-[#6A6158]">
                {mentor.assignedStudentsCount} of {mentor.max_capacity} places used • expertise: {mentor.skills.join(', ') || '—'}
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Assignment type">
              <select value={form.allocationType} onChange={(e) => set('allocationType', e.target.value)} className={inputClass}>
                {data.allocationTypes.map((t: string) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </Field>
            <Field label="Follow-up date">
              <input type="date" value={form.followUpDate} onChange={(e) => set('followUpDate', e.target.value)} className={inputClass} />
            </Field>
          </div>
          <Field
            label={form.allocationType === 'General' ? 'Focus (optional)' : `${form.allocationType} the mentor is responsible for`}
            hint="e.g. 'SQL', 'Capstone e-commerce API', 'Aptitude bootcamp'. Several mentors can hold different focuses for the same student."
          >
            <input required={form.allocationType !== 'General'} value={form.skillFocus} onChange={(e) => set('skillFocus', e.target.value)} className={inputClass} />
          </Field>
          <Field label="Programme (optional)">
            <input value={form.programme} onChange={(e) => set('programme', e.target.value)} className={inputClass} placeholder="e.g. Placement Acceleration 2027" />
          </Field>
          <Field label="Notes">
            <textarea rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} className={inputClass} />
          </Field>
          {!viewer.isOfficer && (
            <label className="flex items-center gap-2 text-[11.5px]">
              <input type="checkbox" checked={form.recommend || !direct} disabled={!direct && !form.recommend} onChange={(e) => set('recommend', e.target.checked)} />
              Send as a recommendation for T&P approval
            </label>
          )}
          {viewer.isOfficer && (
            <label className="flex items-center gap-2 text-[11.5px]">
              <input type="checkbox" checked={form.overrideCapacity} onChange={(e) => set('overrideCapacity', e.target.checked)} /> Override capacity
            </label>
          )}
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] font-semibold text-[#4A433C]">
              Students ({form.studentIds.length} selected{mentor ? `, ${mentor.capacityLeft} places left` : ''})
            </div>
            <SearchInput value={q} onChange={setQ} placeholder="Filter students…" />
          </div>
          <div className="max-h-80 overflow-y-auto rounded-xl border border-[#CFC4B2] bg-[#F3EFE7] p-2 space-y-0.5">
            {shownStudents.length === 0 && <div className="text-[11px] text-[#7E746A] p-2">No students.</div>}
            {shownStudents.map((s) => (
              <label key={s.id} className="flex items-center gap-2 text-[11.5px] px-1.5 py-1 rounded hover:bg-[#EAE3D5] cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.studentIds.includes(s.id)}
                  onChange={(e) => set('studentIds', e.target.checked ? [...form.studentIds, s.id] : form.studentIds.filter((x) => x !== s.id))}
                />
                <span className="flex-1">
                  {s.name} <span className="text-[#7E746A]">({s.roll_no}, {s.branch})</span>
                </span>
                <span className="text-[10.5px] text-[#6A6158]">{s.readiness_score}%</span>
              </label>
            ))}
          </div>
          {over && !form.overrideCapacity && <div className="text-[11px] text-rose-700">This exceeds the mentor's remaining capacity.</div>}
          <FormError error={error} />
          <div className="flex justify-end">
            <Button type="submit" variant="primary" busy={busy} disabled={!form.mentorId || !form.studentIds.length}>
              <UserPlus className="w-3.5 h-3.5" /> {direct ? 'Assign' : 'Send recommendation'} ({form.studentIds.length})
            </Button>
          </div>
        </div>
      </form>
    </Panel>
  );
};

// ----------------------------------------------------------------------------------------------------------------
const Recommendations: React.FC<{ data: any; onDone: () => void }> = ({ data, onDone }) => {
  const recs = data.allocations.filter((a: any) => a.status === 'recommended');
  const [deciding, setDeciding] = useState<{ alloc: any; decision: 'approve' | 'decline' } | null>(null);
  return (
    <Panel title="Recommendations awaiting approval">
      {recs.length === 0 ? (
        <Empty>No pending recommendations.</Empty>
      ) : (
        <div className="space-y-2">
          {recs.map((a: any) => {
            const mentor = data.mentors.find((m: any) => m.id === a.mentor_id);
            return (
              <div key={a.id} className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-[11.5px] flex flex-wrap justify-between gap-3">
                <div>
                  <b className="text-[#17151B]">{a.student_name}</b> ({a.branch}) → <b>{a.mentor_name}</b> <span className="text-[#6A6158]">{a.mentor_type}</span>
                  <div>
                    <Pill tone="info">{a.allocation_type || 'General'}</Pill> {a.skill_focus} {a.notes && <span className="text-[#6A6158]">• {a.notes}</span>}
                  </div>
                  <div className="text-[10.5px] text-[#7E746A]">
                    Recommended by {a.recommendedByName || '—'} on {fmtDate(a.created_at, false)} • mentor has {mentor?.capacityLeft ?? '?'} places left
                  </div>
                </div>
                {data.viewer.isOfficer ? (
                  <div className="flex gap-2 items-start">
                    <Button onClick={() => setDeciding({ alloc: a, decision: 'decline' })}>
                      <XCircle className="w-3.5 h-3.5" /> Decline
                    </Button>
                    <Button variant="primary" onClick={() => setDeciding({ alloc: a, decision: 'approve' })}>
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                    </Button>
                  </div>
                ) : (
                  <Pill tone="warn">Awaiting T&P</Pill>
                )}
              </div>
            );
          })}
        </div>
      )}
      {deciding && <DecideModal {...deciding} onClose={() => setDeciding(null)} onDone={onDone} />}
    </Panel>
  );
};

const DecideModal: React.FC<{ alloc: any; decision: 'approve' | 'decline'; onClose: () => void; onDone: () => void }> = ({ alloc, decision, onClose, onDone }) => {
  const [note, setNote] = useState('');
  const [override, setOverride] = useState(false);
  const { busy, error, run } = useSubmit();
  return (
    <Modal title={`${decision === 'approve' ? 'Approve' : 'Decline'}: ${alloc.mentor_name} → ${alloc.student_name}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => post(`/api/tnp/allocations/${alloc.id}/decide`, { decision, note, overrideCapacity: override }))) {
            onClose();
            onDone();
          }
        }}
      >
        <Field label={decision === 'decline' ? 'Reason (sent to the coordinator)' : 'Note (optional)'}>
          <textarea required={decision === 'decline'} rows={3} value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </Field>
        {decision === 'approve' && (
          <label className="flex items-center gap-2 text-[11.5px]">
            <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /> Override capacity if the mentor is full
          </label>
        )}
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel={decision === 'approve' ? 'Approve' : 'Decline'} danger={decision === 'decline'} />
      </form>
    </Modal>
  );
};

// ----------------------------------------------------------------------------------------------------------------
const ProfilesAndPolicy: React.FC<{ data: any; onDone: () => void }> = ({ data, onDone }) => {
  const [creating, setCreating] = useState(false);
  const { busy, run } = useSubmit();
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <Panel title={<><Settings2 className="w-4 h-4" /> Department coordinator policy</>}>
        <label className="flex items-start gap-2 text-[11.5px]">
          <input
            type="checkbox"
            disabled={busy}
            checked={data.policy.deptCoordinatorsCanAssign}
            onChange={async (e) => {
              const v = e.target.checked;
              if (await run(() => post('/api/tnp/mentor-policy', { deptCoordinatorsCanAssign: v }, 'PUT'), 'Policy saved.')) onDone();
            }}
          />
          <span>
            <b>Department Coordinators may assign College Mentors of their own department directly.</b>
            <br />
            When off, every coordinator allocation becomes a recommendation that the T&P cell approves. Coordinators can always recommend; mentors never allocate.
          </span>
        </label>
      </Panel>
      <Panel
        title="Mentor profiles"
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus className="w-3.5 h-3.5" /> Add mentor profile
          </Button>
        }
      >
        <div className="text-[11.5px] text-[#4A433C]">
          A mentor profile needs a linked portal login before the mentor can use the Mentor workspace. Mentor logins without a profile:
        </div>
        {data.unlinkedMentorAccounts.length === 0 ? (
          <div className="text-[11px] text-[#7E746A]">None. Every mentor login has a profile.</div>
        ) : (
          <ul className="text-[11.5px] list-disc pl-5">
            {data.unlinkedMentorAccounts.map((u: any) => (
              <li key={u.id}>
                {u.name} ({u.email})
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {creating && <MentorProfileModal data={data} onClose={() => setCreating(false)} onDone={onDone} />}
    </div>
  );
};

const MentorProfileModal: React.FC<{ mentor?: any; data: any; onClose: () => void; onDone: () => void }> = ({ mentor, data, onClose, onDone }) => {
  const [form, setForm] = useState({
    name: mentor?.name || '',
    email: mentor?.email || '',
    mentorType: mentor?.mentor_type || 'College Mentor',
    department: mentor?.department || '',
    maxCapacity: mentor?.max_capacity || 15,
    skills: (mentor?.skills || []).join(', '),
    status: mentor?.status || 'active',
    userId: mentor?.user_id ? String(mentor.user_id) : '',
  });
  const { busy, error, run } = useSubmit();
  const set = (k: string, v: any) => setForm({ ...form, [k]: v });
  const accounts = [...(mentor?.linkedAccount ? [{ id: mentor.linkedAccount.id, name: mentor.linkedAccount.name, email: '' }] : []), ...data.unlinkedMentorAccounts];
  return (
    <Modal title={mentor ? `Edit mentor: ${mentor.name}` : 'Add mentor profile'} onClose={onClose} wide>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const body = {
            ...form,
            maxCapacity: Number(form.maxCapacity),
            skills: form.skills.split(',').map((s: string) => s.trim()).filter(Boolean),
            userId: form.userId ? Number(form.userId) : null,
          };
          if (await run(() => (mentor ? post(`/api/tnp/mentors/${mentor.id}`, body, 'PUT') : post('/api/tnp/mentors', body)), mentor ? 'Mentor updated.' : 'Mentor profile created.')) {
            onClose();
            onDone();
          }
        }}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {!mentor && (
            <>
              <Field label="Name">
                <input value={form.name} onChange={(e) => set('name', e.target.value)} className={inputClass} placeholder="Defaults to the linked login's name" />
              </Field>
              <Field label="Email">
                <input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} className={inputClass} />
              </Field>
            </>
          )}
          <Field label="Mentor category">
            <select value={form.mentorType} onChange={(e) => set('mentorType', e.target.value)} className={inputClass}>
              {data.categories.map((c: any) => (
                <option key={c.name}>{c.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Department">
            <input value={form.department} onChange={(e) => set('department', e.target.value)} className={inputClass} placeholder="e.g. CSE" />
          </Field>
          <Field label="Maximum students">
            <input type="number" min={1} max={200} value={form.maxCapacity} onChange={(e) => set('maxCapacity', e.target.value)} className={inputClass} />
          </Field>
          <Field label="Portal login">
            <select value={form.userId} onChange={(e) => set('userId', e.target.value)} className={inputClass}>
              <option value="">Not linked</option>
              {accounts.map((u: any) => (
                <option key={u.id} value={u.id}>
                  {u.name} {u.email && `(${u.email})`}
                </option>
              ))}
            </select>
          </Field>
          {mentor && (
            <Field label="Status">
              <select value={form.status} onChange={(e) => set('status', e.target.value)} className={inputClass}>
                <option value="active">Active</option>
                <option value="inactive">Inactive (no new allocations)</option>
              </select>
            </Field>
          )}
        </div>
        <div className="text-[11px] text-[#6A6158]">{data.categories.find((c: any) => c.name === form.mentorType)?.description}</div>
        <Field label="Expertise (comma-separated)">
          <input value={form.skills} onChange={(e) => set('skills', e.target.value)} className={inputClass} />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel={mentor ? 'Save' : 'Create profile'} />
      </form>
    </Modal>
  );
};
