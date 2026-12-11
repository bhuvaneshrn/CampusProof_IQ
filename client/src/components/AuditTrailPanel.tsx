'use client';

import React, { useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';

const detailText = (raw: any): string => {
  let d: any = raw;
  if (typeof raw === 'string') { try { d = JSON.parse(raw || '{}'); } catch { return raw; } }
  if (!d || typeof d !== 'object') return '';
  return Object.entries(d).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ');
};

/** The college audit trail with a chain check that reports exactly what the server found, and entries that say who did what to whom. */
export const AuditTrailPanel: React.FC<{ logs: any[]; onMessage: (m: string) => void; exportButton?: React.ReactNode }> = ({ logs, onMessage, exportButton }) => {
  const [result, setResult] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const roles = useMemo(() => Array.from(new Set(logs.map((l) => l.actor_role).filter(Boolean))), [logs]);
  const rows = logs.filter((l) => (!role || l.actor_role === role) && (!search.trim() || `${l.action} ${l.actor_name} ${l.target_type} ${l.target_id} ${l.details_json}`.toLowerCase().includes(search.toLowerCase())));
  const verify = async () => {
    try {
      const r = await apiRequest<any>('/api/audit/verify');
      setResult(r);
      onMessage(r.status === 'intact' ? 'Audit chain verified.' : 'The audit chain check failed. See the details on the page.');
    } catch (e: any) { onMessage(e.message); }
  };
  return (
    <div className="space-y-4">
      <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3 text-xs">
        <div className="font-bold text-sm text-[#17151B]">Audit trail (append-only, hash-chained)</div>
        <div className="flex flex-wrap gap-2 items-center">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search action, person, target or detail" className="px-3 py-1.5 rounded-xl border border-[#CFC4B2] min-w-[260px]" />
          <select value={role} onChange={(e) => setRole(e.target.value)} className="px-3 py-1.5 rounded-xl border border-[#CFC4B2]">
            <option value="">All roles</option>
            {roles.map((r: any) => <option key={r}>{r}</option>)}
          </select>
          <button type="button" onClick={verify} className="px-3 py-1.5 rounded-xl bg-brand-accent text-brand-accent-on font-semibold flex items-center gap-1.5 cursor-pointer"><ShieldCheck className="w-3.5 h-3.5" /> Verify hash chain</button>
          {exportButton}
        </div>
        {result && (
          <div className={`p-3 rounded-xl border space-y-1 ${result.status === 'intact' ? 'bg-emerald-600/10 border-emerald-600/30 text-emerald-800' : 'bg-rose-600/10 border-rose-600/30 text-rose-800'}`}>
            <div className="font-bold">{result.status === 'intact' ? 'Chain intact' : 'Tampering detected'}</div>
            <div>{result.message}</div>
            {result.headSeq != null && <div className="font-mono text-[10px]">Head: entry {result.headSeq} · {String(result.headHash).slice(0, 24)}… · checked {String(result.verifiedAt).replace('T', ' ').slice(0, 19)} UTC</div>}
            {result.legacyNote && <div className="text-[#6A6158]">{result.legacyNote}</div>}
            <div className="text-[#6A6158]">Tamper-evident, not tamper-proof: someone with full database control could rewrite history, so keep a copy of the head hash somewhere else.</div>
          </div>
        )}
      </div>
      <div className="rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4] divide-y divide-[#DFD7C8] max-h-[65vh] overflow-y-auto text-xs">
        {rows.length === 0 && <div className="p-4 text-[#7E746A]">No entries match.</div>}
        {rows.map((l) => (
          <div key={l.id} className="p-3 space-y-0.5">
            <div className="flex flex-wrap justify-between gap-2">
              <span><b className="text-brand-ink">{l.action}</b> · {l.actor_name || 'System'} <span className="text-[#7E746A]">({l.actor_role || 'system'}{l.actor_id ? ` #${l.actor_id}` : ''})</span></span>
              <span className="font-mono text-[10px] text-[#7E746A]">#{l.seq ?? l.id} · {String(l.ts || l.created_at || '').replace('T', ' ').slice(0, 19)}</span>
            </div>
            <div className="text-[#4A433C]">{l.target_type ? `${l.target_type} #${l.target_id}` : ''}{l.student_id ? ` · student #${l.student_id}` : ''}</div>
            {detailText(l.details_json) && <div className="text-[#6A6158]">{detailText(l.details_json)}</div>}
            <div className="font-mono text-[10px] text-[#9A8F80]">{String(l.entry_hash || '').slice(0, 20)}… ← {String(l.prev_hash || '').slice(0, 10)}…</div>
          </div>
        ))}
      </div>
    </div>
  );
};
