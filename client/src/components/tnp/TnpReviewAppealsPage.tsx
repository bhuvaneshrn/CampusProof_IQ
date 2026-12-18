import React, { useState } from 'react';
import { Bot, Scale, CheckCircle2, XCircle } from 'lucide-react';
import { TnpCommonProps } from './types';
import { apiRequest } from '../../lib/api';

export const TnpReviewAppealsPage: React.FC<TnpCommonProps> = ({
  workspace,
  onRefresh,
  showToast,
}) => {
  const [subTab, setSubTab] = useState<'review_inbox' | 'appeals'>('review_inbox');
  const [note, setNote] = useState('');

  const aiApprovals = workspace.aiApprovals || [];
  const appeals = workspace.appeals || [];

  const decideAiApproval = async (id: number, decision: 'Approved' | 'Rejected') => {
    try {
      await apiRequest(`/api/tnp/ai-approvals/${id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, note }),
      });
      showToast(`AI recommendation #${id} ${decision}.`);
      setNote('');
      await onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Decision failed.', true);
    }
  };

  const decideAppeal = async (id: number, decision: 'Approved' | 'Rejected') => {
    try {
      await apiRequest(`/api/tnp/appeals/${id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, note }),
      });
      showToast(`Appeal #${id} ${decision}.`);
      setNote('');
      await onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Appeal decision failed.', true);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex gap-2 border-b border-[var(--border)] pb-3">
        <button
          onClick={() => setSubTab('review_inbox')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
            subTab === 'review_inbox'
              ? 'bg-[var(--accent)] text-white'
              : 'border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-muted)]'
          }`}
        >
          <Bot className="h-3.5 w-3.5" /> Central Review Inbox ({aiApprovals.filter((a) => a.status === 'Pending').length})
        </button>
        <button
          onClick={() => setSubTab('appeals')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
            subTab === 'appeals'
              ? 'bg-[var(--accent)] text-white'
              : 'border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-muted)]'
          }`}
        >
          <Scale className="h-3.5 w-3.5" /> Student Appeals ({appeals.filter((a) => a.status === 'Pending').length})
        </button>
      </div>

      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Officer decision rationale (logged immutably to Audit Trail)..."
        className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-main)]"
      />

      {subTab === 'review_inbox' && (
        <div className="space-y-3">
          {aiApprovals.map((a) => (
            <div key={a.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-[var(--text-main)]">{a.student_name}</span>
                  <span className="ml-2 text-[var(--text-muted)]">{a.action_type || a.title}</span>
                </div>
                <span className="rounded bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-400">
                  {a.status}
                </span>
              </div>
              <p className="mt-1 text-[var(--text-muted)]">{a.reason || a.summary}</p>
              {a.status === 'Pending' && (
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={() => decideAiApproval(a.id, 'Approved')}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                  </button>
                  <button
                    onClick={() => decideAiApproval(a.id, 'Rejected')}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Override / Reject
                  </button>
                </div>
              )}
            </div>
          ))}
          {aiApprovals.length === 0 && (
            <p className="text-xs text-[var(--text-muted)]">No AI recommendations pending officer approval.</p>
          )}
        </div>
      )}

      {subTab === 'appeals' && (
        <div className="space-y-3">
          {appeals.map((ap) => (
            <div key={ap.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-[var(--text-main)]">{ap.student_name}</span>
                  <span className="ml-2 text-[var(--text-muted)]">
                    {ap.branch} {ap.company_name ? `• ${ap.company_name}` : ''}
                  </span>
                </div>
                <span className="rounded bg-blue-500/15 px-2 py-0.5 font-semibold text-blue-400">
                  {ap.status}
                </span>
              </div>
              <p className="mt-1 text-[var(--text-main)]">{ap.reason}</p>
              {ap.status === 'Pending' && (
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={() => decideAppeal(ap.id, 'Approved')}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Uphold Appeal
                  </button>
                  <button
                    onClick={() => decideAppeal(ap.id, 'Rejected')}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Reject Appeal
                  </button>
                </div>
              )}
            </div>
          ))}
          {appeals.length === 0 && (
            <p className="text-xs text-[var(--text-muted)]">No student appeals submitted.</p>
          )}
        </div>
      )}
    </div>
  );
};
