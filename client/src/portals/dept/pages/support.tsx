import React, { useMemo, useState } from 'react';
import { CalendarPlus, CheckCircle2, Eye, HeartHandshake, UserPlus } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import { Field, Filter, FormActions, FormError, ListView, Modal, Pill, SearchInput, Segmented, SortTh, StatusPill, Table, Td, Th, fmtDate, todayIso, useSubmit } from '../../mentor/ui';
import { AssignMentorModal, InterventionModal } from '../actions';
import { BatchSelect, ExportButtons, FLAG_TONE, Note, Select, Stat, fmt, fmtPct, qs, useDept } from '../shared';

const post = (path: string, body: any, method = 'POST') => apiRequest(path, { method, body: JSON.stringify(body) });

export const SupportPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const [tab, setTab] = useState<string>(filter.tab || (filter.interventionId ? 'interventions' : 'flagged'));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { id: 'flagged', label: 'Students needing support' },
            { id: 'interventions', label: 'Intervention management' },
          ]}
        />
        <p className="text-[11px] text-[#6A6158]">Flags come from recorded readiness, academics, skills, projects, assessments and drive participation.</p>
      </div>
      {tab === 'flagged' ? <FlaggedList filter={filter} onOpenInterventions={() => setTab('interventions')} /> : <InterventionList filter={filter} />}
    </div>
  );
};

