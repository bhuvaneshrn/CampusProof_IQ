'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

const card = 'p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2';
const inp = 'px-2 py-1.5 rounded-lg bg-[#F3EFE7] border border-[#CFC4B2] text-xs';
type Form = { name: string; minCgpa: string; maxBacklogs: string; minVerifiedSkills: string; minMockScore: string; minReadiness: string; allowedBranches: string; changeNote: string };
const blank: Form = { name: '', minCgpa: '6.5', maxBacklogs: '0', minVerifiedSkills: '2', minMockScore: '0', minReadiness: '0', allowedBranches: '', changeNote: '' };
const num = (v: string) => (v.trim() === '' ? undefined : Number(v));
const body = (f: Form) => ({ name: f.name || undefined, minCgpa: num(f.minCgpa), maxBacklogs: num(f.maxBacklogs), minVerifiedSkills: num(f.minVerifiedSkills), minMockScore: num(f.minMockScore),
  minReadiness: num(f.minReadiness), allowedBranches: f.allowedBranches.split(',').map((s) => s.trim()).filter(Boolean), changeNote: f.changeNote });

/** Versioned eligibility policies: publish, revise with a reason, preview who is affected, and replay a stored decision. */
export const PolicyVersionsPanel: React.FC<{ onMessage: (m: string) => void; onChanged?: () => void }> = ({ onMessage, onChanged }) => {
  const [items, setItems] = useState<any[]>([]);
  const [editing, setEditing] = useState<any | null>(null);
  const [form, setForm] = useState<Form>(blank);
  const [preview, setPreview] = useState<any>(null);
  const [hist, setHist] = useState<{ id: number; rows: any[] } | null>(null);
  const [decisions, setDecisions] = useState<any[]>([]);
  const [replay, setReplay] = useState<any>(null);
  const load = useCallback(async () => {
    try {
      setItems((await apiRequest<any>('/api/tnp/policies')).items);
      setDecisions((await apiRequest<any>('/api/tnp/eligibility/decisions')).items);
    } catch (e: any) { onMessage(e.message); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const edit = (p: any) => {
    setEditing(p); setPreview(null);
    setForm({ name: p.name, minCgpa: String(p.min_cgpa), maxBacklogs: String(p.max_backlogs), minVerifiedSkills: String(p.min_verified_skills), minMockScore: String(p.min_mock_score),
      minReadiness: String(p.min_readiness), allowedBranches: (p.allowedBranches || []).join(', '), changeNote: '' });
  };
  const reset = () => { setEditing(null); setForm(blank); setPreview(null); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editing) await apiRequest(`/api/tnp/policies/${editing.id}/revise`, { method: 'POST', body: JSON.stringify(body(form)) });
      else await apiRequest('/api/tnp/policies', { method: 'POST', body: JSON.stringify(body(form)) });
      onMessage(editing ? 'New version published. The earlier version is kept.' : 'Policy published as v1.');
      reset(); await load(); onChanged?.();
    } catch (err: any) { onMessage(err.message); }
  };
  const doPreview = async () => {
    try { setPreview(await apiRequest<any>('/api/tnp/policies/preview', { method: 'POST', body: JSON.stringify({ ...body(form), policyId: editing?.id }) })); } catch (e: any) { onMessage(e.message); }
  };
  const showHist = async (p: any) => {
    try { setHist({ id: p.id, rows: (await apiRequest<any>(`/api/tnp/policies/${p.id}/history`)).items }); } catch (e: any) { onMessage(e.message); }
  };
  const doReplay = async (id: number) => {
    try { setReplay(await apiRequest<any>(`/api/tnp/eligibility/decisions/${id}/replay`)); } catch (e: any) { onMessage(e.message); }
  };
  const rule = (p: any) => `CGPA ≥ ${p.min_cgpa} · backlogs ≤ ${p.max_backlogs} · ${(p.allowedBranches || []).length ? p.allowedBranches.join('/') : 'all branches'} · verified skills ≥ ${p.min_verified_skills} · mock ≥ ${p.min_mock_score || 'off'} · readiness ≥ ${p.min_readiness || 'off'}`;
  return (
    <div className="space-y-4">
      <form onSubmit={submit} className={card}>
        <h3 className="text-sm font-bold">{editing ? `New version of “${editing.name}” (currently ${editing.version})` : 'Publish an eligibility policy'}</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <input required placeholder="Policy name" value={form.name} onChange={set('name')} className={`${inp} md:col-span-2`} />
          <label>Min CGPA<input type="number" step="0.1" value={form.minCgpa} onChange={set('minCgpa')} className={`${inp} w-full`} /></label>
          <label>Max backlogs<input type="number" value={form.maxBacklogs} onChange={set('maxBacklogs')} className={`${inp} w-full`} /></label>
          <label>Min verified skills<input type="number" value={form.minVerifiedSkills} onChange={set('minVerifiedSkills')} className={`${inp} w-full`} /></label>
          <label>Min mock % (0 = off)<input type="number" value={form.minMockScore} onChange={set('minMockScore')} className={`${inp} w-full`} /></label>
          <label>Min readiness (0 = off)<input type="number" value={form.minReadiness} onChange={set('minReadiness')} className={`${inp} w-full`} /></label>
          <label>Branches (blank = all)<input placeholder="CSE, IT" value={form.allowedBranches} onChange={set('allowedBranches')} className={`${inp} w-full`} /></label>
        </div>
        {editing && <input required minLength={5} placeholder="Why is it changing? (kept with the version)" value={form.changeNote} onChange={set('changeNote')} className={`${inp} w-full`} />}
        <div className="flex gap-2">
          <button type="button" onClick={doPreview} className="px-3 py-1.5 rounded-lg border border-[#CFC4B2] cursor-pointer">Preview who is affected</button>
          <button type="submit" className="px-3 py-1.5 rounded-lg bg-brand text-brand-on font-semibold cursor-pointer">{editing ? 'Publish new version' : 'Publish v1'}</button>
          {editing && <button type="button" onClick={reset} className="px-3 py-1.5 cursor-pointer">Cancel</button>}
        </div>
        {preview && (
          <div className="p-3 rounded-xl bg-[#F3EFE7] space-y-1">
            <div>{preview.students} active students. {preview.eligibleNow != null && <>Eligible now: <b>{preview.eligibleNow}</b> → </>}after: <b>{preview.eligibleAfter}</b>.</div>
            {preview.becomeIneligible.length > 0 && <div><b>Would become ineligible:</b> {preview.becomeIneligible.map((f: any) => `${f.name} (${f.failedRules.join('; ')})`).join(', ')}</div>}
            {preview.becomeEligible.length > 0 && <div><b>Would become eligible:</b> {preview.becomeEligible.map((f: any) => f.name).join(', ')}</div>}
            <div className="text-[#8A7E6B]">{preview.note}</div>
          </div>
        )}
      </form>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {items.filter((p) => p.isCurrent).map((p) => (
          <div key={p.id} className={card}>
            <div className="text-sm font-bold">{p.name} <span className="text-brand-ink">({p.version})</span></div>
            <div>{rule(p)}</div>
            {p.change_note && <div className="text-[#6A6158]">Last change: {p.change_note}{p.updated_by ? ` — ${p.updated_by}` : ''}</div>}
            <div className="flex gap-3"><button onClick={() => edit(p)} className="underline cursor-pointer">Revise</button><button onClick={() => showHist(p)} className="underline cursor-pointer">History</button></div>
            {hist && hist.id === p.id && hist.rows.map((h) => <div key={h.id} className="text-[#6A6158]">{h.version} · {h.status} · {rule(h)}{h.change_note ? ` · “${h.change_note}”` : ''}</div>)}
          </div>
        ))}
        {items.length === 0 && <div className="text-[#6A6158]">No policies yet.</div>}
      </div>
      <div className={card}>
        <h3 className="text-sm font-bold">Recorded eligibility decisions</h3>
        {decisions.length === 0 && <div className="text-[#6A6158]">None yet. A decision is recorded when a student checks or registers for a drive.</div>}
        {decisions.slice(0, 15).map((d) => (
          <div key={d.id} className="flex flex-wrap gap-2 items-center border-t border-[#DFD7C8] pt-1">
            <span>{d.studentName} · drive #{d.driveId} · <b>{d.eligible ? 'eligible' : 'not eligible'}</b>{d.failedRules.length ? ` (${d.failedRules.join('; ')})` : ''}</span>
            <button onClick={() => doReplay(d.id)} className="underline cursor-pointer">Replay</button>
          </div>
        ))}
        {replay && (
          <div className="p-3 rounded-xl bg-[#F3EFE7] space-y-1">
            <div><b>{replay.reproducible === true ? 'Reproduced' : replay.reproducible === false ? 'Does NOT reproduce' : 'Cannot be replayed'}</b> — {replay.reason}</div>
            {replay.inputSnapshot && <div className="text-[#6A6158]">Inputs saved then: CGPA {replay.inputSnapshot.cgpa}, backlogs {replay.inputSnapshot.backlogs}, branch {replay.inputSnapshot.branch}, readiness {replay.inputSnapshot.readinessScore}, verified skills {(replay.inputSnapshot.verifiedSkills || []).length}, policy {replay.policy?.version}</div>}
          </div>
        )}
      </div>
    </div>
  );
};
