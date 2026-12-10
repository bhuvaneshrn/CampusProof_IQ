import React, { useEffect, useState } from 'react';
import { Bot, FilePlus2, FileText, Gauge, History, Mic, Target, ThumbsUp, Trophy, UserRound, Users } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import { Field, Filter, FormError, Kpi, Pill, SearchInput, Segmented, StudentLink, StudentSelect, Table, Td, Th, Tone, fmtDate, todayIso, useSubmit } from '../ui';
import { Block, Fact, Muted, SidePanel, TrendPill, pctText } from './workspace';

const READINESS_TONE: Record<string, Tone> = {
  'Interview ready': 'good',
  'Nearly ready': 'info',
  'Needs more practice': 'warn',
  'Not ready': 'bad',
};
const SOURCE_LABEL: Record<string, string> = { interview_submission: 'AI mock interview', mock_attempt: 'Mock drive interview round', live: 'Mentor-led interview' };

const suggested = (pct: number | null) => (pct == null ? 'Not ready' : pct >= 80 ? 'Interview ready' : pct >= 65 ? 'Nearly ready' : pct >= 45 ? 'Needs more practice' : 'Not ready');

/** One horizontal bar per competency; the previous score is the thin marker. */
const CompetencyBar: React.FC<{ label: string; score?: number | null; previous?: number | null; scale: number }> = ({ label, score, previous, scale }) => {
  const pct = score == null ? 0 : (score / scale) * 100;
  const color = pct >= 80 ? 'bg-brand-accent' : pct >= 60 ? 'bg-brand' : pct >= 45 ? 'bg-amber-500' : 'bg-rose-500';
  return (
    <div className="space-y-0.5">
      <div className="flex justify-between text-[11px]">
        <span className="text-[#4A433C]">{label}</span>
        <b className="text-[#17151B]">
          {score ?? '—'}/{scale}
          {previous != null && <span className="font-normal text-[#7E746A]"> (was {previous})</span>}
        </b>
      </div>
      <div className="relative h-2 rounded-full bg-[#EAE3D5] overflow-hidden">
        <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
        {previous != null && <div className="absolute top-0 h-full w-0.5 bg-[#17151B]" style={{ left: `${(previous / scale) * 100}%` }} title={`Previous ${previous}`} />}
      </div>
    </div>
  );
};

