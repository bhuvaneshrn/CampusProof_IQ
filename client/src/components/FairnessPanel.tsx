'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

const card = 'p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2';

const GroupRow: React.FC<{ r: any }> = ({ r }) => (
  <div className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-0.5">
    <div className="flex justify-between gap-2">
      <div>
        <div className="font-semibold text-[#17151B]">{r.group} (n={r.sampleSize})</div>
        <div className="text-[#6A6158]">Selected {r.shortlisted}/{r.total} ({r.selectionRate}%){r.placementRate != null ? ` · placed ${r.placementRate}%` : ''}</div>
      </div>
      <div className="text-right">
        <div className={r.flagged ? 'text-rose-700 font-bold' : 'text-brand-accent-ink font-bold'}>{r.impactRatio == null ? 'no ratio' : `Ratio ${r.impactRatio}`}</div>
        <div className="text-[10px] text-[#7E746A]">{r.impactRatio == null ? '' : `ref ${r.referenceGroup} ${r.referenceRate}%`}{r.pValue != null ? ` · p=${r.pValue}` : ''}</div>
      </div>
    </div>
    {r.note && <div className={`text-[10px] ${r.flagged ? 'text-rose-700' : 'text-[#6A6158]'}`}>{r.note}</div>}
  </div>
);

/** Selection-rate fairness across gender, category and branch, with offer tier, and the review queue for flagged groups. */
export const FairnessPanel: React.FC<{ onMessage: (m: string) => void; canDecide: boolean }> = ({ onMessage, canDecide }) => {
  const [data, setData] = useState<any>(null);
  const [note, setNote] = useState<Record<number, string>>({});
  const [decision, setDecision] = useState<Record<number, string>>({});
  const load = useCallback(async () => {
    try { setData(await apiRequest<any>('/api/tnp/fairness')); } catch (e: any) { onMessage(e.message); }
  }, [onMessage]);
  useEffect(() => { load(); }, [load]);
  if (!data) return <div className={card}>Loading fairness report…</div>;
  const rep = data.report;
  const act = async (fn: () => Promise<any>, ok: (r: any) => string) => { try { onMessage(ok(await fn())); await load(); } catch (e: any) { onMessage(e.message); } };
  const open = data.reviews.filter((r: any) => r.status === 'open');
  const done = data.reviews.filter((r: any) => r.status !== 'open');
  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex flex-wrap justify-between gap-2">
          <b className="text-sm text-[#17151B]">Fairness monitoring · {rep.poolSize} students in the pool of {rep.sampleSize} enrolled</b>
          <span className={`px-2.5 py-0.5 rounded-full font-bold ${rep.disparityWarning ? 'bg-rose-500/15 text-rose-700' : 'bg-emerald-500/15 text-brand-accent-ink'}`}>
            {rep.disparityWarning ? `${rep.flagged.length} group(s) below 0.80 — review needed` : 'No group below 0.80'}
          </span>
        </div>
        <div className="text-[#4A433C]"><b>Outcome:</b> {rep.measuredOutcome}. {rep.notInPool} enrolled students never applied and are left out of the rates.</div>
        <div className="text-[#6A6158]">{rep.formulaExplanation}</div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[['Gender', rep.byGender], ['Category', rep.byCategory], ['Branch', rep.byBranch]].map(([t, rows]: any) => (
          <div key={t} className={card}><b className="text-sm text-[#17151B]">{t}</b>{rows.map((r: any) => <GroupRow key={r.group} r={r} />)}</div>
        ))}
      </div>

      <div className={card}>
        <b className="text-sm text-[#17151B]">Offer tier (placed students only)</b>
        <div className="text-[#6A6158]">{rep.byOfferTier.definition} Median placed package: {rep.byOfferTier.medianPackageLpa} LPA across {rep.byOfferTier.placedStudents} placed students. “Selected” below means above-median package.</div>
        {rep.byOfferTier.placedStudents === 0 ? <div className="text-[#7E746A]">Nobody is placed yet, so there is nothing to compare.</div> : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[['Gender', rep.byOfferTier.byGender], ['Category', rep.byOfferTier.byCategory], ['Branch', rep.byOfferTier.byBranch]].map(([t, rows]: any) => (
              <div key={t} className="space-y-2"><div className="font-semibold">{t}</div>{rows.map((r: any) => <GroupRow key={r.group} r={r} />)}</div>
            ))}
          </div>
        )}
      </div>

      <div className={card}>
        <div className="flex justify-between gap-2">
          <b className="text-sm text-[#17151B]">Human review ({data.openReviews} open)</b>
          {canDecide && <button onClick={() => act(() => apiRequest('/api/tnp/fairness/scan', { method: 'POST', body: JSON.stringify({}) }), (r) => `${r.opened} review(s) opened.`)} className="px-3 py-1 rounded-lg bg-brand text-white font-semibold">Open reviews for flagged groups</button>}
        </div>
        <div className="text-[#6A6158]">A flag is a prompt to look, not a finding of bias. Each flagged group needs a written decision from an officer; it is kept in the audit trail. Nothing here changes any student's application.</div>
        {open.length === 0 && <div className="text-[#7E746A]">No open reviews.</div>}
        {open.map((r: any) => (
          <div key={r.id} className="p-3 rounded-xl border border-amber-300 bg-amber-50 space-y-1.5">
            <div className="font-semibold">{r.dimension} · {r.group} · {r.outcome === 'offer_tier' ? 'offer tier' : 'selection'}</div>
            <div>{r.metrics.note}</div>
            {canDecide && (
              <div className="space-y-1.5">
                <select value={decision[r.id] || ''} onChange={(e) => setDecision({ ...decision, [r.id]: e.target.value })} className="w-full px-2 py-1.5 rounded-lg border border-[#CFC4B2] bg-white">
                  <option value="">Choose a decision…</option>
                  {Object.entries(data.decisions).map(([k, v]: any) => <option key={k} value={k}>{v}</option>)}
                </select>
                <textarea value={note[r.id] || ''} onChange={(e) => setNote({ ...note, [r.id]: e.target.value })} rows={2} placeholder="What you looked at and why you decided this (20+ characters)" className="w-full px-2 py-1.5 rounded-lg border border-[#CFC4B2] bg-white" />
                <button disabled={!decision[r.id]} onClick={() => act(() => apiRequest(`/api/tnp/fairness/reviews/${r.id}/decide`, { method: 'POST', body: JSON.stringify({ decision: decision[r.id], note: note[r.id] || '' }) }), () => 'Decision recorded.')} className="px-3 py-1 rounded-lg bg-brand text-white font-semibold disabled:opacity-50">Record decision</button>
              </div>
            )}
          </div>
        ))}
        {done.length > 0 && <div className="pt-2 border-t border-[#DFD7C8] space-y-1">
          <div className="font-semibold">Decided</div>
          {done.map((r: any) => <div key={r.id} className="text-[#4A433C]">{r.dimension} · {r.group}: {String(r.decision).replace('_', ' ')} — {r.decisionNote} <span className="text-[#7E746A]">({r.decidedBy}, {String(r.decidedAt).slice(0, 10)})</span></div>)}
        </div>}
      </div>
    </div>
  );
};
