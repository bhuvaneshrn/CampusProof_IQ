import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock, Code2, Cpu, Play, Save, Send, Sparkles, XCircle } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Btn, Card, Empty, Field, FormError, PageState, Pill, Segmented, StudentPageProps, Table, Td, Th, fmtDate, inputCls, pct, show, useStudentApi } from './shared';

const STATUS_TONE: Record<string, any> = { pending: 'neutral', in_progress: 'info', submitted: 'warn', completed: 'good' };

export const StudentCoding: React.FC<StudentPageProps> = ({ onToast }) => {
  const list = useStudentApi<any>('/api/student/coding/assessments');
  const cfg = useStudentApi<any>('/api/student/coding/config');
  const [openId, setOpenId] = useState<number | null>(null);
  const [filter, setFilter] = useState('all');

  if (openId) {
    return (
      <CodingWorkspace
        id={openId}
        onToast={onToast}
        onBack={() => {
          setOpenId(null);
          void list.reload();
        }}
      />
    );
  }
  if (!list.data || !cfg.data) return <PageState loading={list.loading || cfg.loading} error={list.error || cfg.error} onRetry={() => { void list.reload(); void cfg.reload(); }} label="coding tests" />;

  const items: any[] = list.data.assessments || [];
  const shown = filter === 'all' ? items : items.filter((a) => a.status === filter);
  const runner = cfg.data.runner || {};

  return (
    <div className="space-y-5">
      {!runner.configured && (
        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-600/30 text-xs text-amber-900 flex gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{runner.message || 'Code execution is not configured, so tests contain concept questions only.'}</span>
        </div>
      )}
      <NewTest cfg={cfg.data} onCreated={(id, msg) => { onToast(msg); setOpenId(id); }} />

      <Card
        title="My coding tests"
        subtitle="Scores are produced only by running your code against test cases (and the answer key for concept questions). AI feedback is advisory and never changes a score."
        actions={
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { id: 'all', label: 'All', count: items.length },
              ...['pending', 'in_progress', 'submitted', 'completed'].map((s) => ({ id: s, label: cfg.data.statusLabels?.[s] || s, count: items.filter((a) => a.status === s).length })),
            ]}
          />
        }
      >
        {shown.length === 0 ? (
          <Empty>{items.length ? 'No tests with this status.' : 'You have not taken a coding test yet. Generate one above.'}</Empty>
        ) : (
          <Table head={<><Th>Test</Th><Th>Questions</Th><Th>Status</Th><Th>Machine score</Th><Th>Date</Th><Th /></>}>
            {shown.map((a) => (
              <tr key={a.id}>
                <Td>
                  <div className="font-semibold text-[#17151B]">{a.title}</div>
                  <div className="text-[10.5px] text-[#7E746A]">Source: {a.source === 'ai' ? 'AI-generated (validated)' : a.source === 'question_bank' ? 'Question bank' : 'AI + question bank'}</div>
                </Td>
                <Td>{a.codingCount} coding • {a.conceptCount} concept</Td>
                <Td>
                  <Pill tone={STATUS_TONE[a.status]}>{a.statusLabel}</Pill>
                  {a.evaluationError && <div className="text-[10.5px] text-rose-700 mt-1">Awaiting evaluation</div>}
                </Td>
                <Td>{a.score != null ? `${a.score}/${a.max} (${pct(a.pct)})` : '—'}</Td>
                <Td>{fmtDate(a.date || a.createdAt)}</Td>
                <Td>
                  <Btn onClick={() => setOpenId(a.id)} variant={a.status === 'completed' ? 'secondary' : 'primary'}>
                    {a.status === 'completed' ? 'View result' : a.status === 'submitted' ? 'Open' : a.status === 'pending' ? 'Start' : 'Continue'}
                  </Btn>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
};

const NewTest: React.FC<{ cfg: any; onCreated: (id: number, msg: string) => void }> = ({ cfg, onCreated }) => {
  const runner = cfg.runner || {};
  const [form, setForm] = useState({ language: 'python', topic: cfg.topics?.[0] || 'Arrays & Strings', difficulty: 'Easy', codingCount: runner.configured ? 2 : 0, conceptCount: 5 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest('/api/student/coding/assessments', { method: 'POST', body: JSON.stringify(form) });
      onCreated(res.assessment.id, res.message || 'Test generated.');
    } catch (err: any) {
      setError(err?.message || 'Could not generate the test.');
    } finally {
      setBusy(false);
    }
  };
  const marks = (form.codingCount * (cfg.marks?.coding?.[form.difficulty] || 0) + form.conceptCount * (cfg.marks?.concept || 0)) || 0;
  return (
    <Card title="Generate a coding knowledge test" subtitle="Questions are generated by AI and validated by running a reference solution; if that is not possible, the built-in question bank is used.">
      <form onSubmit={submit} className="grid grid-cols-2 md:grid-cols-6 gap-3 items-end">
        <Field label="Language">
          <select className={inputCls} value={form.language} onChange={(e) => set('language', e.target.value)}>
            {(runner.languages || []).map((l: any) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </Field>
        <Field label="Topic">
          <select className={inputCls} value={form.topic} onChange={(e) => set('topic', e.target.value)}>
            {(cfg.topics || []).map((t: string) => <option key={t}>{t}</option>)}
          </select>
        </Field>
        <Field label="Difficulty">
          <select className={inputCls} value={form.difficulty} onChange={(e) => set('difficulty', e.target.value)}>
            {(cfg.difficulties || []).map((t: string) => <option key={t}>{t}</option>)}
          </select>
        </Field>
        <Field label="Coding problems" hint={runner.configured ? '0–3' : 'needs code execution'}>
          <input type="number" min={0} max={3} disabled={!runner.configured} className={inputCls} value={form.codingCount} onChange={(e) => set('codingCount', Math.max(0, Math.min(3, Number(e.target.value) || 0)))} />
        </Field>
        <Field label="Concept questions" hint="0–10">
          <input type="number" min={0} max={10} className={inputCls} value={form.conceptCount} onChange={(e) => set('conceptCount', Math.max(0, Math.min(10, Number(e.target.value) || 0)))} />
        </Field>
        <Btn type="submit" variant="primary" busy={busy} disabled={form.codingCount + form.conceptCount === 0}>
          <Sparkles className="w-3.5 h-3.5" /> Generate ({marks} marks)
        </Btn>
      </form>
      <FormError error={error} />
    </Card>
  );
};

// ---------------------------------------------------------------------------------------------------------------------
// taking / reviewing one test
// ---------------------------------------------------------------------------------------------------------------------
const CodingWorkspace: React.FC<{ id: number; onBack: () => void; onToast: (m: string) => void }> = ({ id, onBack, onToast }) => {
  const { data: a, error, loading, reload, setData } = useStudentApi<any>(`/api/student/coding/assessments/${id}`);
  const [code, setCode] = useState<Record<string, string>>({});
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [runOut, setRunOut] = useState<Record<string, any>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const init = useRef(false);

  useEffect(() => {
    if (!a || init.current) return;
    init.current = true;
    const c: Record<string, string> = {};
    for (const p of a.questions?.coding || []) c[p.id] = a.drafts?.code?.[p.id] ?? p.starterCode ?? '';
    setCode(c);
    const ans: Record<string, number> = {};
    for (const [k, v] of Object.entries(a.drafts?.answers || {})) if (v !== null && v !== '' && !Number.isNaN(Number(v))) ans[k] = Number(v);
    setAnswers(ans);
  }, [a]);

  const editable = a && (a.status === 'pending' || a.status === 'in_progress');

  const saveDraft = async (silent = false) => {
    if (!editable) return;
    try {
      const res = await apiRequest(`/api/student/coding/assessments/${id}/draft`, { method: 'PUT', body: JSON.stringify({ code, answers }) });
      setSavedAt(res.savedAt);
      setDirty(false);
      if (!silent) onToast('Draft saved.');
    } catch (err: any) {
      if (!silent) setMsg(err?.message || 'Could not save the draft.');
    }
  };

  // autosave 4 s after the last change
  useEffect(() => {
    if (!dirty || !editable) return;
    const t = window.setTimeout(() => void saveDraft(true), 4000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, code, answers]);

  // time remaining (advisory: answers are only locked on submit)
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const remaining = useMemo(() => {
    if (!a?.startedAt || !a?.timeLimitMinutes || !editable) return null;
    const end = new Date(a.startedAt).getTime() + a.timeLimitMinutes * 60000;
    return Math.round((end - now) / 1000);
  }, [a, now, editable]);

  if (!a) return <PageState loading={loading} error={error} onRetry={reload} label="the test" />;

  const run = async (qid: string, withCustom: boolean) => {
    setBusy(`run:${qid}`);
    setMsg('');
    try {
      const res = await apiRequest(`/api/student/coding/assessments/${id}/run`, {
        method: 'POST',
        body: JSON.stringify({ questionId: qid, code: code[qid] || '', ...(withCustom ? { customInput: custom[qid] || '' } : {}) }),
      });
      setRunOut((o) => ({ ...o, [qid]: res }));
      setDirty(false);
      if (a.status === 'pending') setData({ ...a, status: 'in_progress', statusLabel: 'In Progress', startedAt: a.startedAt || new Date().toISOString() });
    } catch (err: any) {
      setMsg(err?.message || 'Could not run the code.');
    } finally {
      setBusy('');
    }
  };

  const submit = async () => {
    setConfirm(false);
    setBusy('submit');
    setMsg('');
    try {
      const res = await apiRequest(`/api/student/coding/assessments/${id}/submit`, { method: 'POST', body: JSON.stringify({ code, answers }) });
      setData(res);
      onToast(`Evaluated: ${res.score}/${res.max} (${pct(res.pct)}).`);
    } catch (err: any) {
      setMsg(err?.message || 'Submission failed.');
      await reload();
    } finally {
      setBusy('');
    }
  };

  const evaluate = async () => {
    setBusy('eval');
    setMsg('');
    try {
      setData(await apiRequest(`/api/student/coding/assessments/${id}/evaluate`, { method: 'POST' }));
    } catch (err: any) {
      setMsg(err?.message || 'Evaluation is still unavailable.');
    } finally {
      setBusy('');
    }
  };

  const coding: any[] = a.questions?.coding || [];
  const concepts: any[] = a.questions?.concepts || [];
  const res = a.results;
  const answered = concepts.filter((q) => answers[q.id] !== undefined).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button onClick={async () => { if (dirty) await saveDraft(true); onBack(); }} className="text-xs text-brand-ink flex items-center gap-1 cursor-pointer">
          <ArrowLeft className="w-4 h-4" /> All coding tests
        </button>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Pill tone={STATUS_TONE[a.status]}>{a.statusLabel}</Pill>
          {remaining !== null && (
            <Pill tone={remaining < 0 ? 'bad' : remaining < 300 ? 'warn' : 'neutral'}>
              <Clock className="w-3 h-3" /> {remaining < 0 ? 'Time limit passed' : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')} left`}
            </Pill>
          )}
          {editable && <span className="text-[11px] text-[#7E746A]">{dirty ? 'Unsaved changes…' : savedAt ? `Draft saved ${fmtDate(savedAt)}` : ''}</span>}
          {editable && (
            <>
              <Btn onClick={() => saveDraft(false)}><Save className="w-3.5 h-3.5" /> Save draft</Btn>
              <Btn variant="primary" busy={busy === 'submit'} onClick={() => setConfirm(true)}><Send className="w-3.5 h-3.5" /> Submit</Btn>
            </>
          )}
        </div>
      </div>

      <Card title={a.title} subtitle={`${coding.length} coding problem(s) • ${concepts.length} concept question(s) • ${a.max} marks • time guide ${a.timeLimitMinutes} min`}>
        {a.status === 'submitted' && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-600/30 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
            <span>Your answers are submitted and locked, but have not been evaluated yet{a.evaluationError ? `: ${a.evaluationError}` : '.'}</span>
            <Btn variant="primary" busy={busy === 'eval'} onClick={evaluate}>Evaluate now</Btn>
          </div>
        )}
        {msg && <FormError error={msg} />}
        {confirm && (
          <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs flex flex-wrap items-center justify-between gap-2">
            <span>
              Submit now? You answered {answered}/{concepts.length} concept question(s). Answers cannot be changed after submission.
            </span>
            <span className="flex gap-2">
              <Btn onClick={() => setConfirm(false)}>Keep working</Btn>
              <Btn variant="primary" onClick={submit}>Submit for evaluation</Btn>
            </span>
          </div>
        )}
      </Card>

      {res && <ResultSummary a={a} />}

      {coding.map((p, i) => {
        const r = res?.coding?.find((x: any) => x.id === p.id);
        const out = runOut[p.id];
        return (
          <Card
            key={p.id}
            title={`Problem ${i + 1}: ${p.title}`}
            subtitle={`${p.difficulty} • ${p.marks} marks • ${p.testCount} test cases (${p.hiddenTestCount} hidden)`}
            actions={r && <Pill tone={r.passed === r.total ? 'good' : r.passed ? 'warn' : 'bad'}>{r.passed}/{r.total} tests • {r.score}/{r.max}</Pill>}
          >
            <p className="text-xs text-[#2D2824] whitespace-pre-wrap">{p.prompt}</p>
            {(p.inputFormat || p.outputFormat) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] text-[#4A433C]">
                {p.inputFormat && <div><strong>Input:</strong> {p.inputFormat}</div>}
                {p.outputFormat && <div><strong>Output:</strong> {p.outputFormat}</div>}
              </div>
            )}
            {(p.examples || []).length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {p.examples.map((ex: any, k: number) => (
                  <div key={k} className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] text-[11px] font-mono">
                    <div className="text-[#6A6158] font-sans font-semibold">Example {k + 1}</div>
                    <div>in: <pre className="inline whitespace-pre-wrap">{ex.input}</pre></div>
                    <div>out: <pre className="inline whitespace-pre-wrap">{ex.expected}</pre></div>
                  </div>
                ))}
              </div>
            )}
            <textarea
              aria-label={`Code for problem ${i + 1}`}
              spellCheck={false}
              readOnly={!editable}
              value={code[p.id] ?? ''}
              onChange={(e) => {
                setCode((c) => ({ ...c, [p.id]: e.target.value }));
                setDirty(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Tab' && editable) {
                  e.preventDefault();
                  const el = e.currentTarget;
                  const s = el.selectionStart;
                  const v = el.value.slice(0, s) + '    ' + el.value.slice(el.selectionEnd);
                  setCode((c) => ({ ...c, [p.id]: v }));
                  setDirty(true);
                  requestAnimationFrame(() => el.setSelectionRange(s + 4, s + 4));
                }
              }}
              rows={14}
              className="w-full p-3 rounded-xl bg-[#17151B] text-[#F3EFE7] font-mono text-xs leading-5 border border-[#2D2824] focus:outline-none focus:border-brand"
            />
            {editable && (
              <div className="flex flex-wrap items-end gap-2">
                <Btn variant="primary" busy={busy === `run:${p.id}`} onClick={() => run(p.id, false)} disabled={!a.runner?.configured}>
                  <Play className="w-3.5 h-3.5" /> Run examples
                </Btn>
                <textarea
                  rows={1}
                  placeholder="Custom input (stdin)"
                  value={custom[p.id] || ''}
                  onChange={(e) => setCustom((c) => ({ ...c, [p.id]: e.target.value }))}
                  className={`${inputCls} font-mono max-w-xs`}
                />
                <Btn busy={busy === `run:${p.id}`} onClick={() => run(p.id, true)} disabled={!a.runner?.configured}>
                  <Cpu className="w-3.5 h-3.5" /> Run with custom input
                </Btn>
                <span className="text-[10.5px] text-[#7E746A]">Runs are not scored. Hidden tests run only on submission.</span>
              </div>
            )}
            {out?.tests && <TestTable tests={out.tests} caption="Example test run (not scored)" />}
            {out?.custom && (
              <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-[11px] font-mono space-y-1">
                <div className="font-sans font-semibold text-[#4A433C]">Custom run {out.custom.timedOut ? '(timed out)' : out.custom.phase === 'compile' ? '(compile error)' : ''}</div>
                <pre className="whitespace-pre-wrap">{out.custom.stdout || '(no output)'}</pre>
                {out.custom.stderr && <pre className="whitespace-pre-wrap text-rose-700">{out.custom.stderr}</pre>}
              </div>
            )}
            {r && <TestTable tests={r.tests} caption="Evaluation (all tests)" />}
          </Card>
        );
      })}

      {concepts.length > 0 && (
        <Card title="Concept questions" subtitle={`${answered}/${concepts.length} answered`}>
          <ol className="space-y-3">
            {concepts.map((q, i) => {
              const r = res?.concepts?.find((x: any) => x.id === q.id);
              return (
                <li key={q.id} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
                  <div className="flex items-start justify-between gap-2 text-xs font-medium text-[#17151B]">
                    <span>
                      {i + 1}. {q.question}
                    </span>
                    <span className="shrink-0 flex items-center gap-1">
                      <Pill>{q.topic}</Pill>
                      {r && (r.correct ? <Pill tone="good">+{r.score}</Pill> : <Pill tone="bad">0/{r.max}</Pill>)}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                    {(q.options || []).map((opt: string, k: number) => {
                      const chosen = answers[q.id] === k;
                      const isKey = q.answer !== undefined && q.answer === k;
                      return (
                        <label
                          key={k}
                          className={`flex items-center gap-2 p-2 rounded-lg border text-xs cursor-pointer ${
                            isKey ? 'border-brand-accent bg-brand-accent/10' : chosen && r ? 'border-rose-600/50 bg-rose-600/10' : chosen ? 'border-brand bg-brand/10' : 'border-[#DFD7C8] bg-[#FFFAF4]'
                          }`}
                        >
                          <input
                            type="radio"
                            name={`q-${q.id}`}
                            disabled={!editable}
                            checked={chosen}
                            onChange={() => {
                              setAnswers((s) => ({ ...s, [q.id]: k }));
                              setDirty(true);
                            }}
                          />
                          {opt}
                        </label>
                      );
                    })}
                  </div>
                  {q.explanation && <div className="text-[11px] text-[#4A433C]">Explanation: {q.explanation}</div>}
                </li>
              );
            })}
          </ol>
        </Card>
      )}
    </div>
  );
};

const TestTable: React.FC<{ tests: any[]; caption: string }> = ({ tests, caption }) => (
  <div className="space-y-1">
    <div className="text-[11px] font-semibold text-[#4A433C]">{caption}: {tests.filter((t) => t.passed).length}/{tests.length} passed</div>
    <Table head={<><Th>#</Th><Th>Result</Th><Th>Input</Th><Th>Expected</Th><Th>Your output</Th></>}>
      {tests.map((t) => (
        <tr key={t.index}>
          <Td>{t.index}</Td>
          <Td>{t.passed ? <span className="text-brand-accent-ink flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Pass</span> : <span className="text-rose-700 flex items-center gap-1"><XCircle className="w-3.5 h-3.5" /> Fail</span>}</Td>
          {t.hidden ? (
            <Td className="text-[#7E746A] italic" >
              Hidden test{t.error ? ` — ${t.error}` : ''}
            </Td>
          ) : (
            <>
              <Td><pre className="font-mono whitespace-pre-wrap max-w-[14rem]">{show(t.input, '')}</pre></Td>
              <Td><pre className="font-mono whitespace-pre-wrap max-w-[14rem]">{show(t.expected, '')}</pre></Td>
              <Td>
                <pre className="font-mono whitespace-pre-wrap max-w-[14rem]">{show(t.actual, '')}</pre>
                {t.error && <div className="text-rose-700 text-[10.5px] whitespace-pre-wrap">{String(t.error).slice(0, 300)}</div>}
              </Td>
            </>
          )}
        </tr>
      ))}
    </Table>
  </div>
);

const ResultSummary: React.FC<{ a: any }> = ({ a }) => {
  const res = a.results || {};
  const fb = a.aiFeedback;
  const list = (title: string, items?: string[]) =>
    items && items.length > 0 ? (
      <div>
        <div className="text-[11px] font-semibold text-[#4A433C]">{title}</div>
        <ul className="list-disc ml-4 text-xs text-[#2D2824] space-y-0.5">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
      </div>
    ) : null;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
      <Card title="Machine score (authoritative)" subtitle={res.method}>
        <div className="dashboard-metric text-[#17151B]">
          {res.score}/{res.max} <span className="text-base text-[#6A6158]">({pct(res.pct)})</span>
        </div>
        <ul className="text-xs text-[#4A433C] space-y-0.5">
          {(res.coding || []).map((c: any) => (
            <li key={c.id}>
              <Code2 className="w-3 h-3 inline mr-1" />
              {c.title}: {c.passed}/{c.total} tests → {c.score}/{c.max}
            </li>
          ))}
          {(res.concepts || []).length > 0 && (
            <li>
              Concept questions: {res.concepts.filter((c: any) => c.correct).length}/{res.concepts.length} correct →{' '}
              {res.concepts.reduce((s: number, c: any) => s + (c.score || 0), 0)}/{res.concepts.reduce((s: number, c: any) => s + (c.max || 0), 0)}
            </li>
          )}
        </ul>
        <div className="text-[10.5px] text-[#7E746A]">Evaluated {fmtDate(a.completedAt)}</div>
      </Card>
      <Card
        title={<span className="flex items-center gap-1.5"><Sparkles className="w-4 h-4 text-brand-ink" /> Feedback</span>}
        subtitle={fb?.provider === 'rules' ? 'Rule-based feedback from your test results (AI service unavailable).' : 'AI explanation of your results. It does not change the machine score above.'}
        className="lg:col-span-2"
      >
        {!fb ? (
          <Empty>No feedback was generated.</Empty>
        ) : (
          <div className="space-y-2">
            {fb.summary && <p className="text-xs text-[#2D2824]">{fb.summary}</p>}
            {list('Strengths', fb.strengths)}
            {list('Weak areas', fb.weaknesses)}
            {list('Recommendations', fb.recommendations)}
            {(fb.perProblem || []).length > 0 && (
              <div className="space-y-1.5">
                {fb.perProblem.map((p: any, i: number) => (
                  <div key={i} className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] text-xs">
                    <div className="font-semibold">{p.title}</div>
                    {p.explanation && <div className="text-[#4A433C]">{p.explanation}</div>}
                    {p.improvement && <div className="text-brand-ink">Improve: {p.improvement}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
};
