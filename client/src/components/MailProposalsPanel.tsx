'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

const FIELD_LABELS: Record<string, string> = {
  companyName: 'Company', roleTitle: 'Role', driveDate: 'Drive date', startTime: 'Start (college time)', endTime: 'End (college time)',
  sourceTimezone: 'Timezone in email', packageLpa: 'Package (LPA)', minCgpa: 'Min CGPA', location: 'Venue', mustHaveSkills: 'Must-have skills',
  preferredSkills: 'Preferred skills', alternativeDates: 'Other dates mentioned',
};
const pct = (n: number) => `${Math.round(n * 100)}%`;

const Proposal: React.FC<{ p: any; onDone: (msg: string) => void }> = ({ p, onDone }) => {
  const f = p.parse.fields;
  const val = (k: string) => (f[k]?.value ?? '');
  const [ov, setOv] = useState<Record<string, any>>({
    companyName: val('companyName'), roleTitle: val('roleTitle'), driveDate: val('driveDate'), packageLpa: val('packageLpa'),
    location: val('location'), room: p.conflicts?.suggestedRoom || '',
  });
  const [ack, setAck] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<any>(null);
  const set = (k: string, v: any) => setOv((o) => ({ ...o, [k]: v }));
  const open = p.state === 'proposed';
  const warnings: string[] = Array.from(new Set([...(p.parse.warnings || []), ...(p.conflicts?.warnings || [])]));

  const act = async (kind: 'approve' | 'reject') => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await apiRequest<any>(`/api/tnp/email-proposals/${p.id}/${kind}`, {
        method: 'POST',
        body: JSON.stringify(kind === 'approve' ? { overrides: ov, acknowledgeWarnings: ack } : { reason }),
      });
      onDone(r.message);
    } catch (e: any) {
      setProblem({ message: e.message, detail: e.detail });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-3">
      <div className="flex flex-wrap justify-between gap-2">
        <div>
          <b className="text-[#17151B]">{p.subject || '(no subject)'}</b>
          <div className="text-[#6A6158]">
            From {p.sender?.domain || 'unknown domain'} • sender {p.sender?.trust} • via {p.source === 'inbound_webhook' ? 'mail webhook' : 'pasted by officer'} • parser confidence {pct(p.parse.overallConfidence)}
          </div>
        </div>
        <span className="px-2 py-0.5 h-fit rounded-full bg-[#EAE3D5] text-[#4A433C] font-semibold">
          {p.state === 'proposed' ? 'Awaiting your decision' : p.state === 'approved' ? 'Approved' : 'Rejected'}
        </span>
      </div>

      <table className="w-full text-left">
        <thead className="text-[#6A6158]"><tr><th className="py-1 pr-2">Field</th><th className="pr-2">Extracted</th><th className="pr-2">Confidence</th><th>Where it came from</th></tr></thead>
        <tbody className="divide-y divide-[#DFD7C8]">
          {Object.entries(f).map(([k, v]: any) => (
            <tr key={k}>
              <td className="py-1 pr-2">{FIELD_LABELS[k] || k}</td>
              <td className="pr-2">{Array.isArray(v.value) ? v.value.join(', ') : String(v.value)}</td>
              <td className={`pr-2 ${v.confidence < 0.6 ? 'text-amber-800 font-semibold' : ''}`}>{pct(v.confidence)}</td>
              <td className="text-[#6A6158] italic">“{v.evidence}”</td>
            </tr>
          ))}
          {p.parse.missing.map((k: string) => (
            <tr key={k}><td className="py-1 pr-2">{FIELD_LABELS[k] || k}</td><td colSpan={3} className="text-rose-700 font-semibold">Not found — enter it below</td></tr>
          ))}
        </tbody>
      </table>

      {warnings.length > 0 && (
        <ul className="list-disc pl-5 text-amber-900 space-y-0.5">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
      )}
      {p.conflicts?.hard?.length > 0 && (
        <ul className="list-disc pl-5 text-rose-700 font-semibold space-y-0.5">{p.conflicts.hard.map((w: string) => <li key={w}>{w}</li>)}</ul>
      )}
      {open && p.conflicts?.alternatives?.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[#6A6158]">Free slots:</span>
          {p.conflicts.alternatives.map((a: any) => (
            <button key={a.date} onClick={() => { set('driveDate', a.date); set('room', a.room); }} className="px-2 py-0.5 rounded-lg glass-option cursor-pointer">{a.date} • {a.room}</button>
          ))}
        </div>
      )}

      {open && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
            {([['companyName', 'Company'], ['roleTitle', 'Role'], ['driveDate', 'Drive date (YYYY-MM-DD)'], ['room', 'Room'], ['packageLpa', 'Package LPA (required)'], ['location', 'Venue']] as const).map(([k, label]) => (
              <label key={k} className="space-y-0.5"><span className="text-[#6A6158]">{label}</span>
                <input value={ov[k] ?? ''} onChange={(e) => set(k, e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg bg-[#F3EFE7] border border-[#CFC4B2]" />
              </label>
            ))}
          </div>
          {(warnings.length > 0) && (
            <label className="flex items-center gap-2"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I have read the warnings above and still want to schedule this drive.</label>
          )}
          {problem && (
            <div className="p-2.5 rounded-lg bg-rose-600/10 text-rose-700">
              {problem.message}
              {problem.detail?.conflicts?.alternatives?.length > 0 && <div>Try one of the free slots above.</div>}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button disabled={busy} onClick={() => act('approve')} className="px-3 py-1.5 rounded-lg bg-brand text-brand-on font-semibold cursor-pointer">Approve &amp; schedule drive</button>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason to reject" className="px-2.5 py-1.5 rounded-lg bg-[#F3EFE7] border border-[#CFC4B2] min-w-[200px]" />
            <button disabled={busy} onClick={() => act('reject')} className="px-3 py-1.5 rounded-lg glass-option font-semibold cursor-pointer">Reject</button>
          </div>
          <div className="text-[10.5px] text-[#6A6158]">{p.automation} No reply is sent to the company; contact them yourself.</div>
        </div>
      )}
      {!open && p.decision && <div className="text-[#6A6158]">{p.state} by {p.decision.by}{p.decision.note ? ` — “${p.decision.note}”` : ''}{p.decision.driveId ? ` • drive #${p.decision.driveId}` : ''}</div>}
    </div>
  );
};

export const MailProposalsPanel: React.FC<{ onMessage: (m: string) => void; onChanged?: () => void }> = ({ onMessage, onChanged }) => {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('proposed');
  const [form, setForm] = useState({ from: '', subject: '', body: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setData(await apiRequest<any>(`/api/tnp/email-proposals?state=${filter}`)); setError(''); } catch (e: any) { setError(e.message); }
  }, [filter]);
  useEffect(() => { load(); }, [load]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await apiRequest<any>('/api/tnp/email-proposals', { method: 'POST', body: JSON.stringify({ ...form, receivedAt: new Date().toISOString() }) });
      onMessage(r.duplicate ? 'This email was already submitted.' : 'Proposal created. Nothing is scheduled until you approve it.');
      setForm({ from: '', subject: '', body: '' });
      setFilter('proposed');
      await load();
    } catch (err: any) { onMessage(err.message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs text-[#4A433C] space-y-1">
        <div className="font-bold text-[#17151B]">Company emails → proposed drive slots</div>
        <div>Paste a company&apos;s invitation email. The system extracts the company, role, date, time and requirements, converts the time to the college timezone, checks the calendar for clashes and suggests a free room.
          <b> It only proposes.</b> You review the extracted details, then approve or reject. Nothing is scheduled, shown to students or sent to the company until you approve.</div>
      </div>
      <form onSubmit={submit} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
        <input value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} placeholder='From (e.g. "Priya <hr@acme.com>")' className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2]" />
        <input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Subject" className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2]" />
        <textarea required value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} rows={6} placeholder="Paste the email body" className="md:col-span-2 px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2]" />
        <button disabled={busy} className="md:col-span-2 px-4 py-2 rounded-xl bg-brand text-brand-on font-semibold cursor-pointer">Extract &amp; propose slot</button>
      </form>
      <div className="flex gap-2 text-xs">
        {['proposed', 'approved', 'rejected'].map((s) => (
          <button key={s} onClick={() => setFilter(s)} className={`px-3 py-1 rounded-lg cursor-pointer ${filter === s ? 'bg-brand-accent text-brand-accent-on' : 'glass-option'}`}>
            {s} {data?.counts ? `(${data.counts[s]})` : ''}
          </button>
        ))}
      </div>
      {error && <div className="text-xs text-rose-700">{error}</div>}
      {data?.proposals.length === 0 && <div className="text-xs text-[#6A6158]">No {filter} proposals.</div>}
      {data?.proposals.map((p: any) => (
        <Proposal key={`${p.id}-${p.state}`} p={p} onDone={(m) => { onMessage(m); onChanged?.(); load(); }} />
      ))}
    </div>
  );
};
