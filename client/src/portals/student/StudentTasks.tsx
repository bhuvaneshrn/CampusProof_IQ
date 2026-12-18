import React, { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardList, Eye, Paperclip, Play, RefreshCw, Send, Sparkles, UserRound } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Button, Empty, ErrorNote, Loading, inputClass, useApi } from '../../components/admin/ui';
import { LearningOutcomesPanel } from '../../components/LearningOutcomesPanel';
import { Deadline, Outcomes, ResourceList, TaskRecord, TaskStageBadge } from '../../components/tasks/TaskParts';
import { Field, Meter, Modal, Pill, Segmented, StatusPill, fmtDate, relative } from '../mentor/ui';

const VIEWS = [
  { id: 'todo', label: 'To do', test: (t: any) => ['pending', 'in_progress', 'overdue', 'needs_revision'].includes(t.stage) },
  { id: 'revision', label: 'Corrections requested', test: (t: any) => t.status === 'needs_revision' },
  { id: 'review', label: 'With mentor', test: (t: any) => t.awaitingReview },
  { id: 'completed', label: 'Completed', test: (t: any) => t.stage === 'completed' },
  { id: 'all', label: 'All', test: () => true },
];

/** Student side of mentorship tasks: see what is assigned, start, submit with evidence, read reviews, resubmit. */
export const StudentTasksPage: React.FC<{ onToast: (msg: string) => void; onChanged: () => void; onGenerate: () => Promise<void>; mode?: 'tasks' | 'path' }> = ({
  mode = 'tasks',
  onToast,
  onChanged,
  onGenerate,
}) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/student/tasks'), []);
  const [view, setView] = useState('todo');
  const [opened, setOpened] = useState<any>(null);
  const [submitting, setSubmitting] = useState<any>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [generating, setGenerating] = useState(false);

  if (loading && !data) return <Loading label="Loading your tasks…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  // Mentor-assigned tasks and the skill-gap learning path are two views of the same records (a path task has no mentor).
  const tasks: any[] = (data.tasks as any[]).filter((t) => (mode === 'path' ? !t.mentorName : !!t.mentorName));
  const done = tasks.filter((t) => t.stage === 'completed').length;
  const summary = {
    ...data.summary,
    open: tasks.filter((t) => ['pending', 'in_progress', 'overdue', 'needs_revision'].includes(t.stage)).length,
    overdue: tasks.filter((t) => t.stage === 'overdue').length,
    revisionRequested: tasks.filter((t) => t.status === 'needs_revision').length,
    awaitingReview: tasks.filter((t) => t.awaitingReview).length,
    completed: done,
    total: tasks.length,
    completionPct: tasks.length ? Math.round((done / tasks.length) * 100) : 0,
  };
  const test = VIEWS.find((v) => v.id === view)?.test || (() => true);
  const order: Record<string, number> = { overdue: 0, needs_revision: 1, in_progress: 2, pending: 3, submitted: 4, under_review: 5, completed: 6, cancelled: 7 };
  const shown = tasks
    .filter(test)
    .sort((a, b) => (order[a.stage] ?? 9) - (order[b.stage] ?? 9) || String(a.due_date || '').localeCompare(String(b.due_date || '')));
  const refresh = () => {
    reload();
    onChanged();
  };

  const start = async (t: any) => {
    setBusyId(t.id);
    try {
      const res = await apiRequest(`/api/student/tasks/${t.id}/start`, { method: 'POST' });
      onToast(res.message);
      refresh();
    } catch (err: any) {
      onToast(err?.message || 'Could not start the task.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-[#17151B]">{mode === 'path' ? 'Learning path' : 'Learning tasks'}</h3>
          <p className="text-xs text-[#6A6158]">
            {mode === 'path'
              ? 'A recommended sequence generated from your skill gaps. Complete the steps in order and track your progress.'
              : 'Tasks assigned to you by your mentors. Submit your work here; your mentor reviews it.'}
          </p>
        </div>
        <Button
          busy={generating}
          onClick={async () => {
            setGenerating(true);
            try {
              await onGenerate();
              reload();
            } finally {
              setGenerating(false);
            }
          }}
        >
          <Sparkles className="w-3.5 h-3.5" /> {mode === 'path' ? 'Build my learning path from my skill gap' : 'Suggest tasks from my skill gap'}
        </Button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <SummaryTile label="To do" value={summary.open} hint={summary.overdue ? `${summary.overdue} overdue` : 'none overdue'} bad={summary.overdue > 0} />
        <SummaryTile label="Corrections requested" value={summary.revisionRequested} hint="resubmit these" warn={summary.revisionRequested > 0} />
        <SummaryTile label="With your mentor" value={summary.awaitingReview} hint="submitted / under review" />
        <SummaryTile label="Completed" value={`${summary.completed}/${summary.total}`} hint={summary.onTimePct != null ? `${summary.onTimePct}% on time` : 'no completions yet'} />
        <div className="p-3.5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
          <div className="text-[11px] text-[#6A6158] font-medium">Progress</div>
          <div className="dashboard-metric text-[#17151B] mt-0.5">{summary.completionPct}%</div>
          <Meter value={summary.completionPct} />
          <div className="text-[10.5px] text-[#7E746A] mt-1">{summary.averageScore != null ? `Average mentor score ${summary.averageScore}` : 'No scored reviews yet'}</div>
        </div>
      </div>

      {mode === 'path' && <LearningOutcomesPanel />}

      <Segmented value={view} onChange={setView} options={VIEWS.map((v) => ({ id: v.id, label: v.label, count: tasks.filter(v.test).length }))} />

      {shown.length === 0 ? (
        <Empty>{view === 'todo' ? (mode === 'path' ? 'No learning path yet. Build one from your skill gap above.' : 'Nothing to do right now. New tasks from your mentor will appear here.') : 'No tasks in this view.'}</Empty>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {shown.map((t) => (
            <TaskCard
              key={t.id}
              task={t}
              busy={busyId === t.id}
              onStart={() => start(t)}
              onSubmit={() => setSubmitting(t)}
              onOpen={() => setOpened(t)}
            />
          ))}
        </div>
      )}

      {opened && (
        <Modal title={opened.title} onClose={() => setOpened(null)} wide>
          <div className="space-y-4">
            <TaskMeta task={opened} />
            <TaskRecord task={opened} />
            <div className="flex justify-end gap-2">
              {opened.canStart && (
                <Button
                  onClick={() => {
                    setOpened(null);
                    start(opened);
                  }}
                >
                  <Play className="w-3.5 h-3.5" /> Start task
                </Button>
              )}
              {opened.canSubmit && (
                <Button
                  variant="primary"
                  onClick={() => {
                    setSubmitting(opened);
                    setOpened(null);
                  }}
                >
                  <Send className="w-3.5 h-3.5" /> {submitLabel(opened)}
                </Button>
              )}
            </div>
          </div>
        </Modal>
      )}
      {submitting && (
        <SubmitModal
          task={submitting}
          onClose={() => setSubmitting(null)}
          onDone={(msg) => {
            onToast(msg);
            setSubmitting(null);
            refresh();
          }}
        />
      )}
    </div>
  );
};

const SummaryTile: React.FC<{ label: string; value: React.ReactNode; hint: string; bad?: boolean; warn?: boolean }> = ({ label, value, hint, bad, warn }) => (
  <div className="p-3.5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8]">
    <div className="text-[11px] text-[#6A6158] font-medium">{label}</div>
    <div className="dashboard-metric text-[#17151B] mt-0.5">{value}</div>
    <div className={`text-[10.5px] ${bad ? 'text-rose-700 font-semibold' : warn ? 'text-amber-700 font-semibold' : 'text-[#7E746A]'}`}>{hint}</div>
  </div>
);

function submitLabel(t: any) {
  if (t.status === 'needs_revision') return 'Resubmit corrected work';
  if (t.status === 'submitted') return 'Replace submission';
  return 'Submit work';
}

const TaskMeta: React.FC<{ task: any }> = ({ task: t }) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-[#4A433C] pb-3 border-b border-[#DFD7C8]">
    <span className="inline-flex items-center gap-1">
      <b>Status:</b> <TaskStageBadge task={t} />
    </span>
    <span className="inline-flex items-center gap-1">
      <b>Deadline:</b> <Deadline task={t} />
    </span>
    {t.start_date && (
      <span>
        <b>Start:</b> {fmtDate(t.start_date, false)}
      </span>
    )}
    <span>
      <b>Skill:</b> {t.skill_name}
    </span>
    <span className="inline-flex items-center gap-1">
      <b>Priority:</b> <StatusPill status={t.priority || 'Medium'} />
    </span>
    <span>
      <b>From:</b> {t.mentorName || 'Your learning path'}
    </span>
  </div>
);

const TaskCard: React.FC<{ task: any; busy: boolean; onStart: () => void; onSubmit: () => void; onOpen: () => void }> = ({
  task: t,
  busy,
  onStart,
  onSubmit,
  onOpen,
}) => {
  const latest = t.latestSubmission;
  const needsFix = t.status === 'needs_revision' && latest;
  return (
    <div className={`p-5 rounded-2xl bg-[#FFFAF4] border space-y-3 ${t.stage === 'overdue' ? 'border-rose-600/40' : needsFix ? 'border-amber-600/40' : 'border-[#DFD7C8]'}`}>
      <div className="flex justify-between items-start gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] uppercase px-2 py-0.5 rounded bg-brand/12 text-brand-ink">{t.skill_name}</span>
            {t.priority === 'High' && <Pill tone="bad">High priority</Pill>}
          </div>
          <h4 className="text-sm font-bold text-[#17151B] mt-1.5">{t.title}</h4>
          <div className="text-[11px] text-[#6A6158] inline-flex items-center gap-1 mt-0.5">
            {t.mentorName ? (
              <>
                <UserRound className="w-3 h-3" /> {t.mentorName}
              </>
            ) : (
              <>
                <ClipboardList className="w-3 h-3" /> Learning path
              </>
            )}{' '}
            • {String(t.task_type || '').replace('_', ' ')}
          </div>
        </div>
        <TaskStageBadge task={t} />
      </div>

      {t.description && <p className="text-xs text-[#4A433C] line-clamp-3 whitespace-pre-wrap">{t.description}</p>}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#6A6158]">
        <span className="inline-flex items-center gap-1">
          Deadline: <Deadline task={t} />
        </span>
        {t.resources?.length > 0 && (
          <span className="inline-flex items-center gap-1">
            <Paperclip className="w-3 h-3" /> {t.resources.length} resource{t.resources.length === 1 ? '' : 's'}
          </span>
        )}
        {t.attempts > 0 && <span>{t.attempts} submission{t.attempts === 1 ? '' : 's'}</span>}
      </div>

      {needsFix && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-600/30 space-y-1">
          <div className="text-[11px] font-bold text-amber-800 inline-flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5" /> Your mentor asked for corrections
          </div>
          {latest.feedback && <div className="text-[11.5px] text-[#17151B] whitespace-pre-wrap">{latest.feedback}</div>}
          {latest.corrections && <div className="text-[11.5px] text-[#17151B] whitespace-pre-wrap">{latest.corrections}</div>}
        </div>
      )}
      {t.stage === 'completed' && (
        <div className="p-3 rounded-xl bg-brand-accent/10 border border-brand-accent/35 space-y-1">
          <div className="text-[11px] font-bold text-brand-accent-ink inline-flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" /> Approved {t.reviewed_at ? relative(t.reviewed_at) : ''}
            {t.score != null && ` • ${t.score}/100`}
          </div>
          {latest?.feedback && <div className="text-[11.5px] text-[#17151B] whitespace-pre-wrap">{latest.feedback}</div>}
        </div>
      )}
      {t.awaitingReview && latest && (
        <div className="text-[11px] text-[#6A6158]">
          Attempt {latest.attempt_no} submitted {relative(latest.submitted_at)}
          {t.stage === 'under_review' ? ' — your mentor is reviewing it.' : ' — waiting for your mentor.'}
        </div>
      )}
      {t.stage === 'cancelled' && <div className="text-[11px] text-[#6A6158]">This task was cancelled by your mentor.</div>}

      <div className="flex flex-wrap gap-2 pt-1">
        {t.canStart && (
          <Button busy={busy} onClick={onStart}>
            <Play className="w-3.5 h-3.5" /> Start
          </Button>
        )}
        {t.canSubmit && (
          <Button variant="primary" onClick={onSubmit}>
            {t.status === 'needs_revision' ? <RefreshCw className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />} {submitLabel(t)}
          </Button>
        )}
        <Button onClick={onOpen}>
          <Eye className="w-3.5 h-3.5" /> Details & history
        </Button>
      </div>
    </div>
  );
};

