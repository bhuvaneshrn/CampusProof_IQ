import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Clock, Cpu, Lock, Play, Send, XCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { CodeEditor } from './CodeEditor';
import { DriveAiInterview } from './DriveAiInterview';
import { TimerPill, fmtClock, useCountdown } from './useCountdown';

export interface MockExamPayload {
  aptitudeAnswers: Record<number, number>;
  machineCode: string;
  codingSubmissions: { questionId: number; language: string; code: string }[];
  paragraphAnswers: string[];
  interviewAnswers: string[];
}

interface Round {
  key: string;
  label: string;
  group: 'aptitude' | 'machine' | 'interview';
  problemIndex?: number;
  limitSeconds: number;
  camera: boolean;
  status: 'locked' | 'available' | 'running' | 'done';
  remainingSeconds: number | null;
}

interface Flow {
  attemptNo: number;
  rounds: Round[];
  complete: boolean;
  saved?: Record<string, any>;
  started: boolean;
  startsAt: string | null;
  secondsToStart: number;
}

interface Props {
  drive: any;
  hasResume: boolean;
  cameraAllowed: boolean;
  showToast: (m: string) => void;
  /** The exam hands its answers to the parent through this ref, so auto-submits (ESC, camera) never lose them. */
  collectRef: React.MutableRefObject<(() => MockExamPayload) | null>;
  onSubmitAll: () => Promise<void>;
  onReload: () => Promise<void> | void;
  onGoToProfile?: () => void;
}

const STATUS_TONE: Record<Round['status'], string> = {
  locked: 'bg-[#EAE3D5] text-[#7E746A]',
  available: 'bg-brand/12 text-brand-ink',
  running: 'bg-brand text-brand-on',
  done: 'semantic-status-surface--success',
};

const mins = (s: number) => `${Math.round(s / 60)} min`;

