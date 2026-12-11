'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

const card = 'p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2';
const input = 'w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs';
const TREND: Record<string, string> = { rising: 'text-emerald-700', falling: 'text-rose-700', steady: 'text-[#6A6158]', 'insufficient data': 'text-amber-800' };
const Bar: React.FC<{ pct: number | null; color: string }> = ({ pct, color }) => (
  <div className="h-2 rounded-full bg-[#EAE3D5] w-full"><div className="h-2 rounded-full" style={{ width: `${Math.min(100, pct || 0)}%`, background: color }} /></div>
);
const fmt = (v: number | null) => (v === null || v === undefined ? 'n/a' : `${v}%`);

export const IndustryProfilerPanel: React.FC<{ onMessage: (m: string) => void }> = ({ onMessage }) => {
  const [days, setDays] = useState(90);
  const [profile, setProfile] = useState<any>(null);
  const [postings, setPostings] = useState<any[]>([]);
  const [mode, setMode] = useState<'text' | 'url'>('text');
  const [form, setForm] = useState({ title: '', company: '', text: '', url: '', postedAt: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, l] = await Promise.all([apiRequest<any>(`/api/tnp/jd/profile?days=${days}`), apiRequest<any>('/api/tnp/jd/postings')]);
      setProfile(p); setPostings(l.postings);
    } catch (e: any) { onMessage(e.message); }
  }, [days, onMessage]);
  useEffect(() => { load(); }, [load]);

  const ingest = async () => {
    setBusy(true);
    try {
      const body: any = { title: form.title, company: form.company, postedAt: form.postedAt || undefined };
      if (mode === 'text') body.text = form.text; else body.url = form.url;
      const r = await apiRequest<any>('/api/tnp/jd/ingest', { method: 'POST', body: JSON.stringify(body) });
      onMessage(r.warning || `Added. Skills found: ${[...r.posting.mustHave, ...r.posting.preferred].join(', ')}`);
      setForm({ title: '', company: '', text: '', url: '', postedAt: '' });
      await load();
    } catch (e: any) { onMessage(e.message); } finally { setBusy(false); }
  };
  const remove = async (id: number) => {
    try { await apiRequest(`/api/tnp/jd/postings/${id}`, { method: 'DELETE' }); await load(); } catch (e: any) { onMessage(e.message); }
  };

  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex justify-between items-center">
          <b className="text-sm text-[#17151B]">Industry Skill-Gap Profiler</b>
          <select className="px-2 py-1 rounded-lg border border-[#CFC4B2]" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={180}>Last 180 days</option>
          </select>
        </div>
        {profile && (
          <>
            <div className="text-[#6A6158]">
              {profile.currentWindow.postings} postings in the window ({profile.currentWindow.from} to {profile.currentWindow.to}) vs {profile.previousWindow.postings} in the one before ·
              {' '}{profile.cohortStudents} students · last ingested {profile.latestIngestedAt ? profile.latestIngestedAt.replace('T', ' ').slice(0, 16) : 'never'}
              {Object.keys(profile.sources).length ? ` · sources: ${Object.entries(profile.sources).map(([k, v]) => `${k} ${v}`).join(', ')}` : ''}
            </div>
            {profile.notes.map((n: string, i: number) => <div key={i} className="p-2 rounded-lg bg-amber-500/10 text-amber-900">{n}</div>)}
            {profile.skills.length > 0 && (
              <table className="w-full text-left">
                <thead className="text-[#7E746A]"><tr><th className="py-1">Skill</th><th>Industry demand</th><th>Trend</th><th>Cohort verified</th><th>Gap</th></tr></thead>
                <tbody>
                  {profile.skills.map((r: any) => (
                    <tr key={r.skill} className="border-t border-[#DFD7C8] align-top">
                      <td className="py-1.5 font-semibold">{r.skill}<div className="font-normal text-[#7E746A]">{r.postingsCurrent} postings · required in {r.requiredIn}</div></td>
                      <td className="w-40"><Bar pct={r.demandPct} color="var(--brand)" /><div>{fmt(r.demandPct)} <span className="text-[#7E746A]">(was {fmt(r.previousDemandPct)})</span></div></td>
                      <td className={`font-semibold ${TREND[r.trend]}`}>{r.trend}{r.changePts !== null ? ` ${r.changePts > 0 ? '+' : ''}${r.changePts} pts` : ''}</td>
                      <td className="w-40"><Bar pct={r.cohortVerifiedPct} color="var(--brand-accent)" /><div>{fmt(r.cohortVerifiedPct)} <span className="text-[#7E746A]">({r.cohortVerifiedStudents})</span></div></td>
                      <td className="font-semibold">{r.gapPts === null ? 'n/a' : `${r.gapPts} pts`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="text-[#7E746A]">{profile.method}</p>
          </>
        )}
      </div>

      <div className={card}>
        <b className="text-sm text-[#17151B]">Add a job description</b>
        <div className="flex gap-2">
          {(['text', 'url'] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)} className={`px-3 py-1.5 rounded-lg font-semibold border ${mode === m ? 'bg-brand text-white border-brand' : 'border-[#CFC4B2]'}`}>{m === 'text' ? 'Paste text' : 'Fetch from URL'}</button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2">
          <input className={input} placeholder="Job title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <input className={input} placeholder="Company" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} />
          <input className={input} type="date" title="Date the employer published it" value={form.postedAt} onChange={(e) => setForm({ ...form, postedAt: e.target.value })} />
        </div>
        {mode === 'text'
          ? <textarea className={input} rows={6} placeholder="Paste the full job description" value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} />
          : <input className={input} placeholder="https://company.example/careers/role (public page only)" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />}
        <button disabled={busy} onClick={ingest} className="px-3 py-1.5 rounded-lg bg-brand text-white font-semibold disabled:opacity-50">{busy ? 'Reading…' : 'Ingest'}</button>
      </div>

      <div className={card}>
        <b className="text-sm text-[#17151B]">Ingested postings ({postings.length})</b>
        {postings.map((p) => (
          <div key={p.id} className="flex justify-between gap-2 py-1 border-t border-[#DFD7C8]">
            <div><b>{p.title}</b> {p.company && `· ${p.company}`} <span className="text-[#7E746A]">· {p.source} · posted {p.postedAt || 'date unknown'} · added {p.ingestedAt.slice(0, 10)}</span>
              <div>{[...p.mustHave, ...p.preferred.map((s: string) => `${s} (pref)`)].join(', ') || 'no tracked skills'}</div></div>
            <button onClick={() => remove(p.id)} className="px-2 py-1 rounded-lg border border-rose-300 text-rose-700 font-semibold h-fit">Remove</button>
          </div>
        ))}
      </div>
    </div>
  );
};
