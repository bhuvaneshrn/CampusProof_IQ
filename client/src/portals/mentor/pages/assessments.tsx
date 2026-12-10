import React, { useMemo, useState } from 'react';
import { Bot, ClipboardPen, Cpu, GitCompare, History, ListChecks, Plus, Scale, Trash2, UserCheck } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import {
  Field,
  Filter,
  FormError,
  Kpi,
  Pill,
  RubricInput,
  RubricView,
  SearchInput,
  Segmented,
  StudentLink,
  Table,
  Td,
  Th,
  Tone,
  fmtDate,
  todayIso,
  useSubmit,
  ListView,
  SortTh,
} from '../ui';
import { Block, CodeBlock, Fact, Muted, SidePanel, TrendPill, pctText } from './workspace';

const RESULT_TONE: Record<string, Tone> = { Pass: 'good', 'Pass with improvement plan': 'warn', Fail: 'bad' };
const isPending = (a: any) => !a.review && !a.evaluation;

// ================================================================================================================
// List
// ================================================================================================================
export const AssessmentPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/assessments'), []);
  const [view, setView] = useState<string>(filter.status === 'pending' ? 'pending' : filter.status || 'pending');
  const [q, setQ] = useState('');
  const [drive, setDrive] = useState('');
  const [openId, setOpenId] = useState<number | null>(filter.attemptId ? Number(filter.attemptId) : null);

  if (loading && !data) return <Loading label="Loading assessments…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const attempts: any[] = data.attempts;
  const tests: Record<string, (a: any) => boolean> = {
    pending: isPending,
    evaluated: (a) => !isPending(a),
    declined: (a) => a.trend === 'declined',
    all: () => true,
  };
  const drives = Array.from(new Set(attempts.map((a) => a.drive_title).filter(Boolean))) as string[];
  const needle = q.trim().toLowerCase();
  const shown = attempts.filter(
    (a) =>
      tests[view](a) &&
      (!drive || a.drive_title === drive) &&
      (!needle || `${a.student_name} ${a.target_role} ${a.drive_title} ${a.company_name || ''}`.toLowerCase().includes(needle)),
  );
  const reviewed = attempts.filter((a) => a.review);
  const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((n, x) => n + x, 0) / xs.length) * 10) / 10 : null);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Awaiting evaluation" value={attempts.filter(isPending).length} icon={ClipboardPen} tone="warn" onClick={() => setView('pending')} />
        <Kpi label="Evaluated" value={attempts.length - attempts.filter(isPending).length} icon={ListChecks} tone="good" onClick={() => setView('evaluated')} />
        <Kpi label="Declined vs previous attempt" value={attempts.filter(tests.declined).length} icon={GitCompare} tone="bad" onClick={() => setView('declined')} />
        <Kpi
          label="Avg machine vs mentor"
          value={`${pctText(avg(reviewed.map((a) => a.pct).filter((x) => x != null)))} / ${pctText(avg(reviewed.map((a) => a.review.mentor_pct)))}`}
          hint={`Across ${reviewed.length} reviewed attempt(s)`}
          icon={Scale}
        />
      </div>
      <Panel
        title="Assessment evaluation"
        actions={
          <div className="flex flex-wrap gap-2">
            <SearchInput value={q} onChange={setQ} placeholder="Student, role, drive…" />
            <select value={drive} onChange={(e) => setDrive(e.target.value)} className={`${inputClass} w-auto`} aria-label="Assessment">
              <option value="">All assessments</option>
              {drives.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </div>
        }
      >
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { id: 'pending', label: 'Awaiting evaluation' },
            { id: 'evaluated', label: 'Evaluated' },
            { id: 'declined', label: 'Declined' },
            { id: 'all', label: 'All' },
          ].map((o) => ({ ...o, count: attempts.filter(tests[o.id]).length }))}
        />
        {shown.length === 0 ? (
          <Empty>No assessment attempts in this view.</Empty>
        ) : (
          <ListView items={shown} accessors={{ student: (a: any) => a.student_name, drive: (a: any) => a.drive_title, date: (a: any) => a.created_at, score: (a: any) => a.pct }}>
            {(lv) => (
              <>
          <Table
            head={
              <>
                <SortTh label="Student" column="student" sort={lv.sort} onSort={lv.toggle} />
                <SortTh label="Assessment" column="drive" sort={lv.sort} onSort={lv.toggle} />
                <SortTh label="Date" column="date" sort={lv.sort} onSort={lv.toggle} />
                <SortTh label="Automated score" column="score" sort={lv.sort} onSort={lv.toggle} />
                <Th>vs previous</Th>
                <Th>Mentor evaluation</Th>
              </>
            }
          >
            {lv.items.map((a) => (
              <tr key={a.id} className="hover:bg-[#F3EFE7] cursor-pointer" onClick={() => setOpenId(a.id)} title="Open the detailed evaluation">
                <Td>
                  <div onClick={(e) => e.stopPropagation()}>
                    <StudentLink id={a.student_id} name={a.student_name} />
                  </div>
                  <div className="text-[10.5px] text-[#7E746A]">{a.branch}</div>
                </Td>
                <Td>
                  <div className="font-semibold text-[#17151B]">{a.drive_title || `Mock drive #${a.mock_drive_id}`}</div>
                  <div className="text-[10.5px] text-[#6A6158]">
                    {[a.drive_category || 'Mock drive', a.company_name, a.target_role].filter(Boolean).join(' • ')} • attempt #{a.id}
                  </div>
                </Td>
                <Td>{fmtDate(a.created_at)}</Td>
                <Td>
                  <b>{pctText(a.pct)}</b>
                  <div className="text-[10px] text-[#7E746A]">{a.rounds.map((r: any) => `${r.label.split(' ')[0]} ${r.score}/${r.total}`).join(' • ')}</div>
                  {a.proctoring_status && a.proctoring_status !== 'CLEAN' && <Pill tone="bad">{a.proctoring_status}</Pill>}
                </Td>
                <Td>
                  <TrendPill trend={a.trend} delta={a.previousPct != null && a.pct != null ? Math.round((a.pct - a.previousPct) * 10) / 10 : null} />
                </Td>
                <Td>
                  {a.review ? (
                    <div className="space-y-0.5">
                      <b>{pctText(a.review.mentor_pct)}</b> <Pill tone={RESULT_TONE[a.review.final_result] || 'neutral'}>{a.review.final_result}</Pill>
                      <div className="text-[10px] text-[#7E746A]">
                        v{a.review.version} by {a.review.mentor_name} • {fmtDate(a.review.created_at, false)}
                      </div>
                    </div>
                  ) : a.evaluation ? (
                    <span className="text-[11px]">
                      Rubric {a.evaluation.total_score}/{a.evaluation.max_score} <Muted>(quick rubric only)</Muted>
                    </span>
                  ) : (
                    <Pill tone="warn">Awaiting evaluation</Pill>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
              {lv.pager}
            </>
          )}
          </ListView>
        )}
      </Panel>
      {openId && <AssessmentReview attemptId={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
    </div>
  );
};

// ================================================================================================================
// Detailed evaluation
// ================================================================================================================
type Mark = { marks: string; comment: string };
type Rec = { title: string; skillName: string; description: string; dueDate: string; assign: boolean };

export const AssessmentReview: React.FC<{ attemptId: number; onClose: () => void; onChanged: () => void }> = ({ attemptId, onClose, onChanged }) => {
  const [id, setId] = useState(attemptId);
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/mentor/assessments/${id}`), [id]);
  const refresh = () => {
    reload();
    onChanged();
  };
  return (
    <SidePanel
      title={data ? `${data.drive?.title || 'Mock assessment'}: ${data.student.name}` : 'Assessment evaluation'}
      subtitle={
        data && (
          <>
            attempt #{data.attempt.id} • {fmtDate(data.attempt.createdAt)} • automated {pctText(data.machine.pct)}
            {data.latestReview ? (
              <Pill tone={RESULT_TONE[data.latestReview.final_result] || 'neutral'}>
                Mentor {pctText(data.latestReview.mentor_pct)} • {data.latestReview.final_result}
              </Pill>
            ) : (
              <Pill tone="warn">Awaiting evaluation</Pill>
            )}
          </>
        )
      }
      onClose={onClose}
      loading={loading && !data}
      error={error && !data ? error : null}
      onRetry={reload}
    >
      {data && <ReviewBody key={`${data.attempt.id}-${data.reviews.length}`} data={data} onDone={refresh} onOpenAttempt={setId} />}
    </SidePanel>
  );
};

const ReviewBody: React.FC<{ data: any; onDone: () => void; onOpenAttempt: (id: number) => void }> = ({ data, onDone, onOpenAttempt }) => {
  const latest = data.latestReview;
  const initialMarks = useMemo(() => {
    const m: Record<string, Mark> = {};
    data.items.forEach((it: any) => {
      const prev = latest?.marks.find((x: any) => x.key === it.key);
      const v = prev ? prev.mentorMarks : it.machineMarks;
      m[it.key] = { marks: v == null ? '' : String(v), comment: prev?.comment || '' };
    });
    return m;
  }, [data, latest]);
  const [marks, setMarks] = useState<Record<string, Mark>>(initialMarks);
  const [rubric, setRubric] = useState<Record<string, number>>(latest?.rubric || data.legacyEvaluation?.rubric || {});
  const [form, setForm] = useState({
    verdict: latest?.verdict || data.verdicts[1],
    finalResult: latest?.final_result || '',
    strengths: latest?.strengths || '',
    weaknesses: latest?.weaknesses || '',
    comments: latest?.comments || '',
    recommendations: latest?.recommendations || '',
  });
  const [tasks, setTasks] = useState<Rec[]>([]);
  const { busy, error, setError, run } = useSubmit();
  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const sections = useMemo(() => {
    const out: { key: string; label: string; items: any[] }[] = [];
    data.items.forEach((it: any) => {
      let s = out.find((x) => x.key === it.section);
      if (!s) out.push((s = { key: it.section, label: it.sectionLabel, items: [] }));
      s.items.push(it);
    });
    return out;
  }, [data.items]);
  const num = (k: string) => {
    const v = parseFloat(marks[k]?.marks ?? '');
    return Number.isFinite(v) ? v : 0;
  };
  const mentorTotal = Math.round(data.items.reduce((n: number, it: any) => n + num(it.key), 0) * 100) / 100;
  const maxTotal = Math.round(data.items.reduce((n: number, it: any) => n + Number(it.maxMarks || 0), 0) * 100) / 100;
  const mentorPct = maxTotal ? Math.round((mentorTotal * 1000) / maxTotal) / 10 : null;
  const sectionTotals = sections.map((s) => ({
    ...s,
    max: s.items.reduce((n, it) => n + Number(it.maxMarks || 0), 0),
    machine: s.items.reduce((n, it) => n + Number(it.machineMarks || 0), 0),
    mentor: s.items.reduce((n, it) => n + num(it.key), 0),
    saved: latest ? latest.marks.filter((m: any) => m.section === s.key).reduce((n: number, m: any) => n + Number(m.mentorMarks || 0), 0) : null,
  }));
  const r2 = (v: number) => Math.round(v * 100) / 100;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (data.rubric.some((c: any) => rubric[c.key] === undefined)) return setError('Score every rubric criterion.');
    if (!form.finalResult) return setError('Choose the final result.');
    const body = { ...form, rubric, marks, recommendedTasks: tasks.filter((t) => t.title.trim()) };
    if (await run(() => apiRequest(`/api/mentor/assessments/${data.attempt.id}/review`, { method: 'POST', body: JSON.stringify(body) }))) {
      setTasks([]);
      onDone();
    }
  };

  return (
    <form onSubmit={submit} className="grid grid-cols-1 xl:grid-cols-3 gap-4">
      <div className="xl:col-span-2 space-y-4">
        <Block icon={UserCheck} title="Student & submission">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Fact label="Student">
              <StudentLink id={data.student.id} name={data.student.name} />
            </Fact>
            <Fact label="Branch / roll">
              {data.student.branch} • {data.student.roll_no}
            </Fact>
            <Fact label="CGPA">{data.student.cgpa ?? '—'}</Fact>
            <Fact label="Readiness">{data.student.readiness_score ?? '—'}</Fact>
            <Fact label="Assessment">{data.drive?.title || 'Mock drive'}</Fact>
            <Fact label="Type">{[data.drive?.category, data.drive?.company].filter(Boolean).join(' • ') || 'Mock drive'}</Fact>
            <Fact label="Target role">{data.attempt.targetRole}</Fact>
            <Fact label="Submitted">{fmtDate(data.attempt.createdAt)}</Fact>
            <Fact label="Status">{data.attempt.status}</Fact>
            <Fact label="Proctoring">
              {data.attempt.proctoringStatus || 'CLEAN'}
              {data.attempt.escCount ? ` (${data.attempt.escCount} exits)` : ''}
            </Fact>
            <Fact label="Automated result">{data.attempt.qualified ? 'Qualified' : 'Not qualified'}</Fact>
            <Fact label="Answers recorded">{data.attempt.answersRecorded ? 'Yes' : 'Scores only'}</Fact>
          </div>
        </Block>

        <Block icon={Scale} title="Automated vs mentor scores" right={<Muted>Automated scores are never changed by your evaluation.</Muted>}>
          <Table
            head={
              <>
                <Th>Round</Th>
                <Th>Automated</Th>
                <Th>Your marks (draft)</Th>
                <Th>Saved mentor marks</Th>
              </>
            }
          >
            {sectionTotals.map((s) => (
              <tr key={s.key}>
                <Td>{s.label}</Td>
                <Td>
                  {r2(s.machine)}/{r2(s.max)}
                </Td>
                <Td>
                  {r2(s.mentor)}/{r2(s.max)}
                </Td>
                <Td>{s.saved == null ? '—' : `${r2(s.saved)}/${r2(s.max)}`}</Td>
              </tr>
            ))}
            <tr className="font-bold">
              <Td>Total</Td>
              <Td>
                {data.machine.score}/{data.machine.total} ({pctText(data.machine.pct)})
              </Td>
              <Td>
                {mentorTotal}/{maxTotal} ({pctText(mentorPct)})
              </Td>
              <Td>{latest ? `${latest.mentor_score}/${latest.mentor_max} (${pctText(latest.mentor_pct)})` : '—'}</Td>
            </tr>
          </Table>
        </Block>

        {sections.map((s) => (
          <Block key={s.key} icon={Cpu} title={`${s.label} (${s.items.length})`}>
            {s.items.map((it: any) => (
              <QuestionCard
                key={it.key}
                item={it}
                mark={marks[it.key]}
                editable={data.canReview}
                onChange={(m) => setMarks((all) => ({ ...all, [it.key]: m }))}
              />
            ))}
          </Block>
        ))}
      </div>

      <div className="space-y-4">
        <Block icon={Bot} title="AI & system feedback">
          {data.ai.verdict && (
            <div>
              AI interview verdict: <b>{data.ai.verdict}</b>
            </div>
          )}
          {data.ai.feedback && <div>{data.ai.feedback}</div>}
          {data.ai.strengths.length > 0 && <Muted>AI strengths: {data.ai.strengths.join('; ')}</Muted>}
          {data.ai.improvements.length > 0 && <Muted>AI improvements: {data.ai.improvements.join('; ')}</Muted>}
          {data.ai.systemFeedback && <div className="text-[#4A433C]">System: {data.ai.systemFeedback}</div>}
          {data.ai.weakTopics.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {data.ai.weakTopics.map((t: string) => (
                <Pill key={t} tone="warn">
                  {t}
                </Pill>
              ))}
            </div>
          )}
          {data.ai.reasonCodes.length > 0 && (
            <ul className="list-disc pl-4 text-[#6A6158]">
              {data.ai.reasonCodes.map((r: string) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          {!data.ai.verdict && !data.ai.feedback && !data.ai.systemFeedback && <Muted>No automated feedback recorded.</Muted>}
        </Block>

        <Comparison data={data} onOpen={onOpenAttempt} />

        {data.canReview ? (
          <Block icon={ClipboardPen} title={latest ? `Revise evaluation (v${latest.version + 1})` : 'Your evaluation'}>
            <RubricInput rubric={data.rubric} scale={data.scale} value={rubric} onChange={setRubric} />
            <Field label="Overall verdict">
              <select value={form.verdict} onChange={(e) => set('verdict', e.target.value)} className={inputClass}>
                {data.verdicts.map((v: string) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </Field>
            <Field label="Final result">
              <select required value={form.finalResult} onChange={(e) => set('finalResult', e.target.value)} className={inputClass}>
                <option value="">Choose…</option>
                {data.finalResults.map((v: string) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </Field>
            <Field label="Strengths">
              <textarea required rows={2} value={form.strengths} onChange={(e) => set('strengths', e.target.value)} className={inputClass} />
            </Field>
            <Field label="Weaknesses">
              <textarea required rows={2} value={form.weaknesses} onChange={(e) => set('weaknesses', e.target.value)} className={inputClass} />
            </Field>
            <Field label="Recommendations">
              <textarea rows={2} value={form.recommendations} onChange={(e) => set('recommendations', e.target.value)} className={inputClass} />
            </Field>
            <Field label="Comments for the student">
              <textarea rows={2} value={form.comments} onChange={(e) => set('comments', e.target.value)} className={inputClass} />
            </Field>
            <TaskRecommendations tasks={tasks} onChange={setTasks} />
            <FormError error={error} />
            <Button type="submit" variant="primary" busy={busy} className="w-full justify-center">
              Submit evaluation • {mentorTotal}/{maxTotal}
            </Button>
          </Block>
        ) : (
          <Muted>This student is no longer actively allocated to you; the evaluation can only be viewed.</Muted>
        )}

        <ReviewHistory reviews={data.reviews} rubric={data.rubric} scale={data.scale} />
      </div>
    </form>
  );
};

const QuestionCard: React.FC<{ item: any; mark?: Mark; editable: boolean; onChange: (m: Mark) => void }> = ({ item, mark, editable, onChange }) => {
  const m = mark || { marks: '', comment: '' };
  const adjusted = item.machineMarks != null && m.marks !== '' && Math.abs(parseFloat(m.marks) - item.machineMarks) > 0.005;
  return (
    <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
      <div className="flex flex-wrap justify-between gap-2">
        <div className="font-semibold text-[#17151B] whitespace-pre-wrap flex-1 min-w-[200px]">
          {item.number ? `Q${item.number}. ` : ''}
          {item.question}
          {item.topic && <span className="font-normal text-[#7E746A]"> ({item.topic})</span>}
        </div>
        <Pill tone="neutral">
          Automated {item.machineMarks == null ? '—' : item.machineMarks}/{item.maxMarks}
        </Pill>
      </div>
      {item.referenceQuestions?.length > 0 && (
        <ol className="list-decimal pl-5 text-[#6A6158]">
          {item.referenceQuestions.map((q: string, i: number) => (
            <li key={i}>{q}</li>
          ))}
        </ol>
      )}
      {item.options?.length > 0 && (
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1">
          {item.options.map((o: string, i: number) => {
            const chosen = item.chosenOption === i;
            const correct = Number(item.correctOption) === i;
            return (
              <li
                key={i}
                className={`px-2 py-1 rounded-lg border ${
                  correct ? 'border-brand-accent/50 bg-brand-accent/10' : chosen ? 'border-rose-500/50 bg-rose-500/10' : 'border-[#DFD7C8] bg-[#FFFAF4]'
                }`}
              >
                {String.fromCharCode(65 + i)}. {o}
                {chosen && <b> ← student</b>}
                {correct && <span className="text-brand-accent-ink"> ✓ correct</span>}
              </li>
            );
          })}
        </ul>
      )}
      {item.options?.length > 0 && item.chosenOption == null && <Muted>Not answered.</Muted>}
      {item.answer && !item.options?.length && <div className="p-2 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] whitespace-pre-wrap">{item.answer}</div>}
      {(item.section === 'machine' || item.section === 'coding') && <CodeBlock code={item.code} language={item.language} empty={item.note} />}
      {item.sampleInput && (
        <Muted>
          Sample: {item.sampleInput} → {item.sampleOutput}
        </Muted>
      )}
      {item.passed != null && <Pill tone={item.passed ? 'good' : 'bad'}>{item.passed ? 'Passed automated check' : 'Failed automated check'}</Pill>}
      {item.aiFeedback && (
        <div className="text-[#6A6158]">
          AI {item.aiScore}: {item.aiFeedback}
        </div>
      )}
      {item.note && item.section !== 'machine' && item.section !== 'coding' && <Muted>{item.note}</Muted>}
      {editable ? (
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#DFD7C8]">
          <label className="text-[11px] font-semibold text-[#4A433C] inline-flex items-center gap-1.5">
            Mentor mark
            <input
              type="number"
              step="any"
              min={0}
              max={item.maxMarks}
              required
              value={m.marks}
              onChange={(e) => onChange({ ...m, marks: e.target.value })}
              className={`${inputClass} w-20`}
              aria-label={`Mentor mark for ${item.sectionLabel} ${item.number || ''}`}
            />
            / {item.maxMarks}
          </label>
          {adjusted && <Pill tone="info">Adjusted from {item.machineMarks}</Pill>}
          <input value={m.comment} onChange={(e) => onChange({ ...m, comment: e.target.value })} className={`${inputClass} flex-1 min-w-[180px]`} placeholder="Comment on this answer (optional)" />
        </div>
      ) : (
        m.comment && <Muted>Comment: {m.comment}</Muted>
      )}
    </div>
  );
};

const TaskRecommendations: React.FC<{ tasks: Rec[]; onChange: (t: Rec[]) => void }> = ({ tasks, onChange }) => {
  const upd = (i: number, patch: Partial<Rec>) => onChange(tasks.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-[#4A433C]">Recommended improvement tasks</span>
        <Button type="button" onClick={() => onChange([...tasks, { title: '', skillName: '', description: '', dueDate: todayIso(14), assign: true }])}>
          <Plus className="w-3.5 h-3.5" /> Add
        </Button>
      </div>
      {tasks.map((t, i) => (
        <div key={i} className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-1.5">
          <div className="flex gap-1.5">
            <input value={t.title} onChange={(e) => upd(i, { title: e.target.value })} className={inputClass} placeholder="Task title" />
            <button type="button" aria-label="Remove task" onClick={() => onChange(tasks.filter((_, j) => j !== i))} className="text-[#7E746A] hover:text-rose-700 cursor-pointer">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
          <input value={t.skillName} onChange={(e) => upd(i, { skillName: e.target.value })} className={inputClass} placeholder="Skill" />
          <textarea rows={2} value={t.description} onChange={(e) => upd(i, { description: e.target.value })} className={inputClass} placeholder="Instructions" />
          <div className="flex items-center gap-2">
            <input type="date" value={t.dueDate} onChange={(e) => upd(i, { dueDate: e.target.value })} className={inputClass} />
            <label className="text-[11px] inline-flex items-center gap-1 whitespace-nowrap">
              <input type="checkbox" checked={t.assign} onChange={(e) => upd(i, { assign: e.target.checked })} /> Assign as task
            </label>
          </div>
        </div>
      ))}
      {tasks.length === 0 && <Muted>Optional. Assigned tasks appear in the student's Learning Tasks.</Muted>}
    </div>
  );
};

const Comparison: React.FC<{ data: any; onOpen: (id: number) => void }> = ({ data, onOpen }) => {
  const c = data.comparison;
  return (
    <Block icon={GitCompare} title="Compared with previous attempts">
      {!c ? (
        <Muted>This is the student's first recorded assessment attempt.</Muted>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8]">
              <Muted>Automated</Muted>
              <b>
                {pctText(c.machine.previous)} → {pctText(c.machine.current)}
              </b>
              <div>
                <TrendPill trend={c.machine.trend} delta={c.machine.delta} />
              </div>
            </div>
            <div className="p-2 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8]">
              <Muted>Mentor</Muted>
              <b>
                {pctText(c.mentor.previous)} → {pctText(c.mentor.current)}
              </b>
              <div>{c.mentor.trend ? <TrendPill trend={c.mentor.trend} delta={c.mentor.delta} /> : <Muted>Needs both attempts reviewed</Muted>}</div>
            </div>
          </div>
          <Table
            head={
              <>
                <Th>Round</Th>
                <Th>Previous</Th>
                <Th>This</Th>
                <Th>Change</Th>
              </>
            }
          >
            {c.rounds.map((r: any) => (
              <tr key={r.key}>
                <Td>{r.label}</Td>
                <Td>{pctText(r.previous)}</Td>
                <Td>{pctText(r.current)}</Td>
                <Td>{r.previous == null ? <Muted>new round</Muted> : <TrendPill trend={r.trend} delta={r.delta} />}</Td>
              </tr>
            ))}
          </Table>
        </>
      )}
      {[...data.previousAttempts].reverse().map((p: any) => (
        <button
          type="button"
          key={p.id}
          onClick={() => onOpen(p.id)}
          className="w-full text-left p-2 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] hover:border-brand cursor-pointer flex justify-between gap-2"
        >
          <span>
            #{p.id} {p.driveTitle || 'Mock drive'} {p.sameDrive && <Pill>same assessment</Pill>}
            <span className="block text-[10.5px] text-[#7E746A]">{fmtDate(p.createdAt, false)}</span>
          </span>
          <span className="text-right">
            {pctText(p.machinePct)}
            <span className="block text-[10.5px] text-[#7E746A]">{p.mentorPct != null ? `mentor ${pctText(p.mentorPct)}` : 'not reviewed'}</span>
          </span>
        </button>
      ))}
      {data.laterAttempts.length > 0 && <Muted>{data.laterAttempts.length} later attempt(s) exist.</Muted>}
    </Block>
  );
};

const ReviewHistory: React.FC<{ reviews: any[]; rubric: any[]; scale: number }> = ({ reviews, rubric, scale }) => (
  <Block icon={History} title={`Evaluation history (${reviews.length})`}>
    {reviews.length === 0 ? (
      <Muted>No mentor evaluation submitted yet.</Muted>
    ) : (
      [...reviews].reverse().map((r) => (
        <details key={r.id} className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8]">
          <summary className="cursor-pointer flex flex-wrap justify-between gap-2">
            <span>
              <b>v{r.version}</b> • {r.mentor_name} • {fmtDate(r.created_at)}
            </span>
            <span>
              {r.mentor_score}/{r.mentor_max} ({pctText(r.mentor_pct)}) <Pill tone={RESULT_TONE[r.final_result] || 'neutral'}>{r.final_result}</Pill>
            </span>
          </summary>
          <div className="mt-2 space-y-1.5">
            <Muted>
              Automated at the time: {r.machine_score}/{r.machine_max} • verdict {r.verdict} • {r.marks.filter((m: any) => m.adjusted).length} mark(s) adjusted
            </Muted>
            <RubricView rubric={rubric} scores={r.rubric} scale={scale} />
            <div>
              <b>Strengths:</b> {r.strengths}
            </div>
            <div>
              <b>Weaknesses:</b> {r.weaknesses}
            </div>
            {r.recommendations && (
              <div>
                <b>Recommendations:</b> {r.recommendations}
              </div>
            )}
            {r.comments && (
              <div>
                <b>Comments:</b> {r.comments}
              </div>
            )}
            {r.recommendedTasks.length > 0 && (
              <ul className="list-disc pl-4">
                {r.recommendedTasks.map((t: any, i: number) => (
                  <li key={i}>
                    {t.title} ({t.skillName}) {t.taskId ? <Pill tone="good">assigned</Pill> : <Pill>suggested</Pill>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
      ))
    )}
  </Block>
);

