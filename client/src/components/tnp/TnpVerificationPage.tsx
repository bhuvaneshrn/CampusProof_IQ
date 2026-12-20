import React, { useMemo, useState } from 'react';
import { CheckCircle2, XCircle, HelpCircle, ExternalLink } from 'lucide-react';
import { TnpCommonProps } from './types';
import { apiRequest } from '../../lib/api';
import { ProtectedFileLink } from '../ProtectedFileLink';
import { GitHubInspector } from '../GitHubInspector';
import { AtsResumeScorer } from '../AtsResumeScorer';

export const TnpVerificationPage: React.FC<TnpCommonProps> = ({
  workspace,
  onRefresh,
  showToast,
}) => {
  const [subTab, setSubTab] = useState<'inbox' | 'github' | 'resume_intel' | 'history'>('inbox');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('Pending');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const evidence = workspace.evidence || [];
  const summary = workspace.evidenceSummary || {
    total: evidence.length,
    pending: evidence.filter((e) => e.status === 'Pending').length,
    needsInfo: evidence.filter((e) => e.status === 'Needs Info').length,
    verified: evidence.filter((e) => e.status === 'Verified').length,
    rejected: evidence.filter((e) => e.status === 'Rejected').length,
  };

  const filteredEvidence = useMemo(() => {
    return evidence.filter((e) => {
      if (typeFilter !== 'ALL' && String(e.type || '').toLowerCase() !== typeFilter) return false;
      if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
      return true;
    });
  }, [evidence, typeFilter, statusFilter]);

  const activeItem = useMemo(() => {
    if (selectedId) {
      const found = filteredEvidence.find((e) => e.id === selectedId);
      if (found) return found;
    }
    return filteredEvidence[0] || null;
  }, [filteredEvidence, selectedId]);

  const decide = async (evId: number, decision: 'Verified' | 'Rejected' | 'Needs Info') => {
    setSubmitting(true);
    try {
      await apiRequest(`/api/tnp/evidence/${evId}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, note }),
      });
      showToast(`Evidence #${evId} marked ${decision}.`);
      setNote('');
      await onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Failed to update evidence status.', true);
    } finally {
      setSubmitting(false);
    }
  };

  const statusChips = [
    { label: 'Pending', filter: 'Pending', n: summary.pending },
    { label: 'Needs info', filter: 'Needs Info', n: summary.needsInfo },
    { label: 'Verified', filter: 'Verified', n: summary.verified },
    { label: 'Rejected', filter: 'Rejected', n: summary.rejected },
    { label: 'All', filter: 'ALL', n: summary.total },
  ];
  const flags = workspace.resumeNameFlags || [];
  const reviewed = evidence.filter((e) => e.status !== 'Pending');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1 border-b border-[var(--border)]">
        {[
          { id: 'inbox', label: 'Review queue' },
          { id: 'github', label: 'GitHub' },
          { id: 'resume_intel', label: 'Resume check' },
          { id: 'history', label: 'History' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id as any)}
            className="tab-line" data-active={subTab === t.id}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'inbox' && (
        <div className="space-y-4">
          {flags.length > 0 && (
            <details className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
              <summary className="cursor-pointer font-semibold text-[var(--text-main)]">
                {flags.length} resume{flags.length === 1 ? '' : 's'} with a name that differs from the registered name
              </summary>
              <p className="mt-2 text-[11px] text-[var(--text-muted)]">
                Advisory only. Initials, name order and spelling often differ. Check the resume before concluding anything.
              </p>
              <ul className="mt-2 space-y-1.5">
                {flags.map((f: any) => (
                  <li key={f.studentId} className="flex flex-wrap items-center gap-x-3 text-[var(--text-main)]">
                    <strong>{f.name}</strong>
                    <span className="text-[var(--text-muted)]">Resume says “{f.extractedName || 'no name found'}”</span>
                    <span className={f.resolution ? 'text-emerald-500' : 'text-rose-500'}>
                      {f.resolution ? 'Student confirmed' : 'Not yet reviewed by student'}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-1">
              {statusChips.map((c) => (
                <button
                  key={c.filter}
                  onClick={() => setStatusFilter(c.filter)}
                  className="tab-pill" data-active={statusFilter === c.filter}
                >
                  {c.label} <span className="opacity-70">{c.n}</span>
                </button>
              ))}
            </div>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-main)]"
            >
              <option value="ALL">All types</option>
              <option value="certificate">Certificates</option>
              <option value="project">Projects</option>
              <option value="github">GitHub profiles</option>
              <option value="resume">Resumes</option>
              <option value="internship">Internships</option>
            </select>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="max-h-[560px] space-y-2 overflow-y-auto lg:col-span-5">
              {filteredEvidence.map((ev) => (
                <button
                  key={ev.id}
                  onClick={() => setSelectedId(ev.id)}
                  className={`w-full rounded-xl border p-3 text-left text-xs transition ${
                    activeItem?.id === ev.id
                      ? 'border-[var(--accent)] bg-[var(--accent)]/10'
                      : 'border-[var(--border)] bg-[var(--bg-elevated)] hover:border-[var(--accent)]/50'
                  }`}
                >
                  <div className="font-semibold text-[var(--text-main)]">{ev.title}</div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    {ev.student_name} · {ev.branch} · {ev.type}
                  </div>
                </button>
              ))}
              {filteredEvidence.length === 0 && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-8 text-center text-xs text-[var(--text-muted)]">
                  Nothing in this queue.
                </div>
              )}
            </div>

            {activeItem && (
              <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 text-xs lg:col-span-7">
                <div>
                  <div className="text-sm font-semibold text-[var(--text-main)]">{activeItem.title}</div>
                  <div className="mt-0.5 text-[var(--text-muted)]">
                    {activeItem.student_name} · {activeItem.branch} · {activeItem.type}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-4">
                    {activeItem.source_url && (
                      <a
                        href={activeItem.source_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                      >
                        Open link <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {activeItem.file_url && (
                      <ProtectedFileLink fileUrl={activeItem.file_url} fileAvailable={activeItem.fileAvailable} label="View file" />
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-3">
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">AI note (advisory)</div>
                  {activeItem.resumeNameCheck && activeItem.resumeNameCheck.status !== 'match' && (
                    <p className="mt-1 text-amber-500">
                      Name check: {activeItem.resumeNameCheck.message}
                      {activeItem.resumeNameCheck.resolution ? ' Student confirmed it is their resume.' : ''}
                    </p>
                  )}
                  <p className="mt-1 text-[var(--text-main)]">
                    {activeItem.ai_suggestion || 'No automated observations. Review authenticity, issuer and skill alignment.'}
                  </p>
                  {Array.isArray(activeItem.linkedSkills) && activeItem.linkedSkills.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {activeItem.linkedSkills.map((sk: string) => (
                        <span key={sk} className="rounded bg-[var(--accent)]/15 px-2 py-0.5 text-[10px] text-[var(--accent)]">
                          {sk}
                        </span>
                      ))}
                    </div>
                  )}
                  {activeItem.githubAnalysis && (
                    <p className="mt-2 text-[var(--text-muted)]">
                      {activeItem.githubAnalysis.publicRepos ?? '—'} repos · {activeItem.githubAnalysis.totalCommits ?? '—'} commits
                    </p>
                  )}
                </div>

                {activeItem.status === 'Pending' || activeItem.status === 'Needs Info' ? (
                  <div>
                    <textarea
                      rows={2}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Add a note for the student (optional)"
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-2 text-xs text-[var(--text-main)]"
                    />
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        disabled={submitting}
                        onClick={() => decide(activeItem.id, 'Verified')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                      </button>
                      <button
                        disabled={submitting}
                        onClick={() => decide(activeItem.id, 'Needs Info')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 font-semibold text-[var(--text-main)] hover:bg-[var(--bg-main)] disabled:opacity-50"
                      >
                        <HelpCircle className="h-3.5 w-3.5" /> Ask for info
                      </button>
                      <button
                        disabled={submitting}
                        onClick={() => decide(activeItem.id, 'Rejected')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 py-1.5 font-semibold text-rose-500 hover:bg-rose-500/10 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Reject
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-[var(--text-muted)]">
                    {activeItem.status}
                    {activeItem.verified_by ? ` by ${activeItem.verified_by}` : ''}
                    {activeItem.verifier_note ? ` · “${activeItem.verifier_note}”` : ''}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'github' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
          <GitHubInspector title="GitHub verification" />
        </div>
      )}

      {subTab === 'resume_intel' && (
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
          <p className="text-xs text-[var(--text-muted)]">
            Compares resume claims with verified skills. Advisory only; nothing is rejected without an officer.
          </p>
          <AtsResumeScorer />
        </div>
      )}

      {subTab === 'history' && (
        <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border)] bg-[var(--bg-main)] text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Evidence</th>
                <th className="px-4 py-2.5 font-medium">Decision</th>
                <th className="px-4 py-2.5 font-medium">By</th>
                <th className="px-4 py-2.5 font-medium">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {reviewed.map((e) => (
                <tr key={e.id}>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-[var(--text-main)]">{e.title}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">{e.student_name} · {e.type}</div>
                  </td>
                  <td className="px-4 py-2.5 font-semibold text-[var(--text-main)]">{e.status}</td>
                  <td className="px-4 py-2.5 text-[var(--text-muted)]">{e.verified_by || '—'}</td>
                  <td className="px-4 py-2.5 text-[var(--text-muted)]">{e.verifier_note || '—'}</td>
                </tr>
              ))}
              {reviewed.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-[var(--text-muted)]">
                    No decisions recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
