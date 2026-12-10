import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Eye, LayoutList, ListPlus, Paperclip, Pencil, Plus, RotateCcw, Trash2, Undo2, Users } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import { Deadline, Outcomes, ResourceList, STAGE_LABEL, STAGE_TONE, TaskRecord, TaskStageBadge } from '../../../components/tasks/TaskParts';
import {
  Field,
  Filter,
  FormActions,
  FormError,
  Meter,
  Modal,
  Pill,
  SearchInput,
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
  useConfirm,
  useSubmit,
  ListView,
  SortTh,
} from '../ui';

const post = (path: string, body: any, method = 'POST') => apiRequest(path, { method, body: JSON.stringify(body) });

const VIEWS = [
  { id: 'review', label: 'To review', test: (t: any) => t.awaitingReview },
  { id: 'active', label: 'Open', test: (t: any) => ['pending', 'in_progress', 'needs_revision', 'overdue'].includes(t.stage) },
  { id: 'overdue', label: 'Overdue', test: (t: any) => t.stage === 'overdue' },
  { id: 'revision', label: 'Awaiting resubmission', test: (t: any) => t.status === 'needs_revision' },
  { id: 'completed', label: 'Completed', test: (t: any) => t.stage === 'completed' },
  { id: 'cancelled', label: 'Cancelled', test: (t: any) => t.stage === 'cancelled' },
  { id: 'all', label: 'All', test: () => true },
];

