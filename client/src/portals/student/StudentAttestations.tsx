import React, { useState } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, ClipboardCheck, ExternalLink, Plus, RotateCcw, Send } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Button, Empty, ErrorNote, Loading, inputClass, useApi } from '../../components/admin/ui';
import { Field, Modal, Pill, Segmented, StatusPill, Tone, fmtDate } from '../mentor/ui';

const TONE: Record<string, Tone> = { pending: 'warn', scheduled: 'info', resubmission_requested: 'warn', completed: 'good', rejected: 'bad' };
const post = (path: string, body: any) => apiRequest(path, { method: 'POST', body: JSON.stringify(body) });

/** Student side of competency attestation: request, follow the review, respond to corrections. */
export const StudentAttestations: React.FC<{ onToast: (msg: string) => void; onChanged: () => void }> = ({ onToast, onChanged }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/student/attestations'), []);
  const [view, setView] = useState('open');
  const [requesting, setRequesting] = useState(false);
  const [resubmitting, setResubmitting] = useState<any>(null);

  if (loading && !data) return <Loading label="Loading attestation requests…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const reqs: any[] = data.requests;
  const VIEWS = [
    { id: 'open', label: 'In progress', test: (r: any) => ['pending', 'scheduled', 'resubmission_requested'].includes(r.status) },
    { id: 'completed', label: 'Approved', test: (r: any) => r.status === 'completed' },
    { id: 'rejected', label: 'Rejected', test: (r: any) => r.status === 'rejected' },
    { id: 'all', label: 'All', test: () => true },
  ];
  const shown = reqs.filter(VIEWS.find((v) => v.id === view)?.test || (() => true));
  const refresh = (msg: string) => {
    onToast(msg);
    reload();
    onChanged();
  };

  return (
    <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[#17151B] inline-flex items-center gap-1.5">
            <ClipboardCheck className="w-4 h-4 text-brand-ink" /> Mentor attestations
          </h3>
          <p className="text-xs text-[#6A6158]">Ask your mentor to confirm a competency. Approved skills become Verified with the proficiency your mentor records.</p>
        </div>
        <Button variant="primary" onClick={() => setRequesting(true)}>
          <Plus className="w-3.5 h-3.5" /> Request attestation
        </Button>
      </div>
      <Segmented value={view} onChange={setView} options={VIEWS.map((v) => ({ id: v.id, label: v.label, count: reqs.filter(v.test).length }))} />
      {shown.length === 0 ? (
        <Empty>No attestation requests in this view.</Empty>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {shown.map((r) => (
            <div key={r.id} className={`p-4 rounded-xl border space-y-2 text-[11.5px] ${r.canResubmit ? 'bg-amber-500/5 border-amber-600/40' : 'bg-[#F3EFE7] border-[#DFD7C8]'}`}>
              <div className="flex justify-between gap-2">
                <div>
                  <div className="text-[13px] font-bold text-[#17151B]">{r.skillName || r.title}</div>
                  <div className="text-[#7E746A]">
                    Requested {fmtDate(r.createdAt, false)}
                    {r.attempt > 1 && ` • attempt ${r.attempt}`}
                  </div>
                </div>
                <div className="text-right space-y-1">
                  <Pill tone={TONE[r.status] || 'neutral'}>{r.statusLabel}</Pill>
                  {r.proficiencyLevel && r.status === 'completed' && <div className="text-[10.5px] font-semibold text-brand-accent-ink">{r.proficiencyLevel}</div>}
                </div>
              </div>
              {r.status === 'scheduled' && r.scheduledAt && (
                <div className="p-2.5 rounded-lg bg-brand/10 border border-brand/30">
                  <div className="font-semibold inline-flex items-center gap-1">
                    <CalendarClock className="w-3.5 h-3.5" /> Practical assessment {fmtDate(r.scheduledAt)} • {r.mode}
                    {r.location ? ` • ${r.location}` : ''}
                  </div>
                  {r.practicalInstructions && <div className="whitespace-pre-wrap">{r.practicalInstructions}</div>}
                </div>
              )}
              {r.canResubmit && (
                <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-600/30 space-y-1">
                  <div className="font-bold text-amber-800 inline-flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" /> Your mentor needs more evidence
                    {r.resubmissionDue && ` (by ${fmtDate(r.resubmissionDue, false)})`}
                  </div>
                  {r.comments && <div className="whitespace-pre-wrap">{r.comments}</div>}
                  {r.corrections && <div className="whitespace-pre-wrap">{r.corrections}</div>}
                </div>
              )}
              {r.status === 'completed' && (
                <div className="text-brand-accent-ink inline-flex items-center gap-1 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Verified{r.skill?.verified_by ? ` by ${r.skill.verified_by}` : ''}
                  {r.decidedAt ? ` on ${fmtDate(r.decidedAt, false)}` : ''}
                </div>
              )}
              {['completed', 'rejected'].includes(r.status) && r.comments && <div className="whitespace-pre-wrap text-[#4A433C]">“{r.comments}”</div>}
              <div className="text-[#6A6158]">
                Evidence: {r.evidence.length ? r.evidence.map((e: any) => e.title).join(', ') : 'none'}
                {r.projectUrl && (
                  <>
                    {' '}•{' '}
                    <a href={r.projectUrl} target="_blank" rel="noreferrer noopener" className="text-brand-ink font-semibold inline-flex items-center gap-0.5">
                      <ExternalLink className="w-3 h-3" /> project
                    </a>
                  </>
                )}
              </div>
              {r.history.length > 0 && (
                <details>
                  <summary className="text-[11px] text-brand-ink font-semibold cursor-pointer">History ({r.history.length})</summary>
                  <ul className="mt-1.5 space-y-1">
                    {r.history.map((e: any) => (
                      <li key={e.id} className="text-[11px]">
                        <b>{e.label}</b> — {e.actor_name || 'System'}, {fmtDate(e.created_at)}
                        {e.proficiency_level && ` • ${e.proficiency_level}`}
                        {e.comments && <div className="text-[#6A6158] whitespace-pre-wrap">{e.comments}</div>}
                        {e.corrections && <div className="text-amber-800 whitespace-pre-wrap">{e.corrections}</div>}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {r.canResubmit && (
                <div className="flex justify-end">
                  <Button variant="primary" onClick={() => setResubmitting(r)}>
                    <RotateCcw className="w-3.5 h-3.5" /> Resubmit with corrections
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {requesting && <RequestModal data={data} onClose={() => setRequesting(false)} onDone={(m) => { setRequesting(false); refresh(m); }} />}
      {resubmitting && (
        <ResubmitModal data={data} req={resubmitting} onClose={() => setResubmitting(null)} onDone={(m) => { setResubmitting(null); refresh(m); }} />
      )}
    </div>
  );
};

const EvidencePicker: React.FC<{ options: any[]; value: number[]; onChange: (v: number[]) => void; skill?: string }> = ({ options, value, onChange, skill }) => {
  const sorted = [...options].sort((a, b) => {
    const la = skill && a.linkedSkills.map((x: string) => x.toLowerCase()).includes(skill.toLowerCase()) ? 0 : 1;
    const lb = skill && b.linkedSkills.map((x: string) => x.toLowerCase()).includes(skill.toLowerCase()) ? 0 : 1;
    return la - lb;
  });
  if (!options.length) return <div className="text-[11px] font-normal text-[#7E746A]">You have no evidence yet. Upload some in the Evidence Centre, or give a project link.</div>;
  return (
    <div className="max-h-44 overflow-y-auto space-y-1 p-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2]">
      {sorted.map((e) => (
        <label key={e.id} className="flex items-center gap-2 text-[11.5px] font-normal text-[#2D2824] cursor-pointer">
          <input type="checkbox" checked={value.includes(e.id)} onChange={() => onChange(value.includes(e.id) ? value.filter((x) => x !== e.id) : [...value, e.id])} />
          <span className="flex-1">
            {e.title} <span className="text-[#7E746A]">({e.type})</span>
            {e.linkedSkills.length > 0 && <span className="text-[#7E746A]"> • {e.linkedSkills.join(', ')}</span>}
          </span>
          <StatusPill status={e.status} />
        </label>
      ))}
    </div>
  );
};

const RequestModal: React.FC<{ data: any; onClose: () => void; onDone: (msg: string) => void }> = ({ data, onClose, onDone }) => {
  const candidates = data.skills.filter((s: any) => s.state !== 'Verified');
  const [skillId, setSkillId] = useState<string>(candidates[0] ? String(candidates[0].id) : 'new');
  const [skillName, setSkillName] = useState('');
  const [description, setDescription] = useState('');
  const [evidenceIds, setEvidenceIds] = useState<number[]>([]);
  const [projectUrl, setProjectUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selectedName = skillId === 'new' ? skillName : candidates.find((s: any) => String(s.id) === skillId)?.name;
  return (
    <Modal title="Request mentor attestation" onClose={onClose} wide>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            const body: any = { description, evidenceIds, projectUrl };
            if (skillId === 'new') body.skillName = skillName;
            else body.skillId = Number(skillId);
            const res = await post('/api/student/attestations', body);
            onDone(res.message);
          } catch (err: any) {
            setError(err?.message || 'Request failed.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Skill or competency">
            <select value={skillId} onChange={(e) => setSkillId(e.target.value)} className={inputClass}>
              {candidates.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.state})
                </option>
              ))}
              <option value="new">Another skill…</option>
            </select>
          </Field>
          {skillId === 'new' && (
            <Field label="Skill name">
              <input required value={skillName} onChange={(e) => setSkillName(e.target.value)} className={inputClass} placeholder="e.g. Redis" />
            </Field>
          )}
        </div>
        <Field label="What can you do with this skill, and how does your evidence show it?" hint="At least 20 characters. Your mentor reads this first.">
          <textarea required rows={4} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Evidence to review">
          <EvidencePicker options={data.evidenceOptions} value={evidenceIds} onChange={setEvidenceIds} skill={selectedName} />
        </Field>
        <Field label="Project link (optional)">
          <input type="url" value={projectUrl} onChange={(e) => setProjectUrl(e.target.value)} className={inputClass} placeholder="https://github.com/you/project" />
        </Field>
        {error && <div role="alert" className="p-2.5 rounded-lg bg-rose-600/10 border border-rose-600/30 text-[11.5px] text-rose-700">{error}</div>}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={busy}>
            <Send className="w-3.5 h-3.5" /> Send to my mentor
          </Button>
        </div>
      </form>
    </Modal>
  );
};

const ResubmitModal: React.FC<{ data: any; req: any; onClose: () => void; onDone: (msg: string) => void }> = ({ data, req, onClose, onDone }) => {
  const [response, setResponse] = useState('');
  const [evidenceIds, setEvidenceIds] = useState<number[]>(req.evidenceIds?.length ? req.evidenceIds : req.evidence.map((e: any) => e.id));
  const [projectUrl, setProjectUrl] = useState(req.projectUrl || '');
  const [description, setDescription] = useState(req.description || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal title={`Resubmit: ${req.skillName}`} onClose={onClose} wide>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            const res = await post(`/api/student/attestations/${req.id}/resubmit`, { response, evidenceIds, projectUrl, description });
            onDone(res.message);
          } catch (err: any) {
            setError(err?.message || 'Resubmission failed.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-600/30 text-[11.5px] space-y-1">
          <div className="font-bold text-amber-800">What your mentor asked for</div>
          {req.comments && <div className="whitespace-pre-wrap">{req.comments}</div>}
          {req.corrections && <div className="whitespace-pre-wrap">{req.corrections}</div>}
        </div>
        <Field label="Your response: what did you change or add?">
          <textarea required rows={3} value={response} onChange={(e) => setResponse(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Description of the competency">
          <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Evidence to review">
          <EvidencePicker options={data.evidenceOptions} value={evidenceIds} onChange={setEvidenceIds} skill={req.skillName} />
        </Field>
        <Field label="Project link">
          <input type="url" value={projectUrl} onChange={(e) => setProjectUrl(e.target.value)} className={inputClass} />
        </Field>
        {error && <div role="alert" className="p-2.5 rounded-lg bg-rose-600/10 border border-rose-600/30 text-[11.5px] text-rose-700">{error}</div>}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={busy}>
            <Send className="w-3.5 h-3.5" /> Resubmit
          </Button>
        </div>
      </form>
    </Modal>
  );
};
