'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { Button, Empty, Panel } from './admin/ui';
import { Field, Table, Td, Th } from '../portals/mentor/ui';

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
  const [adding, setAdding] = useState(false);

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
      setAdding(false);
      await load();
    } catch (e: any) { onMessage(e.message); } finally { setBusy(false); }
  };
  const remove = async (id: number) => {
    if (!window.confirm('Remove this job description? It will no longer count towards industry demand.')) return;
    try { await apiRequest(`/api/tnp/jd/postings/${id}`, { method: 'DELETE' }); await load(); } catch (e: any) { onMessage(e.message); }
  };

  return (
    <div className="space-y-4">
      <Panel
        title={`Job descriptions (${postings.length})`}
        actions={<Button onClick={() => setAdding((v) => !v)}>{adding ? 'Cancel' : 'Add job description'}</Button>}
      >
        {adding && (
          <div className="space-y-3 rounded-xl border border-[#DFD7C8] bg-[#FFFAF4] p-4">
            <div className="inline-flex gap-1 rounded-xl border border-[#DFD7C8] p-1">
              {(['text', 'url'] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold ${mode === m ? 'bg-brand text-white' : 'text-[#6A6158]'}`}
                >
                  {m === 'text' ? 'Paste text' : 'Fetch from URL'}
                </button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Job title"><input className={input} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
              <Field label="Company"><input className={input} value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} /></Field>
              <Field label="Published on"><input className={input} type="date" title="Date the employer published it" value={form.postedAt} onChange={(e) => setForm({ ...form, postedAt: e.target.value })} /></Field>
            </div>
            {mode === 'text' ? (
              <textarea className={input} rows={6} placeholder="Paste the full job description" value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} />
            ) : (
              <input className={input} placeholder="https://company.example/careers/role (public page only)" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
            )}
            <Button onClick={ingest} busy={busy}>{busy ? 'Reading…' : 'Add'}</Button>
          </div>
        )}

        {postings.length === 0 ? (
          <Empty>No job descriptions yet. Add one to start tracking industry demand.</Empty>
        ) : (
          <Table head={<><Th>Job</Th><Th>Skills asked for</Th><Th>Added</Th><Th><span className="sr-only">Actions</span></Th></>}>
            {postings.map((p) => (
              <tr key={p.id}>
                <Td>
                  <div className="font-semibold text-[#17151B]">{p.title}</div>
                  <div className="text-[10px] text-[#7E746A]">{[p.company, p.source].filter(Boolean).join(' · ')}</div>
                </Td>
                <Td className="max-w-[22rem]">
                  {[...p.mustHave, ...p.preferred.map((s: string) => `${s} (preferred)`)].join(', ') || <span className="text-[#7E746A]">No tracked skills</span>}
                </Td>
                <Td>
                  {p.ingestedAt.slice(0, 10)}
                  <div className="text-[10px] text-[#7E746A]">posted {p.postedAt || 'date unknown'}</div>
                </Td>
                <Td><Button size="compact" onClick={() => remove(p.id)}>Remove</Button></Td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>

      <Panel
        title="Industry demand by skill"
        actions={
          <select aria-label="Time window" className="rounded-lg border border-[#CFC4B2] px-2 py-1 text-xs" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={180}>Last 180 days</option>
          </select>
        }
      >
        {profile && (
          <div className="space-y-3 text-xs">
            <p className="text-[#6A6158]">
              {profile.currentWindow.postings} postings in this window, {profile.previousWindow.postings} in the one before · {profile.cohortStudents} students
              {profile.latestIngestedAt ? ` · updated ${profile.latestIngestedAt.replace('T', ' ').slice(0, 16)}` : ''}
            </p>
            {profile.notes.map((n: string, i: number) => <div key={i} className="rounded-lg bg-amber-500/10 p-2 text-amber-900">{n}</div>)}
            {profile.skills.length > 0 ? (
              <Table head={<><Th>Skill</Th><Th>Industry demand</Th><Th>Cohort verified</Th><Th>Gap</Th></>}>
                {profile.skills.map((r: any) => (
                  <tr key={r.skill} className="align-top">
                    <Td>
                      <div className="font-semibold text-[#17151B]">{r.skill}</div>
                      <div className="text-[10px] text-[#7E746A]">{r.postingsCurrent} postings · required in {r.requiredIn}</div>
                    </Td>
                    <Td className="w-48">
                      <Bar pct={r.demandPct} color="var(--brand)" />
                      <div className="mt-0.5">{fmt(r.demandPct)} <span className={`font-semibold ${TREND[r.trend]}`}>{r.trend}{r.changePts !== null ? ` ${r.changePts > 0 ? '+' : ''}${r.changePts} pts` : ''}</span></div>
                    </Td>
                    <Td className="w-48">
                      <Bar pct={r.cohortVerifiedPct} color="var(--brand-accent)" />
                      <div className="mt-0.5">{fmt(r.cohortVerifiedPct)} <span className="text-[#7E746A]">({r.cohortVerifiedStudents} students)</span></div>
                    </Td>
                    <Td className="font-semibold">{r.gapPts === null ? 'n/a' : `${r.gapPts} pts`}</Td>
                  </tr>
                ))}
              </Table>
            ) : (
              <Empty>No skills to show yet.</Empty>
            )}
            <details className="text-[10.5px] text-[#7E746A]">
              <summary className="cursor-pointer font-semibold">How this is calculated</summary>
              <p className="mt-1">{profile.method}</p>
            </details>
          </div>
        )}
      </Panel>
    </div>
  );
};
