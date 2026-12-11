'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

const TONE: Record<string, string> = { met: 'text-[#1F7A4D]', awaiting_verification: 'text-[#8A5A00]', claimed_only: 'text-[#8A5A00]', expired: 'text-rose-700', missing: 'text-rose-700' };
const LABEL: Record<string, string> = { met: 'Verified', awaiting_verification: 'Awaiting verification', claimed_only: 'Declared only', expired: 'Expired', missing: 'Not on profile' };

/** Companies the student is aiming for, each with the gap between their own verified skills and that company's current published requirements. */
export const TargetCompaniesPanel: React.FC<{ onMessage?: (m: string) => void }> = ({ onMessage }) => {
  const [data, setData] = useState<any>(null);
  const [name, setName] = useState('');
  const load = useCallback(async () => {
    try { setData(await apiRequest<any>('/api/student/target-companies')); } catch (e: any) { onMessage?.(e.message); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  const add = async (company: string) => {
    try { setData(await apiRequest<any>('/api/student/target-companies', { method: 'POST', body: JSON.stringify({ companyName: company }) })); setName(''); } catch (e: any) { onMessage?.(e.message); }
  };
  const remove = async (id: number) => {
    try { setData(await apiRequest<any>(`/api/student/target-companies/${id}`, { method: 'DELETE' })); } catch (e: any) { onMessage?.(e.message); }
  };
  if (!data) return null;
  return (
    <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-3">
      <div className="text-sm font-semibold text-[#17151B]">My target companies</div>
      <div className="flex flex-wrap gap-2 items-center">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Company name" className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] w-56" />
        <button onClick={() => name.trim() && add(name)} className="px-3 py-2 rounded-xl bg-brand-accent text-brand-accent-on font-semibold">Add</button>
        {data.suggestions.slice(0, 5).map((s: string) => <button key={s} onClick={() => add(s)} className="px-2 py-1 rounded-lg border border-[#CFC4B2]">+ {s}</button>)}
      </div>
      {data.items.length === 0 && <div className="text-[#7E746A]">Add a company to see exactly which skills you still need to prove for it.</div>}
      {data.items.map((c: any) => (
        <div key={c.id} className="border-t border-[#DFD7C8] pt-2 space-y-1">
          <div className="flex justify-between gap-2">
            <b>{c.company}{c.role ? ` · ${c.role}` : ''}</b>
            <button onClick={() => remove(c.id)} className="underline text-[#6A6158]">Remove</button>
          </div>
          {!c.hasRequirements ? <div className="text-[#7E746A]">{c.reason}</div> : (
            <>
              <div className="text-[#6A6158]">
                {c.mustHaveMet} of {c.mustHaveTotal} must-have skills proven{c.readyPct != null ? ` (${c.readyPct}%)` : ''} · drive {String(c.driveDate).slice(0, 10)} · requirements {c.requirementVersion?.jdVersion || '—'}
                {c.requirementVersion?.policy ? ` · policy ${c.requirementVersion.policy} ${c.requirementVersion.policyVersion || ''}` : ''}
              </div>
              <ul className="space-y-0.5">
                {[...c.mustHave.map((m: any) => ({ ...m, kind: 'must' })), ...c.preferred.map((m: any) => ({ ...m, kind: 'preferred' }))].map((m: any) => (
                  <li key={m.kind + m.skill}><span className={TONE[m.status]}>{LABEL[m.status]}</span> · {m.skill}{m.kind === 'preferred' ? ' (preferred)' : ''} <span className="text-[#9A8F80]">{m.detail}</span></li>
                ))}
              </ul>
              <div className="text-[10px] text-[#9A8F80]">Built from your own {c.basis.verifiedSkillsLive} currently verified skill(s) and this company&apos;s published drive.</div>
            </>
          )}
        </div>
      ))}
    </div>
  );
};
