import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { InterviewProctorCamera } from './InterviewProctorCamera';
import { TimerPill, useCountdown } from './useCountdown';
import { VoiceInputButton } from './VoiceInputButton';

interface Props {
  /** The interview test (drive-linked `aiInterview`, or a standalone test) with its `submission`. */
  test: any;
  /** Resume already on the student's profile. The interview never asks for another upload. */
  hasResume: boolean;
  cameraAllowed: boolean;
  showToast: (m: string) => void;
  /** Reload the drive list / interview list after the server state changed. */
  onChanged: () => void | Promise<void>;
  onGoToProfile?: () => void;
  /** Seconds left on the server's clock for this round (inside a mock drive). Without it the test's own duration applies. */
  remainingSeconds?: number | null;
  /** Called once the interview has been submitted (by the student or by the clock). */
  onFinished?: () => void;
}

/**
 * AI interview round of a mock drive: starts from the resume on the profile, camera-proctored, evaluated on submit,
 * with the report shown inline in the drive.
 */
export const DriveAiInterview: React.FC<Props> = ({ test: t, hasResume, cameraAllowed, showToast, onChanged, onGoToProfile, remainingSeconds, onFinished }) => {
  const sub = t.submission;
  const questions: any[] = sub?.questions || [];
  const evalData = sub?.evaluation;
  const [answers, setAnswers] = useState<string[]>([]);
  const answersRef = useRef<string[]>([]);
  const [busy, setBusy] = useState(false);
  const progressTimer = useRef<number>();
  const warnings = useRef({ count: 0, reason: '' });
  const [interim, setInterim] = useState<{ index: number; text: string } | null>(null);
  const submittedRef = useRef(false);

  useEffect(() => {
    const next = sub?.answers?.length ? sub.answers : Array(questions.length).fill('');
    setAnswers(next);
    answersRef.current = next;
  }, [sub?.id, sub?.status, questions.length]);

  const pushProgress = (arr: string[], warn?: { count: number; reason: string }) => {
    if (warn) warnings.current = warn;
    window.clearTimeout(progressTimer.current);
    progressTimer.current = window.setTimeout(() => {
      void apiRequest(`/api/student/mock-interviews/${t.id}/progress`, {
        method: 'POST',
        body: JSON.stringify({
          answeredCount: arr.filter((a) => String(a || '').trim()).length,
          totalQuestions: questions.length,
          proctoringWarnings: warnings.current.count,
          lastWarningReason: warnings.current.reason,
          cameraActive: true,
        }),
      }).catch(() => {});
    }, warn ? 50 : 1200);
  };

  const start = async () => {
    setBusy(true);
    try {
      await apiRequest(`/api/student/mock-interviews/${t.id}/start`, { method: 'POST' });
      showToast('Interview questions generated from the resume on your profile.');
      await onChanged();
    } catch (err: any) {
      showToast(err?.message || 'Could not start the interview.');
    } finally {
      setBusy(false);
    }
  };

  const submit = async (arr: string[], proctoring?: { flagged: boolean; warnings: number; reason: string; events: string[] }) => {
    setBusy(true);
    try {
      const res = await apiRequest<{ totalScore: number; maxScore: number }>(`/api/student/mock-interviews/${t.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({
          answers: arr,
          proctoringFlagged: Boolean(proctoring?.flagged),
          proctoringWarnings: proctoring?.warnings || 0,
          proctoringReason: proctoring?.reason || '',
          proctoringEvents: proctoring?.events || [],
        }),
      });
      showToast(
        proctoring?.flagged
          ? `3/3 proctoring warnings: interview auto-submitted (${res.totalScore}/${res.maxScore}) and marked as COPY.`
          : `Scored ${res.totalScore}/${res.maxScore}.`
      );
      submittedRef.current = true;
      await onChanged();
      onFinished?.();
    } catch (err: any) {
      showToast(err?.message || 'Could not submit the interview.');
    } finally {
      setBusy(false);
    }
  };

  const flagged = Boolean(evalData?.proctoringFlagged || evalData?.proctoringStatus === 'COPY');
  const ended = t.status === 'ended';
  const inProgress = !ended && questions.length > 0 && sub?.status !== 'evaluated';
  // The clock: the server's remaining seconds inside a drive, otherwise the test's own duration from when it was opened.
  const deadline = React.useMemo(() => {
    if (!inProgress) return null;
    if (typeof remainingSeconds === 'number') return Date.now() + remainingSeconds * 1000;
    const key = `cp-interview-start-${t.id}-${sub?.id}`;
    const started = Number(window.sessionStorage.getItem(key)) || Date.now();
    window.sessionStorage.setItem(key, String(started));
    return started + (Number(t.duration_minutes) || 25) * 60 * 1000;
  }, [inProgress, remainingSeconds === null || remainingSeconds === undefined, t.id, sub?.id]);
  const secondsLeft = useCountdown(deadline, () => {
    if (!submittedRef.current && !busy) {
      showToast('Time is up. Submitting your interview answers.');
      void submit(answersRef.current);
    }
  });
  const canStart = !ended && sub?.status !== 'evaluated' && (questions.length === 0 || sub?.status === 'retake_granted');

  return (
    <div className="p-4 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-bold text-[#17151B] flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-brand-ink" /> AI Interview round
          </div>
          <div className="text-[11px] text-[#6A6158]">
            Role: <strong className="text-brand-ink">{t.target_role}</strong> • {t.question_count} questions • {t.duration_minutes} min • one attempt
          </div>
        </div>
        <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${sub?.status === 'evaluated' ? 'semantic-status-surface--success' : 'semantic-status-surface--neutral'}`}>
          {ended && sub?.status !== 'evaluated'
            ? 'Ended by T&P Officer'
            : sub?.status === 'evaluated'
            ? flagged ? `Marked as COPY • ${sub.total_score}/${sub.max_score}` : `Scored ${sub.total_score}/${sub.max_score}`
            : sub?.status === 'retake_granted' ? 'Retest granted'
            : inProgress ? 'In progress' : 'Not started'}
        </span>
      </div>

      {canStart && (
        <div className="space-y-2">
          <p className="text-xs text-[#4A433C]">
            Questions are generated from the resume already on your profile. There is nothing to upload here.
          </p>
          {hasResume ? (
            <button
              type="button"
              disabled={busy}
              onClick={start}
              className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              Start AI interview
            </button>
          ) : (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>Add your resume once on My Profile &amp; Resume. It is then used for the interview and your ATS score.</span>
              {onGoToProfile && (
                <button type="button" onClick={onGoToProfile} className="px-3 py-1.5 rounded-lg bg-brand text-brand-on font-semibold cursor-pointer">
                  Go to profile
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {inProgress && (
        <div className="space-y-3">
          {cameraAllowed ? (
            <InterviewProctorCamera
              active
              testId={t.id}
              onWarning={(count, reason) => {
                showToast(`Proctoring warning ${count}/3: ${reason}`);
                pushProgress(answersRef.current, { count, reason });
              }}
              onAutoSubmitCopy={(count, reason, events) => void submit(answersRef.current, { flagged: true, warnings: count, reason, events })}
            />
          ) : (
            <div className="p-3 rounded-xl bg-emerald-600/10 border border-emerald-600/30 text-xs text-emerald-700 font-semibold">
              Non-camera mode (under-18 protection: webcam monitoring is off until guardian consent is verified).
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] font-semibold text-brand-ink">Strict mode: 1 attempt • camera proctored • copy/paste disabled • speak or type</div>
            <TimerPill seconds={secondsLeft} />
          </div>
          {questions.map((q: any, i: number) => (
            <div key={q.id || i} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded bg-brand/12 text-brand-ink text-[10px] font-bold uppercase">{q.category || 'Technical'}</span>
                <span className="text-[11px] font-semibold text-[#6A6158]">{q.maxMarks || 20} marks</span>
              </div>
              <div className="text-sm font-semibold text-[#17151B]">Q{i + 1}. {q.question}</div>
              <textarea
                rows={5}
                placeholder="Type your answer in a paragraph, or press 'Speak your answer' (paste is disabled)..."
                value={(answers[i] || '') + (interim?.index === i && interim.text ? ` ${interim.text}` : '')}
                onPaste={(e) => { e.preventDefault(); showToast('Paste is disabled during the AI interview.'); }}
                onCopy={(e) => e.preventDefault()}
                onCut={(e) => e.preventDefault()}
                onChange={(e) => {
                  const next = [...answers];
                  next[i] = e.target.value;
                  setAnswers(next);
                  answersRef.current = next;
                  pushProgress(next);
                }}
                className="w-full p-2.5 rounded-lg bg-[#FFFAF4] border border-[#CFC4B2] text-xs leading-5 text-[#17151B]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <VoiceInputButton
                  disabled={busy}
                  onInterim={(text) => setInterim(text ? { index: i, text } : null)}
                  onAppend={(text) => {
                    if (!text) return;
                    const next = [...answersRef.current];
                    next[i] = `${next[i] ? `${next[i].trimEnd()} ` : ''}${text}`;
                    setAnswers(next);
                    answersRef.current = next;
                    pushProgress(next);
                  }}
                />
                <span className="text-[10.5px] text-[#7E746A]">{(answers[i] || '').trim().split(/\s+/).filter(Boolean).length} words</span>
              </div>
            </div>
          ))}
          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => void submit(answers)}
              className="px-5 py-2.5 rounded-xl bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Submit for AI evaluation
            </button>
          </div>
        </div>
      )}

      {sub?.status === 'evaluated' && evalData && (
        <div className={`p-4 rounded-xl border space-y-3 ${flagged ? 'bg-rose-500/10 border-rose-500/40' : 'bg-brand-accent/10 border-brand-accent/35'}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-brand-accent-ink">AI interview result — {evalData.readinessVerdict}</div>
              <div className="text-2xl font-extrabold text-[#17151B]">{sub.total_score} / {sub.max_score}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              {flagged && <span className="px-2.5 py-1 rounded-full bg-rose-600 text-white text-[11px] font-bold">MARKED AS COPY ({evalData.proctoringWarnings || 3}/3 warnings)</span>}
              {evalData.isRetest && <span className="px-2.5 py-1 rounded-full bg-amber-600 text-white text-[11px] font-bold">RETEST</span>}
            </div>
          </div>
          {flagged && (
            <div className="p-2.5 rounded-lg bg-rose-600/10 border border-rose-600/30 text-xs text-rose-800 font-medium">
              Auto-submitted after 3/3 camera warnings: {evalData.proctoringReason || 'face turned away or looking down.'}
            </div>
          )}
          <div className="text-[11px] text-[#6A6158] font-medium">Attempt locked (1/1 used). Only your T&amp;P Officer can authorize a retest.</div>
          <p className="text-xs text-[#17151B] leading-relaxed">{evalData.overallFeedback}</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="font-bold text-brand-accent-ink mb-1">Strengths</div>
              <ul className="space-y-1 text-[#2D2824]">{(evalData.strengths || []).map((s: string, i: number) => <li key={i}>• {s}</li>)}</ul>
            </div>
            <div className="p-3 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="font-bold text-brand-ink mb-1">Areas to improve</div>
              <ul className="space-y-1 text-[#2D2824]">{(evalData.improvements || []).map((s: string, i: number) => <li key={i}>• {s}</li>)}</ul>
            </div>
          </div>
          <div className="space-y-2">
            <div className="text-xs font-bold text-[#17151B]">Per-question breakdown</div>
            {(evalData.questionEvaluations || []).map((qe: any, i: number) => (
              <div key={i} className="p-3 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-1">
                <div className="flex justify-between font-semibold text-[#17151B]">
                  <span>Q{i + 1}. {questions[i]?.question}</span>
                  <span className="text-brand-accent-ink shrink-0 ml-2">{qe.score}/{qe.maxMarks}</span>
                </div>
                <div className="text-[#6A6158]">Your answer: {sub.answers?.[i] || '(blank)'}</div>
                <div className="text-brand-ink">Feedback: {qe.feedback}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
