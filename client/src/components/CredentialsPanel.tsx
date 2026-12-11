'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, getToken } from '../lib/api';

const card = 'p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2';
const input = 'w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs';
const STYLE: Record<string, string> = { valid: 'bg-brand-accent/15 text-brand-accent-ink', revoked: 'bg-rose-600/10 text-rose-700', expired: 'bg-amber-500/15 text-amber-800' };
const Pill: React.FC<{ s: string }> = ({ s }) => <span className={`px-2 py-0.5 rounded-full font-semibold ${STYLE[s] || 'bg-[#EAE3D5]'}`}>{s}</span>;

async function downloadJson(path: string, name: string) {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${getToken() || ''}` } });
  if (!res.ok) throw new Error('Download failed.');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Student: turn verified skills into signed, portable Open Badges credentials. */
export const StudentCredentialsPanel: React.FC<{ onMessage: (m: string) => void }> = ({ onMessage }) => {
  const [data, setData] = useState<any>({ credentials: [], skills: [] });
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setData(await apiRequest<any>('/api/student/credentials')); } catch (e: any) { onMessage(e.message); } }, [onMessage]);
  useEffect(() => { load(); }, [load]);
  const issue = async (skillId: number) => {
    setBusy(true);
    try { await apiRequest('/api/student/credentials', { method: 'POST', body: JSON.stringify({ skillId }) }); onMessage('Credential issued.'); await load(); }
    catch (e: any) { onMessage(e.message); } finally { setBusy(false); }
  };
  return (
    <div className={card + ' mt-6'}>
      <div className="font-bold text-sm text-[#17151B]">Portable credentials</div>
      <p className="text-[#6A6158]">A verified skill can be issued as a signed Open Badges 3.0 credential that anyone can check without logging in. It carries a hashed identifier, never your email.</p>
      {data.skills.filter((s: any) => s.canIssue).map((s: any) => (
        <div key={s.skillId} className="flex items-center justify-between gap-2 py-1 border-t border-[#DFD7C8]">
          <div><b>{s.name}</b> <span className="text-[#7E746A]">{s.mappings.length ? s.mappings.map((m: any) => `${m.standard.toUpperCase()}: ${m.label} (${m.relation})`).join(' · ') : 'No standard mapping yet'}</span></div>
          <button disabled={busy} onClick={() => issue(s.skillId)} className="px-3 py-1.5 rounded-lg bg-brand text-white font-semibold disabled:opacity-50">Issue</button>
        </div>
      ))}
      {data.credentials.map((c: any) => (
        <div key={c.id} className="flex items-center justify-between gap-2 py-1 border-t border-[#DFD7C8]">
          <div><b>{c.skillName}</b> <Pill s={c.status} /> <span className="text-[#7E746A]">valid until {c.validUntil?.slice(0, 10) || 'n/a'}{c.revokedReason ? ` · ${c.revokedReason}` : ''}</span></div>
          <div className="flex gap-2">
            <button onClick={() => downloadJson(`/api/student/credentials/${c.id}/download`, `credential-${c.skillName}.json`).catch((e) => onMessage(e.message))} className="px-3 py-1.5 rounded-lg border border-[#CFC4B2] font-semibold">Download</button>
            <button onClick={() => { navigator.clipboard?.writeText(`${window.location.origin}/api/public/credentials/${c.id}`); onMessage('Verification link copied.'); }} className="px-3 py-1.5 rounded-lg border border-[#CFC4B2] font-semibold">Copy link</button>
          </div>
        </div>
      ))}
      {!data.credentials.length && !data.skills.some((s: any) => s.canIssue) && <div className="text-[#7E746A]">No verified skills are ready to issue yet.</div>}
    </div>
  );
};

/** Officer: credential register, revocation and standards mapping coverage. */
export const CredentialsAdminPanel: React.FC<{ onMessage: (m: string) => void }> = ({ onMessage }) => {
  const [creds, setCreds] = useState<any>({ credentials: [], counts: {} });
  const [cov, setCov] = useState<any>({ skills: [], total: 0, mapped: 0, unmapped: 0, percent: 0 });
  const [form, setForm] = useState<any>({ skill: '', standard: 'onet', code: '', label: '', relation: 'close', sourceNote: '' });
  const load = useCallback(async () => {
    try { const [a, b] = await Promise.all([apiRequest<any>('/api/tnp/credentials'), apiRequest<any>('/api/tnp/taxonomy/coverage')]); setCreds(a); setCov(b); }
    catch (e: any) { onMessage(e.message); }
  }, [onMessage]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<any>, ok: string) => { try { await fn(); onMessage(ok); await load(); } catch (e: any) { onMessage(e.message); } };
  const revoke = (id: string) => { const reason = window.prompt('Reason for revoking (shown to anyone who verifies it):'); if (reason) act(() => apiRequest(`/api/tnp/credentials/${id}/revoke`, { method: 'POST', body: JSON.stringify({ reason }) }), 'Credential revoked.'); };
  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex justify-between"><b className="text-sm text-[#17151B]">Issued credentials</b>
          <button onClick={() => act(() => apiRequest('/api/tnp/credentials/reconcile', { method: 'POST' }), 'Checked.')} className="px-3 py-1.5 rounded-lg border border-[#CFC4B2] font-semibold">Revoke those whose skill is no longer verified</button></div>
        <div className="text-[#6A6158]">Valid {creds.counts.valid || 0} · Revoked {creds.counts.revoked || 0} · Expired {creds.counts.expired || 0}</div>
        {creds.credentials.map((c: any) => (
          <div key={c.id} className="flex justify-between items-center py-1 border-t border-[#DFD7C8]">
            <div><b>{c.studentName}</b> — {c.skillName} <Pill s={c.status} /> <span className="text-[#7E746A]">issued {c.issuedAt?.slice(0, 10)}</span></div>
            {c.status === 'valid' && <button onClick={() => revoke(c.id)} className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 font-semibold">Revoke</button>}
          </div>
        ))}
      </div>
      <div className={card}>
        <b className="text-sm text-[#17151B]">Standards coverage: {cov.mapped}/{cov.total} skills mapped to ESCO ({cov.percent}%)</b>
        <p className="text-[#6A6158]">{cov.note} Source: {cov.source}</p>
        {cov.skills.map((s: any) => (
          <div key={s.key} className="py-1 border-t border-[#DFD7C8]">
            <b>{s.skill}</b> <span className="text-[#7E746A]">({s.students} students)</span>{' '}
            {s.mappings.length ? s.mappings.map((m: any, i: number) => <span key={i} className="text-brand-accent-ink">{m.standard.toUpperCase()}: {m.label} [{m.relation}] </span>) : <span className="text-amber-800 font-semibold">unmapped</span>}
          </div>
        ))}
      </div>
      <div className={card}>
        <b className="text-sm text-[#17151B]">Add a mapping</b>
        <div className="grid grid-cols-2 gap-2">
          <input className={input} placeholder="Skill name" value={form.skill} onChange={(e) => setForm({ ...form, skill: e.target.value })} />
          <select className={input} value={form.standard} onChange={(e) => setForm({ ...form, standard: e.target.value })}><option value="esco">ESCO (full skill URI)</option><option value="onet">O*NET-SOC (15-1252.00)</option><option value="nsqf">NSQF (code as published)</option></select>
          <input className={input} placeholder="Code or URI" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
          <input className={input} placeholder="Official label" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          <select className={input} value={form.relation} onChange={(e) => setForm({ ...form, relation: e.target.value })}><option>exact</option><option>close</option><option>broad</option><option>narrow</option></select>
          <input className={input} placeholder="Source (where this code was checked)" value={form.sourceNote} onChange={(e) => setForm({ ...form, sourceNote: e.target.value })} />
        </div>
        <button onClick={() => act(() => apiRequest('/api/tnp/taxonomy/mappings', { method: 'POST', body: JSON.stringify(form) }), 'Mapping added.')} className="px-3 py-1.5 rounded-lg bg-brand text-white font-semibold">Save mapping</button>
      </div>
    </div>
  );
};
