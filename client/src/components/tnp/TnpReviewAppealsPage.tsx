import React, { useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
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

  const pendingFirst = (list: Array<Record<string, any>>) =>
    [...list].sort((a, b) => Number(b.status === 'Pending') - Number(a.status === 'Pending'));
  const pendingReviews = aiApprovals.filter((a) => a.status === 'Pending').length;
  const pendingAppeals = appeals.filter((a) => a.status === 'Pending').length;
  const hasPending = subTab === 'review_inbox' ? pendingReviews > 0 : pendingAppeals > 0;

  const tabs = [
    { id: 'review_inbox', label: `AI recommendations${pendingReviews ? ` (${pendingReviews})` : ''}` },
    { id: 'appeals', label: `Student appeals${pendingAppeals ? ` (${pendingAppeals})` : ''}` },
  ] as const;

  const actionCls = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1 border-b border-[var(--border)]">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id)}
            className="tab-line" data-active={subTab === t.id}
          >
            {t.label}
          </button>
        ))}
      </div>

      {hasPending && (
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Reason for your decision (recorded in the audit trail)"
          className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-main)]"
        />
      )}

      {subTab === 'review_inbox' && (
        <div className="space-y-3">
          {pendingFirst(aiApprovals).map((a) => (
            <div key={a.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[var(--text-main)]">{a.student_name}</span>
                  <span className="ml-2 text-[var(--text-muted)]">{a.action_type || a.title}</span>
                </div>
                {a.status !== 'Pending' && (
                  <span className="text-[11px] font-semibold text-[var(--text-muted)]">{a.status}</span>
                )}
              </div>
              <p className="mt-1 text-[var(--text-muted)]">{a.reason || a.summary}</p>
              {a.status === 'Pending' && (
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={() => decideAiApproval(a.id, 'Approved')}
                    className={`${actionCls} bg-emerald-600 text-white hover:bg-emerald-700`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                  </button>
                  <button
                    onClick={() => decideAiApproval(a.id, 'Rejected')}
                    className={`${actionCls} border border-rose-500/40 text-rose-500 hover:bg-rose-500/10`}
                  >
                    <XCircle className="h-3.5 w-3.5" /> Reject
                  </button>
                </div>
              )}
            </div>
          ))}
          {aiApprovals.length === 0 && (
            <p className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-8 text-center text-xs text-[var(--text-muted)]">
              No AI recommendations waiting for approval.
            </p>
          )}
        </div>
      )}

      {subTab === 'appeals' && (
        <div className="space-y-3">
          {pendingFirst(appeals).map((ap) => (
            <div key={ap.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[var(--text-main)]">{ap.student_name}</span>
                  <span className="ml-2 text-[var(--text-muted)]">
                    {[ap.branch, ap.company_name].filter(Boolean).join(' · ')}
                  </span>
                </div>
                {ap.status !== 'Pending' && (
                  <span className="text-[11px] font-semibold text-[var(--text-muted)]">{ap.status}</span>
                )}
              </div>
              <p className="mt-1 text-[var(--text-main)]">{ap.reason}</p>
              {ap.status === 'Pending' && (
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={() => decideAppeal(ap.id, 'Approved')}
                    className={`${actionCls} bg-emerald-600 text-white hover:bg-emerald-700`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Uphold
                  </button>
                  <button
                    onClick={() => decideAppeal(ap.id, 'Rejected')}
                    className={`${actionCls} border border-rose-500/40 text-rose-500 hover:bg-rose-500/10`}
                  >
                    <XCircle className="h-3.5 w-3.5" /> Reject
                  </button>
                </div>
              )}
            </div>
          ))}
          {appeals.length === 0 && (
            <p className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-8 text-center text-xs text-[var(--text-muted)]">
              No student appeals submitted.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
