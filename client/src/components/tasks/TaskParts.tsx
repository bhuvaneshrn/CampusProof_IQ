import React from 'react';
import { CheckCircle2, Clock, FileText, Link2, MessageSquareText, RotateCcw, Send } from 'lucide-react';
import { ProtectedFileLink } from '../ProtectedFileLink';
import { Pill, Tone, fmtDate, relative } from '../../portals/mentor/ui';

/** Shared by the mentor Tasks module and the student Learning Tasks page. The backend sends `stage` and `statusLabel`. */
export const STAGE_TONE: Record<string, Tone> = {
  pending: 'neutral',
  in_progress: 'info',
  submitted: 'info',
  under_review: 'warn',
  needs_revision: 'warn',
  completed: 'good',
  overdue: 'bad',
  cancelled: 'neutral',
};

export const STAGE_LABEL: Record<string, string> = {
  pending: 'Assigned',
  in_progress: 'In Progress',
  submitted: 'Submitted',
  under_review: 'Under Review',
  needs_revision: 'Revision Requested',
  completed: 'Completed',
  overdue: 'Overdue',
  cancelled: 'Cancelled',
};

/** For task rows that come without `stage` (e.g. the student dashboard summary). */
export function stageOf(task: any): string {
  if (task.stage) return task.stage;
  const open = ['pending', 'in_progress', 'needs_revision'].includes(task.status);
  const due = String(task.due_date || '').slice(0, 10);
  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return open && due && due < iso ? 'overdue' : task.status || 'pending';
}

export const TaskStageBadge: React.FC<{ task: any }> = ({ task }) => {
  const stage = stageOf(task);
  return <Pill tone={STAGE_TONE[stage] || 'neutral'}>{task.statusLabel && task.stage ? task.statusLabel : STAGE_LABEL[stage] || stage}</Pill>;
};

export const Deadline: React.FC<{ task: any }> = ({ task }) => {
  const stage = stageOf(task);
  const open = ['pending', 'in_progress', 'needs_revision', 'overdue'].includes(stage);
  const days: number | null = task.daysLeft ?? null;
  return (
    <span className="inline-flex flex-col">
      <span className={stage === 'overdue' ? 'text-rose-700 font-semibold' : ''}>{fmtDate(task.due_date, false)}</span>
      {open && days !== null && (
        <span className={`text-[10.5px] ${days < 0 ? 'text-rose-700' : days <= 2 ? 'text-amber-700' : 'text-[#7E746A]'}`}>
          {days < 0 ? `${-days} day${days === -1 ? '' : 's'} overdue` : days === 0 ? 'due today' : `${days} day${days === 1 ? '' : 's'} left`}
        </span>
      )}
    </span>
  );
};

export const ResourceList: React.FC<{ resources: any[]; empty?: string }> = ({ resources, empty = 'No resources attached.' }) =>
  !resources?.length ? (
    <div className="text-[11px] text-[#7E746A]">{empty}</div>
  ) : (
    <ul className="space-y-1.5">
      {resources.map((r, i) => (
        <li key={i} className="flex items-center gap-2 text-[11.5px]">
          {r.kind === 'file' ? <FileText className="w-3.5 h-3.5 text-[#6A6158] shrink-0" /> : <Link2 className="w-3.5 h-3.5 text-[#6A6158] shrink-0" />}
          {r.kind === 'file' ? (
            <ProtectedFileLink fileUrl={r.fileUrl} label={r.title || r.fileName || 'Attachment'} className="text-brand-ink font-semibold hover:underline cursor-pointer text-left" />
          ) : (
            <a href={r.url} target="_blank" rel="noreferrer noopener" className="text-brand-ink font-semibold hover:underline break-all">
              {r.title || r.url}
            </a>
          )}
        </li>
      ))}
    </ul>
  );

export const Outcomes: React.FC<{ text?: string | null }> = ({ text }) => {
  const lines = String(text || '')
    .split('\n')
    .map((l) => l.replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean);
  if (!lines.length) return <div className="text-[11px] text-[#7E746A]">No outcomes listed.</div>;
  return (
    <ul className="space-y-1">
      {lines.map((l, i) => (
        <li key={i} className="flex gap-1.5 text-[11.5px] text-[#4A433C]">
          <CheckCircle2 className="w-3.5 h-3.5 text-brand-accent-ink mt-0.5 shrink-0" /> {l}
        </li>
      ))}
    </ul>
  );
};

const SUB_TONE: Record<string, Tone> = {
  submitted: 'info',
  under_review: 'warn',
  approved: 'good',
  revision_requested: 'warn',
  superseded: 'neutral',
};
const SUB_LABEL: Record<string, string> = {
  submitted: 'Awaiting review',
  under_review: 'Under review',
  approved: 'Approved',
  revision_requested: 'Resubmission requested',
  superseded: 'Replaced before review',
};

