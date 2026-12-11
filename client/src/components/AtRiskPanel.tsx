'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

type Factor = { key: string; label: string; value: string; source: string; points: number | null; used: boolean; why: string };

const STATE_LABEL: Record<string, string> = {
  needs_review: 'Needs review', confirmed: 'Confirmed by staff', dismissed: 'Dismissed by staff', deferred: 'Deferred',
  reopened: 'Re-opened (risk rose)', not_flagged: 'Not flagged',
};
const BAND_STYLE: Record<string, string> = {
  high: 'bg-rose-600/10 text-rose-700', elevated: 'bg-amber-500/15 text-amber-800', moderate: 'bg-[#EAE3D5] text-[#4A433C]',
  low: 'bg-brand-accent/10 text-brand-accent-ink', insufficient_data: 'bg-[#EAE3D5] text-[#6A6158]',
};

export const AtRiskPanel: React.FC<{ onMessage: (m: string) => void }> = ({ onMessage }) => {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingOnly, setPendingOnly] = useState(true);

  const load = useCallback(async () => {
    try {
      setData(await apiRequest<any>(`/api/tnp/at-risk?includeReviewed=${!pendingOnly}`));
      setError('');
    } catch (e: any) {
      setError(e.message || 'Could not load the outlook.');
    }
  }, [pendingOnly]);
  useEffect(() => { load(); }, [load]);

  const review = async (studentId: number, decision: 'confirm' | 'dismiss' | 'defer') => {
    setBusy(true);
    try {
      const r = await apiRequest<any>(`/api/tnp/at-risk/${studentId}/review`, { method: 'POST', body: JSON.stringify({ decision, note }) });
      onMessage(r.message);
      setNote('');
      setOpen(null);
      await load();
    } catch (e: any) {
      onMessage(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (error) return <div className="p-4 rounded-xl bg-rose-600/10 text-rose-700 text-xs">{error}</div>;
  if (!data) return <div className="text-xs text-[#6A6158]">Loading outlook…</div>;
  const { model, summary, calibration, fairness } = data;

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-1.5 text-[#4A433C]">
        <div className="font-bold text-[#17151B]">{model.horizonMonths}-month placement outlook • model {model.version}</div>
        <div>{model.type}. {model.humanReview}</div>
        <div><b>Uses:</b> {model.inputs.join(', ')}. <b>Never uses:</b> {model.excludedInputs.join(', ')}.</div>
        <div className="text-[#6A6158]">{model.disclaimer}</div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {[['Students', summary.students], ['Placed', summary.placed], ['Suggested flags', summary.flagged], ['Insufficient data', summary.insufficientData]].map(([l, v]) => (
          <div key={String(l)} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
            <div className="text-[10.5px] text-[#6A6158]">{l}</div>
            <div className="text-base font-bold text-[#17151B]">{v}</div>
          </div>
        ))}
      </div>

      <label className="flex items-center gap-2 text-xs text-[#4A433C]">
        <input type="checkbox" checked={pendingOnly} onChange={(e) => setPendingOnly(e.target.checked)} />
        Show only flags that need a decision (untick to see every unplaced student)
      </label>

      <div className="space-y-2">
        {data.students.length === 0 && <div className="text-xs text-[#6A6158]">Nothing needs review right now.</div>}
        {data.students.map((s: any) => (
          <div key={s.studentId} className="p-3.5 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2">
            <div className="flex flex-wrap justify-between gap-2 items-center">
              <div>
                <b className="text-[#17151B]">{s.name}</b> <span className="text-[#6A6158]">{s.rollNo} • {s.branch} • batch {s.batchYear}</span>
                <div className="text-[#6A6158]">
                  {s.band === 'insufficient_data'
                    ? `Not enough data to assess (confidence ${Math.round(s.confidence * 100)}%).`
                    : `Estimated ${(s.probabilityUnplaced * 100).toFixed(0)}% chance of still being unplaced by ${s.horizonEnds} • confidence ${s.confidenceLabel} (${Math.round(s.confidence * 100)}% of inputs available)`}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className={`px-2 py-0.5 rounded-full font-semibold ${BAND_STYLE[s.band] || ''}`}>{s.band.replace('_', ' ')}</span>
                <span className="px-2 py-0.5 rounded-full bg-[#EAE3D5] text-[#4A433C]">{STATE_LABEL[s.reviewState] || s.reviewState}</span>
                <button className="underline text-brand-ink cursor-pointer" onClick={() => { setOpen(open === s.studentId ? null : s.studentId); setNote(''); }}>
                  {open === s.studentId ? 'Close' : 'Why / review'}
                </button>
              </div>
            </div>
            {s.topReasons?.length > 0 && <div className="text-[#4A433C]"><b>Main reasons:</b> {s.topReasons.join(' • ')}</div>}
            {open === s.studentId && (
              <div className="space-y-2 pt-1">
                <table className="w-full text-left">
                  <thead className="text-[#6A6158]"><tr><th className="py-1 pr-2">Factor</th><th className="pr-2">Value</th><th className="pr-2">Points</th><th>Source</th></tr></thead>
                  <tbody className="divide-y divide-[#DFD7C8]">
                    {(s.factors as Factor[]).map((f) => (
                      <tr key={f.key} title={f.why} className={f.used ? '' : 'text-[#9A8F80]'}>
                        <td className="py-1 pr-2">{f.label}</td><td className="pr-2">{f.value}</td>
                        <td className="pr-2">{f.used ? f.points : 'excluded'}</td><td className="font-mono text-[10px]">{f.source}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {s.review && (
                  <div className="text-[#6A6158]">Last review: {s.review.decision} by {s.review.reviewer} — “{s.review.note}”</div>
                )}
                {s.band !== 'insufficient_data' && (
                  <div className="space-y-1.5">
                    <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Your reasoning (required, at least 10 characters). Recorded in the audit trail."
                      className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs" />
                    <div className="flex flex-wrap gap-2">
                      <button disabled={busy} onClick={() => review(s.studentId, 'confirm')} className="px-3 py-1.5 rounded-lg bg-brand text-brand-on font-semibold cursor-pointer">Confirm &amp; open intervention</button>
                      <button disabled={busy} onClick={() => review(s.studentId, 'dismiss')} className="px-3 py-1.5 rounded-lg glass-option font-semibold cursor-pointer">Dismiss</button>
                      <button disabled={busy} onClick={() => review(s.studentId, 'defer')} className="px-3 py-1.5 rounded-lg glass-option font-semibold cursor-pointer">Defer 14 days</button>
                    </div>
                    <div className="text-[10.5px] text-[#6A6158]">Nothing is sent to the student or recruiters. Confirming only opens an internal support intervention.</div>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2">
        <div className="font-bold text-[#17151B]">Calibration: {calibration.status === 'checked' ? 'checked against current outcomes' : 'not calibrated'}</div>
        <div className="text-[#6A6158]">{calibration.note} Method: {calibration.method}.</div>
        <table className="text-left"><thead className="text-[#6A6158]"><tr><th className="pr-4">Band</th><th className="pr-4">Students</th><th className="pr-4">Mean predicted</th><th>Observed unplaced</th></tr></thead>
          <tbody>{Object.entries(calibration.bands).map(([k, b]: any) => (
            <tr key={k}><td className="pr-4">{k}</td><td className="pr-4">{b.n}</td><td className="pr-4">{b.meanPredicted ?? '—'}</td><td>{b.observedUnplaced ?? '—'}</td></tr>))}</tbody></table>
      </div>

      <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2">
        <div className="font-bold text-[#17151B]">Fairness check on flag rates</div>
        <div className="text-[#6A6158]">{fairness.note}</div>
        {(['gender', 'category', 'branch'] as const).map((attr) => (
          <div key={attr}>
            <b className="capitalize">{attr}</b>{fairness[attr].review && <span className="ml-2 text-amber-800 font-semibold">rates differ by more than 1.25× — worth a closer look</span>}
            <div className="text-[#4A433C]">{fairness[attr].groups.map((g: any) => `${g.group}: ${g.suppressed ? `suppressed (n=${g.n})` : `${Math.round(g.flagRate * 100)}% of ${g.n}`}`).join(' • ')}</div>
          </div>
        ))}
      </div>
    </div>
  );
};