export const MockDriveExam: React.FC<Props> = ({ drive, hasResume, cameraAllowed, showToast, collectRef, onSubmitAll, onReload, onGoToProfile }) => {
  const [flow, setFlow] = useState<Flow | null>(null);
  const [fetchedAt, setFetchedAt] = useState(Date.now());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [viewKey, setViewKey] = useState<string | null>(null);
  const [apt, setApt] = useState<Record<number, number>>({});
  const [code, setCode] = useState<Record<number, string>>({});
  const [lang, setLang] = useState<Record<number, string>>({});
  const [machineCode, setMachineCode] = useState('');
  const [custom, setCustom] = useState<Record<number, string>>({});
  const [runOut, setRunOut] = useState<Record<number, any>>({});
  const [languages, setLanguages] = useState<{ id: string; label: string }[]>([{ id: 'python', label: 'Python 3' }]);
  const [runnerOn, setRunnerOn] = useState(false);
  const submittedRef = useRef(false);
  const draftKey = flow ? `cp-mock-draft-${drive.id}-${flow.attemptNo}` : '';

  const problems: any[] = drive.codingQuestions || [];
  const aptQs: any[] = drive.aptitudeQuestions || [];

  const loadFlow = useCallback(async () => {
    try {
      const f = await apiRequest<Flow>(`/api/student/mock-drives/${drive.id}/flow`);
      setFlow(f);
      setFetchedAt(Date.now());
      setError('');
    } catch (e: any) {
      setError(e?.message || 'Could not load the drive schedule.');
    }
  }, [drive.id]);

  useEffect(() => {
    void loadFlow();
    apiRequest<any>('/api/student/coding/config')
      .then((c) => {
        setRunnerOn(Boolean(c?.runner?.configured));
        if (c?.runner?.languages?.length) setLanguages(c.runner.languages);
      })
      .catch(() => {});
  }, [loadFlow]);

  // Drafts survive a refresh (the clocks live on the server, so a refresh cannot buy extra time).
  const loadedDraft = useRef('');
  useEffect(() => {
    if (!draftKey || loadedDraft.current === draftKey) return;
    loadedDraft.current = draftKey;
    try {
      const d = JSON.parse(window.localStorage.getItem(draftKey) || 'null');
      if (d) {
        setApt(d.apt || {});
        setCode(d.code || {});
        setLang(d.lang || {});
        setMachineCode(d.machineCode || '');
      }
    } catch {
      /* ignore a damaged draft */
    }
  }, [draftKey]);
  useEffect(() => {
    if (!draftKey || loadedDraft.current !== draftKey) return;
    window.localStorage.setItem(draftKey, JSON.stringify({ apt, code, lang, machineCode }));
  }, [draftKey, apt, code, lang, machineCode]);

  // Answers of rounds already finished come from the server, so a resumed attempt keeps them.
  const restoredFor = useRef('');
  useEffect(() => {
    if (!flow?.saved || restoredFor.current === draftKey) return;
    restoredFor.current = draftKey;
    const done = flow.saved;
    if (done.aptitude?.apt) setApt(done.aptitude.apt);
    flow.rounds.forEach((r) => {
      const a = done[r.key];
      if (r.group === 'machine' && a && r.problemIndex !== undefined) {
        if (typeof a.code === 'string') setCode((c) => ({ ...c, [r.problemIndex!]: a.code }));
        if (a.language) setLang((l) => ({ ...l, [r.problemIndex!]: a.language }));
      }
    });
  }, [flow, draftKey]);

  collectRef.current = () => ({
    aptitudeAnswers: apt,
    machineCode,
    codingSubmissions: problems.slice(0, 2).map((cq, i) => ({ questionId: cq.id || i + 1, language: lang[i] || 'python', code: code[i] ?? cq.starterCode ?? '' })),
    paragraphAnswers: [],
    interviewAnswers: [],
  });

  const current: Round | null = useMemo(() => {
    if (!flow) return null;
    return flow.rounds.find((r) => r.status === 'running') || flow.rounds.find((r) => r.status === 'available') || null;
  }, [flow]);
  const shown: Round | null = (viewKey && flow?.rounds.find((r) => r.key === viewKey)) || current || (flow ? flow.rounds[flow.rounds.length - 1] : null);

  const startDeadline = flow && !flow.started ? fetchedAt + flow.secondsToStart * 1000 : null;
  const toStart = useCountdown(startDeadline, () => void loadFlow());
  const roundDeadline = current?.status === 'running' && current.remainingSeconds !== null ? fetchedAt + current.remainingSeconds * 1000 : null;

  const answersRef = useRef<{ apt: Record<number, number>; code: Record<number, string>; lang: Record<number, string> }>({ apt: {}, code: {}, lang: {} });
  answersRef.current = { apt, code, lang };
  const finish = useCallback(async (key: string, why?: string) => {
    try {
      const a = answersRef.current;
      const match = key.match(/^machine_(\d+)$/);
      const answers = key === 'aptitude' ? { apt: a.apt } : match ? { code: a.code[Number(match[1]) - 1] ?? '', language: a.lang[Number(match[1]) - 1] || 'python' } : undefined;
      const f = await apiRequest<Flow>(`/api/student/mock-drives/${drive.id}/rounds/${key}/finish`, { method: 'POST', body: JSON.stringify({ answers }) });
      setFlow(f);
      setFetchedAt(Date.now());
      setViewKey(null);
      if (why) showToast(why);
    } catch (e: any) {
      showToast(e?.message || 'Could not finish the round.');
      void loadFlow();
    }
  }, [drive.id, loadFlow, showToast]);

  const left = useCountdown(roundDeadline, () => {
    if (current?.group === 'interview') return;                  // the interview component submits itself at zero
    if (current) void finish(current.key, `Time is up for ${current.label}. Moving on.`);
  });

  const start = async (r: Round) => {
    setBusy(r.key);
    try {
      const f = await apiRequest<Flow>(`/api/student/mock-drives/${drive.id}/rounds/${r.key}/start`, { method: 'POST' });
      setFlow(f);
      setFetchedAt(Date.now());
      setViewKey(null);
    } catch (e: any) {
      showToast(e?.message || 'Could not start the round.');
      void loadFlow();
    } finally {
      setBusy('');
    }
  };

  // Every round done (finished or out of time): score the drive once.
  useEffect(() => {
    if (flow?.complete && !submittedRef.current) {
      submittedRef.current = true;
      showToast('All rounds are complete. Submitting your mock drive.');
      void onSubmitAll();
    }
  }, [flow?.complete]);

  const run = async (i: number, isCustom: boolean) => {
    setBusy(`run:${i}`);
    try {
      const res = await apiRequest<any>(`/api/student/mock-drives/${drive.id}/coding/${i}/run`, {
        method: 'POST',
        body: JSON.stringify({ code: code[i] ?? problems[i]?.starterCode ?? '', language: lang[i] || 'python', custom: isCustom, stdin: custom[i] || '' }),
      });
      setRunOut((o) => ({ ...o, [i]: res }));
    } catch (e: any) {
      setRunOut((o) => ({ ...o, [i]: { error: e?.message || 'Run failed.' } }));
    } finally {
      setBusy('');
    }
  };

  if (error && !flow) return <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-700">{error}</div>;
  if (!flow || !shown) return <div className="p-6 text-center text-xs text-[#6A6158]">Loading the drive schedule…</div>;

  // -- Before the scheduled start ---------------------------------------------------------------------------------------
  if (!flow.started) {
    return (
      <div className="space-y-3 rounded-2xl border border-[#DFD7C8] bg-[#F3EFE7] p-6 text-center">
        <Clock aria-hidden="true" className="mx-auto h-8 w-8 text-brand-ink" />
        <div className="text-base font-bold text-[#17151B]">{drive.title} has not started yet</div>
        <p className="text-xs text-[#4A433C]">
          You are registered. The drive opens on <strong>{flow.startsAt ? new Date(flow.startsAt).toLocaleString() : `${drive.scheduledDate} ${drive.scheduledTime || ''}`}</strong>. This page unlocks by itself at that time.
        </p>
        {toStart !== null && <div className="text-3xl font-extrabold tabular-nums text-brand-ink">{fmtClock(toStart)}</div>}
        <p className="text-[11px] text-[#6A6158]">
          Order: Aptitude ({mins(flow.rounds[0].limitSeconds)}, no camera) → Machine tests (2 × {mins(flow.rounds[1]?.limitSeconds || 1500)}) → AI interview ({mins(flow.rounds[flow.rounds.length - 1].limitSeconds)}, camera on).
        </p>
      </div>
    );
  }

  const apitudeAnswered = Object.keys(apt).length;

  return (
    <div className="space-y-4">
      {/* Round tracker */}
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Rounds">
        {flow.rounds.map((r, n) => (
          <button
            key={r.key}
            type="button"
            role="tab"
            aria-selected={shown.key === r.key}
            disabled={r.status === 'locked'}
            onClick={() => setViewKey(r.key)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed ${STATUS_TONE[r.status]} ${shown.key === r.key ? 'ring-2 ring-brand' : ''}`}
          >
            {r.status === 'locked' ? <Lock aria-hidden="true" className="h-3 w-3" /> : r.status === 'done' ? <CheckCircle2 aria-hidden="true" className="h-3 w-3" /> : null}
            {n + 1}. {r.label}
          </button>
        ))}
        <span className="ml-auto">{current?.status === 'running' && <TimerPill seconds={left} label={current.label} />}</span>
      </div>

      {/* Round that has not been opened */}
      {shown.status === 'available' && (
        <div className="space-y-3 rounded-2xl border border-[#DFD7C8] bg-[#F3EFE7] p-5">
          <div className="text-sm font-bold text-[#17151B]">{shown.label}</div>
          <p className="text-xs text-[#4A433C]">
            {shown.group === 'aptitude' && `${aptQs.length} multiple-choice questions in ${mins(shown.limitSeconds)}. No camera in this round.`}
            {shown.group === 'machine' && `One coding problem with its own test cases, ${mins(shown.limitSeconds)}. Run your code on the examples; the hidden tests run when the round ends.`}
            {shown.group === 'interview' && `AI interview in ${mins(shown.limitSeconds)}. Your camera is on and monitored. Answer by speaking or typing a paragraph.`}
            {' '}The clock starts when you press Start and cannot be paused.
          </p>
          <button type="button" disabled={busy === shown.key} onClick={() => void start(shown)} className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-brand-on disabled:opacity-60">
            <Play aria-hidden="true" className="h-3.5 w-3.5" /> Start {shown.label}
          </button>
        </div>
      )}

      {shown.status === 'locked' && <div className="rounded-xl bg-[#F3EFE7] p-4 text-xs text-[#6A6158]">Finish the earlier rounds first. They run in order.</div>}
      {shown.status === 'done' && shown.group !== 'interview' && (
        <div className="rounded-xl bg-[#F3EFE7] p-4 text-xs text-[#6A6158]">{shown.label} is finished. It cannot be reopened.</div>
      )}

      {/* Round 1: aptitude */}
      {shown.group === 'aptitude' && shown.status === 'running' && (
        <div className="space-y-4">
          {aptQs.map((q: any, idx: number) => (
            <div key={idx} className="space-y-2 rounded-xl border border-[#DFD7C8] bg-[#F3EFE7] p-4">
              <div className="text-sm font-medium text-[#17151B]">
                Q{idx + 1}. {q.q} <span className="text-xs text-brand-ink">[{q.topic}]</span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(q.options || []).map((opt: string, oIdx: number) => (
                  <label key={oIdx} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-2.5 text-xs ${apt[idx] === oIdx ? 'border-brand bg-brand/12 text-[#17151B]' : 'border-[#DFD7C8] bg-[#FFFAF4] text-[#4A433C]'}`}>
                    <input type="radio" name={`apt-${idx}`} checked={apt[idx] === oIdx} onChange={() => setApt((p) => ({ ...p, [idx]: oIdx }))} />
                    {opt}
                  </label>
                ))}
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[#6A6158]">Answered {apitudeAnswered}/{aptQs.length}</span>
            <button type="button" onClick={() => void finish('aptitude', 'Aptitude submitted.')} className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-brand-accent px-4 py-2 text-xs font-bold text-brand-accent-on">
              <Send aria-hidden="true" className="h-3.5 w-3.5" /> Finish aptitude
            </button>
          </div>
        </div>
      )}

      {/* Round 2: machine tests */}
      {shown.group === 'machine' && shown.status === 'running' && (() => {
        const i = shown.problemIndex ?? 0;
        const cq = problems[i];
        const out = runOut[i];
        if (!cq) {
          return (
            <div className="space-y-3">
              {(drive.machineQuestions || []).map((mq: any) => (
                <div key={mq.id} className="rounded-xl border border-[#DFD7C8] bg-[#F3EFE7] p-3 text-xs">
                  <div className="font-semibold text-[#17151B]">{mq.title} ({mq.marks} marks)</div>
                  <div className="mt-1 text-[#6A6158]">{mq.prompt}</div>
                </div>
              ))}
              <CodeEditor ariaLabel="Machine round code" height={320} language={/\b(sql|select|query)/i.test(JSON.stringify(drive.machineQuestions || [])) ? 'sql' : 'python'} value={machineCode} onChange={setMachineCode} />
              <button type="button" onClick={() => void finish(shown.key, 'Machine test submitted.')} className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-brand-accent px-4 py-2 text-xs font-bold text-brand-accent-on"><Send aria-hidden="true" className="h-3.5 w-3.5" /> Finish machine test</button>
            </div>
          );
        }
        return (
          <div className="space-y-3">
            <div className="rounded-xl border border-[#DFD7C8] bg-[#F3EFE7] p-4 text-xs">
              <div className="text-sm font-bold text-[#17151B]">{cq.title} <span className="font-normal text-[#6A6158]">({cq.difficulty || 'Medium'} • {cq.marks || 10} marks)</span></div>
              <p className="mt-1 whitespace-pre-wrap text-[#2D2824]">{cq.prompt}</p>
              {cq.sampleInput !== undefined && cq.sampleInput !== '' && (
                <div className="mt-2 font-mono text-[11px] text-[#6A6158]">Sample: {String(cq.sampleInput)} → {String(cq.sampleOutput ?? '')}</div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-[11px] font-semibold text-[#4A433C]" htmlFor={`lang-${i}`}>Language</label>
              <select id={`lang-${i}`} value={lang[i] || 'python'} onChange={(e) => setLang((l) => ({ ...l, [i]: e.target.value }))} className="rounded-lg border border-[#CFC4B2] bg-[#FFFAF4] px-2 py-1 text-xs text-[#17151B]">
                {languages.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
              </select>
            </div>
            <CodeEditor ariaLabel={`Code for machine test ${i + 1}`} height={380} language={lang[i] || 'python'} value={code[i] ?? cq.starterCode ?? ''} onChange={(v) => setCode((c) => ({ ...c, [i]: v }))} />
            <div className="flex flex-wrap items-end gap-2">
              <button type="button" disabled={!runnerOn || busy === `run:${i}`} onClick={() => void run(i, false)} className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-brand px-3 py-2 text-xs font-semibold text-brand-on disabled:opacity-50">
                <Play aria-hidden="true" className="h-3.5 w-3.5" /> Run examples
              </button>
              <textarea rows={1} placeholder="Custom input (stdin)" value={custom[i] || ''} onChange={(e) => setCustom((c) => ({ ...c, [i]: e.target.value }))} className="max-w-xs rounded-lg border border-[#CFC4B2] bg-[#FFFAF4] p-2 font-mono text-xs text-[#17151B]" />
              <button type="button" disabled={!runnerOn || busy === `run:${i}`} onClick={() => void run(i, true)} className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#EAE3D5] px-3 py-2 text-xs font-semibold text-[#4A433C] disabled:opacity-50">
                <Cpu aria-hidden="true" className="h-3.5 w-3.5" /> Run with custom input
              </button>
              <span className="text-[10.5px] text-[#7E746A]">{runnerOn ? 'Runs are not scored. Hidden tests run when the round ends.' : 'Code runner offline: your code is still saved and tested on submission.'}</span>
            </div>
            {out?.error && <div className="rounded-lg bg-rose-500/10 p-2 text-xs text-rose-700">{out.error}</div>}
            {out?.tests && (
              <div className="space-y-1 text-[11px]">
                <div className="font-semibold text-[#4A433C]">Example tests: {out.tests.filter((t: any) => t.passed).length}/{out.tests.length} passed{out.hiddenTestCount ? ` • ${out.hiddenTestCount} hidden test(s) run on submission` : ''}</div>
                {out.tests.map((t: any) => (
                  <div key={t.index} className="flex flex-wrap items-start gap-2 rounded-lg border border-[#DFD7C8] bg-[#FFFAF4] p-2 font-mono">
                    {t.passed ? <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-brand-accent-ink" /> : <XCircle aria-hidden="true" className="h-3.5 w-3.5 text-rose-600" />}
                    <span>in: {String(t.input ?? '')}</span><span>expected: {String(t.expected ?? '')}</span><span>got: {String(t.actual ?? '')}</span>
                    {t.error && <span className="text-rose-700">{String(t.error).slice(0, 200)}</span>}
                  </div>
                ))}
              </div>
            )}
            {out?.custom && (
              <pre className="whitespace-pre-wrap rounded-lg border border-[#DFD7C8] bg-[#F3EFE7] p-2 font-mono text-[11px]">{out.custom.stdout || ''}{out.custom.stderr ? `\n${out.custom.stderr}` : ''}{out.custom.timedOut ? '\n(timed out)' : ''}</pre>
            )}
            <div className="flex justify-end">
              <button type="button" onClick={() => void finish(shown.key, `${shown.label} submitted.`)} className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-brand-accent px-4 py-2 text-xs font-bold text-brand-accent-on">
                <Send aria-hidden="true" className="h-3.5 w-3.5" /> Submit {shown.label}
              </button>
            </div>
          </div>
        );
      })()}

      {/* Round 3: AI interview (camera on, speech or text) */}
      {shown.group === 'interview' && (shown.status === 'running' || shown.status === 'done') && drive.aiInterview && (
        <DriveAiInterview
          test={drive.aiInterview}
          hasResume={hasResume}
          cameraAllowed={cameraAllowed}
          showToast={showToast}
          onChanged={onReload}
          onGoToProfile={onGoToProfile}
          remainingSeconds={shown.status === 'running' && shown.remainingSeconds !== null ? Math.max(0, Math.ceil((fetchedAt + shown.remainingSeconds * 1000 - Date.now()) / 1000)) : undefined}
          onFinished={() => void finish('interview', 'AI interview submitted.')}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DFD7C8] pt-3">
        <span className="text-[10.5px] text-[#7E746A]">Progress is saved on this device. Clocks run on the server, so refreshing does not add time.</span>
        <button type="button" onClick={() => { if (window.confirm('Submit the mock drive now? Rounds you have not finished will be scored as they are.')) { submittedRef.current = true; void onSubmitAll(); } }} className="cursor-pointer rounded-xl bg-[#EAE3D5] px-4 py-2 text-xs font-semibold text-[#4A433C]">
          Submit all &amp; exit
        </button>
      </div>
    </div>
  );
};
