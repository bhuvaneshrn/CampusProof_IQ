import React, { useEffect, useState } from 'react';
import { Loader2, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { Modal, Pill } from '../portals/mentor/ui';

export const fmtPct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v}%`);
const fmtDay = (v?: string | null) => (v ? v.slice(0, 10) : '—');

export const pctTone = (p: number | null | undefined): 'good' | 'warn' | 'bad' | 'neutral' =>
  p === null || p === undefined ? 'neutral' : p >= 70 ? 'good' : p >= 40 ? 'warn' : 'bad';

const Bar: React.FC<{ value: number | null }> = ({ value }) => (
  <div className="h-1.5 rounded-full bg-[#EAE3D5] overflow-hidden" aria-hidden="true">
    <div className="h-full bg-brand-accent" style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%` }} />
  </div>
);

const Fact: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] min-w-0">
    <div className="text-[10.5px] text-[#6A6158]">{label}</div>
    <div className="text-xs font-semibold text-[#17151B] break-words">{value ?? '—'}</div>
  </div>
);

/** One result in full: student, drive, completion, overall and section-wise scores and the AI interview evaluation.
 *  `path` is the detail endpoint, so the same view serves T&P staff and the student's own history. */
export const MockResultDetail: React.FC<{ path: string; staff?: boolean }> = ({ path, staff }) => {
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setD(null);
    setError('');
    apiRequest(path).then((r) => live && setD(r)).catch((e) => live && setError(e?.message || 'Could not load this result.'));
    return () => {
      live = false;
    };
  }, [path]);
  if (error) return <div role="alert" className="p-3 rounded-xl border border-rose-600/35 bg-rose-600/10 text-xs text-rose-700">{error}</div>;
  if (!d) return <div role="status" className="p-8 flex justify-center text-xs text-[#6A6158]"><Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading result…</div>;
  const iv = d.interview;
  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-bold text-[#17151B]">{d.driveName}</div>
          <div className="text-[11px] text-[#6A6158]">{[d.company, d.role].filter(Boolean).join(' • ')}</div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-lg font-bold text-[#17151B]">{d.score}/{d.max}</span>
          <Pill tone={pctTone(d.pct)}>{fmtPct(d.pct)}</Pill>
          <Pill tone={d.qualified ? 'good' : 'neutral'}>{d.qualified ? 'Qualified' : 'Not qualified'}</Pill>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {staff && <Fact label="Student" value={d.studentName} />}
        {staff && <Fact label="Roll no." value={d.rollNo} />}
        {staff && <Fact label="Department" value={d.department} />}
        {staff && <Fact label="Year / batch" value={`${d.studentYear || '—'} / ${d.batch || '—'}`} />}
        {staff && <Fact label="CGPA" value={d.cgpa} />}
        <Fact label="Academic year" value={d.academicYear} />
        <Fact label="Attempt date" value={fmtDay(d.date)} />
        <Fact label="Status" value={d.status} />
        <Fact label="Proctoring" value={d.proctoring} />
      </div>
      {d.proctoring && d.proctoring !== 'CLEAN' && (
        <div className="flex items-center gap-1.5 text-rose-700"><ShieldAlert className="w-3.5 h-3.5" /> Proctoring flagged this attempt ({d.proctoring}).</div>
      )}

      <section>
        <h4 className="text-[11px] font-bold text-[#4A433C] mb-1.5">Section-wise performance</h4>
        {d.sections.length === 0 ? (
          <div className="text-[#6A6158]">No section scores were recorded for this attempt.</div>
        ) : (
          <div className="grid sm:grid-cols-2 gap-2">
            {d.sections.map((s: any) => (
              <div key={s.key} className="p-2.5 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] space-y-1.5">
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-[#17151B]">{s.label}</span>
                  <span>{s.score}/{s.total} <span className="text-[#6A6158]">({fmtPct(s.pct)})</span></span>
                </div>
                <Bar value={s.pct} />
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h4 className="text-[11px] font-bold text-[#4A433C] mb-1.5">AI interview evaluation</h4>
        {!iv ? (
          <div className="text-[#6A6158]">This mock drive had no AI interview evaluation for this attempt.</div>
        ) : (
          <div className="p-3 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {iv.score !== null && iv.score !== undefined && <strong>{iv.score}/{iv.max}</strong>}
              {iv.verdict && <Pill tone="info">{iv.verdict}</Pill>}
              {Object.entries(iv.criteria || {}).map(([k, v]) => (
                <Pill key={k}>{k.replace('Score', '').replace(/([A-Z])/g, ' $1').toLowerCase()}: {String(v)}</Pill>
              ))}
            </div>
            {iv.feedback && <p className="text-[#2D2824]">{iv.feedback}</p>}
            {(iv.strengths || []).length > 0 && <p><b>Strengths:</b> {iv.strengths.join('; ')}</p>}
            {(iv.improvements || []).length > 0 && <p><b>To improve:</b> {iv.improvements.join('; ')}</p>}
            {(iv.questions || []).length > 0 && (
              <details>
                <summary className="cursor-pointer text-brand-ink font-semibold">Question-wise feedback ({iv.questions.length})</summary>
                <ul className="mt-1.5 space-y-1.5">
                  {iv.questions.map((q: any, i: number) => (
                    <li key={i} className="border-t border-[#EAE3D5] pt-1">
                      <div className="font-semibold">{q.question}</div>
                      <div className="text-[#6A6158]">{q.score !== null && q.score !== undefined ? `Score ${q.score}${q.max ? `/${q.max}` : ''} — ` : ''}{q.feedback}</div>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="text-[10.5px] text-[#7E746A]">Scored by AI from the recorded answers{iv.provider ? ` (${iv.provider})` : ''}. Advisory feedback does not change machine scores.</div>
          </div>
        )}
      </section>

      {(d.feedback || (d.weakTopics || []).length > 0) && (
        <section className="space-y-1">
          <h4 className="text-[11px] font-bold text-[#4A433C]">Feedback</h4>
          {d.feedback && <p>{d.feedback}</p>}
          {(d.weakTopics || []).length > 0 && <div className="flex flex-wrap gap-1">Weak topics: {d.weakTopics.map((t: string) => <Pill key={t} tone="warn">{t}</Pill>)}</div>}
        </section>
      )}
    </div>
  );
};

export const MockResultModal: React.FC<{ path: string; title?: string; staff?: boolean; onClose: () => void; footer?: React.ReactNode }> = ({ path, title = 'Mock drive result', staff, onClose, footer }) => (
  <Modal title={title} onClose={onClose} wide>
    <MockResultDetail path={path} staff={staff} />
    {footer && <div className="pt-3 mt-3 border-t border-[#DFD7C8] flex justify-end gap-2">{footer}</div>}
  </Modal>
);
