'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

/** Recruiter requirements waiting for the T&P officer. Approving makes the drive visible to eligible students; declining needs a reason the recruiter is shown. */
export const RequirementApprovalsPanel: React.FC<{ onMessage: (m: string) => void; onChanged?: () => void }> = ({ onMessage, onChanged }) => {
  const [items, setItems] = useState<any[] | null>(null);
  const load = useCallback(async () => {
    try {
      const ws = await apiRequest<any>('/api/recruiter/workspace');
      setItems((ws.drives || []).filter((d: any) => d.status === 'pending_tnp'));
    } catch (e: any) { onMessage(e.message); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  const act = async (id: number, kind: 'approve' | 'reject') => {
    let body: any = undefined;
    if (kind === 'reject') {
      const reason = window.prompt('Why is this requirement declined? The recruiter will see this (10–500 characters).');
      if (!reason) return;
      body = JSON.stringify({ reason });
    }
    try {
      await apiRequest(`/api/tnp/drives/${id}/${kind}`, { method: 'POST', body });
      onMessage(kind === 'approve' ? 'Requirement approved. The recruiter has been notified.' : 'Requirement declined. The recruiter has been notified.');
      await load();
      onChanged?.();
    } catch (e: any) { onMessage(e.message); }
  };
  if (!items || items.length === 0) return null;
  return (
    <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2">
      <b className="text-sm text-[#17151B]">Recruiter requirements awaiting your decision ({items.length})</b>
      {items.map((d) => (
        <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DFD7C8] pt-2">
          <div>
            <b>{d.company_name}</b> · {d.role_title} · {d.drive_date}{d.package_lpa != null ? ` · ${d.package_lpa} LPA` : ''}
            <div className="text-[#6A6158]">Must-have skills: {(d.mustHaveSkills || []).join(', ') || 'none listed'}</div>
          </div>
          <div className="flex gap-2">
            <button onClick={() => act(d.id, 'approve')} className="px-3 py-1 rounded-lg bg-brand-accent text-brand-accent-on font-semibold">Approve</button>
            <button onClick={() => act(d.id, 'reject')} className="px-3 py-1 rounded-lg border border-[#CFC4B2] font-semibold">Decline</button>
          </div>
        </div>
      ))}
    </div>
  );
};