const SubmitModal: React.FC<{ task: any; onClose: () => void; onDone: (msg: string) => void }> = ({ task: t, onClose, onDone }) => {
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const latest = t.latestSubmission;
  return (
    <Modal title={`${submitLabel(t)}: ${t.title}`} onClose={onClose} wide>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!url.trim() && !note.trim() && !file) {
            setError('Add a link, upload a file, or describe what you did.');
            return;
          }
          setBusy(true);
          setError('');
          try {
            const fd = new FormData();
            fd.append('submissionUrl', url.trim());
            fd.append('submissionNote', note.trim());
            if (file) fd.append('file', file);
            const res = await apiRequest(`/api/student/tasks/${t.id}/submit`, { method: 'POST', body: fd });
            onDone(res.late ? `${res.message} (submitted after the deadline)` : res.message);
          } catch (err: any) {
            setError(err?.message || 'Submission failed.');
          } finally {
            setBusy(false);
          }
        }}
      >
        {t.status === 'needs_revision' && latest && (latest.feedback || latest.corrections) && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-600/30 text-[11.5px] space-y-1">
            <div className="font-bold text-amber-800">Corrections from your mentor (attempt {latest.attempt_no})</div>
            {latest.feedback && <div className="whitespace-pre-wrap">{latest.feedback}</div>}
            {latest.corrections && <div className="whitespace-pre-wrap">{latest.corrections}</div>}
          </div>
        )}
        {t.status === 'submitted' && (
          <div className="p-3 rounded-xl bg-brand/10 border border-brand/30 text-[11.5px]">
            Your mentor has not started reviewing yet. This new attempt replaces the previous one; the earlier attempt stays in your history.
          </div>
        )}
        {t.stage === 'overdue' && (
          <div className="p-3 rounded-xl bg-rose-600/10 border border-rose-600/30 text-[11.5px] text-rose-700">
            The deadline has passed. You can still submit; it will be marked as late.
          </div>
        )}
        <details className="rounded-xl border border-[#DFD7C8] bg-[#F3EFE7] p-3">
          <summary className="text-[11.5px] font-semibold text-[#17151B] cursor-pointer">Instructions, expected outcomes & resources</summary>
          <div className="mt-3 space-y-3">
            <div className="text-[12px] text-[#17151B] whitespace-pre-wrap">{t.description}</div>
            <Outcomes text={t.expected_outcomes} />
            <ResourceList resources={t.resources || []} />
          </div>
        </details>
        <Field label="Link to your work" hint="GitHub repository, deployed app, document link…">
          <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} className={inputClass} placeholder="https://github.com/you/project" />
        </Field>
        <Field label="What you did">
          <textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} placeholder="Summary of your work, decisions, what you changed after feedback…" />
        </Field>
        <Field label="Supporting evidence (optional)" hint="PDF, image, Word or text file up to 5 MB.">
          <div className="flex items-center gap-2">
            <Button type="button" onClick={() => fileRef.current?.click()}>
              <Paperclip className="w-3.5 h-3.5" /> {file ? 'Change file' : 'Choose file'}
            </Button>
            <span className="text-[11.5px] text-[#4A433C] font-normal">{file ? file.name : 'No file chosen'}</span>
            {file && (
              <button type="button" onClick={() => setFile(null)} className="text-[11px] text-brand-ink cursor-pointer">
                remove
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.txt,.md"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
          </div>
        </Field>
        {error && (
          <div role="alert" className="p-2.5 rounded-lg bg-rose-600/10 border border-rose-600/30 text-[11.5px] text-rose-700">
            {error}
          </div>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={busy}>
            <Send className="w-3.5 h-3.5" /> {submitLabel(t)}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
