'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

const card = 'p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2';
const SECTIONS = ['aptitude', 'machine', 'coding', 'interview'];
const text = (q: any) => q.q || q.question || q.title || q.prompt || '';

/** Officer: see every persisted question bank, approve or remove drafted questions, and publish. */
export const QuestionReviewPanel: React.FC<{ onMessage: (m: string) => void }> = ({ onMessage }) => {
  const [drives, setDrives] = useState<any[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [bank, setBank] = useState<any>(null);

  const loadDrives = useCallback(async () => {
    try { setDrives((await apiRequest<any>('/api/recruiter/mock-drives')).mockDrives || []); } catch (e: any) { onMessage(e.message); }
  }, [onMessage]);
  const loadBank = useCallback(async (id: number) => {
    try { setBank(await apiRequest<any>(`/api/tnp/mock-drives/${id}/questions`)); setOpen(id); } catch (e: any) { onMessage(e.message); }
  }, [onMessage]);
  useEffect(() => { loadDrives(); }, [loadDrives]);

  const act = async (fn: () => Promise<any>, ok: string) => {
    try { await fn(); onMessage(ok); await loadDrives(); if (open) await loadBank(open); } catch (e: any) { onMessage(e.detail?.message || e.message); }
  };
  const approve = (section: string) => act(() => apiRequest(`/api/tnp/mock-drives/${open}/review`, { method: 'POST', body: JSON.stringify({ section }) }), 'Approved.');
  const remove = (section: string, i: number) => act(() => apiRequest(`/api/tnp/mock-drives/${open}/questions/${section}`, { method: 'PUT', body: JSON.stringify({ questions: bank.banks[section].filter((_: any, k: number) => k !== i) }) }), 'Question removed.');
  const publish = () => act(() => apiRequest(`/api/tnp/mock-drives/${open}/publish`, { method: 'POST' }), 'Published to students.');

  return (
    <div className="space-y-4">
      <div className={card}>
        <b className="text-sm text-[#17151B]">Mock drive question banks</b>
        <p className="text-[#6A6158]">Questions drafted by the system are held back from students until you approve or remove each one. Questions you write yourself need no review.</p>
        {drives.map((d) => (
          <div key={d.id} className="flex justify-between items-center py-1 border-t border-[#DFD7C8]">
            <div><b>{d.title}</b> <span className="text-[#7E746A]">· {d.status} · {d.approval_status || 'approved'}</span></div>
            <button onClick={() => loadBank(d.id)} className="px-3 py-1.5 rounded-lg border border-[#CFC4B2] font-semibold">{open === d.id ? 'Reload' : 'Open'}</button>
          </div>
        ))}
        {!drives.length && <div className="text-[#7E746A]">No mock drives yet.</div>}
      </div>
      {bank && open === bank.id && (
        <div className={card}>
          <div className="flex justify-between items-center">
            <b className="text-sm text-[#17151B]">{bank.title}</b>
            <div className="flex gap-2 items-center">
              <span className={bank.review.unreviewed ? 'text-amber-800 font-semibold' : 'text-emerald-700 font-semibold'}>{bank.review.unreviewed} awaiting review · {bank.review.total} questions</span>
              {bank.status !== 'published' && bank.approvalStatus !== 'pending_tnp' && <button disabled={bank.review.unreviewed > 0 || !bank.review.total} onClick={publish} className="px-3 py-1.5 rounded-lg bg-brand text-white font-semibold disabled:opacity-40">Publish</button>}
            </div>
          </div>
          {SECTIONS.map((sec) => (bank.banks[sec] || []).length > 0 && (
            <div key={sec} className="pt-2">
              <div className="flex justify-between"><b className="capitalize">{sec} ({bank.banks[sec].length})</b>
                {bank.review.bySection[sec] > 0 && <button onClick={() => approve(sec)} className="px-2 py-1 rounded-lg border border-emerald-300 text-emerald-700 font-semibold">Approve {bank.review.bySection[sec]} drafted</button>}</div>
              {bank.banks[sec].map((q: any, i: number) => (
                <div key={i} className="py-1 border-t border-[#EAE3D5] flex justify-between gap-2">
                  <div>
                    <span className="text-[#7E746A]">{i + 1}.</span> {text(q)}
                    {q.options && <div className="text-[#6A6158]">{q.options.map((o: string, k: number) => <span key={k} className={k === q.ans ? 'font-bold text-emerald-700' : ''}>{'ABCDEF'[k]}. {o}{'  '}</span>)}</div>}
                    <div className="text-[#7E746A]">{q.origin === 'generated' ? (q.reviewedBy ? `drafted · approved by ${q.reviewedBy}` : 'drafted · awaiting review') : `written by officer${q.reviewedBy ? ` (${q.reviewedBy})` : ''}`}</div>
                  </div>
                  <button onClick={() => remove(sec, i)} className="px-2 py-1 rounded-lg border border-rose-300 text-rose-700 font-semibold h-fit">Remove</button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
