import React, { useState } from 'react';
import { LifeBuoy, Plus, X } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Button, ErrorNote, inputClass } from '../admin/ui';
import { TicketList } from './TicketList';

/** Help & Support for every signed-in role: raise a ticket and follow the conversation with the support team. */
export const SupportCenter: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const [creating, setCreating] = useState(false);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Technical');
  const [priority, setPriority] = useState('Medium');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-start justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="support-center-title"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
        if (event.key !== 'Tab') return;
        const focusable = event.currentTarget.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
    >
      <div className="w-full max-w-4xl my-8 rounded-2xl bg-[#F3EFE7] border border-[#CFC4B2] shadow-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 id="support-center-title" className="text-sm font-bold text-[#17151B] flex items-center gap-2">
            <LifeBuoy className="w-4 h-4 text-brand-ink" /> Help & Support
          </h2>
          <button autoFocus onClick={onClose} aria-label="Close help and support" className="min-h-11 min-w-11 p-1.5 rounded-lg hover:bg-[#EAE3D5] cursor-pointer">
            <X aria-hidden="true" className="w-4 h-4" />
          </button>
        </div>

        {creating ? (
          <form
            className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError('');
              try {
                await apiRequest('/api/support/tickets', { method: 'POST', body: JSON.stringify({ subject, description, category, priority }) });
                setSubject('');
                setDescription('');
                setCreating(false);
                setRefreshKey((k) => k + 1);
              } catch (err: any) {
                setError(err.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="text-xs font-bold text-[#17151B]">New support ticket</div>
            {error && <ErrorNote message={error} />}
            <input required minLength={3} maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" aria-label="Subject" className={`${inputClass} w-full`} />
            <textarea
              required
              minLength={10}
              maxLength={5000}
              rows={5}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the problem: what you did, what you expected and what happened."
              aria-label="Description"
              className={`${inputClass} w-full`}
            />
            <div className="flex flex-wrap gap-2">
              <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category" className={inputClass}>
                {['Technical', 'Integrations', 'Account', 'Data', 'Other'].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Priority" className={inputClass}>
                {['Low', 'Medium', 'High', 'Critical'].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
              <span className="flex-1" />
              <Button type="button" onClick={() => setCreating(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" busy={busy}>
                Submit ticket
              </Button>
            </div>
          </form>
        ) : (
          <TicketList
            refreshKey={refreshKey}
            header={
              <div className="flex justify-end">
                <Button variant="primary" onClick={() => setCreating(true)}>
                  <Plus className="w-3.5 h-3.5" /> New ticket
                </Button>
              </div>
            }
          />
        )}
      </div>
    </div>
  );
};