// ================================================================================================================
// Mentorship Tasks
// ================================================================================================================
export const TasksPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/tasks'), []);
  const initialView = filter.status === 'submitted' ? 'review' : filter.status || 'review';
  const [view, setView] = useState<string>(VIEWS.some((v) => v.id === initialView) ? initialView : 'all');
  const [layout, setLayout] = useState<'tasks' | 'assignments'>('tasks');
  const [mine, setMine] = useState<boolean>(!!filter.mine);
  const [q, setQ] = useState('');
  const [studentId, setStudentId] = useState<string>(filter.studentId ? String(filter.studentId) : '');
  const [group, setGroup] = useState<any>(null);
  const [composing, setComposing] = useState<boolean>(!!filter.compose);
  const [reviewing, setReviewing] = useState<any>(null);
  const [viewing, setViewing] = useState<any>(filter.taskId ? { id: Number(filter.taskId) } : null);
  const [editing, setEditing] = useState<any>(null);
  const [reopening, setReopening] = useState<any>(null);

  if (loading && !data) return <Loading label="Loading tasks…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const tasks: any[] = data.tasks;
  const base = tasks.filter(
    (t) =>
      (!mine || t.assignedByMe) &&
      (!studentId || String(t.student_id) === studentId) &&
      (!group || group.taskIds.includes(t.id)) &&
      (!q || `${t.title} ${t.skill_name} ${t.student_name}`.toLowerCase().includes(q.toLowerCase())),
  );
  const test = VIEWS.find((v) => v.id === view)?.test || (() => true);
  const shown = base.filter(test).sort((a, b) => {
    if (view === 'review') return String(a.submitted_at || '').localeCompare(String(b.submitted_at || ''));   // oldest waiting first
    return String(a.due_date || '').localeCompare(String(b.due_date || ''));
  });
  const assignments: any[] = (data.assignments || []).filter(
    (g: any) => !q || `${g.title} ${g.skillName}`.toLowerCase().includes(q.toLowerCase()),
  );
  const studentName = studentId ? tasks.find((t) => String(t.student_id) === studentId)?.student_name : null;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          ['To review', tasks.filter((t) => t.awaitingReview).length, 'review', 'warn'],
          ['Open', tasks.filter((t) => ['pending', 'in_progress', 'needs_revision', 'overdue'].includes(t.stage)).length, 'active', 'info'],
          ['Overdue', tasks.filter((t) => t.stage === 'overdue').length, 'overdue', 'bad'],
          ['Awaiting resubmission', tasks.filter((t) => t.status === 'needs_revision').length, 'revision', 'warn'],
          ['Completed', tasks.filter((t) => t.stage === 'completed').length, 'completed', 'good'],
        ].map(([label, value, id, tone]) => (
          <button
            key={id as string}
            onClick={() => {
              setLayout('tasks');
              setView(id as string);
            }}
            className={`text-left p-3.5 rounded-2xl border transition cursor-pointer ${
              view === id && layout === 'tasks' ? 'bg-[#FFFAF4] border-brand shadow-sm' : 'bg-[#FFFAF4] border-[#DFD7C8] hover:border-brand'
            }`}
          >
            <div className="text-[11px] text-[#6A6158] font-medium">{label}</div>
            <div className={`dashboard-metric mt-0.5 ${tone === 'bad' && Number(value) ? 'text-rose-700' : 'text-[#17151B]'}`}>{value as number}</div>
          </button>
        ))}
      </div>

      <Panel
        title="Mentorship tasks"
        actions={
          <>
            <SearchInput value={q} onChange={setQ} placeholder="Task, skill, student…" />
            <label className="flex items-center gap-1.5 text-[11.5px] text-[#4A433C]">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Assigned by me
            </label>
            <Button variant="primary" onClick={() => setComposing(true)}>
              <ListPlus className="w-3.5 h-3.5" /> Assign task
            </Button>
          </>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented
            value={layout}
            onChange={(v) => setLayout(v as any)}
            options={[
              { id: 'tasks', label: 'Student tasks' },
              { id: 'assignments', label: 'Assignments & progress', count: (data.assignments || []).length },
            ]}
          />
          <div className="flex flex-wrap gap-2">
            {studentId && (
              <button onClick={() => setStudentId('')} className="text-[11px] text-brand-ink font-semibold cursor-pointer">
                Student: {studentName || 'selected'} ✕
              </button>
            )}
            {group && (
              <button onClick={() => setGroup(null)} className="text-[11px] text-brand-ink font-semibold cursor-pointer">
                Assignment: {group.title} ✕
              </button>
            )}
          </div>
        </div>

        {layout === 'assignments' ? (
          assignments.length === 0 ? (
            <Empty>You have not assigned any tasks yet.</Empty>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {assignments.map((g) => (
                <AssignmentCard
                  key={g.key}
                  group={g}
                  onOpen={() => {
                    setGroup(g);
                    setView('all');
                    setLayout('tasks');
                  }}
                />
              ))}
            </div>
          )
        ) : (
          <>
            <Segmented
              value={view}
              onChange={setView}
              options={VIEWS.map((v) => ({ id: v.id, label: v.label, count: base.filter(v.test).length }))}
            />
            {shown.length === 0 ? (
              <Empty>{view === 'review' ? 'No submissions are waiting for your review.' : 'No tasks in this view.'}</Empty>
            ) : (
              <ListView items={shown} accessors={{ title: (t: any) => t.title, student: (t: any) => t.student_name, due: (t: any) => t.due_date, status: (t: any) => t.stage || t.status }}>
                {(lv) => (
                  <>
              <Table
                head={
                  <>
                    <SortTh label="Task" column="title" sort={lv.sort} onSort={lv.toggle} />
                    <SortTh label="Student" column="student" sort={lv.sort} onSort={lv.toggle} />
                    <SortTh label="Deadline" column="due" sort={lv.sort} onSort={lv.toggle} />
                    <SortTh label="Status" column="status" sort={lv.sort} onSort={lv.toggle} />
                    <Th>Latest submission</Th>
                    <Th />
                  </>
                }
              >
                {lv.items.map((t) => (
                  <tr key={t.id}>
                    <Td>
                      <button onClick={() => setViewing(t)} className="font-semibold text-[#17151B] hover:text-brand-ink text-left cursor-pointer">
                        {t.title}
                      </button>
                      <div className="text-[10.5px] text-[#7E746A]">
                        {t.skill_name} • {String(t.task_type).replace('_', ' ')} •{' '}
                        {t.assignedByMe ? 'assigned by you' : t.mentor_id ? `by ${t.mentorName || 'another mentor'}` : 'student learning path'}
                        {t.priority === 'High' && <span className="ml-1 text-rose-700 font-semibold">• High priority</span>}
                      </div>
                    </Td>
                    <Td>
                      <StudentLink id={t.student_id} name={t.student_name} />
                    </Td>
                    <Td>
                      <Deadline task={t} />
                    </Td>
                    <Td>
                      <TaskStageBadge task={t} />
                      {t.attempts > 1 && <div className="text-[10.5px] text-[#7E746A] mt-0.5">attempt {t.attempts}</div>}
                    </Td>
                    <Td className="max-w-[240px]">
                      {t.latestSubmission ? (
                        <div className="space-y-0.5">
                          <div className="text-[11px] text-[#4A433C]">
                            {relative(t.latestSubmission.submitted_at)}
                            {t.latestSubmission.late ? <span className="ml-1 text-rose-700 font-semibold">late</span> : null}
                          </div>
                          {t.latestSubmission.submission_note && <div className="text-[10.5px] text-[#6A6158] truncate">“{t.latestSubmission.submission_note}”</div>}
                          {t.latestSubmission.file_url && (
                            <div className="text-[10.5px] text-[#6A6158] inline-flex items-center gap-1">
                              <Paperclip className="w-3 h-3" /> file attached
                            </div>
                          )}
                          {t.score != null && t.stage === 'completed' && <div className="text-[10.5px] font-semibold text-[#17151B]">Score {t.score}/100</div>}
                        </div>
                      ) : (
                        <span className="text-[11px] text-[#7E746A]">—</span>
                      )}
                    </Td>
                    <Td>
                      <div className="flex flex-col gap-1 items-start">
                        {t.awaitingReview && t.studentActive && (
                          <Button variant="primary" onClick={() => setReviewing(t)}>
                            Review
                          </Button>
                        )}
                        <Button onClick={() => setViewing(t)}>
                          <Eye className="w-3 h-3" /> Details
                        </Button>
                        {t.assignedByMe && t.studentActive && !['completed', 'cancelled'].includes(t.status) && (
                          <Button onClick={() => setEditing(t)}>
                            <Pencil className="w-3 h-3" /> Edit
                          </Button>
                        )}
                        {t.assignedByMe && t.studentActive && t.status === 'cancelled' && (
                          <Button onClick={() => setReopening(t)}>
                            <Undo2 className="w-3 h-3" /> Reopen
                          </Button>
                        )}
                      </div>
                    </Td>
                  </tr>
                ))}
              </Table>
                  {lv.pager}
                </>
              )}
              </ListView>
            )}
          </>
        )}
      </Panel>

      {composing && <TaskModal initialStudent={filter.studentId} types={data.taskTypes} onClose={() => setComposing(false)} onDone={reload} />}
      {editing && <TaskModal task={editing} types={data.taskTypes} onClose={() => setEditing(null)} onDone={reload} />}
      {reviewing && <ReviewModal taskId={reviewing.id} onClose={() => setReviewing(null)} onDone={reload} />}
      {viewing && (
        <TaskDetailModal
          taskId={viewing.id}
          onClose={() => setViewing(null)}
          onReview={(t) => {
            setViewing(null);
            setReviewing(t);
          }}
        />
      )}
      {reopening && <ReopenModal task={reopening} onClose={() => setReopening(null)} onDone={reload} />}
    </div>
  );
};

