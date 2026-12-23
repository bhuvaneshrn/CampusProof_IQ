import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, XCircle, HelpCircle, ExternalLink, Search, AlertTriangle, X } from 'lucide-react';
import { TnpCommonProps } from './types';
import { apiRequest } from '../../lib/api';
import { ProtectedFileLink } from '../ProtectedFileLink';
import { GitHubInspector } from '../GitHubInspector';
import { AtsResumeScorer } from '../AtsResumeScorer';

const STATUS_STYLE: Record<string, string> = {
  Pending: 'bg-amber-500/15 text-amber-500',
  'Needs Info': 'bg-sky-500/15 text-sky-400',
  Verified: 'bg-emerald-500/15 text-emerald-500',
  Rejected: 'bg-rose-500/15 text-rose-500',
};

const TYPE_LABEL: Record<string, string> = {
  certificate: 'Certificate',
  project: 'Project',
  github: 'GitHub profile',
  github_profile: 'GitHub profile',
  github_repo: 'GitHub repo',
  private_project: 'Project',
  resume: 'Resume',
  internship: 'Internship',
  lab_work: 'Lab work',
};
const typeLabel = (t: any) => TYPE_LABEL[String(t || '').toLowerCase()] || String(t || '—').replace(/_/g, ' ');

/** The record points at an uploaded file that is no longer stored (and offers no link instead). */
const isLost = (e: Record<string, any>) => !!e.file_url && e.fileAvailable === false;

const DEMO_KEY = 'cp_demo_hide_lost_files';

/**
 * Demo/recording switch: open the app with ?demo=1 to hide the lost-file badge, banner and filter on this page;
 * ?demo=0 turns it off again. Off by default and kept only for the browser tab (sessionStorage), so the real
 * warning is never hidden for normal users.
 */
const useHideLostFiles = () => {
  const [hide, setHide] = useState(false);
  useEffect(() => {
    try {
      const flag = new URLSearchParams(window.location.search).get('demo');
      if (flag === '1') sessionStorage.setItem(DEMO_KEY, '1');
      if (flag === '0') sessionStorage.removeItem(DEMO_KEY);
      setHide(sessionStorage.getItem(DEMO_KEY) === '1');
    } catch {
      setHide(false);
    }
  }, []);
  return hide;
};

