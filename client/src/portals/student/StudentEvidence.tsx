import React, { useState } from 'react';
import { History, RefreshCw, Scale, Upload } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { ProtectedFileLink } from '../../components/ProtectedFileLink';
import { Btn, Card, Empty, Field, FormError, Modal, PageState, Pill, Segmented, StudentPageProps, Tone, fmtDate, inputCls, show, useStudentApi } from './shared';

const EV_TONE: Record<string, Tone> = { pending: 'warn', verified: 'good', rejected: 'bad', resubmission: 'bad', linked: 'info' };
const TYPE_LABEL: Record<string, string> = {
  certificate: 'Certificate',
  resume: 'Resume',
  marksheet: 'Marksheet',
  other_document: 'Document',
  github_repo: 'GitHub repository',
  lab_work: 'Lab work',
  competition: 'Competition',
  private_project: 'Private project',
};

/** The student's evidence with its review status, reviewer decisions, versions and appeals. */
export const EvidenceTracker: React.FC<StudentPageProps & { refreshKey?: number }> = ({ onToast, refreshKey = 0 }) => {
  const { data, error, loading, reload } = useStudentApi<any>('/api/student/evidence', [refreshKey]);
  const [filter, setFilter] = useState('all');
  const [replacing, setReplacing] = useState<any>(null);
  const [appealing, setAppealing] = useState<any>(null);
  const [history, setHistory] = useState<any>(null);
  if (!data) return <PageState loading={loading} error={error} onRetry={reload} label="your evidence" />;

  const items: any[] = data.items || [];
  const s = data.summary || {};
  const shown = filter === 'all' ? items : filter === 'missing' ? items.filter((i) => i.fileAvailable === false) : items.filter((i) => i.statusKey === filter);
  const legend = data.statusLegend || {};

  return (
    <Card
      title="My submitted evidence"
      subtitle={`${s.total ?? 0} item(s): ${s.verified ?? 0} verified, ${s.pending ?? 0} pending verification, ${s.resubmission ?? 0} resubmission required, ${s.rejected ?? 0} rejected${s.linkedOnly ? `, ${s.linkedOnly} linked only` : ''}. ${s.linkedToSkills ?? 0} linked to skills.`}
      actions={
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'all', label: 'All', count: items.length },
            ...(['pending', 'verified', 'resubmission', 'rejected', 'linked'] as const)
              .filter((k) => k !== 'linked' || s.linkedOnly)
              .map((k) => ({ id: k, label: legend[k] || k, count: items.filter((i) => i.statusKey === k).length })),
            ...(s.missingFiles ? [{ id: 'missing', label: 'File missing', count: s.missingFiles }] : []),
          ]}
        />
      }
    >
      {shown.length === 0 ? (
        <Empty>{items.length ? 'No evidence with this status.' : 'You have not submitted any evidence yet. Use the form above.'}</Empty>
      ) : (
        <div className="space-y-2.5">
          {shown.map((e) => (
            <div key={e.id} className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-sm font-semibold text-[#17151B]">{e.title}</div>
                  <div className="text-[11px] text-[#6A6158]">
                    {TYPE_LABEL[e.type] || e.type} • submitted {fmtDate(e.submittedAt)}
                    {e.version > 1 ? ` • version ${e.version}` : ''}
                    {e.linkedProjectTitle ? ` • project: ${e.linkedProjectTitle}` : ''}
                  </div>
                </div>
                <Pill tone={EV_TONE[e.statusKey] || 'neutral'}>{e.statusLabel}</Pill>
              </div>
              {e.description && <div className="text-xs text-[#4A433C]">{e.description}</div>}
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {e.fileUrl && <ProtectedFileLink fileUrl={e.fileUrl} fileAvailable={e.fileAvailable} label={e.fileName ? `Open ${e.fileName}` : 'Open file'} />}
                {e.sourceUrl && (
                  <a href={e.sourceUrl} target="_blank" rel="noreferrer noopener" className="text-brand-ink underline truncate max-w-xs">
                    {e.sourceUrl}
                  </a>
                )}
                {e.qrCodeRef && <span className="text-[#6A6158]">Credential ID: {e.qrCodeRef}</span>}
              </div>
              {(e.linkedSkills || []).length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {e.linkedSkills.map((sk: string) => (
                    <Pill key={sk}>{sk}</Pill>
                  ))}
                </div>
              )}
              {(e.reviewerNote || e.reviewer) && (
                <div className={`p-2.5 rounded-lg text-xs border ${e.statusKey === 'verified' ? 'bg-brand-accent/10 border-brand-accent/30' : e.statusKey === 'pending' ? 'bg-[#FFFAF4] border-[#DFD7C8]' : 'bg-rose-600/10 border-rose-600/30'}`}>
                  <strong>{show(e.reviewer, 'Reviewer')}</strong>
                  {e.decidedAt ? ` (${fmtDate(e.decidedAt)})` : ''}: {show(e.reviewerNote, 'No note was given.')}
                </div>
              )}
              {e.aiNote && e.statusKey === 'pending' && <div className="text-[11px] text-[#7E746A]">System note (advisory, not a decision): {e.aiNote}</div>}
              {(e.appeals || []).length > 0 && (
                <div className="text-[11px] text-[#4A433C]">
                  Appeal: <Pill tone={e.appeals[0].status === 'open' ? 'warn' : e.appeals[0].status === 'accepted' ? 'good' : 'bad'}>{e.appeals[0].status}</Pill>
                  {e.appeals[0].officerReason ? ` — ${e.appeals[0].officerReason}` : ''}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {e.canReplace && (
                  <Btn variant={e.statusKey === 'pending' ? 'secondary' : 'primary'} onClick={() => setReplacing(e)}>
                    <RefreshCw className="w-3.5 h-3.5" /> {e.statusKey === 'pending' ? 'Update submission' : 'Correct & resubmit'}
                  </Btn>
                )}
                {e.canAppeal && (
                  <Btn onClick={() => setAppealing(e)}>
                    <Scale className="w-3.5 h-3.5" /> Appeal decision
                  </Btn>
                )}
                {(e.versions || []).length > 0 && (
                  <Btn onClick={() => setHistory(e)}>
                    <History className="w-3.5 h-3.5" /> History ({e.versions.length})
                  </Btn>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {replacing && (
        <ReplaceModal
          item={replacing}
          maxMb={data.limits?.maxUploadMb}
          types={data.limits?.types}
          onClose={() => setReplacing(null)}
          onDone={(m) => {
            setReplacing(null);
            onToast(m);
            void reload();
          }}
        />
      )}
      {appealing && (
        <AppealModal
          title={`Appeal: ${appealing.title}`}
          path={`/api/student/evidence/${appealing.id}/appeal`}
          onClose={() => setAppealing(null)}
          onDone={(m) => {
            setAppealing(null);
            onToast(m);
            void reload();
          }}
        />
      )}
      {history && (
        <Modal title={`Submission history: ${history.title}`} onClose={() => setHistory(null)} wide>
          <ol className="space-y-2">
            <li className="p-3 rounded-xl bg-brand/10 border border-brand/30 text-xs">
              <strong>Version {history.version} (current)</strong> — {history.statusLabel}
            </li>
            {history.versions.map((v: any) => (
              <li key={v.versionNo} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-xs space-y-1">
                <div className="font-semibold">
                  Version {v.versionNo} — {show(v.status)} {v.replacedAt ? `• replaced ${fmtDate(v.replacedAt)}` : ''}
                </div>
                {v.reviewerNote && <div>Reviewer: {v.reviewerNote}</div>}
                {v.changeNote && <div>Your change note: {v.changeNote}</div>}
                <div className="flex gap-2">
                  {v.fileUrl && <ProtectedFileLink fileUrl={v.fileUrl} fileAvailable={v.fileAvailable} label={v.fileName || 'Previous file'} />}
                  {v.sourceUrl && <span className="truncate text-[#6A6158]">{v.sourceUrl}</span>}
                </div>
              </li>
            ))}
          </ol>
        </Modal>
      )}
    </Card>
  );
};

const ReplaceModal: React.FC<{ item: any; maxMb?: number; types?: string[]; onClose: () => void; onDone: (m: string) => void }> = ({ item, maxMb = 5, types = [], onClose, onDone }) => {
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState(item.sourceUrl || '');
  const [desc, setDesc] = useState(item.description || '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const needsNote = item.statusKey !== 'pending';
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (file && file.size > maxMb * 1024 * 1024) return setError(`The file is larger than ${maxMb} MB.`);
    if (needsNote && note.trim().length < 5) return setError('Explain what you changed in response to the reviewer.');
    if (item.fileAvailable === false && !file && !url.trim()) return setError('Your earlier file is no longer stored. Attach the file again or add a link to it.');
    const fd = new FormData();
    if (file) fd.append('file', file);
    fd.append('sourceUrl', url);
    fd.append('description', desc);
    fd.append('changeNote', note);
    setBusy(true);
    try {
      const res = await apiRequest(`/api/student/evidence/${item.id}/replace`, { method: 'POST', body: fd });
      onDone(res.message || 'Resubmitted for verification.');
    } catch (err: any) {
      setError(err?.message || 'Could not resubmit.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={`${needsNote ? 'Correct & resubmit' : 'Update'}: ${item.title}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {item.reviewerNote && <div className="p-2.5 rounded-lg bg-rose-600/10 border border-rose-600/30 text-xs">Reviewer asked: {item.reviewerNote}</div>}
        <Field label={item.fileAvailable === false ? `Replacement file (required: the earlier file was lost, max ${maxMb} MB)` : `Replacement file (optional, max ${maxMb} MB)`} hint={types.length ? `Allowed: ${types.join(', ')}` : undefined}>
          <input type="file" accept={types.join(',')} onChange={(e) => setFile(e.target.files?.[0] || null)} className="text-xs" />
        </Field>
        <Field label="Link (optional)">
          <input className={inputCls} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
        </Field>
        <Field label="Description">
          <textarea className={inputCls} rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} />
        </Field>
        <Field label={needsNote ? 'What did you change? (required)' : 'Change note (optional)'}>
          <textarea className={inputCls} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <p className="text-[11px] text-[#6A6158]">The current version is kept in the history. The item goes back to “Pending verification”.</p>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Btn type="button" onClick={onClose}>Cancel</Btn>
          <Btn type="submit" variant="primary" busy={busy}>
            <Upload className="w-3.5 h-3.5" /> Resubmit
          </Btn>
        </div>
      </form>
    </Modal>
  );
};

export const AppealModal: React.FC<{ title: string; path: string; onClose: () => void; onDone: (m: string) => void; extra?: Record<string, any> }> = ({
  title,
  path,
  onClose,
  onDone,
  extra = {},
}) => {
  const [reason, setReason] = useState('');
  const [info, setInfo] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 15) return setError('Explain the reason for your appeal (at least 15 characters).');
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest(path, {
        method: 'POST',
        body: JSON.stringify({ reason, additionalInfo: info || null, supportingUrl: url || null, supportingEvidenceUrl: url || null, ...extra }),
      });
      onDone(res.message || 'Appeal submitted to your T&P officer.');
    } catch (err: any) {
      setError(err?.message || 'Could not submit the appeal.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Reason (required)">
          <textarea className={inputCls} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <Field label="Additional information (optional)">
          <textarea className={inputCls} rows={2} value={info} onChange={(e) => setInfo(e.target.value)} />
        </Field>
        <Field label="Supporting link (optional)">
          <input className={inputCls} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
        </Field>
        <FormError error={error} />
        <div className="flex justify-end gap-2">
          <Btn type="button" onClick={onClose}>Cancel</Btn>
          <Btn type="submit" variant="primary" busy={busy}>Submit appeal</Btn>
        </div>
      </form>
    </Modal>
  );
};

const APPEAL_TONE: Record<string, Tone> = { open: 'warn', accepted: 'good', rejected: 'bad', withdrawn: 'neutral' };

/** Every appeal the student raised (eligibility and evidence), with decision and reason. */
export const AppealsList: React.FC<StudentPageProps & { refreshKey?: number }> = ({ onToast, refreshKey = 0 }) => {
  const { data, error, loading, reload } = useStudentApi<any>('/api/student/appeals', [refreshKey]);
  const [busy, setBusy] = useState<number | null>(null);
  if (!data) return <PageState loading={loading} error={error} onRetry={reload} label="your appeals" />;
  const appeals: any[] = data.appeals || [];
  const withdraw = async (id: number) => {
    setBusy(id);
    try {
      const res = await apiRequest(`/api/student/appeals/${id}`, { method: 'DELETE' });
      onToast(res.message || 'Appeal withdrawn.');
      await reload();
    } catch (err: any) {
      onToast(err?.message || 'Could not withdraw the appeal.');
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card title="My appeals" subtitle="Decisions are made by your T&P officer. An accepted evidence appeal sends the item back for a fresh review; it does not verify it automatically.">
      {appeals.length === 0 ? (
        <Empty>You have not raised any appeals.</Empty>
      ) : (
        <div className="space-y-2.5">
          {appeals.map((a) => (
            <div key={a.id} className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-[#17151B]">
                  {a.type === 'evidence' ? `Evidence: ${show(a.evidenceTitle)}` : a.driveLabel ? `Eligibility: ${a.driveLabel}` : 'General eligibility appeal'}
                </div>
                <Pill tone={APPEAL_TONE[a.status] || 'neutral'}>{a.status}</Pill>
              </div>
              <div className="text-[11px] text-[#6A6158]">
                Ref {show(a.decisionRef)} • raised {fmtDate(a.createdAt)} • {a.status === 'open' ? `decision due by ${fmtDate(a.deadline)}` : a.decidedAt ? `decided ${fmtDate(a.decidedAt)}` : ''}
              </div>
              <div className="text-xs text-[#2D2824]">{a.reason}</div>
              {a.additionalInfo && <div className="text-xs text-[#4A433C]">Additional info: {a.additionalInfo}</div>}
              {a.supportingUrl && (
                <a href={a.supportingUrl} target="_blank" rel="noreferrer noopener" className="text-[11px] text-brand-ink underline">
                  {a.supportingUrl}
                </a>
              )}
              {a.officerReason && <div className="p-2 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] text-xs">Officer decision: {a.officerReason}</div>}
              {a.status === 'open' && (
                <Btn busy={busy === a.id} onClick={() => withdraw(a.id)}>Withdraw</Btn>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
};
