'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

const card = 'p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2';
const STATUS: Record<string, string> = {
  pending_review: 'bg-amber-500/15 text-amber-800', applied: 'bg-[#EAE3D5] text-[#4A433C]', approved: 'bg-brand-accent/15 text-brand-accent-ink',
  overridden: 'bg-brand/15 text-brand-ink', rejected: 'bg-rose-600/10 text-rose-700',
};
const AGENTS = ['ingestion', 'profiling', 'gap', 'eligibility', 'scheduling'];

/** Officer: every automated step, and the review queue for the ones that could change a student's candidacy. */
export const AgentLogPanel: React.FC<{ onMessage: (m: string) => void }> = ({ onMessage }) => {
  const [data, setData] = useState<any>({ actions: [], byAgent: {}, pendingReview: 0 });
  const [agent, setAgent] = useState('');
  const [onlyPending, setOnlyPending] = useState(false);
  const load = useCallback(async () => {
    const q = new URLSearchParams();
    if (agent) q.set('agent', agent);
    if (onlyPending) q.set('status', 'pending_review');
    try { setData(await apiRequest<any>(`/api/tnp/agent-actions?${q}`)); } catch (e: any) { onMessage(e.message); }
  }, [agent, onlyPending, onMessage]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<any>, ok: string) => { try { await fn(); onMessage(ok); await load(); } catch (e: any) { onMessage(e.message); } };
  const approve = (id: number) => act(() => apiRequest(`/api/tnp/agent-actions/${id}/approve`, { method: 'POST', body: JSON.stringify({}) }), 'Decision confirmed.');
  const override = (id: number) => {
    const reason = window.prompt('Reason for overriding (the student is told they were registered after review):');
    if (reason) act(() => apiRequest(`/api/tnp/agent-actions/${id}/override`, { method: 'POST', body: JSON.stringify({ reason }) }), 'Overridden and student registered.');
  };
  return (
    <div className="space-y-4">
      <div className={card}>
        <b className="text-sm text-[#17151B]">Automation log</b>
        <p className="text-[#6A6158]">Every automated step is recorded. Anything that could change a student's candidacy waits here for an officer; nothing adverse is final until you confirm it.</p>
        <div className="grid grid-cols-5 gap-2">
          {AGENTS.map((a) => (
            <button key={a} onClick={() => setAgent(agent === a ? '' : a)} className={`p-2 rounded-xl border text-left ${agent === a ? 'border-brand bg-brand/10' : 'border-[#DFD7C8]'}`}>
              <div className="font-semibold capitalize">{a}</div>
              <div className="text-[#7E746A]">{Object.values(data.byAgent[a] || {}).reduce((x: any, y: any) => x + y, 0) as number} actions{(data.byAgent[a]?.pending_review || 0) > 0 ? ` · ${data.byAgent[a].pending_review} to review` : ''}</div>
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} /> Only items awaiting my review ({data.pendingReview})</label>
      </div>
      <div className={card}>
        {data.actions.map((a: any) => (
          <div key={a.id} className="py-1.5 border-t border-[#DFD7C8] first:border-0">
            <div className="flex justify-between gap-2">
              <div><b className="capitalize">{a.agent}</b> · {a.action.replace(/_/g, ' ')} <span className={`ml-1 px-2 py-0.5 rounded-full font-semibold ${STATUS[a.status]}`}>{a.status.replace('_', ' ')}</span>
                {a.impact === 'candidacy' && <span className="ml-1 text-amber-800">affects candidacy</span>}
                <div>{a.summary}</div>
                <div className="text-[#7E746A]">{a.createdAt.replace('T', ' ').slice(0, 16)}{a.confidence != null ? ` · confidence ${a.confidence}` : ''}{a.decidedBy ? ` · ${a.status} by ${a.decidedBy}${a.decisionNote ? `: ${a.decisionNote}` : ''}` : ''}</div>
                {a.outputs?.failedRules?.length > 0 && <div className="text-rose-700">Failed: {a.outputs.failedRules.join('; ')}</div>}
              </div>
              {a.status === 'pending_review' && a.agent === 'eligibility' && (
                <div className="flex gap-2 h-fit"><button onClick={() => approve(a.id)} className="px-2 py-1 rounded-lg border border-[#CFC4B2] font-semibold">Confirm</button>
                  <button onClick={() => override(a.id)} className="px-2 py-1 rounded-lg bg-brand text-white font-semibold">Override</button></div>
              )}
              {a.status === 'pending_review' && a.agent === 'scheduling' && <span className="text-[#7E746A] h-fit">Decide in Company Emails → Drives</span>}
            </div>
          </div>
        ))}
        {!data.actions.length && <div className="text-[#7E746A]">Nothing recorded yet.</div>}
      </div>
    </div>
  );
};