const AssignmentCard: React.FC<{ group: any; onOpen: () => void }> = ({ group: g, onOpen }) => {
  const c = g.counts;
  const chips = ['pending', 'in_progress', 'overdue', 'submitted', 'under_review', 'needs_revision', 'completed', 'cancelled'].filter((k) => c[k]);
  return (
    <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-sm font-bold text-[#17151B]">{g.title}</div>
          <div className="text-[10.5px] text-[#7E746A]">
            {g.skillName} • {String(g.taskType).replace('_', ' ')} • assigned {fmtDate(g.assignedAt, false)} • due {fmtDate(g.dueDate, false)}
          </div>
        </div>
        <Pill tone="info">
          <Users className="w-3 h-3" /> {g.students}
        </Pill>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="text-[10.5px] text-[#6A6158] mb-1">Submitted {g.submittedPct}%</div>
          <Meter value={g.submittedPct} />
        </div>
        <div>
          <div className="text-[10.5px] text-[#6A6158] mb-1">Completed {g.completedPct}%</div>
          <Meter value={g.completedPct} />
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {chips.map((k) => (
          <Pill key={k} tone={STAGE_TONE[k]}>
            {STAGE_LABEL[k]} {c[k]}
          </Pill>
        ))}
      </div>
      <Button onClick={onOpen}>
        <LayoutList className="w-3 h-3" /> View student tasks
      </Button>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------------------
// Create / edit
// ---------------------------------------------------------------------------------------------------------------
type Resource = { kind: 'link' | 'file'; title: string; url?: string; fileUrl?: string; fileName?: string };

const ResourceEditor: React.FC<{ value: Resource[]; onChange: (v: Resource[]) => void }> = ({ value, onChange }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const update = (i: number, patch: Partial<Resource>) => onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-2">
      {value.map((r, i) => (
        <div key={i} className="flex flex-wrap md:flex-nowrap items-center gap-2">
          <input
            value={r.title}
            onChange={(e) => update(i, { title: e.target.value })}
            placeholder="Title"
            className={`${inputClass} md:w-56`}
          />
          {r.kind === 'file' ? (
            <span className="flex-1 inline-flex items-center gap-1 text-[11.5px] text-[#4A433C]">
              <Paperclip className="w-3.5 h-3.5" /> {r.fileName || 'Uploaded file'}
            </span>
          ) : (
            <input
              value={r.url || ''}
              onChange={(e) => update(i, { url: e.target.value })}
              placeholder="https://…"
              className={`${inputClass} flex-1`}
            />
          )}
          <button type="button" aria-label="Remove resource" onClick={() => onChange(value.filter((_, j) => j !== i))} className="p-1.5 rounded-lg text-[#6A6158] hover:bg-[#EAE3D5] cursor-pointer">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => onChange([...value, { kind: 'link', title: '', url: '' }])}>
          <Plus className="w-3 h-3" /> Add link
        </Button>
        <Button type="button" busy={uploading} onClick={() => fileRef.current?.click()}>
          <Paperclip className="w-3 h-3" /> Upload file
        </Button>
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.txt,.md"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            setUploading(true);
            setError('');
            try {
              const fd = new FormData();
              fd.append('file', file);
              const res = await apiRequest('/api/mentor/task-resources', { method: 'POST', body: fd });
              onChange([...value, { kind: 'file', title: file.name, fileUrl: res.fileUrl, fileName: res.fileName }]);
            } catch (err: any) {
              setError(err?.message || 'Upload failed.');
            } finally {
              setUploading(false);
            }
          }}
        />
      </div>
      <div className="text-[10.5px] text-[#7E746A]">Files: PDF, images, Word, text — up to 5 MB. Only the students on this task can open them.</div>
      {error && <div className="text-[11px] text-rose-700">{error}</div>}
    </div>
  );
};

export const TaskModal: React.FC<{ task?: any; initialStudent?: number; types: string[]; onClose: () => void; onDone: () => void }> = ({
  task,
  initialStudent,
  types,
  onClose,
  onDone,
}) => {
  const [form, setForm] = useState({
    studentIds: initialStudent ? [Number(initialStudent)] : ([] as number[]),
    title: task?.title || '',
    skillName: task?.skill_name || '',
    taskType: task?.task_type || 'practice',
    priority: task?.priority || 'Medium',
    startDate: task?.start_date?.slice(0, 10) || todayIso(),
    dueDate: task?.due_date?.slice(0, 10) || todayIso(7),
    description: task?.description || '',
    expectedOutcomes: task?.expected_outcomes || '',
    resources: (task?.resources || []) as Resource[],
  });
  const { busy, error, setError, run } = useSubmit();
  const { confirm, dialog } = useConfirm();
  const set = (k: string, v: any) => setForm({ ...form, [k]: v });
  return (
    <Modal title={task ? `Edit task: ${task.title}` : 'Assign mentorship task'} onClose={onClose} wide>
      {dialog}
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!task && form.studentIds.length === 0) {
            setError('Choose at least one student.');
            return;
          }
          const body = { ...form, resources: form.resources.filter((r) => r.fileUrl || (r.url || '').trim()) };
          const ok = await run(() => (task ? post(`/api/mentor/tasks/${task.id}`, body, 'PUT') : post('/api/mentor/tasks', body)));
          if (ok) {
            onClose();
            onDone();
          }
        }}
      >
        {!task && (
          <Field label="Students" hint="Select several students to give them the same task; each gets their own copy to submit.">
            <StudentMultiSelect value={form.studentIds} onChange={(v) => set('studentIds', v)} />
          </Field>
        )}
        <Field label="Title">
          <input required value={form.title} onChange={(e) => set('title', e.target.value)} className={inputClass} placeholder="e.g. Build a REST API with pagination" />
        </Field>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <Field label="Skill / competency">
            <input required value={form.skillName} onChange={(e) => set('skillName', e.target.value)} className={inputClass} placeholder="e.g. SQL" />
          </Field>
          <Field label="Type">
            <select value={form.taskType} onChange={(e) => set('taskType', e.target.value)} className={inputClass} disabled={!!task}>
              {types.map((t) => (
                <option key={t} value={t}>
                  {t.replace('_', ' ')}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Priority">
            <select value={form.priority} onChange={(e) => set('priority', e.target.value)} className={inputClass}>
              {['Low', 'Medium', 'High'].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </Field>
          <Field label="Start date" hint="When students should begin.">
            <input type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} className={inputClass} />
          </Field>
          <Field label="Submission deadline">
            <input required type="date" min={task ? undefined : todayIso()} value={form.dueDate} onChange={(e) => set('dueDate', e.target.value)} className={inputClass} />
          </Field>
        </div>
        <Field label="Instructions">
          <textarea required rows={5} value={form.description} onChange={(e) => set('description', e.target.value)} className={inputClass} placeholder="What to do, what to submit and how it will be checked." />
        </Field>
        <Field label="Expected learning outcomes" hint="One outcome per line.">
          <textarea rows={3} value={form.expectedOutcomes} onChange={(e) => set('expectedOutcomes', e.target.value)} className={inputClass} placeholder={'Write correct multi-table joins\nExplain an EXPLAIN plan'} />
        </Field>
        <Field label="Learning resources & reference material">
          <ResourceEditor value={form.resources} onChange={(v) => set('resources', v)} />
        </Field>
        <FormError error={error} />
        <div className="flex justify-between items-center">
          {task ? (
            <Button
              type="button"
              onClick={async () => {
                const reason = await confirm({
                  title: 'Cancel task',
                  message: `Cancel "${task.title}"? The student is told and can no longer submit. Submissions and reviews so far are kept, and the task can be reopened later.`,
                  confirmLabel: 'Cancel task',
                  danger: true,
                  reasonLabel: 'Reason shown to the student',
                });
                if (reason === null) return;
                if (await run(() => post(`/api/mentor/tasks/${task.id}`, { status: 'cancelled', reason }, 'PUT'), 'Task cancelled.')) {
                  onClose();
                  onDone();
                }
              }}
            >
              Cancel task
            </Button>
          ) : (
            <span />
          )}
          <FormActions onCancel={onClose} busy={busy} submitLabel={task ? 'Save changes' : 'Assign'} />
        </div>
      </form>
    </Modal>
  );
};

const ReopenModal: React.FC<{ task: any; onClose: () => void; onDone: () => void }> = ({ task, onClose, onDone }) => {
  const [due, setDue] = useState(todayIso(7));
  const { busy, error, run } = useSubmit();
  return (
    <Modal title={`Reopen: ${task.title}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => post(`/api/mentor/tasks/${task.id}`, { status: 'reopen', dueDate: due }, 'PUT'))) {
            onClose();
            onDone();
          }
        }}
      >
        <Field label="New submission deadline">
          <input required type="date" min={todayIso()} value={due} onChange={(e) => setDue(e.target.value)} className={inputClass} />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Reopen task" />
      </form>
    </Modal>
  );
};

// ---------------------------------------------------------------------------------------------------------------
// Detail & review
// ---------------------------------------------------------------------------------------------------------------
const TaskHeader: React.FC<{ task: any }> = ({ task }) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-[#4A433C] pb-3 border-b border-[#DFD7C8]">
    <span>
      <b>Student:</b> <StudentLink id={task.student_id} name={task.student_name} />
    </span>
    <span>
      <b>Skill:</b> {task.skill_name}
    </span>
    <span className="inline-flex items-center gap-1">
      <b>Status:</b> <TaskStageBadge task={task} />
    </span>
    <span className="inline-flex items-center gap-1">
      <b>Deadline:</b> <Deadline task={task} />
    </span>
    <span className="inline-flex items-center gap-1">
      <b>Priority:</b> <StatusPill status={task.priority || 'Medium'} />
    </span>
    {task.start_date && (
      <span>
        <b>Start:</b> {fmtDate(task.start_date, false)}
      </span>
    )}
    <span>
      <b>Assigned:</b> {fmtDate(task.assigned_at || task.created_at, false)} {task.mentorName ? `by ${task.mentorName}` : '(learning path)'}
    </span>
  </div>
);

const TaskDetailModal: React.FC<{ taskId: number; onClose: () => void; onReview: (t: any) => void }> = ({ taskId, onClose, onReview }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/mentor/tasks/${taskId}`), [taskId]);
  const task = data?.task;
  return (
    <Modal title={task ? task.title : 'Task'} onClose={onClose} wide>
      {loading && !data ? (
        <Loading label="Loading task…" />
      ) : error && !data ? (
        <ErrorNote message={error} onRetry={reload} />
      ) : (
        <div className="space-y-4">
          <TaskHeader task={task} />
          <TaskRecord task={task} />
          {task.awaitingReview && task.studentActive && (
            <div className="flex justify-end">
              <Button variant="primary" onClick={() => onReview(task)}>
                Review this submission
              </Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};

const ReviewModal: React.FC<{ taskId: number; onClose: () => void; onDone: () => void }> = ({ taskId, onClose, onDone }) => {
  const [task, setTask] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [corrections, setCorrections] = useState('');
  const [score, setScore] = useState('');
  const [newDue, setNewDue] = useState('');
  const { busy, error, run } = useSubmit();
  const started = useRef(false);

  useEffect(() => {
    (async () => {
      try {
        let t = (await apiRequest(`/api/mentor/tasks/${taskId}`)).task;
        if (t.status === 'submitted' && !started.current) {
          // Opening the review is the mentor beginning it: the student now sees "Under Review".
          started.current = true;
          await apiRequest(`/api/mentor/tasks/${taskId}/start-review`, { method: 'POST' });
          t = (await apiRequest(`/api/mentor/tasks/${taskId}`)).task;
          onDone();
        }
        setTask(t);
      } catch (err: any) {
        setLoadError(err?.message || 'Could not load the submission.');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);

  const submit = async (decision: 'approve' | 'revise') => {
    const body = { decision, feedback, corrections, score: score === '' ? null : Number(score), newDueDate: decision === 'revise' ? newDue || null : null };
    if (await run(() => post(`/api/mentor/tasks/${taskId}/review`, body))) {
      onClose();
      onDone();
    }
  };

  return (
    <Modal title={task ? `Review: ${task.title}` : 'Review submission'} onClose={onClose} wide>
      {loadError ? (
        <ErrorNote message={loadError} />
      ) : !task ? (
        <Loading label="Opening submission…" />
      ) : (
        <div className="space-y-4">
          <TaskHeader task={task} />
          <details className="rounded-xl border border-[#DFD7C8] bg-[#F3EFE7] p-3">
            <summary className="text-[11.5px] font-semibold text-[#17151B] cursor-pointer">Task instructions, outcomes & resources</summary>
            <div className="mt-3 space-y-3">
              <div className="text-[12px] text-[#17151B] whitespace-pre-wrap">{task.description}</div>
              <Outcomes text={task.expected_outcomes} />
              <ResourceList resources={task.resources || []} />
            </div>
          </details>
          <TaskRecord task={task} showInstructions={false} />
          {task.awaitingReview ? (
            <div className="p-4 rounded-2xl border border-brand/40 bg-[#FFFAF4] space-y-3">
              <div className="text-[12px] font-bold text-[#17151B]">Your review of attempt {task.attempts}</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <Field label="Feedback to the student">
                  <textarea rows={4} value={feedback} onChange={(e) => setFeedback(e.target.value)} className={inputClass} placeholder="What was good, what to improve." />
                </Field>
                <Field label="Corrections required" hint="Specific changes needed before you can approve. Needed to request a resubmission (or give feedback).">
                  <textarea rows={4} value={corrections} onChange={(e) => setCorrections(e.target.value)} className={inputClass} placeholder={'Use a composite index on (student_id, created_at)\nAdd the EXPLAIN output to the README'} />
                </Field>
                <Field label="Score (0–100, optional)">
                  <input type="number" min={0} max={100} value={score} onChange={(e) => setScore(e.target.value)} className={inputClass} />
                </Field>
                <Field label="New deadline for the resubmission (optional)">
                  <input type="date" min={todayIso()} value={newDue} onChange={(e) => setNewDue(e.target.value)} className={inputClass} />
                </Field>
              </div>
              <FormError error={error} />
              <div className="flex flex-wrap justify-end gap-2">
                <Button onClick={() => submit('revise')} busy={busy}>
                  <RotateCcw className="w-3.5 h-3.5" /> Request resubmission
                </Button>
                <Button variant="primary" onClick={() => submit('approve')} busy={busy}>
                  <CheckCircle2 className="w-3.5 h-3.5" /> Approve & complete
                </Button>
              </div>
            </div>
          ) : (
            <div className="text-[11.5px] text-[#6A6158]">This task is no longer awaiting review ({task.statusLabel}).</div>
          )}
        </div>
      )}
    </Modal>
  );
};