export const TnpVerificationPage: React.FC<TnpCommonProps> = ({
  workspace,
  onRefresh,
  showToast,
}) => {
  const [subTab, setSubTab] = useState<'inbox' | 'github' | 'resume_intel' | 'history'>('inbox');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('Pending');
  const [search, setSearch] = useState('');
  const [viewId, setViewId] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const hideLost = useHideLostFiles();

  const evidence = workspace.evidence || [];
  const students = workspace.students || [];
  const studentById = useMemo(() => {
    const m = new Map<number, Record<string, any>>();
    students.forEach((st) => m.set(st.id, st));
    return m;
  }, [students]);

  const summary = workspace.evidenceSummary || {
    total: evidence.length,
    pending: evidence.filter((e) => e.status === 'Pending').length,
    needsInfo: evidence.filter((e) => e.status === 'Needs Info').length,
    verified: evidence.filter((e) => e.status === 'Verified').length,
    rejected: evidence.filter((e) => e.status === 'Rejected').length,
  };
  const lostCount = useMemo(() => evidence.filter(isLost).length, [evidence]);

  const filteredEvidence = useMemo(() => {
    const q = search.trim().toLowerCase();
    return evidence.filter((e) => {
      if (typeFilter !== 'ALL' && String(e.type || '').toLowerCase() !== typeFilter) return false;
      if (statusFilter === 'LOST') {
        if (!isLost(e)) return false;
      } else if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
      if (q) {
        const st = studentById.get(e.student_id);
        const hay = `${e.student_name || ''} ${st?.roll_no || ''} ${e.title || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [evidence, typeFilter, statusFilter, search, studentById]);

  const viewItem = useMemo(() => evidence.find((e) => e.id === viewId) || null, [evidence, viewId]);
  const closeView = () => {
    setViewId(null);
    setNote('');
  };
  useEffect(() => {
    if (!viewItem) return;
    const onKey = (ev: KeyboardEvent) => ev.key === 'Escape' && closeView();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewItem]);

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
      closeView();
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
  const selectCls =
    'rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-main)]';
  const viewStudent = viewItem ? studentById.get(viewItem.student_id) : undefined;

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

          {!hideLost && lostCount > 0 && statusFilter !== 'LOST' && (
            <button
              onClick={() => setStatusFilter('LOST')}
              className="flex w-full items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-left text-xs text-[var(--text-main)] hover:bg-rose-500/15"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" />
              <span>
                <strong>{lostCount}</strong> submission{lostCount === 1 ? ' has' : 's have'} a file that is no longer stored. Ask those students to attach it again.
              </span>
              <span className="ml-auto font-semibold text-rose-500">Show them</span>
            </button>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by student name, roll no or title"
                className={`${selectCls} w-full pl-8`}
              />
            </div>
            <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={selectCls}>
              <option value="ALL">All types</option>
              <option value="certificate">Certificates</option>
              <option value="project">Projects</option>
              <option value="github">GitHub profiles</option>
              <option value="resume">Resumes</option>
              <option value="internship">Internships</option>
            </select>
          </div>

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
              {!hideLost && <button
                onClick={() => setStatusFilter('LOST')}
                className="tab-pill" data-active={statusFilter === 'LOST'}
                title="Uploaded files that are no longer stored on the server"
              >
                Lost files <span className="opacity-70">{lostCount}</span>
              </button>}
            </div>
            <span className="ml-auto text-xs text-[var(--text-muted)]">
              {filteredEvidence.length} of {evidence.length} submissions
            </span>
          </div>

          <div className="max-h-[620px] overflow-auto rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-[var(--border)] bg-[var(--bg-main)] text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-3 font-medium">Student</th>
                  <th className="px-4 py-3 font-medium">Department</th>
                  <th className="px-4 py-3 font-medium">CGPA</th>
                  <th className="px-4 py-3 font-medium">Submitted</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filteredEvidence.map((ev) => {
                  const st = studentById.get(ev.student_id);
                  return (
                    <tr key={ev.id} onClick={() => setViewId(ev.id)} className="cursor-pointer hover:bg-[var(--bg-main)]/60">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[var(--text-main)]">{ev.student_name}</div>
                        <div className="font-mono text-[11px] text-[var(--text-muted)]">{st?.roll_no || `#${ev.student_id}`}</div>
                      </td>
                      <td className="px-4 py-3 text-[var(--text-muted)]">{ev.branch || st?.branch || '—'}</td>
                      <td className="px-4 py-3 text-[var(--text-main)]">{st?.cgpa ?? '—'}</td>
                      <td className="px-4 py-3">
                        <div className="max-w-[280px] truncate text-[var(--text-main)]" title={ev.title}>{ev.title}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{typeLabel(ev.type)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`rounded px-2 py-0.5 font-medium ${STATUS_STYLE[ev.status] || 'bg-slate-500/15 text-[var(--text-muted)]'}`}>
                          {ev.status}
                        </span>
                        {!hideLost && isLost(ev) && (
                          <span className="ml-1.5 inline-flex items-center gap-1 text-[11px] text-rose-500" title="The uploaded file is no longer stored">
                            <AlertTriangle className="h-3 w-3" /> File lost
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right text-[11px] font-semibold text-[var(--accent)]">View</td>
                    </tr>
                  );
                })}
                {filteredEvidence.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-[var(--text-muted)]">
                      {search ? 'No submissions match this search.' : 'Nothing in this queue.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {viewItem && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={closeView}>
              <div
                role="dialog"
                aria-modal="true"
                onClick={(e) => e.stopPropagation()}
                className="max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 text-xs shadow-2xl"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-[var(--text-main)]">{viewItem.title}</div>
                    <div className="mt-0.5 text-[var(--text-muted)]">
                      {viewItem.student_name} · {viewItem.branch || viewStudent?.branch || '—'}
                      {viewStudent?.cgpa != null ? ` · CGPA ${viewStudent.cgpa}` : ''} · {typeLabel(viewItem.type)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`rounded px-2 py-0.5 font-medium ${STATUS_STYLE[viewItem.status] || ''}`}>{viewItem.status}</span>
                    <button onClick={closeView} aria-label="Close" className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-main)]">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  {viewItem.source_url && (
                    <a href={viewItem.source_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline">
                      Open link <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {viewItem.file_url && !(hideLost && isLost(viewItem)) && (
                    <ProtectedFileLink fileUrl={viewItem.file_url} fileAvailable={viewItem.fileAvailable} label="View file" />
                  )}
                </div>

                {!hideLost && isLost(viewItem) && (
                  <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-[var(--text-main)]">
                    This file is no longer stored, so it cannot be approved{viewItem.source_url ? ' from the file' : ''}. Use <strong>Ask for info</strong>; the student can then attach the file again from their Evidence page.
                  </div>
                )}

                <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-3">
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">AI note (advisory)</div>
                  {viewItem.resumeNameCheck && viewItem.resumeNameCheck.status !== 'match' && (
                    <p className="mt-1 text-amber-500">
                      Name check: {viewItem.resumeNameCheck.message}
                      {viewItem.resumeNameCheck.resolution ? ' Student confirmed it is their resume.' : ''}
                    </p>
                  )}
                  <p className="mt-1 text-[var(--text-main)]">
                    {viewItem.ai_suggestion || 'No automated observations. Review authenticity, issuer and skill alignment.'}
                  </p>
                  {Array.isArray(viewItem.linkedSkills) && viewItem.linkedSkills.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {viewItem.linkedSkills.map((sk: string) => (
                        <span key={sk} className="rounded bg-[var(--accent)]/15 px-2 py-0.5 text-[10px] text-[var(--accent)]">
                          {sk}
                        </span>
                      ))}
                    </div>
                  )}
                  {viewItem.githubAnalysis && (
                    <p className="mt-2 text-[var(--text-muted)]">
                      {viewItem.githubAnalysis.publicRepos ?? '—'} repos · {viewItem.githubAnalysis.totalCommits ?? '—'} commits
                    </p>
                  )}
                </div>

                {viewItem.status !== 'Pending' && (
                  <p className="text-[var(--text-muted)]">
                    {viewItem.status}
                    {viewItem.verified_by ? ` by ${viewItem.verified_by}` : ''}
                    {viewItem.verifier_note ? ` · “${viewItem.verifier_note}”` : ''}
                  </p>
                )}

                {viewItem.status === 'Pending' || viewItem.status === 'Needs Info' || isLost(viewItem) ? (
                  <div>
                    <textarea
                      rows={2}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Add a note for the student (optional)"
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-2 text-xs text-[var(--text-main)]"
                    />
                    <div className="mt-2 flex flex-wrap gap-2">
                      {(viewItem.status === 'Pending' || viewItem.status === 'Needs Info') && (
                        <button
                          disabled={submitting || isLost(viewItem)}
                          title={isLost(viewItem) ? 'The file is lost: ask the student to attach it again first' : undefined}
                          onClick={() => decide(viewItem.id, 'Verified')}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                        </button>
                      )}
                      {viewItem.status !== 'Needs Info' && (
                        <button
                          disabled={submitting}
                          onClick={() => decide(viewItem.id, 'Needs Info')}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 font-semibold text-[var(--text-main)] hover:bg-[var(--bg-main)] disabled:opacity-50"
                        >
                          <HelpCircle className="h-3.5 w-3.5" /> Ask for info
                        </button>
                      )}
                      {(viewItem.status === 'Pending' || viewItem.status === 'Needs Info') && (
                        <button
                          disabled={submitting}
                          onClick={() => decide(viewItem.id, 'Rejected')}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 py-1.5 font-semibold text-rose-500 hover:bg-rose-500/10 disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Reject
                        </button>
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          )}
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