// ================================================================================================================
// Module page
// ================================================================================================================
export const InterviewRubricPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/interview-reviews'), []);
  const [view, setView] = useState<string>(filter.status === 'pending' ? 'queue' : filter.view || 'board');
  const [q, setQ] = useState('');
  const [compose, setCompose] = useState<{ studentId?: number; sourceType?: string; sourceId?: number } | null>(filter.compose ? {} : null);
  const [reportId, setReportId] = useState<number | null>(filter.reportId ? Number(filter.reportId) : null);

  if (loading && !data) return <Loading label="Loading interview reviews…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const students: any[] = data.students;
  const byReadiness = (r: string) => students.filter((s) => s.latest?.readiness === r).length;
  const needle = q.trim().toLowerCase();
  const match = (text: string) => !needle || text.toLowerCase().includes(needle);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Interview ready" value={byReadiness('Interview ready')} icon={Trophy} tone="good" onClick={() => setView('board')} />
        <Kpi label="Nearly ready" value={byReadiness('Nearly ready')} icon={Target} tone="info" onClick={() => setView('board')} />
        <Kpi
          label="Need practice / not ready"
          value={byReadiness('Needs more practice') + byReadiness('Not ready')}
          hint={`${students.filter((s) => !s.latest).length} not yet interviewed`}
          icon={Gauge}
          tone="warn"
          onClick={() => setView('board')}
        />
        <Kpi label="Interviews awaiting rubric" value={data.queue.length} icon={Mic} tone="warn" onClick={() => setView('queue')} />
      </div>
      <Panel
        title="Interview rubric review"
        actions={
          <div className="flex flex-wrap gap-2">
            <SearchInput value={q} onChange={setQ} placeholder="Student or interview…" />
            <Button variant="primary" onClick={() => setCompose({})}>
              <FilePlus2 className="w-3.5 h-3.5" /> New interview report
            </Button>
          </div>
        }
      >
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { id: 'board', label: 'Readiness board', count: students.length },
            { id: 'queue', label: 'Awaiting rubric', count: data.queue.length },
            { id: 'reports', label: 'All reports', count: data.reports.length },
          ]}
        />

        {view === 'board' && (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {students
              .filter((s) => match(`${s.name} ${s.branch}`))
              .map((s) => (
                <div key={s.studentId} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2.5">
                  <div className="flex justify-between gap-2">
                    <div>
                      <StudentLink id={s.studentId} name={s.name} />
                      <div className="text-[10.5px] text-[#7E746A]">
                        {s.branch} • {s.reports} report(s)
                      </div>
                    </div>
                    {s.latest ? (
                      <div className="text-right">
                        <div className="text-lg font-bold text-[#17151B]">{pctText(s.latest.overall_pct)}</div>
                        <Pill tone={READINESS_TONE[s.latest.readiness] || 'neutral'}>{s.latest.readiness}</Pill>
                      </div>
                    ) : (
                      <Pill>Not interviewed</Pill>
                    )}
                  </div>
                  {s.latest ? (
                    <>
                      <div className="space-y-1.5">
                        {data.criteria.map((c: any) => (
                          <CompetencyBar key={c.key} label={c.label} score={s.criteria?.[c.key]} scale={data.scale} />
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10.5px] text-[#7E746A]">
                          {fmtDate(s.latest.interview_date || s.latest.created_at, false)}{' '}
                          {s.trend && s.trend !== 'first' && <TrendPill trend={s.trend} delta={s.previousPct != null ? Math.round((s.latest.overall_pct - s.previousPct) * 10) / 10 : null} />}
                        </span>
                        <button className="text-brand-ink font-semibold text-[11.5px] cursor-pointer" onClick={() => setReportId(s.latest.id)}>
                          Open report →
                        </button>
                      </div>
                    </>
                  ) : (
                    <Muted>No interview report yet.</Muted>
                  )}
                  {s.active && (
                    <Button onClick={() => setCompose({ studentId: s.studentId })} className="w-full justify-center">
                      <FilePlus2 className="w-3.5 h-3.5" /> Record interview
                    </Button>
                  )}
                </div>
              ))}
          </div>
        )}

        {view === 'queue' &&
          (data.queue.filter((x: any) => match(`${x.studentName} ${x.title}`)).length === 0 ? (
            <Empty>Every recorded mock interview of your students has a rubric report.</Empty>
          ) : (
            <Table
              head={
                <>
                  <Th>Student</Th>
                  <Th>Interview</Th>
                  <Th>Date</Th>
                  <Th>AI result</Th>
                  <Th />
                </>
              }
            >
              {data.queue
                .filter((x: any) => match(`${x.studentName} ${x.title}`))
                .map((x: any) => (
                  <tr key={x.id}>
                    <Td>
                      <StudentLink id={x.studentId} name={x.studentName} />
                    </Td>
                    <Td>
                      <div className="font-semibold">{x.title}</div>
                      <div className="text-[10.5px] text-[#7E746A]">
                        {SOURCE_LABEL[x.type]} • {x.targetRole}
                      </div>
                    </Td>
                    <Td>{fmtDate(x.date)}</Td>
                    <Td>
                      {x.aiScore}/{x.aiMax} {x.aiVerdict && <Muted>{x.aiVerdict}</Muted>}
                    </Td>
                    <Td className="text-right">
                      <Button variant="primary" onClick={() => setCompose({ studentId: x.studentId, sourceType: x.type, sourceId: x.id })}>
                        Score rubric
                      </Button>
                    </Td>
                  </tr>
                ))}
            </Table>
          ))}

        {view === 'reports' &&
          (data.reports.length === 0 ? (
            <Empty>No interview reports yet.</Empty>
          ) : (
            <Table
              head={
                <>
                  <Th>Date</Th>
                  <Th>Student</Th>
                  <Th>Interview</Th>
                  <Th>Overall</Th>
                  <Th>Readiness</Th>
                  <Th>Mentor</Th>
                </>
              }
            >
              {data.reports
                .filter((r: any) => match(`${data.studentNames[r.student_id] || ''} ${r.title}`))
                .map((r: any) => (
                  <tr key={r.id} className="hover:bg-[#F3EFE7] cursor-pointer" onClick={() => setReportId(r.id)}>
                    <Td>{fmtDate(r.interview_date || r.created_at, false)}</Td>
                    <Td>{data.studentNames[r.student_id]}</Td>
                    <Td>
                      <div className="font-semibold">{r.title}</div>
                      <div className="text-[10.5px] text-[#7E746A]">{SOURCE_LABEL[r.source_type]}</div>
                    </Td>
                    <Td>
                      <b>{pctText(r.overall_pct)}</b> <Muted>{r.overall_score}/{r.max_score}</Muted>
                    </Td>
                    <Td>
                      <Pill tone={READINESS_TONE[r.readiness] || 'neutral'}>{r.readiness}</Pill>
                    </Td>
                    <Td>{r.mentor_name}</Td>
                  </tr>
                ))}
            </Table>
          ))}
      </Panel>
      {compose && (
        <InterviewRubricForm
          preset={compose}
          criteria={data.criteria}
          scale={data.scale}
          readinessLevels={data.readinessLevels}
          onClose={() => setCompose(null)}
          onSaved={(id) => {
            setCompose(null);
            reload();
            setReportId(id);
          }}
        />
      )}
      {reportId && <InterviewReport reportId={reportId} onClose={() => setReportId(null)} onOpen={setReportId} />}
    </div>
  );
};

// ================================================================================================================
// Scoring form
// ================================================================================================================
type Crit = { score: number | null; comments: string; strengths: string; improvements: string };

const InterviewRubricForm: React.FC<{
  preset: { studentId?: number; sourceType?: string; sourceId?: number };
  criteria: any[];
  scale: number;
  readinessLevels: string[];
  onClose: () => void;
  onSaved: (id: number) => void;
}> = ({ preset, criteria, scale, readinessLevels, onClose, onSaved }) => {
  const [studentId, setStudentId] = useState(preset.studentId ? String(preset.studentId) : '');
  const [source, setSource] = useState(preset.sourceType ? `${preset.sourceType}:${preset.sourceId}` : 'live:');
  const [ctx, setCtx] = useState<any>(null);
  const [ctxError, setCtxError] = useState('');
  const [scores, setScores] = useState<Record<string, Crit>>(() =>
    Object.fromEntries(criteria.map((c) => [c.key, { score: null, comments: '', strengths: '', improvements: '' }])),
  );
  const [form, setForm] = useState({ title: '', interviewDate: todayIso(), readiness: '', strengths: '', weaknesses: '', recommendations: '', summary: '' });
  const { busy, error, setError, run } = useSubmit();
  const [sourceType, sourceId] = source.split(':');

  useEffect(() => {
    setCtx(null);
    setCtxError('');
    if (!studentId) return;
    const qs = sourceType !== 'live' && sourceId ? `?sourceType=${sourceType}&sourceId=${sourceId}` : '';
    apiRequest<any>(`/api/mentor/interview-reviews/context/${studentId}${qs}`)
      .then(setCtx)
      .catch((e) => setCtxError(e?.message || 'Could not load the interview.'));
  }, [studentId, sourceType, sourceId]);

  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));
  const setC = (k: string, patch: Partial<Crit>) => setScores((all) => ({ ...all, [k]: { ...all[k], ...patch } }));
  const total = criteria.reduce((n, c) => n + (scores[c.key].score ?? 0), 0);
  const max = criteria.length * scale;
  const scored = criteria.filter((c) => scores[c.key].score != null).length;
  const pct = scored ? Math.round((total * 1000) / max) / 10 : null;
  const prev = ctx?.previousReport;

  return (
    <SidePanel title="Interview rubric report" subtitle={<>Six competencies, each scored 0–{scale} with comments.</>} onClose={onClose}>
      <form
        className="grid grid-cols-1 xl:grid-cols-5 gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (scored < criteria.length) return setError('Score every competency.');
          let saved: any = null;
          const body = {
            studentId,
            sourceType,
            sourceId: sourceType === 'live' ? null : Number(sourceId),
            ...form,
            readiness: form.readiness || null,
            criteria: scores,
          };
          if (await run(async () => (saved = await apiRequest('/api/mentor/interview-reviews', { method: 'POST', body: JSON.stringify(body) })))) {
            onSaved(saved.report.id);
          }
        }}
      >
        <div className="xl:col-span-2 space-y-4">
          <Block icon={UserRound} title="Interview">
            <Field label="Student">
              <StudentSelect required value={studentId} onChange={(v) => { setStudentId(v); setSource('live:'); }} />
            </Field>
            <Field label="Which interview">
              <select value={source} onChange={(e) => setSource(e.target.value)} className={inputClass} disabled={!studentId}>
                <option value="live:">Mentor-led interview (live, not recorded in the system)</option>
                {(ctx?.sources || []).map((s: any) => (
                  <option key={`${s.type}:${s.id}`} value={`${s.type}:${s.id}`} disabled={s.reviewed}>
                    {SOURCE_LABEL[s.type]}: {s.label} ({s.detail}){s.reviewed ? ' — already reported' : ''}
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Title" hint={ctx?.transcript ? 'Empty: the interview name.' : undefined}>
                <input required={sourceType === 'live'} value={form.title} onChange={(e) => set('title', e.target.value)} className={inputClass} placeholder={ctx?.transcript?.title || 'e.g. Mock HR + tech round'} />
              </Field>
              <Field label="Interview date">
                <input type="date" value={form.interviewDate} onChange={(e) => set('interviewDate', e.target.value)} className={inputClass} />
              </Field>
            </div>
          </Block>
          {ctxError && <ErrorNote message={ctxError} />}
          {ctx?.transcript && <TranscriptBlock t={ctx.transcript} />}
          {prev && (
            <Block icon={History} title="Previous report">
              <div className="flex justify-between">
                <span>
                  {prev.title} • {fmtDate(prev.interview_date || prev.created_at, false)}
                </span>
                <Pill tone={READINESS_TONE[prev.readiness] || 'neutral'}>{prev.readiness}</Pill>
              </div>
              <Muted>
                Overall {pctText(prev.overall_pct)} by {prev.mentor_name}. Its scores are shown next to each competency.
              </Muted>
              {prev.recommendations && <div>Recommendations then: {prev.recommendations}</div>}
            </Block>
          )}
          {studentId && ctx && !prev && <Muted>This is the student's first interview report.</Muted>}
        </div>

        <div className="xl:col-span-3 space-y-4">
          <Block icon={Gauge} title="Competencies" right={<b className="text-[12px]">{total}/{max} {pct != null && `(${pct}%)`}</b>}>
            {criteria.map((c) => {
              const v = scores[c.key];
              const before = prev?.criteria?.[c.key]?.score;
              return (
                <div key={c.key} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
                  <div className="flex flex-wrap justify-between gap-2">
                    <div>
                      <b className="text-[#17151B]">{c.label}</b>
                      <Muted>{c.hint}</Muted>
                    </div>
                    {before != null && <Muted>Last time: {before}/{scale}</Muted>}
                  </div>
                  <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={c.label}>
                    {Array.from({ length: scale + 1 }, (_, n) => (
                      <button
                        type="button"
                        key={n}
                        role="radio"
                        aria-checked={v.score === n}
                        onClick={() => setC(c.key, { score: n })}
                        className={`w-7 h-7 rounded-lg text-[11px] font-bold border cursor-pointer ${
                          v.score === n ? 'bg-brand-accent text-brand-accent-on border-brand-accent' : 'bg-[#FFFAF4] border-[#CFC4B2] text-[#4A433C] hover:border-brand'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                  <textarea required rows={2} value={v.comments} onChange={(e) => setC(c.key, { comments: e.target.value })} className={inputClass} placeholder="Comments (required)" />
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    <input value={v.strengths} onChange={(e) => setC(c.key, { strengths: e.target.value })} className={inputClass} placeholder="Strengths" />
                    <input value={v.improvements} onChange={(e) => setC(c.key, { improvements: e.target.value })} className={inputClass} placeholder="Areas to improve" />
                  </div>
                </div>
              );
            })}
          </Block>
          <Block icon={FileText} title="Final report">
            <Field label="Readiness" hint={`Suggested from the score: ${suggested(pct)}`}>
              <select value={form.readiness} onChange={(e) => set('readiness', e.target.value)} className={inputClass}>
                <option value="">Use the suggestion ({suggested(pct)})</option>
                {readinessLevels.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </Field>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field label="Overall strengths">
                <textarea required rows={2} value={form.strengths} onChange={(e) => set('strengths', e.target.value)} className={inputClass} />
              </Field>
              <Field label="Overall weaknesses">
                <textarea required rows={2} value={form.weaknesses} onChange={(e) => set('weaknesses', e.target.value)} className={inputClass} />
              </Field>
            </div>
            <Field label="Recommendations">
              <textarea required rows={2} value={form.recommendations} onChange={(e) => set('recommendations', e.target.value)} className={inputClass} />
            </Field>
            <Field label="Summary (optional)">
              <textarea rows={2} value={form.summary} onChange={(e) => set('summary', e.target.value)} className={inputClass} />
            </Field>
            <FormError error={error} />
            <div className="flex justify-end gap-2">
              <Button type="button" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" busy={busy}>
                Save interview report
              </Button>
            </div>
          </Block>
        </div>
      </form>
    </SidePanel>
  );
};

const TranscriptBlock: React.FC<{ t: any }> = ({ t }) => (
  <Block icon={Bot} title={`${SOURCE_LABEL[t.type]}: ${t.title}`}>
    <Muted>
      {t.targetRole} • {fmtDate(t.date)} • AI score {t.aiScore?.score ?? '—'}/{t.aiScore?.max ?? '—'}
      {t.aiVerdict && ` • ${t.aiVerdict}`}
      {t.proctoring && t.proctoring !== 'CLEAN' && ` • proctoring ${t.proctoring}`}
    </Muted>
    {t.questions.length === 0 ? (
      <Muted>The questions and answers were not recorded for this interview.</Muted>
    ) : (
      <ol className="list-decimal pl-5 space-y-2 max-h-[28rem] overflow-y-auto">
        {t.questions.map((q: any, i: number) => (
          <li key={i} className="space-y-0.5">
            <div className="font-semibold">
              {q.question}
              {q.category && <span className="font-normal text-[#7E746A]"> ({q.category})</span>}
            </div>
            <div className="whitespace-pre-wrap text-[#4A433C]">{q.answer ? String(q.answer) : <i>No answer</i>}</div>
            {q.aiFeedback && (
              <Muted>
                AI {q.aiScore}: {q.aiFeedback}
              </Muted>
            )}
          </li>
        ))}
      </ol>
    )}
    {t.aiFeedback && <div className="text-[#6A6158]">AI summary: {t.aiFeedback}</div>}
  </Block>
);

// ================================================================================================================
// Report
// ================================================================================================================
const InterviewReport: React.FC<{ reportId: number; onClose: () => void; onOpen: (id: number) => void }> = ({ reportId, onClose, onOpen }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/mentor/interview-reviews/${reportId}`), [reportId]);
  const r = data?.report;
  const comp: Record<string, any> = Object.fromEntries((data?.comparison || []).map((c: any) => [c.key, c]));
  return (
    <SidePanel
      title={r ? `Interview report: ${data.student.name}` : 'Interview report'}
      subtitle={r && <>{r.title} • {fmtDate(r.interview_date || r.created_at, false)}</>}
      onClose={onClose}
      loading={loading && !data}
      error={error && !data ? error : null}
      onRetry={reload}
    >
      {r && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Block icon={Trophy} title="Overall">
              <div className="flex items-end gap-3">
                <div className="text-3xl font-bold text-[#17151B]">{pctText(r.overall_pct)}</div>
                <div className="pb-1 text-[#6A6158]">
                  {r.overall_score}/{r.max_score}
                </div>
              </div>
              <Pill tone={READINESS_TONE[r.readiness] || 'neutral'}>{r.readiness}</Pill>
              {data.previous ? (
                <div className="space-y-0.5">
                  <TrendPill trend={data.overallTrend} delta={data.overallDelta} />
                  <Muted>
                    Previous: {pctText(data.previous.overall_pct)} ({data.previous.readiness}) on {fmtDate(data.previous.interview_date || data.previous.created_at, false)}
                  </Muted>
                </div>
              ) : (
                <Muted>First interview report for this student.</Muted>
              )}
            </Block>
            <Block icon={Users} title="Details">
              <div className="grid grid-cols-2 gap-3">
                <Fact label="Student">
                  <StudentLink id={data.student.id} name={data.student.name} />
                </Fact>
                <Fact label="Branch / roll">
                  {data.student.branch} • {data.student.roll_no}
                </Fact>
                <Fact label="Interview">{SOURCE_LABEL[r.source_type]}</Fact>
                <Fact label="Date">{fmtDate(r.interview_date || r.created_at, false)}</Fact>
                <Fact label="Mentor">{data.mentor.name}</Fact>
                <Fact label="Mentor role">{[data.mentor.mentor_type, data.mentor.department].filter(Boolean).join(' • ') || '—'}</Fact>
              </div>
            </Block>
            <Block icon={ThumbsUp} title="Summary">
              <div>
                <b>Strengths:</b> {r.strengths}
              </div>
              <div>
                <b>Weaknesses:</b> {r.weaknesses}
              </div>
              <div>
                <b>Recommendations:</b> {r.recommendations}
              </div>
              {r.summary && <div>{r.summary}</div>}
            </Block>
          </div>

          <Block icon={Gauge} title="Competency-wise performance" right={data.previous && <Muted>Marker = previous report</Muted>}>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {data.competencies.map((c: any) => (
                <div key={c.key} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-1.5">
                  <CompetencyBar label={c.label} score={c.score} previous={comp[c.key]?.previous} scale={data.scale} />
                  {comp[c.key] && comp[c.key].previous != null && <TrendPill trend={comp[c.key].trend} delta={comp[c.key].delta} unit="" />}
                  <div className="text-[#2D2824]">{c.comments}</div>
                  {c.strengths && <Muted>Strengths: {c.strengths}</Muted>}
                  {c.improvements && <Muted>To improve: {c.improvements}</Muted>}
                </div>
              ))}
            </div>
          </Block>

          <Block icon={History} title={`Interview history (${data.history.length})`}>
            <Table
              head={
                <>
                  <Th>Date</Th>
                  <Th>Interview</Th>
                  {data.criteria.map((c: any) => (
                    <Th key={c.key} className="text-center">
                      {c.label.split(' ')[0]}
                    </Th>
                  ))}
                  <Th>Overall</Th>
                  <Th>Readiness</Th>
                </>
              }
            >
              {data.history.map((h: any) => (
                <tr key={h.id} className={h.id === r.id ? 'bg-brand/5' : 'hover:bg-[#F3EFE7] cursor-pointer'} onClick={() => h.id !== r.id && onOpen(h.id)}>
                  <Td>{fmtDate(h.interview_date || h.created_at, false)}</Td>
                  <Td>
                    {h.title}
                    <div className="text-[10px] text-[#7E746A]">{h.mentor_name}</div>
                  </Td>
                  {data.criteria.map((c: any) => (
                    <Td key={c.key} className="text-center">
                      {h.scores[c.key] ?? '—'}
                    </Td>
                  ))}
                  <Td>
                    <b>{pctText(h.overall_pct)}</b>
                  </Td>
                  <Td>
                    <Pill tone={READINESS_TONE[h.readiness] || 'neutral'}>{h.readiness}</Pill>
                  </Td>
                </tr>
              ))}
            </Table>
          </Block>
          {data.transcript && <TranscriptBlock t={data.transcript} />}
        </div>
      )}
    </SidePanel>
  );
};
