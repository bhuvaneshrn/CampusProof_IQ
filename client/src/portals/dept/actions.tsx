import React, { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { inputClass } from '../../components/admin/ui';
import { Field, FormActions, FormError, Modal, Pill, todayIso, useSubmit } from '../mentor/ui';
import { useDept } from './shared';

const post = (path: string, body: any, method = 'POST') => apiRequest(path, { method, body: JSON.stringify(body) });

const CATEGORY_FOR_FLAG: Record<string, string> = { academic: 'Academic', technical: 'Technical', assessment: 'Assessment', placement: 'Placement' };

/** Create an intervention for one student. Mentors offered: those the backend allows this coordinator to name. */
export const InterventionModal: React.FC<{ student: any; onClose: () => void; onDone: () => void }> = ({ student, onClose, onDone }) => {
  const { bump } = useDept();
  const { busy, error, run } = useSubmit();
  const [mentors, setMentors] = useState<any[]>([]);
  const flags: any[] = student.flags || [];
  const firstCat = flags[0]?.category;
  const [form, setForm] = useState({
    reason: flags.map((f) => f.label).join('; ') || '',
    category: CATEGORY_FOR_FLAG[firstCat] || 'General',
    priority: flags.length >= 3 ? 'High' : 'Medium',
    objectives: '',
    actionPlan: (student.recommendations || []).slice(0, 3).map((r: any) => `• ${r.action}`).join('\n'),
    expectedOutcomes: '',
    followUpDate: todayIso(7),
    mentorId: String(student.mentors?.[0]?.mentorId || ''),
    allocateMentor: false,
  });
  useEffect(() => {
    apiRequest<any>('/api/dept/interventions').then((r) => setMentors(r.mentors || [])).catch(() => setMentors([]));
  }, []);
  const allocated = new Set((student.mentors || []).map((m: any) => String(m.mentorId)));
  const chosen = mentors.find((m) => String(m.id) === form.mentorId);
  const needsAllocation = form.mentorId && !allocated.has(form.mentorId);
  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <Modal title={`Create intervention — ${student.name}`} onClose={onClose} wide>
      <form
        className="grid sm:grid-cols-2 gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await run(() =>
            post('/api/tnp/interventions', {
              ...form,
              studentId: student.id,
              mentorId: form.mentorId ? Number(form.mentorId) : null,
              allocateMentor: needsAllocation ? true : false,
              flags,
            }),
          );
          if (ok) {
            bump();
            onDone();
          }
        }}
      >
        {flags.length > 0 && (
          <div className="sm:col-span-2 flex flex-wrap gap-1">
            {flags.map((f) => (
              <Pill key={f.code} title={f.detail}>{f.label}</Pill>
            ))}
          </div>
        )}
        <Field label="Reason (required)" className="sm:col-span-2">
          <input required value={form.reason} onChange={(e) => set('reason', e.target.value)} className={inputClass} />
        </Field>
        <Field label="Category">
          <select value={form.category} onChange={(e) => set('category', e.target.value)} className={inputClass}>
            {['Academic', 'Technical', 'Assessment', 'Placement', 'General'].map((c) => <option key={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="Priority">
          <select value={form.priority} onChange={(e) => set('priority', e.target.value)} className={inputClass}>
            {['High', 'Medium', 'Low'].map((c) => <option key={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="Improvement objectives" className="sm:col-span-2">
          <textarea rows={2} value={form.objectives} onChange={(e) => set('objectives', e.target.value)} className={inputClass} placeholder="e.g. Raise readiness above 70%; verify SQL and Node.js" />
        </Field>
        <Field label="Required actions" className="sm:col-span-2" hint="Pre-filled from the student's recorded gaps; edit freely.">
          <textarea rows={3} value={form.actionPlan} onChange={(e) => set('actionPlan', e.target.value)} className={inputClass} />
        </Field>
        <Field label="Expected outcomes" className="sm:col-span-2">
          <textarea rows={2} value={form.expectedOutcomes} onChange={(e) => set('expectedOutcomes', e.target.value)} className={inputClass} placeholder="e.g. Two more verified skills and a mock score above 60% by the next drive" />
        </Field>
        <Field label="First follow-up">
          <input type="date" value={form.followUpDate} onChange={(e) => set('followUpDate', e.target.value)} className={inputClass} />
        </Field>
        <Field
          label="Responsible mentor"
          hint={
            !form.mentorId
              ? 'Optional.'
              : !needsAllocation
                ? 'Already allocated to this student.'
                : chosen?.assignableByMe
                  ? 'Will be allocated to the student (College Mentor of your department).'
                  : 'You cannot assign this mentor directly; it will be sent to the T&P cell as a recommendation.'
          }
        >
          <select value={form.mentorId} onChange={(e) => set('mentorId', e.target.value)} className={inputClass}>
            <option value="">No mentor</option>
            {mentors.map((m) => (
              <option key={m.id} value={m.id} disabled={!allocated.has(String(m.id)) && m.capacityLeft <= 0}>
                {m.name} — {m.type}{m.department ? ` (${m.department})` : ''}{allocated.has(String(m.id)) ? ' · allocated' : ` · ${m.capacityLeft} free`}
              </option>
            ))}
          </select>
        </Field>
        <div className="sm:col-span-2">
          <FormError error={error} />
          <FormActions onCancel={onClose} busy={busy} submitLabel="Create intervention" />
        </div>
      </form>
    </Modal>
  );
};

/** Assign (when allowed) or recommend one mentor for one student, through the allocation rules. */
export const AssignMentorModal: React.FC<{ student: { id: number; name: string }; mentor?: any; onClose: () => void; onDone: () => void }> = ({
  student,
  mentor,
  onClose,
  onDone,
}) => {
  const { bump } = useDept();
  const { busy, error, run } = useSubmit();
  const [mentors, setMentors] = useState<any[]>(mentor ? [mentor] : []);
  const [form, setForm] = useState({ mentorId: String(mentor?.mentorId || mentor?.id || ''), allocationType: 'General', skillFocus: 'Placement Readiness', followUpDate: todayIso(14), notes: '' });
  useEffect(() => {
    apiRequest<any>('/api/dept/interventions').then((r) => setMentors(r.mentors || [])).catch(() => {});
  }, []);
  const chosen = mentors.find((m) => String(m.id) === form.mentorId);
  const direct = chosen?.assignableByMe;
  return (
    <Modal title={`${direct === false ? 'Recommend' : 'Assign'} a mentor — ${student.name}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await run(() =>
            post('/api/tnp/mentors/allocate', {
              mentorId: Number(form.mentorId),
              studentIds: [student.id],
              allocationType: form.allocationType,
              skillFocus: form.skillFocus,
              followUpDate: form.followUpDate || null,
              notes: form.notes,
              recommend: direct === false,
            }),
          );
          if (ok) {
            bump();
            onDone();
          }
        }}
      >
        <Field label="Mentor">
          <select required value={form.mentorId} onChange={(e) => setForm({ ...form, mentorId: e.target.value })} className={inputClass}>
            <option value="">Choose…</option>
            {mentors.map((m) => (
              <option key={m.id} value={m.id} disabled={m.capacityLeft <= 0}>
                {m.name} — {m.type}{m.department ? ` (${m.department})` : ''} · {m.capacityLeft} free{m.assignableByMe ? '' : ' · recommend only'}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Allocation type" hint="Students may have several mentors for different skills or programmes.">
            <select value={form.allocationType} onChange={(e) => setForm({ ...form, allocationType: e.target.value })} className={inputClass}>
              {['General', 'Skill', 'Project', 'Programme'].map((t) => <option key={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Focus">
            <input required value={form.skillFocus} onChange={(e) => setForm({ ...form, skillFocus: e.target.value })} className={inputClass} />
          </Field>
        </div>
        <Field label="Follow-up date">
          <input type="date" value={form.followUpDate} onChange={(e) => setForm({ ...form, followUpDate: e.target.value })} className={inputClass} />
        </Field>
        <Field label="Notes">
          <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputClass} />
        </Field>
        {direct === false && (
          <p className="text-[11px] text-amber-800">Only the T&amp;P cell can allocate this mentor. Your request is recorded as a recommendation for their approval.</p>
        )}
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel={direct === false ? 'Send recommendation' : 'Assign mentor'} />
      </form>
    </Modal>
  );
};
