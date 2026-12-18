import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  HelpCircle,
  GitBranch,
  FileText,
  History,
  Inbox,
  ExternalLink,
  ShieldCheck,
} from 'lucide-react';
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

  return (
    <div className="space-y-5">
      {/* Overview KPIs */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          { label: 'Pending Review', val: summary.pending, cls: 'text-amber-400', filter: 'Pending' },
          { label: 'Needs Clarification', val: summary.needsInfo, cls: 'text-blue-400', filter: 'Needs Info' },
          { label: 'Verified', val: summary.verified, cls: 'text-emerald-400', filter: 'Verified' },
          { label: 'Rejected', val: summary.rejected, cls: 'text-rose-400', filter: 'Rejected' },
          { label: 'Total Submissions', val: summary.total, cls: 'text-[var(--text-main)]', filter: 'ALL' },
        ].map((k) => (
          <button
            key={k.label}
            onClick={() => {
              setSubTab('inbox');
              setStatusFilter(k.filter);
            }}
            className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3.5 text-left hover:border-[var(--accent)]"
          >
            <div className="text-[11px] text-[var(--text-muted)]">{k.label}</div>
            <div className={`mt-1 text-xl font-bold ${k.cls}`}>{k.val}</div>
          </button>
        ))}
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-3">
        {[
          { id: 'inbox', label: 'Evidence Inbox (3-Panel Workspace)', icon: Inbox },
          { id: 'github', label: 'GitHub Verification', icon: GitBranch },
          { id: 'resume_intel', label: 'Resume & Document Intelligence', icon: FileText },
          { id: 'history', label: 'Verification History', icon: History },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as any)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                subTab === t.id
                  ? 'bg-[var(--accent)] text-white'
                  : 'border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {subTab === 'inbox' && (
        <div className="space-y-4">
          {(workspace.resumeNameFlags || []).length > 0 && (
            <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
              <div className="text-sm font-bold text-[var(--status-warning)]">
                Resumes to review ({(workspace.resumeNameFlags || []).length}): name on resume differs from the registered name
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Advisory only. Initials, name order and spelling differences are common. Check the resume before drawing any conclusion.
              </p>
              <div className="space-y-1.5">
                {(workspace.resumeNameFlags || []).map((f: any) => (
                  <div key={f.studentId} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-main)]">
                    <strong>{f.name}</strong>
                    <span className="text-[var(--text-muted)]">{f.branch}{f.rollNo ? ` • ${f.rollNo}` : ''}</span>
                    <span>Resume says: <strong>{f.extractedName || 'no name found'}</strong></span>
                    <span className="semantic-status-label semantic-status-surface--warning rounded px-2 py-0.5 capitalize">{String(f.status).replace('_', ' ')}</span>
                    {f.resolution ? (
                      <span className="text-[var(--status-success)]">Student confirmed{f.resolutionNote ? `: "${f.resolutionNote}"` : ''}</span>
                    ) : (
                      <span className="text-[var(--status-error)]">Not yet reviewed by student</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-main)]"
            >
              <option value="Pending">Pending</option>
              <option value="Needs Info">Awaiting Clarification</option>
              <option value="Verified">Verified</option>
              <option value="Rejected">Rejected</option>
              <option value="ALL">All Statuses</option>
            </select>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-main)]"
            >
              <option value="ALL">All Types</option>
              <option value="certificate">Certificates</option>
              <option value="project">Projects</option>
              <option value="github">GitHub Profiles</option>
              <option value="resume">Resumes</option>
              <option value="internship">Internships</option>
            </select>
            <span className="text-xs text-[var(--text-muted)]">
              {filteredEvidence.length} item(s) matching filter
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Queue List */}
            <div className="space-y-2 lg:col-span-4">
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
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[var(--text-main)]">{ev.student_name}</span>
                    <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-400">
                      {ev.status}
                    </span>
                  </div>
                  <div className="mt-1 font-medium text-[var(--text-main)]">{ev.title}</div>
                  <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                    {ev.branch} • {ev.type}
                  </div>
                </button>
              ))}
              {filteredEvidence.length === 0 && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-6 text-center text-xs text-[var(--text-muted)]">
                  No evidence items in this queue.
                </div>
              )}
            </div>

            {/* 3-Panel Evidence Detail Workspace */}
            {activeItem && (
              <div className="grid grid-cols-1 gap-4 lg:col-span-8 lg:grid-cols-3">
                {/* Left Panel: Original Evidence */}
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs">
                  <div className="font-semibold text-[var(--text-main)]">1. Original Evidence</div>
                  <div className="mt-2 space-y-2 text-[var(--text-muted)]">
                    <div>
                      <span className="font-medium text-[var(--text-main)]">Student:</span> {activeItem.student_name} ({activeItem.branch})
                    </div>
                    <div>
                      <span className="font-medium text-[var(--text-main)]">Type:</span> {activeItem.type}
                    </div>
                    <div>
                      <span className="font-medium text-[var(--text-main)]">Title:</span> {activeItem.title}
                    </div>
                    {activeItem.source_url && (
                      <a
                        href={activeItem.source_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                      >
                        Open External Link <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {activeItem.file_url && (
                      <div className="pt-1">
                        <ProtectedFileLink fileUrl={activeItem.file_url} fileAvailable={activeItem.fileAvailable} label="View Uploaded File" />
                      </div>
                    )}
                  </div>
                </div>

                {/* Centre Panel: AI Observations & Extraction */}
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[var(--text-main)]">2. AI Observations</span>
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-400">
                      Advisory
                    </span>
                  </div>
                  {activeItem.resumeNameCheck && activeItem.resumeNameCheck.status !== 'match' && (
                    <div className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-[var(--text-main)]">
                      <strong>Name check ({String(activeItem.resumeNameCheck.status).replace('_', ' ')}):</strong> {activeItem.resumeNameCheck.message}
                      {activeItem.resumeNameCheck.extractedName ? ` Resume: "${activeItem.resumeNameCheck.extractedName}" • Registered: "${activeItem.resumeNameCheck.registeredName}".` : ''}
                      {activeItem.resumeNameCheck.resolution ? ' Student has confirmed it is their resume.' : ''}
                    </div>
                  )}
                  <p className="mt-2 text-[var(--text-muted)]">
                    {activeItem.ai_suggestion || 'Pending officer review of authenticity, issuer, and skill alignment.'}
                  </p>
                  {Array.isArray(activeItem.linkedSkills) && activeItem.linkedSkills.length > 0 && (
                    <div className="mt-3">
                      <div className="mb-1 text-[11px] font-medium text-[var(--text-main)]">Linked Skills</div>
                      <div className="flex flex-wrap gap-1">
                        {activeItem.linkedSkills.map((sk: string) => (
                          <span key={sk} className="rounded bg-[var(--accent)]/15 px-2 py-0.5 text-[10px] text-[var(--accent)]">
                            {sk}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {activeItem.githubAnalysis && (
                    <div className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-2 text-[11px]">
                      <div className="font-semibold text-[var(--text-main)]">GitHub Telemetry</div>
                      <div className="text-[var(--text-muted)]">
                        Repos: {activeItem.githubAnalysis.publicRepos ?? '—'} • Commits: {activeItem.githubAnalysis.totalCommits ?? '—'}
                      </div>
                    </div>
                  )}
                </div>

                {/* Right Panel: Officer Verification Decision */}
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-[var(--text-main)]">
                    <ShieldCheck className="h-4 w-4 text-emerald-400" />
                    3. Officer Decision
                  </div>
                  <textarea
                    rows={3}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Verification note, authenticity check, or clarification request..."
                    className="mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-2 text-xs text-[var(--text-main)]"
                  />
                  <div className="mt-3 flex flex-col gap-2">
                    <button
                      disabled={submitting}
                      onClick={() => decide(activeItem.id, 'Verified')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Approve (Verified)
                    </button>
                    <button
                      disabled={submitting}
                      onClick={() => decide(activeItem.id, 'Needs Info')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      <HelpCircle className="h-3.5 w-3.5" /> Request Clarification
                    </button>
                    <button
                      disabled={submitting}
                      onClick={() => decide(activeItem.id, 'Rejected')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Reject
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'github' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
          <GitHubInspector title="T&P Officer — Live GitHub Verification" />
        </div>
      )}

      {subTab === 'resume_intel' && (
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-main)]">
              Resume &amp; Document Intelligence (Advisory Claim vs. Evidence Check)
            </h3>
            <p className="text-xs text-[var(--text-muted)]">
              Compares resume claims against verified skills &amp; taxonomy suggestions. Never auto-rejects students without human officer review.
            </p>
          </div>
          <AtsResumeScorer />
        </div>
      )}

      {subTab === 'history' && (
        <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border)] bg-[var(--bg-main)] text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-2.5">Student</th>
                <th className="px-4 py-2.5">Title</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Verified By</th>
                <th className="px-4 py-2.5">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {evidence.filter((e) => e.status !== 'Pending').map((e) => (
                <tr key={e.id}>
                  <td className="px-4 py-2.5 font-medium text-[var(--text-main)]">{e.student_name}</td>
                  <td className="px-4 py-2.5 text-[var(--text-main)]">{e.title}</td>
                  <td className="px-4 py-2.5 text-[var(--text-muted)]">{e.type}</td>
                  <td className="px-4 py-2.5 font-semibold text-[var(--accent)]">{e.status}</td>
                  <td className="px-4 py-2.5 text-[var(--text-muted)]">{e.verified_by || '—'}</td>
                  <td className="px-4 py-2.5 text-[var(--text-muted)]">{e.verifier_note || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