/** One submission attempt with its own review. */
export const AttemptCard: React.FC<{ sub: any; current?: boolean }> = ({ sub, current }) => (
  <div className={`p-3 rounded-xl border space-y-2 ${current ? 'bg-[#FFFAF4] border-brand/40' : 'bg-[#F3EFE7] border-[#DFD7C8]'}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="text-[11.5px] font-bold text-[#17151B]">
        Attempt {sub.attempt_no}
        {current && <span className="ml-1.5 text-[10px] font-semibold text-brand-ink">latest</span>}
      </div>
      <div className="flex items-center gap-1.5">
        {sub.late ? <Pill tone="bad">Late</Pill> : null}
        <Pill tone={SUB_TONE[sub.status] || 'neutral'}>{SUB_LABEL[sub.status] || sub.status}</Pill>
      </div>
    </div>
    <div className="text-[10.5px] text-[#7E746A]">Submitted {fmtDate(sub.submitted_at)}{sub.legacy ? ' (recorded before attempt history)' : ''}</div>
    {sub.submission_url && (
      <a href={sub.submission_url} target="_blank" rel="noreferrer noopener" className="block text-[11.5px] text-brand-ink font-semibold break-all hover:underline">
        {sub.submission_url}
      </a>
    )}
    {sub.file_url && <ProtectedFileLink fileUrl={sub.file_url} label={sub.file_name || 'Supporting evidence'} />}
    {sub.submission_note && <div className="text-[11.5px] text-[#4A433C] whitespace-pre-wrap">“{sub.submission_note}”</div>}
    {(sub.feedback || sub.corrections || sub.score != null) && sub.reviewed_at && (
      <div className="mt-1 p-2.5 rounded-lg bg-[#EAE3D5]/60 border border-[#DFD7C8] space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#6A6158]">
          <span className="inline-flex items-center gap-1 font-semibold">
            <MessageSquareText className="w-3 h-3" /> {sub.reviewer_name || 'Mentor'} • {fmtDate(sub.reviewed_at)}
          </span>
          {sub.score != null && <span className="font-bold text-[#17151B]">{sub.score}/100</span>}
        </div>
        {sub.feedback && <div className="text-[11.5px] text-[#17151B] whitespace-pre-wrap">{sub.feedback}</div>}
        {sub.corrections && (
          <div>
            <div className="text-[10.5px] font-bold text-amber-800">Corrections</div>
            <div className="text-[11.5px] text-[#17151B] whitespace-pre-wrap">{sub.corrections}</div>
          </div>
        )}
      </div>
    )}
  </div>
);

const EVENT_ICON: Record<string, React.FC<{ className?: string }>> = {
  submitted: Send,
  resubmitted: Send,
  replaced: Send,
  approved: CheckCircle2,
  revision_requested: RotateCcw,
};

export const TaskTimeline: React.FC<{ history: any[] }> = ({ history }) =>
  !history?.length ? (
    <div className="text-[11px] text-[#7E746A]">No recorded activity yet.</div>
  ) : (
    <ol className="relative border-l border-[#DFD7C8] ml-1.5 space-y-2.5">
      {history.map((e) => {
        const Icon = EVENT_ICON[e.event] || Clock;
        return (
          <li key={e.id} className="ml-3.5">
            <span className="absolute -left-[7px] mt-0.5 w-3.5 h-3.5 rounded-full bg-[#FFFAF4] border border-[#CFC4B2] flex items-center justify-center">
              <Icon className="w-2.5 h-2.5 text-[#6A6158]" />
            </span>
            <div className="text-[11.5px] font-semibold text-[#17151B]">{e.label}</div>
            <div className="text-[10.5px] text-[#7E746A]">
              {e.actor_name || 'System'}
              {e.actor_role ? ` (${String(e.actor_role).replace('_', ' ')})` : ''} • {fmtDate(e.created_at)} • {relative(e.created_at)}
            </div>
            {e.note && <div className="text-[11px] text-[#4A433C] whitespace-pre-wrap">{e.note}</div>}
          </li>
        );
      })}
    </ol>
  );

/** Full record of one task: instructions, outcomes, resources, attempts and the activity log. */
export const TaskRecord: React.FC<{ task: any; showInstructions?: boolean }> = ({ task, showInstructions = true }) => (
  <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
    <div className="lg:col-span-3 space-y-4">
      {showInstructions && (
        <>
          <section className="space-y-1">
            <h4 className="text-[11px] font-bold uppercase tracking-wide text-[#6A6158]">Instructions</h4>
            <div className="text-[12px] text-[#17151B] whitespace-pre-wrap">{task.description || 'No instructions.'}</div>
          </section>
          <section className="space-y-1.5">
            <h4 className="text-[11px] font-bold uppercase tracking-wide text-[#6A6158]">Expected learning outcomes</h4>
            <Outcomes text={task.expected_outcomes} />
          </section>
          <section className="space-y-1.5">
            <h4 className="text-[11px] font-bold uppercase tracking-wide text-[#6A6158]">Resources & reference material</h4>
            <ResourceList resources={task.resources || []} />
          </section>
        </>
      )}
      <section className="space-y-2">
        <h4 className="text-[11px] font-bold uppercase tracking-wide text-[#6A6158]">Submissions & reviews ({(task.submissions || []).length})</h4>
        {(task.submissions || []).length === 0 ? (
          <div className="text-[11px] text-[#7E746A]">Nothing submitted yet.</div>
        ) : (
          task.submissions.map((s: any, i: number) => <AttemptCard key={s.id ?? `legacy-${i}`} sub={s} current={i === 0} />)
        )}
      </section>
    </div>
    <section className="lg:col-span-2 space-y-2">
      <h4 className="text-[11px] font-bold uppercase tracking-wide text-[#6A6158]">Activity</h4>
      <TaskTimeline history={task.history || []} />
    </section>
  </div>
);
