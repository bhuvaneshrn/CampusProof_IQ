import React, { useEffect, useState } from 'react';
import { ArrowLeft, Lock, MessageSquare, Send } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Button, ErrorNote, Loading, formatTime, inputClass } from '../admin/ui';

export const TICKET_STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  waiting_for_response: 'Waiting for Response',
  resolved: 'Resolved',
  closed: 'Closed',
};

const STATUS_TONE: Record<string, string> = {
  open: 'bg-brand/12 text-brand-ink',
  in_progress: 'bg-blue-600/10 text-blue-800',
  waiting_for_response: 'bg-amber-500/15 text-amber-800',
  resolved: 'bg-brand-accent/12 text-brand-accent-ink',
  closed: 'bg-[#EAE3D5] text-[#4A433C]',
};

export const TicketStatusPill: React.FC<{ status: string }> = ({ status }) => (
  <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${STATUS_TONE[status] || STATUS_TONE.open}`}>
    {TICKET_STATUS_LABEL[status] || status}
  </span>
);

const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];

/** Full ticket view: details, conversation, and (for the support team) assignment, priority and status controls. */
export const TicketDetail: React.FC<{ ticketId: number; onBack: () => void; onChanged?: () => void }> = ({ ticketId, onBack, onChanged }) => {
  const [ticket, setTicket] = useState<any>(null);
  const [error, setError] = useState('');
  const [reply, setReply] = useState('');
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState('');
  const [assignees, setAssignees] = useState<any[]>([]);

  const load = async () => {
    setError('');
    try {
      const t = await apiRequest(`/api/support/tickets/${ticketId}`);
      setTicket(t);
      if (t.canManage && assignees.length === 0) {
        apiRequest('/api/support/assignees').then((r) => setAssignees(r.assignees)).catch(() => {});
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    setTicket(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticketId]);

  const act = async (label: string, request: () => Promise<any>) => {
    setBusy(label);
    setError('');
    try {
      setTicket(await request());
      onChanged?.();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const update = (patch: Record<string, unknown>) =>
    act('update', () => apiRequest(`/api/support/tickets/${ticketId}`, { method: 'PATCH', body: JSON.stringify(patch) }));

  if (!ticket && error) return <ErrorNote message={error} onRetry={load} />;
  if (!ticket) return <Loading label="Opening ticket..." />;
  const closed = ticket.status === 'closed';

  return (
    <div className="space-y-4">
      <button onClick={onBack} className="button-secondary text-xs text-brand-ink font-semibold flex items-center gap-1 cursor-pointer">
        <ArrowLeft className="w-3.5 h-3.5" /> Back to tickets
      </button>

      <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="text-[11px] text-[#6A6158]">Ticket #{ticket.id}</div>
            <h3 className="text-base font-bold text-[#17151B]">{ticket.subject}</h3>
          </div>
          <div className="flex items-center gap-2">
            <TicketStatusPill status={ticket.status} />
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#EAE3D5] text-[#2D2824]">{ticket.priority}</span>
          </div>
        </div>
        <p className="text-xs text-[#2D2824] whitespace-pre-wrap">{ticket.description || <em className="text-[#6A6158]">No description provided.</em>}</p>
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-y-1.5 gap-x-4 text-xs">
          <dt className="text-[#6A6158]">Submitted by</dt>
          <dd className="text-[#17151B] font-semibold">
            {ticket.submittedBy.name} <span className="font-normal text-[#6A6158]">({ticket.submittedBy.role || 'unknown role'})</span>
            {ticket.submittedBy.email && <div className="font-normal text-[#6A6158]">{ticket.submittedBy.email}</div>}
          </dd>
          <dt className="text-[#6A6158]">College</dt>
          <dd className="text-[#17151B] font-semibold">{ticket.college ? `${ticket.college.code} (tenant #${ticket.college.id})` : 'Platform'}</dd>
          <dt className="text-[#6A6158]">Created</dt>
          <dd className="text-[#17151B]">{formatTime(ticket.createdAt)}</dd>
          <dt className="text-[#6A6158]">Category</dt>
          <dd className="text-[#17151B]">{ticket.category}</dd>
          <dt className="text-[#6A6158]">Assigned to</dt>
          <dd className="text-[#17151B]">{ticket.assignedTo?.name || 'Unassigned'}</dd>
          <dt className="text-[#6A6158]">Last update</dt>
          <dd className="text-[#17151B]">{formatTime(ticket.updatedAt || ticket.createdAt)}</dd>
        </dl>
      </div>

      {error && <ErrorNote message={error} />}

      {ticket.canManage && (
        <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
          <div className="text-xs font-bold text-[#17151B]">Manage ticket</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="text-[11px] text-[#6A6158] space-y-1">
              <span>Status</span>
              <select className={`${inputClass} w-full`} value={ticket.status} disabled={busy !== ''} onChange={(e) => update({ status: e.target.value })}>
                {Object.entries(TICKET_STATUS_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[11px] text-[#6A6158] space-y-1">
              <span>Priority</span>
              <select className={`${inputClass} w-full`} value={ticket.priority} disabled={busy !== ''} onChange={(e) => update({ priority: e.target.value })}>
                {PRIORITIES.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <label className="text-[11px] text-[#6A6158] space-y-1">
              <span>Assignee</span>
              <select
                className={`${inputClass} w-full`}
                value={ticket.assignedTo?.id ?? ''}
                disabled={busy !== ''}
                onChange={(e) => update({ assignedTo: e.target.value ? Number(e.target.value) : null })}
              >
                <option value="">Unassigned</option>
                {assignees.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={ticket.status === 'resolved' || closed} busy={busy === 'update'} onClick={() => update({ status: 'resolved' })}>
              Resolve
            </Button>
            <Button disabled={closed} onClick={() => update({ status: 'closed' })}>
              Close ticket
            </Button>
            {closed && <Button onClick={() => update({ status: 'open' })}>Reopen</Button>}
          </div>
        </div>
      )}

      <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3">
        <div className="text-xs font-bold text-[#17151B] flex items-center gap-1.5">
          <MessageSquare className="w-4 h-4 text-brand-ink" /> Conversation
        </div>
        {ticket.messages.length === 0 && <div className="text-xs text-[#6A6158]">No replies yet.</div>}
        <ol className="space-y-2">
          {ticket.messages.map((m: any) => (
            <li
              key={m.id}
              className={`p-3 rounded-xl border text-xs ${
                m.internal ? 'bg-amber-500/10 border-amber-600/30' : m.fromSupport ? 'bg-brand-accent/8 border-brand-accent/25' : 'bg-[#F3EFE7] border-[#DFD7C8]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <span className="font-semibold text-[#17151B]">
                  {m.authorName}{' '}
                  <span className="font-normal text-[#6A6158]">
                    ({m.fromSupport ? 'Support team' : m.authorRole})
                  </span>
                  {m.internal && (
                    <span className="ml-2 inline-flex items-center gap-1 text-amber-800">
                      <Lock className="w-3 h-3" /> Internal note
                    </span>
                  )}
                </span>
                <time className="text-[#6A6158]">{formatTime(m.createdAt)}</time>
              </div>
              <p className="whitespace-pre-wrap text-[#2D2824]">{m.body}</p>
            </li>
          ))}
        </ol>
        {closed ? (
          <div className="text-xs text-[#6A6158]">This ticket is closed. {ticket.canManage ? 'Reopen it to reply.' : 'Open a new ticket for further help.'}</div>
        ) : (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              const body = reply;
              act('reply', () =>
                apiRequest(`/api/support/tickets/${ticketId}/messages`, { method: 'POST', body: JSON.stringify({ body, internal }) }),
              ).then(() => {
                setReply('');
                setInternal(false);
              });
            }}
          >
            <textarea
              required
              maxLength={5000}
              rows={3}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              placeholder={internal ? 'Internal note (visible to the support team only)' : 'Write a reply'}
              aria-label="Reply"
              className={`${inputClass} w-full`}
            />
            <div className="flex items-center justify-between gap-2">
              {ticket.canManage ? (
                <label className="text-xs text-[#4A433C] flex items-center gap-1.5">
                  <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note
                </label>
              ) : (
                <span />
              )}
              <Button type="submit" variant="primary" busy={busy === 'reply'}>
                <Send className="w-3.5 h-3.5" /> {internal ? 'Add note' : 'Send reply'}
              </Button>
            </div>
          </form>
        )}
      </div>

      {ticket.history && ticket.history.length > 0 && (
        <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2">
          <div className="text-xs font-bold text-[#17151B]">Audit history</div>
          <ol className="space-y-1">
            {ticket.history.map((h: any, i: number) => (
              <li key={i} className="text-[11px] text-[#4A433C] flex flex-wrap gap-x-2">
                <time className="text-[#6A6158]">{formatTime(h.at)}</time>
                <strong className="text-brand-ink">{h.action.replace('SUPPORT_TICKET_', '').replace(/_/g, ' ')}</strong>
                <span>by {h.actorName}</span>
                {Object.keys(h.details || {}).length > 0 && (
                  <span className="text-[#6A6158]">
                    {Object.entries(h.details)
                      .filter(([, v]) => v && typeof v === 'object' && 'to' in (v as any))
                      .map(([k, v]: [string, any]) => `${k}: ${v.from ?? '—'} → ${v.to ?? '—'}`)
                      .join(', ')}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
};