// ----------------------------------------------------------------------------------------------------------------
const FlaggedList: React.FC<{ filter: Filter; onOpenInterventions: () => void }> = ({ filter, onOpenInterventions }) => {
  const { openStudent, refreshKey } = useDept();
  const [batch, setBatch] = useState<string>(filter.batch || 'ALL');
  const [category, setCategory] = useState<string>(filter.category || 'ALL');
  const [status, setStatus] = useState('ALL');
  const [q, setQ] = useState('');
  const [modal, setModal] = useState<{ kind: 'iv' | 'mentor'; student: any; mentor?: any } | null>(null);
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/dept/support${qs({ batch })}`), [batch, refreshKey]);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.students || []).filter(
      (s: any) =>
        (category === 'ALL' || s.flagCategories.includes(category)) &&
        (status === 'ALL' || (status === 'none' ? !s.openIntervention : status === 'open' ? !!s.openIntervention : !s.mentors.length)) &&
        (!t || `${s.name} ${s.rollNo}`.toLowerCase().includes(t)),
    );
  }, [data, category, status, q]);
  if (loading && !data) return <Loading label="Loading flagged students…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const batches: string[] = Array.from(new Set<string>((data.students || []).map((s: any) => s.batchYear))).sort();
  return (
    <Panel title={`Students needing support (${rows.length})`}>
      <div className="flex flex-wrap gap-2 items-center">
        <SearchInput value={q} onChange={setQ} placeholder="Name or roll no…" />
        <BatchSelect value={batch} onChange={setBatch} batches={batches} />
        <Select label="Flag category" value={category} onChange={setCategory} options={[{ value: 'ALL', label: 'All categories' }, ...['academic', 'technical', 'assessment', 'placement'].map((c) => ({ value: c, label: c[0].toUpperCase() + c.slice(1) }))]} />
        <Select label="Intervention status" value={status} onChange={setStatus} options={[{ value: 'ALL', label: 'Any status' }, { value: 'none', label: 'No open intervention' }, { value: 'open', label: 'Intervention open' }, { value: 'nomentor', label: 'No mentor' }]} />
      </div>
      {rows.length === 0 ? (
        <Empty>No flagged students match these filters.</Empty>
      ) : (
        <ListView items={rows} pageSize={10}>
          {({ items, pager }) => (
            <div className="space-y-3">
              {items.map((s: any) => (
                <article key={s.id} className="p-4 rounded-xl border border-[#DFD7C8] bg-[#FFFAF4] space-y-3">
                  <div className="flex flex-wrap justify-between gap-2">
                    <div>
                      <button onClick={() => openStudent(s.id)} className="text-sm font-bold text-[#17151B] hover:underline cursor-pointer">{s.name}</button>
                      <div className="text-[11px] text-[#6A6158]">
                        {s.rollNo} · Batch {s.batchYear} · Readiness <b>{s.readiness}%</b> · CGPA {s.cgpa} · {s.verifiedSkillsCount} verified skills · latest mock {fmtPct(s.latestAssessmentPct)}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 items-start">
                      {s.openIntervention ? (
                        <Button onClick={onOpenInterventions}><HeartHandshake className="w-3.5 h-3.5" /> Intervention {s.openIntervention.status}</Button>
                      ) : (
                        <Button variant="primary" onClick={() => setModal({ kind: 'iv', student: s })}><HeartHandshake className="w-3.5 h-3.5" /> Create intervention</Button>
                      )}
                      <Button onClick={() => setModal({ kind: 'mentor', student: s })}><UserPlus className="w-3.5 h-3.5" /> Mentor</Button>
                      <Button onClick={() => openStudent(s.id)}><Eye className="w-3.5 h-3.5" /> Profile</Button>
                    </div>
                  </div>
                  <div className="grid md:grid-cols-3 gap-3 text-[11.5px]">
                    <div>
                      <div className="font-semibold text-[#4A433C] mb-1">Why flagged</div>
                      <ul className="space-y-1">
                        {s.flags.map((f: any) => (
                          <li key={f.code}><Pill tone={FLAG_TONE[f.category]}>{f.label}</Pill> <span className="text-[#4A433C]">{f.detail}</span></li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <div className="font-semibold text-[#4A433C] mb-1">Recommended actions</div>
                      <ul className="space-y-1">
                        {s.recommendations.slice(0, 5).map((r: any, i: number) => (
                          <li key={i}><b className="text-[#17151B]">{r.action}</b><div className="text-[10.5px] text-[#7E746A]">{r.basis}</div></li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <div className="font-semibold text-[#4A433C] mb-1">Mentors</div>
                      {s.mentors.length > 0 && <div className="mb-1">Current: {s.mentors.map((m: any) => `${m.name} (${m.type})`).join(', ')}</div>}
                      {s.mentorRecommendations.length === 0 ? (
                        <span className="text-[#7E746A]">No mentor with free capacity matches.</span>
                      ) : (
                        <ul className="space-y-1">
                          {s.mentorRecommendations.map((m: any) => (
                            <li key={m.mentorId} className="flex justify-between gap-2 items-start">
                              <span><b>{m.name}</b> · {m.type}<div className="text-[10.5px] text-[#7E746A]">{m.reason}</div></span>
                              <button className="text-brand-ink underline text-[11px] cursor-pointer shrink-0" onClick={() => setModal({ kind: 'mentor', student: s, mentor: { ...m, id: m.mentorId } })}>
                                {m.assignableByMe ? 'Assign' : 'Recommend'}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </article>
              ))}
              {pager}
            </div>
          )}
        </ListView>
      )}
      <Note>{data.recommendationNote}</Note>
      {modal?.kind === 'iv' && <InterventionModal student={modal.student} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
      {modal?.kind === 'mentor' && <AssignMentorModal student={modal.student} mentor={modal.mentor} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
    </Panel>
  );
};

// ----------------------------------------------------------------------------------------------------------------
const InterventionList: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { refreshKey, openStudent } = useDept();
  const [status, setStatus] = useState('ALL');
  const [category, setCategory] = useState('ALL');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<number | null>(filter.interventionId || null);
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/dept/interventions'), [refreshKey]);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.interventions || []).filter(
      (i: any) =>
        (status === 'ALL' || (status === 'overdue' ? i.overdue || i.overdueFollowUps > 0 : i.status === status)) &&
        (category === 'ALL' || i.category === category) &&
        (!t || `${i.student_name} ${i.roll_no} ${i.reason}`.toLowerCase().includes(t)),
    );
  }, [data, status, category, q]);
  if (loading && !data) return <Loading label="Loading interventions…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const sm = data.summary;
  const current = (data.interventions || []).find((i: any) => i.id === openId);
  return (
    <Panel title="Intervention management" actions={<ExportButtons report="interventions" label="Intervention report" />}>
      <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
        <Stat label="Total" value={sm.total} />
        <Stat label="Pending" value={sm.pending} />
        <Stat label="In progress" value={sm.inProgress} />
        <Stat label="Completed" value={sm.completed} />
        <Stat label="Overdue" value={sm.overdue} hint="Follow-up date passed" />
        <Stat label="Avg readiness gain (completed)" value={sm.avgReadinessGainCompleted == null ? '—' : `${sm.avgReadinessGainCompleted > 0 ? '+' : ''}${sm.avgReadinessGainCompleted} pts`} />
      </div>
      <div className="flex flex-wrap gap-2">
        <SearchInput value={q} onChange={setQ} placeholder="Student or reason…" />
        <Select label="Status" value={status} onChange={setStatus} options={[{ value: 'ALL', label: 'All statuses' }, { value: 'Pending', label: 'Pending' }, { value: 'In Progress', label: 'In progress' }, { value: 'Completed', label: 'Completed' }, { value: 'overdue', label: 'Overdue' }]} />
        <Select label="Category" value={category} onChange={setCategory} options={[{ value: 'ALL', label: 'All categories' }, ...['Academic', 'Technical', 'Assessment', 'Placement', 'General'].map((c) => ({ value: c, label: c }))]} />
      </div>
      {rows.length === 0 ? (
        <Empty>No interventions match. Create one from “Students needing support” or a student profile.</Empty>
      ) : (
        <ListView
          items={rows}
          accessors={{ student: (i: any) => i.student_name, status: (i: any) => i.status, created: (i: any) => i.created_at, delta: (i: any) => i.readinessDelta, next: (i: any) => i.nextFollowUp?.scheduled_date }}
          initialSort={{ key: 'created', dir: 'desc' }}
        >
          {({ items, pager, sort, toggle }) => (
            <>
              <Table
                head={
                  <>
                    <SortTh label="Student" column="student" sort={sort} onSort={toggle} />
                    <Th>Reason</Th>
                    <SortTh label="Status" column="status" sort={sort} onSort={toggle} />
                    <Th>Mentor</Th>
                    <SortTh label="Opened" column="created" sort={sort} onSort={toggle} />
                    <SortTh label="Readiness change" column="delta" sort={sort} onSort={toggle} />
                    <SortTh label="Next follow-up" column="next" sort={sort} onSort={toggle} />
                    <Th></Th>
                  </>
                }
              >
                {items.map((i: any) => (
                  <tr key={i.id} className="hover:bg-[#F3EFE7]/60">
                    <Td>
                      <button onClick={() => openStudent(i.student_id)} className="font-semibold hover:underline cursor-pointer">{i.student_name}</button>
                      <div className="text-[10.5px] text-[#7E746A]">{i.roll_no} · Batch {i.batch_year}</div>
                    </Td>
                    <Td>{i.reason}<div className="text-[10.5px] text-[#7E746A]">{i.category || 'General'} · {i.priority}</div></Td>
                    <Td><StatusPill status={i.status} />{(i.overdue || i.overdueFollowUps > 0) && <Pill tone="bad">Overdue</Pill>}</Td>
                    <Td>{i.mentor_name ? `${i.mentor_name} (${i.mentor_type})` : '—'}</Td>
                    <Td>{fmtDate(i.created_at, false)}</Td>
                    <Td>{i.readiness_before}% → {i.currentReadiness}% <Pill tone={i.readinessDelta > 0 ? 'good' : i.readinessDelta < 0 ? 'bad' : 'neutral'}>{i.readinessDelta > 0 ? '+' : ''}{i.readinessDelta}</Pill></Td>
                    <Td>{i.nextFollowUp ? i.nextFollowUp.scheduled_date : '—'}</Td>
                    <Td><Button onClick={() => setOpenId(i.id)}>Manage</Button></Td>
                  </tr>
                ))}
              </Table>
              {pager}
            </>
          )}
        </ListView>
      )}
      {current && <InterventionDetail iv={current} mentors={data.mentors} onClose={() => setOpenId(null)} onChanged={reload} />}
    </Panel>
  );
};

const Compare: React.FC<{ label: string; before: any; now: any; delta: any; unit?: string }> = ({ label, before, now, delta, unit = '' }) => (
  <div className="p-3 rounded-xl bg-[#F3EFE7]/70 border border-[#DFD7C8]">
    <div className="text-[10.5px] text-[#6A6158]">{label}</div>
    <div className="text-sm font-bold text-[#17151B]">
      {fmt(before)}{before != null ? unit : ''} → {fmt(now)}{now != null ? unit : ''}
    </div>
    {delta != null && <Pill tone={delta > 0 ? 'good' : delta < 0 ? 'bad' : 'neutral'}>{delta > 0 ? '+' : ''}{delta}{unit}</Pill>}
  </div>
);

const InterventionDetail: React.FC<{ iv: any; mentors: any[]; onClose: () => void; onChanged: () => void }> = ({ iv, mentors, onClose, onChanged }) => {
  const { bump } = useDept();
  const upd = useSubmit();
  const fu = useSubmit();
  const done = iv.status === 'Completed';
  const [form, setForm] = useState({ status: iv.status, progressNote: '', outcomeNotes: iv.outcome_notes || '', mentorId: '', priority: iv.priority || 'Medium' });
  const [fuForm, setFuForm] = useState({ scheduledDate: todayIso(7), mode: 'In person', agenda: '' });
  const [fuAction, setFuAction] = useState<{ id: number; status: string; notes: string } | null>(null);
  const after = () => { bump(); onChanged(); };
  const chosen = mentors.find((m) => String(m.id) === form.mentorId);
  return (
    <Modal title={`Intervention — ${iv.student_name}`} onClose={onClose} wide>
      <div className="space-y-4 text-[11.5px]">
        <div className="flex flex-wrap gap-2 items-center">
          <StatusPill status={iv.status} /> <Pill>{iv.category || 'General'}</Pill> <Pill tone={iv.priority === 'High' ? 'bad' : 'warn'}>{iv.priority}</Pill>
          <span className="text-[#6A6158]">Opened {fmtDate(iv.created_at)} by {fmt(iv.created_by_name)}{iv.closed_at ? ` · closed ${fmtDate(iv.closed_at)}` : ''}</span>
        </div>
        <div className="grid md:grid-cols-3 gap-2">
          <Compare label="Readiness" before={iv.readiness_before} now={iv.currentReadiness} delta={iv.readinessDelta} unit="%" />
          <Compare label="Verified skills" before={iv.skills_before_count} now={iv.currentVerifiedSkills} delta={iv.skillsDelta} />
          <Compare label="Latest assessment" before={iv.assessment_before} now={iv.currentAssessmentPct} delta={iv.assessmentDelta} unit="%" />
        </div>
        <div className="grid md:grid-cols-2 gap-3">
          <div><div className="font-semibold">Reason</div>{iv.reason}</div>
          <div><div className="font-semibold">Responsible mentor</div>{iv.mentor_name ? `${iv.mentor_name} (${iv.mentor_type})` : 'None'}</div>
          <div><div className="font-semibold">Improvement objectives</div><div className="whitespace-pre-wrap">{fmt(iv.objectives)}</div></div>
          <div><div className="font-semibold">Expected outcomes</div><div className="whitespace-pre-wrap">{fmt(iv.expected_outcomes)}</div></div>
          <div className="md:col-span-2"><div className="font-semibold">Required actions</div><div className="whitespace-pre-wrap">{fmt(iv.action_plan)}</div></div>
          {iv.flags.length > 0 && <div className="md:col-span-2 flex flex-wrap gap-1">{iv.flags.map((f: any) => <Pill key={f.code} tone={FLAG_TONE[f.category]} title={f.detail}>{f.label}</Pill>)}</div>}
        </div>

        <section className="p-3 rounded-xl border border-[#DFD7C8] space-y-2">
          <h4 className="font-bold text-[#17151B]">Follow-ups</h4>
          {iv.followUps.length === 0 ? <Note>No follow-ups scheduled.</Note> : (
            <Table head={<><Th>Date</Th><Th>Mode</Th><Th>Agenda</Th><Th>Status</Th><Th>Notes</Th><Th>Readiness then</Th><Th></Th></>}>
              {iv.followUps.map((f: any) => (
                <tr key={f.id}>
                  <Td>{f.scheduled_date}</Td><Td>{fmt(f.mode)}</Td><Td>{fmt(f.agenda)}</Td>
                  <Td><StatusPill status={f.status} /></Td><Td>{fmt(f.notes)}</Td><Td>{f.readiness_at != null ? `${f.readiness_at}%` : '—'}</Td>
                  <Td>
                    {f.status === 'scheduled' && !done && (
                      <span className="flex gap-1">
                        <button className="text-brand-ink underline cursor-pointer" onClick={() => setFuAction({ id: f.id, status: 'completed', notes: '' })}>Complete</button>
                        <button className="text-rose-700 underline cursor-pointer" onClick={() => setFuAction({ id: f.id, status: 'missed', notes: '' })}>Missed</button>
                      </span>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
          {fuAction && (
            <form className="flex flex-wrap gap-2 items-end" onSubmit={async (e) => {
              e.preventDefault();
              if (await fu.run(() => post(`/api/tnp/intervention-followups/${fuAction.id}`, { status: fuAction.status, notes: fuAction.notes }, 'PUT'))) { setFuAction(null); after(); }
            }}>
              <Field label={fuAction.status === 'completed' ? 'What happened at the follow-up?' : 'Why was it missed?'} className="flex-1 min-w-[240px]">
                <input required value={fuAction.notes} onChange={(e) => setFuAction({ ...fuAction, notes: e.target.value })} className={inputClass} />
              </Field>
              <Button type="submit" variant="primary" busy={fu.busy}><CheckCircle2 className="w-3.5 h-3.5" /> Save</Button>
              <Button type="button" onClick={() => setFuAction(null)}>Cancel</Button>
            </form>
          )}
          {!done && (
            <form className="flex flex-wrap gap-2 items-end" onSubmit={async (e) => {
              e.preventDefault();
              if (await fu.run(() => post(`/api/tnp/interventions/${iv.id}/followups`, fuForm))) { setFuForm({ ...fuForm, agenda: '' }); after(); }
            }}>
              <Field label="Schedule follow-up"><input type="date" required value={fuForm.scheduledDate} onChange={(e) => setFuForm({ ...fuForm, scheduledDate: e.target.value })} className={inputClass} /></Field>
              <Field label="Mode"><select value={fuForm.mode} onChange={(e) => setFuForm({ ...fuForm, mode: e.target.value })} className={inputClass}>{['In person', 'Online', 'Phone'].map((m) => <option key={m}>{m}</option>)}</select></Field>
              <Field label="Agenda" className="flex-1 min-w-[200px]"><input value={fuForm.agenda} onChange={(e) => setFuForm({ ...fuForm, agenda: e.target.value })} className={inputClass} /></Field>
              <Button type="submit" busy={fu.busy}><CalendarPlus className="w-3.5 h-3.5" /> Schedule</Button>
            </form>
          )}
          <FormError error={fu.error} />
        </section>

        <section className="p-3 rounded-xl border border-[#DFD7C8] space-y-2">
          <h4 className="font-bold text-[#17151B]">{done ? 'Reopen intervention' : 'Update status & progress'}</h4>
          <form className="grid md:grid-cols-2 gap-2" onSubmit={async (e) => {
            e.preventDefault();
            const ok = await upd.run(() => post(`/api/tnp/interventions/${iv.id}`, {
              status: form.status, progressNote: form.progressNote || undefined, outcomeNotes: form.status === 'Completed' ? form.outcomeNotes : undefined,
              mentorId: form.mentorId ? Number(form.mentorId) : undefined, allocateMentor: !!form.mentorId, priority: form.priority, reopen: done,
            }, 'PUT'));
            if (ok) { setForm({ ...form, progressNote: '', mentorId: '' }); after(); }
          }}>
            <Field label="Status">
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className={inputClass}>
                {['Pending', 'In Progress', 'Completed'].map((s) => <option key={s}>{s}</option>)}
              </select>
            </Field>
            <Field label="Priority">
              <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className={inputClass}>{['High', 'Medium', 'Low'].map((s) => <option key={s}>{s}</option>)}</select>
            </Field>
            <Field label="Progress update" className="md:col-span-2">
              <textarea rows={2} value={form.progressNote} onChange={(e) => setForm({ ...form, progressNote: e.target.value })} className={inputClass} placeholder="What changed since the last update?" />
            </Field>
            {form.status === 'Completed' && (
              <Field label="Completion remarks (required)" className="md:col-span-2">
                <textarea rows={2} required value={form.outcomeNotes} onChange={(e) => setForm({ ...form, outcomeNotes: e.target.value })} className={inputClass} />
              </Field>
            )}
            <Field label="Change / add responsible mentor" className="md:col-span-2" hint={chosen && !chosen.assignableByMe ? 'Not assignable by you: it will be recommended to the T&P cell.' : undefined}>
              <select value={form.mentorId} onChange={(e) => setForm({ ...form, mentorId: e.target.value })} className={inputClass}>
                <option value="">Keep current</option>
                {mentors.map((m) => <option key={m.id} value={m.id}>{m.name} — {m.type}{m.department ? ` (${m.department})` : ''} · {m.capacityLeft} free{m.assignableByMe ? '' : ' · recommend'}</option>)}
              </select>
            </Field>
            <div className="md:col-span-2">
              <FormError error={upd.error} />
              <FormActions onCancel={onClose} busy={upd.busy} submitLabel={done ? 'Reopen / update' : 'Save update'} />
            </div>
          </form>
        </section>

        <section className="space-y-1">
          <h4 className="font-bold text-[#17151B]">History</h4>
          <ol className="border-l-2 border-[#DFD7C8] pl-3 space-y-1.5">
            {[...iv.history].reverse().map((h: any, idx: number) => (
              <li key={idx}>
                <b>{h.event || h.status}</b> · {fmtDate(h.at)} · {h.by}
                {h.note && <div className="text-[#4A433C]">{h.note}</div>}
                {h.readiness != null && <div className="text-[10.5px] text-[#7E746A]">Readiness {h.readiness}%{h.verifiedSkills != null ? ` · ${h.verifiedSkills} verified skills` : ''}{h.assessmentPct != null ? ` · mock ${h.assessmentPct}%` : ''}</div>}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </Modal>
  );
};
