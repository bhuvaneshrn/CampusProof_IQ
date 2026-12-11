'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

const T = '/api/tnp/invitations';
const input = 'w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs';
const card = 'p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2';
const REASONS: Record<string, string> = {
  suppressed_opted_out: 'Opted out', suppressed_bounced: 'Address bounced', suppressed_complained: 'Marked as spam', no_lawful_basis: 'No lawful basis recorded',
  recently_contacted: 'Emailed within the last 7 days', suppressed_before_send: 'Opted out after preview', campaign_cancelled: 'Campaign cancelled',
};
const STATUS_STYLE: Record<string, string> = {
  queued: 'bg-[#EAE3D5] text-[#4A433C]', sent: 'bg-brand-accent/10 text-brand-accent-ink', delivered: 'bg-brand-accent/15 text-brand-accent-ink',
  failed: 'bg-rose-600/10 text-rose-700', bounced: 'bg-rose-600/10 text-rose-700', skipped: 'bg-amber-500/15 text-amber-800',
};
const Pill: React.FC<{ s: string }> = ({ s }) => <span className={`px-2 py-0.5 rounded-full font-semibold ${STATUS_STYLE[s] || 'bg-[#EAE3D5] text-[#4A433C]'}`}>{s}</span>;

type Tab = 'campaign' | 'contacts' | 'history' | 'replies';

