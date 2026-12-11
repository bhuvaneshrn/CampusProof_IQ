import React, { useState } from 'react';
import { ExternalLink, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import { ProtectedFileLink } from '../../../components/ProtectedFileLink';
import {
  Field,
  Filter,
  FormActions,
  FormError,
  Modal,
  SearchInput,
  Segmented,
  StatusPill,
  StudentLink,
  fmtDate,
  useMentor,
  useSubmit,
} from '../ui';

const post = (path: string, body: any, method = 'POST') => apiRequest(path, { method, body: JSON.stringify(body) });

const EvidenceList: React.FC<{ evidence: any[] }> = ({ evidence }) => {
  const { navigate } = useMentor();
  return evidence.length ? (
    <ul className="space-y-1">
      {evidence.map((e) => (
        <li key={e.id} className="flex flex-wrap items-center gap-2 text-[11px]">
          <button onClick={() => navigate('evidence', { evidenceId: e.id })} className="text-[#2D2824] font-semibold hover:underline cursor-pointer">
            {e.title}
          </button>
          <span className="text-[#7E746A]">({e.type})</span>
          <StatusPill status={e.status} />
          {e.created_at && <span className="text-[#7E746A]">submitted {fmtDate(e.created_at, false)}</span>}
          {e.verified_by && <span className="text-[#7E746A]">• by {e.verified_by}</span>}
          {e.source_url && (
            <a href={e.source_url} target="_blank" rel="noreferrer" className="text-brand-ink font-semibold inline-flex items-center gap-0.5">
              <ExternalLink className="w-3 h-3" /> link
            </a>
          )}
          {e.file_url && <ProtectedFileLink fileUrl={e.file_url} fileAvailable={e.fileAvailable} label="file" />}
        </li>
      ))}
    </ul>
  ) : (
    <div className="text-[11px] text-[#7E746A]">No linked evidence.</div>
  );
};

// ================================================================================================================
// Skill Assessment & Attestation
// ================================================================================================================
const STATES = ['Claimed', 'Evidence-linked', 'Observed', 'Expired', 'Verified'];

export const SkillAssessmentPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/skills'), []);
  const [state, setState] = useState<string>(filter.state || (filter.studentId ? 'all' : 'pending'));
  const [q, setQ] = useState('');
  const [studentId, setStudentId] = useState<number | null>(filter.studentId || null);
  const [assessing, setAssessing] = useState<any>(null);

  if (loading && !data) return <Loading label="Loading skills…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const skills: any[] = data.skills.filter((s: any) => !studentId || s.student_id === studentId);
  const inState = (s: any, v: string) => v === 'all' || (v === 'pending' ? s.state !== 'Verified' : s.state === v);
  const shown = skills.filter((s) => inState(s, state) && (!q || `${s.name} ${s.student_name}`.toLowerCase().includes(q.toLowerCase())));

  return (
    <Panel title="Skill assessment & attestation" actions={<SearchInput value={q} onChange={setQ} placeholder="Skill or student…" />}>
      <Segmented
        value={state}
        onChange={setState}
        options={['pending', ...STATES, 'all'].map((s) => ({ id: s, label: s === 'pending' ? 'Awaiting verification' : s === 'all' ? 'All' : s, count: skills.filter((x) => inState(x, s)).length }))}
      />
      {studentId && (
        <button onClick={() => setStudentId(null)} className="text-[11px] text-brand-ink font-semibold cursor-pointer">
          Showing {skills[0]?.student_name || 'one student'} only ✕
        </button>
      )}
      <div className="text-[11px] text-[#6A6158]">
        Verify a competency after reviewing its evidence or assessing the student directly. Verified skills carry an expiry date and count towards readiness and recruiter search.
      </div>
      {shown.length === 0 ? (
        <Empty>No skills in this view.</Empty>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {shown.map((s) => (
            <div key={s.id} className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2 text-[11.5px]">
              <div className="flex justify-between gap-2">
                <div>
                  <b className="text-[12.5px] text-[#17151B]">{s.name}</b> <span className="text-[#7E746A]">{s.taxonomy_code}</span>
                  <div>
                    <StudentLink id={s.student_id} name={s.student_name} />
                  </div>
                </div>
                <div className="text-right space-y-1">
                  <StatusPill status={s.state} />
                  <div className="text-[10.5px] text-[#6A6158]">confidence {s.confidence}%</div>
                </div>
              </div>
              <div className="text-[#4A433C]">
                Source: {s.source}
                {s.verified_by && ` • verified by ${s.verified_by} on ${fmtDate(s.verified_at)}`}
                {s.expires_at && ` • expires ${fmtDate(s.expires_at)}`}
              </div>
              {s.explanation && <div className="text-[#6A6158]">{s.explanation}</div>}
              <EvidenceList evidence={s.evidence} />
              {s.studentActive && (
                <div className="flex justify-end">
                  <Button variant={s.state === 'Verified' ? 'secondary' : 'primary'} onClick={() => setAssessing(s)}>
                    <ShieldCheck className="w-3.5 h-3.5" /> {s.state === 'Verified' ? 'Re-assess' : 'Assess'}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {assessing && <AssessSkillModal skill={assessing} onClose={() => setAssessing(null)} onDone={reload} />}
    </Panel>
  );
};

const AssessSkillModal: React.FC<{ skill: any; onClose: () => void; onDone: () => void }> = ({ skill, onClose, onDone }) => {
  const [form, setForm] = useState({ decision: 'verify', confidence: 85, validityMonths: '', method: 'Mentor Assessment', notes: '' });
  const { busy, error, run } = useSubmit();
  const set = (k: string, v: any) => setForm({ ...form, [k]: v });
  return (
    <Modal title={`Assess ${skill.name}: ${skill.student_name}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => post(`/api/mentor/skills/${skill.id}/assess`, form))) {
            onClose();
            onDone();
          }
        }}
      >
        <Segmented
          value={form.decision}
          onChange={(v) => set('decision', v)}
          options={[
            { id: 'verify', label: 'Verify' },
            { id: 'reject', label: 'Needs more evidence' },
            { id: 'expire', label: 'Mark expired' },
          ]}
        />
        {form.decision === 'verify' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Field label="Assessment method">
              <select value={form.method} onChange={(e) => set('method', e.target.value)} className={inputClass}>
                {['Mentor Assessment', 'Mentor Viva', 'Practical Test', 'Code Review', 'Mentor Attestation'].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </Field>
            <Field label={`Confidence: ${form.confidence}%`}>
              <input type="range" min={50} max={100} step={5} value={form.confidence} onChange={(e) => set('confidence', Number(e.target.value))} />
            </Field>
            <Field label="Valid for (months)">
              <input type="number" min={1} max={36} placeholder="University default" value={form.validityMonths} onChange={(e) => set('validityMonths', e.target.value)} className={inputClass} />
            </Field>
          </div>
        )}
        <Field label={form.decision === 'verify' ? 'Assessment notes (optional)' : 'What the student needs to do (required)'}>
          <textarea required={form.decision !== 'verify'} rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value)} className={inputClass} />
        </Field>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel={form.decision === 'verify' ? 'Verify skill' : 'Save decision'} danger={form.decision !== 'verify'} />
      </form>
    </Modal>
  );
};
