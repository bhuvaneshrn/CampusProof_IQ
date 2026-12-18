'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, getToken } from '../lib/api';

const card = 'p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2';
const input = 'px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs';
const btn = 'px-3 py-1.5 rounded-lg border border-[#CFC4B2] font-semibold cursor-pointer';
const primary = 'px-3 py-1.5 rounded-lg bg-brand text-white font-semibold cursor-pointer';

/** Student: notice, consent per purpose, age and guardian, rights requests, export. */
export const StudentPrivacyPanel: React.FC<{ onMessage: (m: string) => void; view?: 'settings' | 'consent' | 'recruiter' }> = ({ onMessage, view = 'settings' }) => {
  const [d, setD] = useState<any>(null);
  const [dob, setDob] = useState('');
  const [g, setG] = useState({ guardianName: '', relationship: '', guardianContact: '' });
  const [req, setReq] = useState({ type: 'grievance', details: '' });
  const load = useCallback(async () => { try { setD(await apiRequest<any>('/api/student/privacy/notice')); } catch (e: any) { onMessage(e.message); } }, [onMessage]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<any>, ok: string) => { try { const r = await fn(); onMessage(r?.message || ok); await load(); } catch (e: any) { onMessage(e.message); } };
  const put = (path: string, method: string, body?: any) => apiRequest<any>(`/api/student/privacy${path}`, { method, body: body ? JSON.stringify(body) : undefined });
  const download = async () => {
    const res = await fetch('/api/student/privacy/export', { headers: { Authorization: `Bearer ${getToken() || ''}` } });
    if (!res.ok) return onMessage('Download failed.');
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a'); a.href = url; a.download = 'My_CampusProof_DPDP_Data.json'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  if (!d) return <div className={card}>Loading…</div>;
  const optional = d.notice.purposes.filter((p: any) => p.optional);
  const recruiter = d.notice.purposes.find((p: any) => p.key === 'recruiterVisible');
  return (
    <div className="space-y-4">
      {view === 'consent' && <div className={card}>
        <b className="text-sm text-[#17151B]">Your data, your choices (DPDP Act 2023)</b>
        <p className="text-[#6A6158]">Notice version {d.notice.version}. {d.notice.legalReviewNote}{d.noticeChangedSinceConsent ? ' The notice changed since you last chose; please review your choices.' : ''}</p>
        {d.notice.purposes.map((p: any) => (
          <div key={p.key} className="py-2 border-t border-[#DFD7C8]">
            <div className="flex justify-between items-center gap-3">
              <div><b>{p.label}</b> <span className="text-[#7E746A]">· {p.basis}</span></div>
              {p.consentKey && (
                <button onClick={() => act(() => put('', 'PUT', { [p.consentKey]: !d.consent[p.consentKey] }), 'Saved.')}
                  className={`px-3 py-1 rounded-lg font-semibold ${d.consent[p.consentKey] ? 'bg-brand-accent text-brand-accent-on' : 'bg-rose-600/12 text-rose-700'}`}>{d.consent[p.consentKey] ? 'On — tap to withdraw' : 'Off — tap to allow'}</button>
              )}
            </div>
            <div className="text-[#6A6158]">Data: {p.data.join(', ')}. Shared with: {p.sharedWith.join(', ')}.</div>
            <div className="text-[#6A6158]">Kept: {p.retention}</div>
          </div>
        ))}
        {optional.length > 0 && !d.age.optionalPurposesAllowed && <div className="p-2 rounded-lg bg-amber-500/10 text-amber-900">{d.age.dateOfBirthKnown ? 'You are under 18: a guardian must consent, and your college must verify it, before optional purposes can be turned on.' : 'Add your date of birth below before choosing optional purposes.'}</div>}
      </div>}

      {view === 'recruiter' && recruiter && (
        <div className={card}>
          <b className="text-sm text-[#17151B]">Recruiter access to your profile</b>
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div>Status: <b>{d.consent.recruiterVisible ? 'Visible to approved recruiters' : 'Hidden. Recruiters cannot find you or open your profile.'}</b></div>
            <button onClick={() => act(() => put('', 'PUT', { recruiterVisible: !d.consent.recruiterVisible }), 'Saved.')}
              className={`px-3 py-1 rounded-lg font-semibold ${d.consent.recruiterVisible ? 'bg-brand-accent text-brand-accent-on' : 'bg-rose-600/12 text-rose-700'}`}>{d.consent.recruiterVisible ? 'On — tap to withdraw' : 'Off — tap to allow'}</button>
          </div>
          <div className="text-[#6A6158]">What a recruiter can see while this is on: {recruiter.data.join(', ')}. Shared with: {recruiter.sharedWith.join(', ')}.</div>
          <div className="text-[#6A6158]">Only skills your college has verified (and that have not expired) are shown as verified. Declared or unverified skills are never presented as verified. {recruiter.retention}</div>
          {!d.age.optionalPurposesAllowed && <div className="p-2 rounded-lg bg-amber-500/10 text-amber-900">{d.age.dateOfBirthKnown ? 'You are under 18: a guardian must consent, and your college must verify it, before this can be switched on.' : 'Add your date of birth in Privacy Settings first.'}</div>}
          <b className="text-[#17151B]">Your recruiter-consent history</b>
          {d.consentHistory.filter((h: any) => h.purpose === 'recruiterVisible').map((h: any, i: number) => <div key={i} className="text-[#6A6158]">{String(h.created_at).slice(0, 16).replace('T', ' ')} · {h.granted ? 'allowed' : 'withdrawn'} (notice {h.notice_version})</div>)}
          {!d.consentHistory.some((h: any) => h.purpose === 'recruiterVisible') && <div className="text-[#7E746A]">You have not made a recruiter-visibility choice yet. It is off by default.</div>}
        </div>
      )}

      {view === 'settings' && <><div className={card}>
        <b className="text-sm text-[#17151B]">Age and guardian</b>
        <div className="flex gap-2 items-center"><input type="date" className={input} value={dob} onChange={(e) => setDob(e.target.value)} />
          <button className={btn} onClick={() => act(() => put('/age', 'PUT', { dateOfBirth: dob }), 'Saved.')}>Save date of birth</button>
          <span className="text-[#7E746A]">{d.age.dateOfBirthKnown ? `Age ${d.age.age}${d.age.isMinor ? ' (under 18)' : ''}` : 'Not recorded'}</span></div>
        {d.age.isMinor && (
          <div className="space-y-2">
            <div>Guardian consent: <b>{d.guardian.status || 'not provided'}</b></div>
            {d.guardian.status !== 'verified' && (
              <div className="flex flex-wrap gap-2">
                <input className={input} placeholder="Guardian name" value={g.guardianName} onChange={(e) => setG({ ...g, guardianName: e.target.value })} />
                <input className={input} placeholder="Relationship" value={g.relationship} onChange={(e) => setG({ ...g, relationship: e.target.value })} />
                <input className={input} placeholder="Phone or email" value={g.guardianContact} onChange={(e) => setG({ ...g, guardianContact: e.target.value })} />
                <button className={primary} onClick={() => act(() => put('/guardian', 'POST', g), 'Sent.')}>Ask college to verify</button>
              </div>)}
          </div>)}
      </div>

      <div className={card}>
        <b className="text-sm text-[#17151B]">Your rights</b>
        <div className="flex flex-wrap gap-2 items-center">
          <button className={primary} onClick={download}>Download my data</button>
          <select className={input} value={req.type} onChange={(e) => setReq({ ...req, type: e.target.value })}><option value="grievance">Make a complaint</option><option value="correction">Correct my data</option><option value="erasure">Erase my data</option></select>
          <input className={`${input} flex-1 min-w-[200px]`} placeholder={req.type === 'erasure' ? 'Optional note' : 'Describe your request'} value={req.details} onChange={(e) => setReq({ ...req, details: e.target.value })} />
          <button className={btn} onClick={() => act(() => put('/requests', 'POST', req), 'Sent.')}>Submit</button>
        </div>
        {req.type === 'erasure' && <div className="text-[#6A6158]">Erasure removes your profile, evidence, resume and contact details permanently after a cooling-off period. Audit records keep your name and ids (see the notice).</div>}
        {d.requests.map((r: any) => (
          <div key={r.id} className="py-1 border-t border-[#DFD7C8] flex justify-between">
            <div><b className="capitalize">{r.request_type}</b> · {r.status}{r.executable_after && r.status === 'requested' ? ` · nothing is deleted before ${r.executable_after.slice(0, 10)}` : ''}{r.due_at && r.status === 'requested' ? ` · answer due ${r.due_at.slice(0, 10)}` : ''}{r.resolution_note ? ` · ${r.resolution_note}` : ''}</div>
            {r.status === 'requested' && <button className={btn} onClick={() => act(() => put(`/requests/${r.id}/cancel`, 'POST'), 'Cancelled.')}>Cancel</button>}
          </div>))}
      </div>

      </>}

      {view === 'consent' && <div className={card}>
        <b className="text-sm text-[#17151B]">Consent history</b>
        {d.consentHistory.map((h: any, i: number) => <div key={i} className="text-[#6A6158]">{String(h.created_at).slice(0, 16).replace('T', ' ')} · {h.purpose} {h.granted ? 'allowed' : 'withdrawn'} (notice {h.notice_version})</div>)}
        {!d.consentHistory.length && <div className="text-[#7E746A]">No choices recorded yet. Everything optional is off.</div>}
      </div>}
    </div>
  );
};

/** Officer: data-principal requests, guardian verification and the breach register. */
export const PrivacyAdminPanel: React.FC<{ onMessage: (m: string) => void; canReportBreach: boolean }> = ({ onMessage, canReportBreach }) => {
  const [reqs, setReqs] = useState<any>({ requests: [], settings: {} });
  const [guard, setGuard] = useState<any[]>([]);
  const [breaches, setBreaches] = useState<any[]>([]);
  const [b, setB] = useState({ title: '', description: '', categories: '' });
  const load = useCallback(async () => {
    try {
      const [r, g, br] = await Promise.all([apiRequest<any>('/api/tnp/privacy/requests'), apiRequest<any>('/api/tnp/privacy/guardians'), apiRequest<any>('/api/tnp/privacy/breaches')]);
      setReqs(r); setGuard(g.pending); setBreaches(br.breaches);
    } catch (e: any) { onMessage(e.message); }
  }, [onMessage]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<any>, ok: string) => { try { await fn(); onMessage(ok); await load(); } catch (e: any) { onMessage(e.detail?.message || e.message); } };
  const post = (path: string, body: any) => apiRequest<any>(path, { method: 'POST', body: JSON.stringify(body) });
  return (
    <div className="space-y-4">
      <div className={card}>
        <b className="text-sm text-[#17151B]">Data-principal requests</b>
        {reqs.requests.map((r: any) => (
          <div key={r.id} className="py-1.5 border-t border-[#DFD7C8] flex justify-between gap-2">
            <div><b>{r.student_name}</b> · <span className="capitalize">{r.request_type}</span> · {r.status}{r.overdue ? ' · OVERDUE' : ''}
              <div className="text-[#6A6158]">{r.details}{r.executable_after ? ` Cooling-off ends ${r.executable_after.slice(0, 10)}.` : ''}{r.due_at ? ` Answer due ${r.due_at.slice(0, 10)}.` : ''}</div></div>
            {r.status === 'requested' && (
              <div className="flex gap-2 h-fit">
                {r.request_type === 'erasure' && <button disabled={!r.canExecute} className={`${primary} disabled:opacity-40`} onClick={() => window.confirm('Permanently erase this student\'s personal data? This cannot be undone.') && act(() => post(`/api/tnp/privacy/requests/${r.id}/resolve`, { action: 'execute' }), 'Erased.')}>Erase</button>}
                {r.request_type !== 'erasure' && <button className={btn} onClick={() => { const note = window.prompt('Your response to the student:'); if (note) act(() => post(`/api/tnp/privacy/requests/${r.id}/resolve`, { action: 'complete', note }), 'Answered.'); }}>Respond</button>}
                <button className={btn} onClick={() => { const note = window.prompt('Reason for refusing (the student sees this):'); if (note) act(() => post(`/api/tnp/privacy/requests/${r.id}/resolve`, { action: 'refuse', note }), 'Refused.'); }}>Refuse</button>
              </div>)}
          </div>))}
        {!reqs.requests.length && <div className="text-[#7E746A]">No requests.</div>}
      </div>
      <div className={card}>
        <b className="text-sm text-[#17151B]">Guardian consent awaiting verification</b>
        {guard.map((g) => (
          <div key={g.studentId} className="py-1.5 border-t border-[#DFD7C8] flex justify-between gap-2">
            <div><b>{g.studentName}</b> (age {g.age}) · guardian {g.guardianName}, {g.relationship} · {g.contact}</div>
            <div className="flex gap-2"><button className={primary} onClick={() => { const method = window.prompt('How did you confirm consent? (signed form, call back, in person…)'); if (method) act(() => post(`/api/tnp/privacy/guardians/${g.studentId}/verify`, { decision: 'verify', method }), 'Verified.'); }}>Verify</button>
              <button className={btn} onClick={() => { const method = window.prompt('Why is it being rejected?'); if (method) act(() => post(`/api/tnp/privacy/guardians/${g.studentId}/verify`, { decision: 'reject', method }), 'Rejected.'); }}>Reject</button></div>
          </div>))}
        {!guard.length && <div className="text-[#7E746A]">Nothing pending.</div>}
      </div>
      <div className={card}>
        <b className="text-sm text-[#17151B]">Breach register</b>
        <p className="text-[#6A6158]">The Board deadline is {reqs.settings.breachBoardHours ?? 72} hours from detection (institution setting; confirm with counsel).</p>
        {breaches.map((x) => (
          <div key={x.id} className="py-1.5 border-t border-[#DFD7C8]">
            <b>{x.title}</b> · {x.status.replace('_', ' ')} · {x.affectedCount} affected · Board deadline {x.boardDeadline.slice(0, 16).replace('T', ' ')}{x.boardOverdue ? ' · OVERDUE' : ''}
            {canReportBreach && x.status !== 'closed' && (
              <div className="flex flex-wrap gap-2 mt-1">
                {['contained', 'board_notified', 'principals_notified', 'closed'].map((s) => (
                  <button key={s} className={btn} onClick={() => { const note = window.prompt(`Record what was done for "${s.replace('_', ' ')}":`); if (!note) return; const message = s === 'principals_notified' ? window.prompt('Message to the affected students:') : undefined; act(() => post(`/api/tnp/privacy/breaches/${x.id}/advance`, { step: s, note, message }), 'Recorded.'); }}>{s.replace('_', ' ')}</button>))}
              </div>)}
          </div>))}
        {canReportBreach && (
          <div className="pt-2 space-y-2">
            <input className={`${input} w-full`} placeholder="Title" value={b.title} onChange={(e) => setB({ ...b, title: e.target.value })} />
            <textarea className={`${input} w-full`} rows={3} placeholder="What happened (at least 20 characters)" value={b.description} onChange={(e) => setB({ ...b, description: e.target.value })} />
            <input className={`${input} w-full`} placeholder="Data involved, comma separated (e.g. contact details, marks)" value={b.categories} onChange={(e) => setB({ ...b, categories: e.target.value })} />
            <button className={primary} onClick={() => act(() => post('/api/tnp/privacy/breaches', { title: b.title, description: b.description, dataCategories: b.categories.split(',').map((x) => x.trim()).filter(Boolean), affectedAll: true }), 'Breach recorded.')}>Record breach (all students)</button>
          </div>)}
      </div>
    </div>
  );
};

/** True while a student still has to give a date of birth or make their first consent choice. */
export const profileSetupPending = (d: any): boolean => !d?.age?.dateOfBirthKnown || d?.consentNoticeVersion == null;

/**
 * First-login setup: date of birth and the optional consents on one card, so a new student does not have to hunt through
 * Privacy pages. Nothing is pre-ticked. "Turn on all" is an explicit action, and the student can still change each choice later.
 */
export const ProfileSetupCard: React.FC<{ onMessage: (m: string) => void; onDone?: () => void }> = ({ onMessage, onDone }) => {
  const [d, setD] = useState<any>(null);
  const [dob, setDob] = useState('');
  const [choice, setChoice] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setD(await apiRequest<any>('/api/student/privacy/notice')); } catch (e: any) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (error && !d) return <div className={card}>{error}</div>;
  if (!d || !profileSetupPending(d)) return null;

  const optional = d.notice.purposes.filter((p: any) => p.optional && p.consentKey);
  const dobOk = d.age.dateOfBirthKnown || Boolean(dob);
  const isMinor = d.age.dateOfBirthKnown ? d.age.isMinor : false;
  const canConsent = d.age.dateOfBirthKnown ? d.age.optionalPurposesAllowed : true;

  const save = async () => {
    setError('');
    setSaving(true);
    try {
      let age = d.age;
      if (!d.age.dateOfBirthKnown) {
        age = await apiRequest<any>('/api/student/privacy/age', { method: 'PUT', body: JSON.stringify({ dateOfBirth: dob }) });
      }
      // Under 18 without a verified guardian: the server refuses "on", so only record explicit "off" choices.
      const allowed = age.optionalPurposesAllowed;
      const body: Record<string, boolean> = {};
      for (const p of optional) body[p.consentKey] = allowed ? Boolean(choice[p.consentKey]) : false;
      await apiRequest('/api/student/privacy', { method: 'PUT', body: JSON.stringify(body) });
      onMessage(allowed ? 'Profile setup saved.' : 'Date of birth saved. Optional consents stay off until a guardian is verified.');
      await load();
      onDone?.();
    } catch (e: any) {
      setError(e.message || 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="profile-setup-title" className="p-5 rounded-2xl bg-[#FFFAF4] border-2 border-brand text-xs space-y-4">
      <div>
        <h2 id="profile-setup-title" className="text-base font-bold text-[#17151B]">Complete your profile</h2>
        <p className="text-[#6A6158] mt-0.5">Two quick steps so the portal can work for you: your date of birth, then which optional features you allow. You can change any of this later under Privacy &amp; Consent.</p>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="setup-dob" className="font-semibold text-[#17151B]">1. Date of birth</label>
        {d.age.dateOfBirthKnown
          ? <div className="text-[#4A433C]">Saved. Age {d.age.age}{d.age.isMinor ? ' (under 18)' : ''}.</div>
          : <input id="setup-dob" type="date" required max={new Date().toISOString().slice(0, 10)} className={input} value={dob} onChange={(e) => setDob(e.target.value)} />}
        <div className="text-[#7E746A]">Used only to check whether a guardian's consent is needed. It is never shown to recruiters.</div>
      </div>

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-[#17151B]">2. Consent (optional features)</span>
          <button type="button" disabled={!dobOk || !canConsent} className={`${btn} disabled:opacity-50`}
            onClick={() => setChoice(Object.fromEntries(optional.map((p: any) => [p.consentKey, true])))}>Turn on all</button>
        </div>
        {optional.map((p: any) => (
          <label key={p.key} className="flex items-start gap-3 p-2.5 rounded-xl border border-[#DFD7C8] bg-[#F3EFE7] cursor-pointer">
            <input type="checkbox" className="mt-0.5 w-4 h-4" disabled={!dobOk || !canConsent} checked={Boolean(choice[p.consentKey])}
              onChange={(e) => setChoice({ ...choice, [p.consentKey]: e.target.checked })} />
            <span>
              <b className="text-[#17151B]">{p.label}</b>
              <span className="block text-[#6A6158]">Data: {p.data.join(', ')}. Shared with: {p.sharedWith.join(', ')}.</span>
            </span>
          </label>
        ))}
        {isMinor && <div className="p-2 rounded-lg bg-amber-500/10 text-amber-900">You are under 18: a guardian must consent, and your college must verify it, before optional features can be turned on. Add the guardian details under Privacy Settings.</div>}
        {!d.age.dateOfBirthKnown && <div className="text-[#7E746A]">If you are under 18, optional features stay off until a guardian is verified.</div>}
      </div>

      {error && <div role="alert" className="p-2 rounded-lg bg-rose-600/10 text-rose-700">{error}</div>}
      <button type="button" disabled={saving || !dobOk} onClick={save} className={`${primary} disabled:opacity-50`}>{saving ? 'Saving…' : 'Save and continue'}</button>
    </section>
  );
};