export const InvitationsPanel: React.FC<{ onMessage: (m: string) => void }> = ({ onMessage }) => {
  const [tab, setTab] = useState<Tab>('campaign');
  const [contacts, setContacts] = useState<any>({ contacts: [], counts: {}, bases: [] });
  const [templates, setTemplates] = useState<any>({ templates: [], variables: [] });
  const [campaigns, setCampaigns] = useState<any>({ campaigns: [], transport: '' });
  const [replies, setReplies] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [c, t, k, r] = await Promise.all([
        apiRequest<any>(`${T}/contacts`), apiRequest<any>(`${T}/templates`), apiRequest<any>(`${T}/campaigns`), apiRequest<any>(`${T}/replies`),
      ]);
      setContacts(c); setTemplates(t); setCampaigns(k); setReplies(r.replies);
    } catch (e: any) { onMessage(e.message); }
  }, [onMessage]);
  useEffect(() => { loadAll(); }, [loadAll]);

  const call = async (fn: () => Promise<any>, done?: (r: any) => string) => {
    setBusy(true);
    try { const r = await fn(); if (done) onMessage(done(r)); await loadAll(); return r; } catch (e: any) { onMessage(e.message); } finally { setBusy(false); }
  };

  // ---- contacts tab state
  const [paste, setPaste] = useState('');
  const [basis, setBasis] = useState('existing_relationship');
  const importContacts = () => {
    const rows = paste.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [companyName, contactName, email] = l.split(',').map((x) => x.trim());
      return { companyName, contactName, email, basis };
    });
    call(() => apiRequest(`${T}/contacts`, { method: 'POST', body: JSON.stringify({ contacts: rows }) }),
      (r) => `Created ${r.summary.created}; duplicates ${r.summary.duplicate}; already suppressed ${r.summary.suppressed}; invalid ${r.summary.invalid}.`).then(() => setPaste(''));
  };

  // ---- campaign tab state
  const [name, setName] = useState('');
  const [tplId, setTplId] = useState('');
  const [subject, setSubject] = useState('Campus recruitment invitation: {{company_name}} × {{college_name}}');
  const [body, setBody] = useState('Dear {{contact_name}},\n\nWe would be delighted to host {{company_name}} for campus recruitment at {{college_name}} this season. Could you share your preferred dates, roles and eligibility criteria?\n\nWarm regards,\n{{officer_name}}');
  const [picked, setPicked] = useState<number[]>([]);
  const [draft, setDraft] = useState<any>(null);
  const [tplName, setTplName] = useState('');
  const active = contacts.contacts.filter((c: any) => c.status === 'active');

  const pickTemplate = (id: string) => {
    setTplId(id);
    const t = templates.templates.find((x: any) => String(x.id) === id);
    if (t) { setSubject(t.subject); setBody(t.body); }
  };
  const preview = () => call(() => apiRequest<any>(`${T}/campaigns`, { method: 'POST', body: JSON.stringify({ name, subject, body, templateId: tplId ? Number(tplId) : undefined, contactIds: picked }) }),
    (r) => `Draft created: ${r.campaign.stats.recipients} to send, ${r.skipped.length} skipped. Nothing has been sent.`).then((r) => r && setDraft(r));
  const send = (id: number) => call(() => apiRequest<any>(`${T}/campaigns/${id}/send`, { method: 'POST' }), (r) => r.message).then(() => { setDraft(null); setPicked([]); setTab('history'); });

  const [open, setOpen] = useState<number | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const showDetail = async (id: number) => { setOpen(id); setDetail(await apiRequest<any>(`${T}/campaigns/${id}`)); };

  const [rp, setRp] = useState({ from: '', subject: '', text: '', inReplyTo: '' });

  const sandbox = String(campaigns.transport || '').startsWith('sandbox');
  return (
    <div className="space-y-4">
      <div className={`${card} ${sandbox ? 'border-amber-400' : ''}`}>
        <div className="font-bold text-[#17151B]">Company invitations</div>
        <div className="text-[#4A433C]">
          Mail transport: <b>{campaigns.transport || '…'}</b>.
          {sandbox && ' Sandbox mode: nothing is actually emailed. Set SMTP_HOST (and the related SMTP_* settings) on the server for real delivery.'}
          {' '}Only contacts with a recorded lawful basis are emailed, opted-out and bounced addresses are never emailed again, and nobody is emailed twice within 7 days.
        </div>
      </div>

      <div className="flex gap-2 text-xs">
        {([['campaign', 'New campaign'], ['contacts', `Contacts (${contacts.contacts.length})`], ['history', 'Campaigns & delivery'], ['replies', `Replies (${replies.length})`]] as [Tab, string][]).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`px-3 py-1.5 rounded-lg cursor-pointer ${tab === k ? 'bg-brand-accent text-brand-accent-on' : 'glass-option'}`}>{l}</button>
        ))}
      </div>

      {tab === 'contacts' && (
        <div className="space-y-3">
          <div className={card}>
            <div className="font-semibold">Add contacts</div>
            <div className="text-[#6A6158]">One per line: <code>Company, Contact name, email</code>. Duplicates (including +tag and Gmail-dot variants) are merged; suppressed addresses are never re-added.</div>
            <textarea rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} className={input} placeholder="Acme Technologies, Priya Sharma, priya@acme.com" />
            <div className="flex flex-wrap items-center gap-2">
              <label>Lawful basis for these contacts:{' '}
                <select value={basis} onChange={(e) => setBasis(e.target.value)} className="px-2 py-1.5 rounded-lg bg-[#F3EFE7] border border-[#CFC4B2]">
                  {contacts.bases.map((b: string) => <option key={b} value={b}>{b.replace(/_/g, ' ')}</option>)}
                </select>
              </label>
              <button disabled={busy || !paste.trim()} onClick={importContacts} className="px-3 py-1.5 rounded-lg bg-brand text-brand-on font-semibold cursor-pointer">Import</button>
              <button disabled={busy} onClick={() => call(() => apiRequest<any>(`${T}/contacts/sync-recruiters`, { method: 'POST' }), (r) => `${r.created} recruiter contact(s) added.`)} className="px-3 py-1.5 rounded-lg glass-option font-semibold cursor-pointer">Add approved recruiters</button>
            </div>
          </div>
          <div className={card}>
            <div className="text-[#6A6158]">{Object.entries(contacts.counts).map(([k, v]) => `${k}: ${v}`).join(' • ') || 'No contacts yet.'}</div>
            {contacts.contacts.map((c: any) => (
              <div key={c.id} className="flex flex-wrap justify-between gap-2 py-1 border-t border-[#DFD7C8]">
                <span><b>{c.company_name}</b> — {c.contact_name || 'no name'} &lt;{c.email}&gt; <span className="text-[#6A6158]">({c.basis.replace(/_/g, ' ')})</span></span>
                <span className="flex items-center gap-2">
                  <Pill s={c.status} />
                  {c.status === 'active' && <button className="underline cursor-pointer" onClick={() => call(() => apiRequest(`${T}/contacts/${c.id}/suppress`, { method: 'POST', body: JSON.stringify({ reason: 'Asked not to be contacted' }) }), () => 'Contact suppressed.')}>Stop emailing</button>}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'campaign' && !draft && (
        <div className={card}>
          <div className="font-semibold">Compose</div>
          <div className="grid md:grid-cols-2 gap-2">
            <input className={input} placeholder="Campaign name (internal)" value={name} onChange={(e) => setName(e.target.value)} />
            <select className={input} value={tplId} onChange={(e) => pickTemplate(e.target.value)}>
              <option value="">Start from a saved template…</option>
              {templates.templates.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <input className={input} value={subject} onChange={(e) => setSubject(e.target.value)} />
          <textarea rows={7} className={input} value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="text-[#6A6158]">Variables: {templates.variables.map((v: string) => `{{${v}}}`).join('  ')}. An opt-out footer is added automatically.</div>
          <div className="flex gap-2 items-center">
            <input className={input} placeholder="Save as template (name)" value={tplName} onChange={(e) => setTplName(e.target.value)} />
            <button disabled={busy || !tplName.trim()} onClick={() => call(() => apiRequest(`${T}/templates`, { method: 'POST', body: JSON.stringify({ name: tplName, subject, body }) }), () => 'Template saved.')} className="px-3 py-1.5 rounded-lg glass-option font-semibold cursor-pointer whitespace-nowrap">Save template</button>
          </div>
          <div className="font-semibold pt-1">Recipients ({picked.length} chosen)</div>
          <div className="flex gap-2">
            <button className="underline cursor-pointer" onClick={() => setPicked(active.map((c: any) => c.id))}>Choose all active</button>
            <button className="underline cursor-pointer" onClick={() => setPicked([])}>Clear</button>
          </div>
          <div className="max-h-56 overflow-auto space-y-1">
            {active.length === 0 && <div className="text-[#6A6158]">No active contacts. Add some on the Contacts tab.</div>}
            {active.map((c: any) => (
              <label key={c.id} className="flex items-center gap-2">
                <input type="checkbox" checked={picked.includes(c.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, c.id] : picked.filter((x) => x !== c.id))} />
                <b>{c.company_name}</b> {c.contact_name || ''} &lt;{c.email}&gt;
              </label>
            ))}
          </div>
          <button disabled={busy || !name.trim() || picked.length === 0} onClick={preview} className="px-4 py-2 rounded-xl bg-brand text-brand-on font-semibold cursor-pointer">Preview recipients (sends nothing)</button>
        </div>
      )}

      {tab === 'campaign' && draft && (
        <div className={card}>
          <div className="font-semibold">Review before sending — {draft.campaign.name}</div>
          <div>{draft.campaign.stats.recipients} will be sent • {draft.skipped.length} skipped • via {draft.transport}</div>
          {draft.campaign.messages.map((m: any) => (
            <div key={m.id} className="flex justify-between gap-2 py-1 border-t border-[#DFD7C8]">
              <span>{m.company_name} &lt;{m.email}&gt;</span>
              <span className="flex items-center gap-2"><Pill s={m.status} />{m.skip_reason && <span className="text-amber-800">{REASONS[m.skip_reason] || m.skip_reason}</span>}</span>
            </div>
          ))}
          <div className="flex gap-2 pt-2">
            <button disabled={busy || draft.campaign.stats.recipients === 0} onClick={() => send(draft.campaign.id)} className="px-4 py-2 rounded-xl bg-brand text-brand-on font-semibold cursor-pointer">
              {sandbox ? 'Send (sandbox: nothing leaves the server)' : `Send to ${draft.campaign.stats.recipients} recipient(s)`}
            </button>
            <button disabled={busy} onClick={() => call(() => apiRequest(`${T}/campaigns/${draft.campaign.id}/cancel`, { method: 'POST' }), (r: any) => r.message).then(() => setDraft(null))} className="px-4 py-2 rounded-xl glass-option font-semibold cursor-pointer">Cancel draft</button>
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-2">
          {campaigns.campaigns.length === 0 && <div className="text-[#6A6158]">No campaigns yet.</div>}
          {campaigns.campaigns.map((c: any) => (
            <div key={c.id} className={card}>
              <div className="flex flex-wrap justify-between gap-2">
                <div><b>{c.name}</b> <Pill s={c.status} /> {c.sandbox ? <span className="text-amber-800 font-semibold">sandbox</span> : null}
                  <div className="text-[#6A6158]">{c.subject}</div></div>
                <button className="underline cursor-pointer" onClick={() => (open === c.id ? setOpen(null) : showDetail(c.id))}>{open === c.id ? 'Hide' : 'Recipients'}</button>
              </div>
              <div className="text-[#4A433C]">
                Sent {c.stats.sent} • failed {c.stats.failed} • bounced {c.stats.bounced} • skipped {c.stats.skipped} • replies {c.stats.replies} from {c.stats.repliedMessages} recipient(s)
                {c.stats.replyRatePct != null && ` (${c.stats.replyRatePct}%)`} • interested {c.stats.byClassification.interested} • declined {c.stats.byClassification.declined} • auto-replies {c.stats.autoReplies}
              </div>
              {c.stats.failed > 0 && c.status === 'sent' && (
                <button disabled={busy} onClick={() => call(() => apiRequest<any>(`${T}/campaigns/${c.id}/retry-failed`, { method: 'POST' }), (r) => r.message)} className="px-3 py-1 rounded-lg glass-option font-semibold cursor-pointer">Retry temporary failures</button>
              )}
              {open === c.id && detail?.id === c.id && detail.messages.map((m: any) => (
                <div key={m.id} className="flex flex-wrap justify-between gap-2 py-1 border-t border-[#DFD7C8]">
                  <span>{m.company_name} &lt;{m.email}&gt;</span>
                  <span className="flex items-center gap-2"><Pill s={m.status} />{m.error && <span className="text-rose-700">{m.error}</span>}{m.skip_reason && <span className="text-amber-800">{REASONS[m.skip_reason] || m.skip_reason}</span>}{m.attempts > 1 && <span className="text-[#6A6158]">{m.attempts} attempts</span>}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {tab === 'replies' && (
        <div className="space-y-3">
          <div className={card}>
            <div className="font-semibold">Record a reply received in your own inbox</div>
            <div className="grid md:grid-cols-2 gap-2">
              <input className={input} placeholder="From (their email)" value={rp.from} onChange={(e) => setRp({ ...rp, from: e.target.value })} />
              <input className={input} placeholder="Subject" value={rp.subject} onChange={(e) => setRp({ ...rp, subject: e.target.value })} />
            </div>
            <textarea rows={3} className={input} placeholder="Reply text" value={rp.text} onChange={(e) => setRp({ ...rp, text: e.target.value })} />
            <button disabled={busy || !rp.from || !rp.text} onClick={() => call(() => apiRequest<any>(`${T}/replies`, { method: 'POST', body: JSON.stringify({ ...rp, receivedAt: new Date().toISOString() }) }),
              (r) => (r.duplicate ? 'Already recorded.' : `Recorded as "${r.classification}", matched by ${r.match}.`)).then(() => setRp({ from: '', subject: '', text: '', inReplyTo: '' }))} className="px-3 py-1.5 rounded-lg bg-brand text-brand-on font-semibold cursor-pointer">Record reply</button>
            <div className="text-[#6A6158]">Replies also arrive automatically when the mail provider webhook is configured (see INBOUND_MAIL_SECRET).</div>
          </div>
          {replies.length === 0 && <div className="text-[#6A6158]">No replies yet.</div>}
          {replies.map((r) => (
            <div key={r.id} className={card}>
              <div className="flex flex-wrap justify-between gap-2">
                <span><b>{r.from_email}</b> — {r.subject || '(no subject)'}</span>
                <span className="flex items-center gap-2">
                  <select value={r.classification} onChange={(e) => call(() => apiRequest(`${T}/replies/${r.id}`, { method: 'PUT', body: JSON.stringify({ classification: e.target.value }) }))} className="px-2 py-1 rounded-lg bg-[#F3EFE7] border border-[#CFC4B2]">
                    {['interested', 'declined', 'info_request', 'unsubscribe', 'unknown', 'auto_reply', 'bounce'].map((k) => <option key={k} value={k} disabled={k === 'bounce'}>{k.replace('_', ' ')}</option>)}
                  </select>
                </span>
              </div>
              <div className="text-[#4A433C] whitespace-pre-wrap">{r.body}</div>
              <div className="text-[#6A6158]">
                {r.campaign_id ? `Matched to campaign #${r.campaign_id} by ${r.match_method.replace(/_/g, ' ')} (${Math.round((r.match_confidence || 0) * 100)}% sure)` : 'Not matched to any campaign'}
                {(r.match_method === 'sender_only' || r.match_method === 'none') && <span className="text-amber-800 font-semibold"> — needs a human look</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
