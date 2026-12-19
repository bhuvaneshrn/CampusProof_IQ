import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Empty, ErrorNote, Loading, formatTime, inputClass, LiveIndicator, useApi } from '../admin/ui';
import { TICKET_STATUS_LABEL, TicketDetail, TicketStatusPill } from './TicketDetail';

/** Ticket list + detail. The support team sees every ticket with filters; other users see their own. */
export const TicketList: React.FC<{ admin?: boolean; header?: React.ReactNode; refreshKey?: number }> = ({ admin, header, refreshKey = 0 }) => {
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);

  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (priority) params.set('priority', priority);
  if (search) params.set('q', search);
  const list = useApi<any>(() => apiRequest(`/api/support/tickets?${params.toString()}`), [status, priority, search, refreshKey], 30000);

  if (openId !== null) {
    return <TicketDetail ticketId={openId} onBack={() => { setOpenId(null); list.reload(); }} onChanged={list.reload} />;
  }

  return (
    <div className="space-y-4">
      {header}
      {list.data && <LiveIndicator updatedAt={list.updatedAt} everySeconds={30} />}
      {admin && list.data && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
          {Object.entries(TICKET_STATUS_LABEL).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setStatus(status === key ? '' : key)}
              className={`p-3 rounded-xl border text-left cursor-pointer ${status === key ? 'bg-brand text-brand-on border-brand' : 'bg-[#FFFAF4] border-[#DFD7C8]'}`}
            >
              <div className={`text-[11px] ${status === key ? 'text-brand-on' : 'text-[#6A6158]'}`}>{label}</div>
              <div className="text-xl font-bold">{status && status !== key ? '·' : list.data.counts[key] ?? 0}</div>
            </button>
          ))}
        </div>
      )}
      {admin && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(q.trim());
          }}
        >
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search subjects" aria-label="Search tickets" className={`${inputClass} flex-1 min-w-[12rem]`} />
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status" className={inputClass}>
            <option value="">All statuses</option>
            {Object.entries(TICKET_STATUS_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Filter by priority" className={inputClass}>
            <option value="">All priorities</option>
            {['Low', 'Medium', 'High', 'Critical'].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          <button type="submit" className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs flex items-center gap-1 cursor-pointer">
            <Search className="w-3.5 h-3.5" /> Search
          </button>
        </form>
      )}

      {list.error && <ErrorNote message={list.error} onRetry={list.reload} />}
      {list.loading && !list.data && <Loading label="Loading tickets..." />}
      {list.data && list.data.tickets.length === 0 && <Empty>{admin ? 'No tickets match these filters.' : 'You have not raised any tickets.'}</Empty>}
      {list.data && list.data.tickets.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-[#DFD7C8] bg-[#FFFAF4]">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F3EFE7] text-[#6A6158]">
              <tr>
                <th className="px-4 py-3">#</th>
                <th className="px-4 py-3">Subject</th>
                {admin && <th className="px-4 py-3">Submitted by</th>}
                {admin && <th className="px-4 py-3">College</th>}
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Status</th>
                {admin && <th className="px-4 py-3">Assignee</th>}
                <th className="px-4 py-3">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DFD7C8]">
              {list.data.tickets.map((t: any) => (
                <tr
                  key={t.id}
                  tabIndex={0}
                  role="button"
                  aria-label={`Open ticket ${t.id}: ${t.subject}`}
                  onClick={() => setOpenId(t.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setOpenId(t.id);
                    }
                  }}
                  className="cursor-pointer hover:bg-[var(--surface-elevated)] focus:outline-none focus:bg-[var(--surface-elevated)]"
                >
                  <td className="px-4 py-3 text-[var(--text-secondary)]">{t.id}</td>
                  <td className="px-4 py-3 font-semibold text-[var(--text-main)]">
                    {t.subject}
                    <div className="font-normal text-[11px] text-[var(--text-secondary)]">{t.category}</div>
                  </td>
                  {admin && (
                    <td className="px-4 py-3">
                      {t.submittedBy.name}
                      <div className="text-[11px] text-[var(--text-secondary)]">{t.submittedBy.role}</div>
                    </td>
                  )}
                  {admin && <td className="px-4 py-3 text-[var(--text-main)]">{t.college?.code || 'Platform'}</td>}
                  <td className="px-4 py-3">{t.priority}</td>
                  <td className="px-4 py-3">
                    <TicketStatusPill status={t.status} />
                  </td>
                  {admin && <td className="px-4 py-3">{t.assignedTo?.name || <span className="text-[#6A6158]">Unassigned</span>}</td>}
                  <td className="px-4 py-3 whitespace-nowrap text-[var(--text-secondary)]">{formatTime(t.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
