import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BadgeCheck,
  ClipboardList,
  GraduationCap,
  HeartHandshake,
  History,
  LifeBuoy,
  MessageSquare,
  Plus,
  Target,
  TrendingUp,
} from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiRequest } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import {
  Field,
  Filter,
  FormActions,
  FormError,
  Kpi,
  Meter,
  Modal,
  Pill,
  SearchInput,
  Segmented,
  StatusPill,
  StudentLink,
  Table,
  Td,
  Th,
  fmtDate,
  relative,
  todayIso,
  useMentor,
  useSubmit,
  ListView,
  SortTh,
} from '../ui';
import { Block, Fact, Muted, SidePanel, TrendPill, pctText } from './workspace';

const post = (path: string, body: any, method = 'POST') => apiRequest(path, { method, body: JSON.stringify(body) });

type Cmp = { current: number | null; previous: number | null; delta: number | null; direction: string | null; since?: string | null; sourceLabel?: string | null } | null | undefined;

/** "55% → 68%" with an improved / declined / unchanged marker; every figure comes from a stored record. */
export const Change: React.FC<{ c: Cmp; unit?: string; empty?: string; showValues?: boolean }> = ({ c, unit = ' pts', empty = 'No earlier record', showValues = true }) => {
  if (!c || c.previous == null || c.current == null) return <Muted>{empty}</Muted>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {showValues && (
        <span className="font-semibold text-[#17151B]">
          {pctText(c.previous)} → {pctText(c.current)}
        </span>
      )}
      <TrendPill trend={c.direction} delta={c.delta} unit={unit} />
    </span>
  );
};

const directionOf = (c: Cmp) => (c && c.previous != null ? c.direction : null);

// ================================================================================================================
// Student Progress Tracking
// ================================================================================================================
export const ProgressPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { can } = useMentor();
  const mentoring = can('mentorship');
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/progress'), []);
  const [view, setView] = useState<string>(filter.filter || 'all');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<number | null>(filter.studentId ? Number(filter.studentId) : null);
  const [ivView, setIvView] = useState('open');
  const [creating, setCreating] = useState<any>(null);
  const [updating, setUpdating] = useState<any>(null);
  const [version, setVersion] = useState(0);
  const refresh = () => {
    reload();
    setVersion((v) => v + 1);
  };

  if (loading && !data) return <Loading label="Loading progress…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const students: any[] = data.students;
  const views: Record<string, (s: any) => boolean> = {
    all: () => true,
    support: (s) => s.needsSupport,
    declining: (s) => s.declining || directionOf(s.readinessSinceMentorship) === 'declined',
    improving: (s) => directionOf(s.readinessSinceMentorship) === 'improved',
    ontrack: (s) => !s.needsSupport,
  };
  const needle = q.trim().toLowerCase();
  const shown = students.filter((s) => (views[view] || views.all)(s) && (!needle || `${s.name} ${s.rollNo} ${s.branch}`.toLowerCase().includes(needle)));
  const interventions: any[] = data.interventions;
  const ivShown = interventions.filter((i) => (ivView === 'open' ? i.status !== 'Completed' : ivView === 'overdue' ? i.overdue : ivView === 'closed' ? i.status === 'Completed' : true));
  const avg = (vals: (number | null | undefined)[]) => {
    const v = vals.filter((x): x is number => x != null);
    return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null;
  };
  const moved = students.filter((s) => s.readinessSinceMentorship?.previous != null);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Kpi label="Average readiness" value={pctText(avg(students.map((s) => s.readiness)))} hint={`${students.length} active students`} icon={Target} tone="info" />
        <Kpi
          label="Average change since mentorship"
          value={moved.length ? `${(avg(moved.map((s) => s.readinessSinceMentorship.delta)) ?? 0) > 0 ? '+' : ''}${avg(moved.map((s) => s.readinessSinceMentorship.delta))} pts` : '—'}
          hint={`${moved.length} with a recorded baseline`}
          icon={TrendingUp}
          tone="good"
        />
        <Kpi label="Improving" value={students.filter(views.improving).length} hint="Readiness up since mentorship" icon={TrendingUp} tone="good" onClick={() => setView('improving')} />
        <Kpi label="Declining" value={students.filter(views.declining).length} hint="Readiness or scores falling" icon={AlertTriangle} tone="bad" onClick={() => setView('declining')} />
        <Kpi
          label="Open interventions"
          value={interventions.filter((i) => i.status !== 'Completed').length}
          hint={`${interventions.filter((i) => i.overdue).length} follow-up(s) overdue`}
          icon={LifeBuoy}
          tone="warn"
          onClick={() => setIvView('open')}
        />
      </div>

      <Panel
        title="Student progress"
        actions={<SearchInput value={q} onChange={setQ} placeholder="Search student, roll no…" />}
      >
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { id: 'all', label: 'All' },
            { id: 'support', label: 'Needs support' },
            { id: 'declining', label: 'Declining' },
            { id: 'improving', label: 'Improving' },
            { id: 'ontrack', label: 'On track' },
          ].map((o) => ({ ...o, count: students.filter(views[o.id]).length }))}
        />
        {shown.length === 0 ? (
          <Empty>No students in this view.</Empty>
        ) : (
          <ListView items={shown} accessors={{ student: (s: any) => s.name, readiness: (s: any) => s.readiness, since: (s: any) => s.readinessSinceMentorship?.delta }}>
            {(lv) => (
              <>
          <Table
            head={
              <>
                <SortTh label="Student" column="student" sort={lv.sort} onSort={lv.toggle} />
                <SortTh label="Readiness" column="readiness" sort={lv.sort} onSort={lv.toggle} />
                <SortTh label="Since mentorship" column="since" sort={lv.sort} onSort={lv.toggle} />
                <Th>Last change</Th>
                <Th>Assessments (first → latest)</Th>
                <Th>Task completion (before → after)</Th>
                <Th>Skills</Th>
                <Th>Status</Th>
                <Th />
              </>
            }
          >
            {lv.items.map((s) => (
              <tr key={s.id} className={s.needsSupport ? 'bg-amber-500/5' : ''}>
                <Td>
                  <StudentLink id={s.id} name={s.name} />
                  <div className="text-[10.5px] text-[#7E746A]">
                    {s.rollNo} • {s.branch}
                  </div>
                </Td>
                <Td className="min-w-[110px]">
                  <Meter value={s.readiness} />
                </Td>
                <Td>
                  <Change c={s.readinessSinceMentorship} empty="No baseline yet" />
                </Td>
                <Td>
                  <Change c={s.readinessChange} showValues={false} empty="—" />
                </Td>
                <Td>
                  <Change c={s.assessmentChange} empty={s.latestAssessmentPct != null ? `One attempt: ${pctText(s.latestAssessmentPct)}` : 'No attempts'} />
                </Td>
                <Td>
                  <Change c={s.taskCompletionChange} empty={s.taskCompletionPct != null ? `${s.taskCompletionPct}% (no earlier tasks)` : 'No tasks'} />
                </Td>
                <Td>
                  <div>
                    <b>{s.verifiedSkills.length}</b> verified • <b>{s.pendingSkillVerifications}</b> pending
                  </div>
                  {(s.competencyCounts?.improved > 0 || s.competencyCounts?.declined > 0) && (
                    <div className="text-[10.5px] text-[#6A6158]">
                      {s.competencyCounts.improved} improved • {s.competencyCounts.declined} declined
                    </div>
                  )}
                </Td>
                <Td>
                  {s.interventionStatus ? (
                    <Pill tone="warn">Intervention: {s.interventionStatus}</Pill>
                  ) : s.needsSupport ? (
                    <Pill tone="bad" title={s.supportFlags.join(' • ')}>
                      Needs support
                    </Pill>
                  ) : (
                    <Pill tone="good">On track</Pill>
                  )}
                  {s.overdueTasks > 0 && <div className="text-[10.5px] text-rose-700 font-semibold mt-0.5">{s.overdueTasks} missed deadline(s)</div>}
                </Td>
                <Td>
                  <div className="flex gap-1.5">
                    <Button onClick={() => setOpenId(s.id)}>Details</Button>
                    {mentoring && (
                      <Button onClick={() => setCreating(s)} aria-label={`Open intervention for ${s.name}`}>
                        <LifeBuoy className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
              {lv.pager}
            </>
          )}
          </ListView>
        )}
      </Panel>

      <Panel
        title="Interventions"
        actions={
          <Segmented
            value={ivView}
            onChange={setIvView}
            options={[
              { id: 'open', label: 'Open', count: interventions.filter((i) => i.status !== 'Completed').length },
              { id: 'overdue', label: 'Follow-up overdue', count: interventions.filter((i) => i.overdue).length },
              { id: 'closed', label: 'Completed', count: interventions.filter((i) => i.status === 'Completed').length },
              { id: 'all', label: 'All', count: interventions.length },
            ]}
          />
        }
      >
        {ivShown.length === 0 ? <Empty>No interventions in this view.</Empty> : <InterventionList items={ivShown} showStudent onUpdate={mentoring ? setUpdating : undefined} />}
      </Panel>

      {openId != null && (
        <ProgressDetail
          studentId={openId}
          version={version}
          onClose={() => setOpenId(null)}
          onCreate={(st) => setCreating(st)}
          onUpdate={(iv) => setUpdating(iv)}
        />
      )}
      {creating && (
        <InterventionModal
          student={creating}
          onClose={() => setCreating(null)}
          onDone={refresh}
        />
      )}
      {updating && (
        <InterventionModal
          intervention={updating}
          onClose={() => setUpdating(null)}
          onDone={refresh}
        />
      )}
    </div>
  );
};

const InterventionList: React.FC<{ items: any[]; showStudent?: boolean; onUpdate?: (iv: any) => void }> = ({ items, showStudent, onUpdate }) => (
  <div className="space-y-2.5">
    {items.map((iv) => (
      <div key={iv.id} className={`p-3.5 rounded-xl border text-[11.5px] space-y-1.5 ${iv.overdue ? 'bg-rose-500/5 border-rose-600/30' : 'bg-[#F3EFE7] border-[#DFD7C8]'}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {showStudent && <StudentLink id={iv.student_id} name={iv.student_name} />}
            <b className="text-[#17151B]">{iv.reason}</b>
            <StatusPill status={iv.status} />
            <StatusPill status={iv.priority} />
            {!iv.mine && <Pill>Another mentor</Pill>}
          </div>
          <div className="flex items-center gap-2">
            <span className={iv.overdue ? 'text-rose-700 font-semibold' : 'text-[#6A6158]'}>
              Follow-up {fmtDate(iv.follow_up_date, false)}
              {iv.overdue && ' (overdue)'}
            </span>
            {onUpdate && iv.status !== 'Completed' && <Button onClick={() => onUpdate(iv)}>Update</Button>}
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <div>
            <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">Learning gaps</div>
            {iv.learning_gaps || <Muted>—</Muted>}
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">Recommended actions</div>
            {iv.action_plan || <Muted>—</Muted>}
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">Mentor observations</div>
            {iv.observations || <Muted>—</Muted>}
          </div>
        </div>
        {iv.outcome_notes && <div className="text-[#4A433C]">Outcome: {iv.outcome_notes}</div>}
        <div className="flex flex-wrap items-center gap-2 text-[#6A6158]">
          Readiness at opening {pctText(iv.readiness_before)}
          {iv.readinessChange && (
            <>
              {' '}
              → {pctText(iv.readiness_after)} <TrendPill trend={iv.readinessChange.direction} delta={iv.readinessChange.delta} />
            </>
          )}
          {iv.history?.length > 0 && <span>• {iv.history.length} update(s), last {relative(iv.history[iv.history.length - 1].at)}</span>}
        </div>
        {iv.history?.length > 1 && (
          <details>
            <summary className="cursor-pointer text-brand-ink font-semibold">History</summary>
            <ul className="mt-1.5 space-y-1 border-l-2 border-[#DFD7C8] pl-3">
              {iv.history.map((h: any, i: number) => (
                <li key={i}>
                  <span className="text-[#7E746A]">{fmtDate(h.at)}</span> • {h.by} • <b>{h.status}</b>
                  {h.note && ` — ${h.note}`}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    ))}
  </div>
);

// ------------------------------------------------------------------------------------------------------------------
// one student's progress record
// ------------------------------------------------------------------------------------------------------------------
const CHANGE_LABEL: Record<string, { label: string; tone: 'good' | 'bad' | 'neutral' | 'info' }> = {
  improved: { label: 'Improved', tone: 'good' },
  declined: { label: 'Declined', tone: 'bad' },
  unchanged: { label: 'Unchanged', tone: 'neutral' },
  new: { label: 'New', tone: 'info' },
  removed: { label: 'Removed', tone: 'neutral' },
};

const skillText = (v: any) => (v ? [v.state, v.proficiency].filter(Boolean).join(' • ') : '—');

const ProgressDetail: React.FC<{
  studentId: number;
  version: number;
  onClose: () => void;
  onCreate: (st: any) => void;
  onUpdate: (iv: any) => void;
}> = ({ studentId, version, onClose, onCreate, onUpdate }) => {
  const { navigate, can } = useMentor();
  const mentoring = can('mentorship');
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/mentor/progress/${studentId}`), [studentId, version]);
  const chart = useMemo(
    () =>
      (data?.history || []).map((h: any) => ({
        at: fmtDate(h.at, false),
        readiness: h.readiness,
        assessment: h.assessmentPct,
        tasks: h.taskCompletionPct,
        source: h.source,
      })),
    [data],
  );
  const st = data?.student;
  const cur = data?.current;
  const cmp = data?.comparisons;

  return (
    <SidePanel
      title={st ? `Progress: ${st.name}` : 'Progress'}
      subtitle={
        st && (
          <>
            {st.rollNo} • {st.branch} • CGPA {st.cgpa} • {st.backlogs} backlog(s)
            {cmp?.mentorshipStart && <span>• Mentoring since {fmtDate(cmp.mentorshipStart, false)}</span>}
            {!st.active && <Pill>Read-only: not actively allocated</Pill>}
          </>
        )
      }
      onClose={onClose}
      loading={loading && !data}
      error={error && !data ? error : null}
      onRetry={reload}
    >
      {data && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-2.5">
            <Fact label="Readiness">{pctText(cur.readiness)}</Fact>
            <Fact label="Verified skills">{cur.verifiedSkills.length}</Fact>
            <Fact label="Pending verifications">{cur.pendingVerifications.length + cur.openAttestations.length}</Fact>
            <Fact label="Latest assessment">{cur.assessments.length ? pctText(cur.assessments[cur.assessments.length - 1].machinePct) : '—'}</Fact>
            <Fact label="Task completion">{cur.tasks.total ? `${cur.tasks.completionPct}% (${cur.tasks.completed}/${cur.tasks.total})` : '—'}</Fact>
            <Fact label="Pending submissions">{cur.pendingSubmissions.length}</Fact>
            <Fact label="Missed deadlines">
              <span className={cur.missedDeadlines.length ? 'text-rose-700' : ''}>{cur.missedDeadlines.length}</span>
            </Fact>
          </div>
          {st.active && mentoring && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => onCreate({ id: st.id, name: st.name, supportFlags: data.summary?.supportFlags || [] })}>
                <LifeBuoy className="w-3.5 h-3.5" /> Open intervention
              </Button>
              <Button onClick={() => navigate('meetings', { studentId: st.id, compose: true })}>
                <Plus className="w-3.5 h-3.5" /> Schedule meeting
              </Button>
              <Button onClick={() => navigate('tasks', { studentId: st.id, compose: true })}>
                <ClipboardList className="w-3.5 h-3.5" /> Assign task
              </Button>
            </div>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Block icon={TrendingUp} title="Readiness: previous vs current">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">Since mentorship began</div>
                  <Change c={cmp.readiness.sinceMentorship} empty="No record from before mentorship" />
                  {cmp.readiness.sinceMentorship?.since && (
                    <Muted>
                      Baseline: {cmp.readiness.sinceMentorship.sourceLabel} on {fmtDate(cmp.readiness.sinceMentorship.since)}
                    </Muted>
                  )}
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">Since the last different score</div>
                  <Change c={cmp.readiness.previous} empty="Score has not changed since first recorded" />
                  {cmp.readiness.previous?.since && <Muted>Recorded {fmtDate(cmp.readiness.previous.since)}</Muted>}
                </div>
              </div>
              {chart.length > 1 ? (
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chart} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                      <CartesianGrid stroke="#E6DFD2" vertical={false} />
                      <XAxis dataKey="at" tick={{ fontSize: 10 }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} />
                      <Tooltip formatter={(v: any, n: any) => [v == null ? '—' : `${v}%`, n]} />
                      <Line type="monotone" name="Readiness" dataKey="readiness" stroke="var(--brand-accent)" strokeWidth={2} dot />
                      <Line type="monotone" name="Assessment avg" dataKey="assessment" stroke="#7c3aed" strokeWidth={1.5} dot={false} connectNulls />
                      <Line type="monotone" name="Task completion" dataKey="tasks" stroke="#0f766e" strokeWidth={1.5} dot={false} connectNulls />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <Muted>One recorded point so far: history builds up each time readiness is recalculated.</Muted>
              )}
              {cur.readinessComponents && (
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(cur.readinessComponents).map(([k, v]) => (
                    <Pill key={k}>
                      {k}: {String(v)}
                    </Pill>
                  ))}
                </div>
              )}
            </Block>

            <Block icon={BadgeCheck} title="Competency proficiency: before vs now">
              {cmp.competencies.baselineAt ? (
                <Muted>
                  Compared with the {cmp.competencies.baselineLabel?.toLowerCase()} record of {fmtDate(cmp.competencies.baselineAt, false)}.
                </Muted>
              ) : (
                <Muted>No earlier skill record: showing the current state only.</Muted>
              )}
              {cmp.competencies.items.length === 0 ? (
                <Muted>No skills recorded.</Muted>
              ) : (
                <div className="max-h-64 overflow-y-auto">
                  <Table
                    head={
                      <>
                        <Th>Skill</Th>
                        <Th>Before</Th>
                        <Th>Now</Th>
                        <Th>Change</Th>
                      </>
                    }
                  >
                    {cmp.competencies.items.map((c: any) => (
                      <tr key={c.name}>
                        <Td>{c.name}</Td>
                        <Td className="text-[#6A6158]">{skillText(c.before)}</Td>
                        <Td>{skillText(c.current)}</Td>
                        <Td>{c.change ? <Pill tone={CHANGE_LABEL[c.change]?.tone}>{CHANGE_LABEL[c.change]?.label || c.change}</Pill> : '—'}</Td>
                      </tr>
                    ))}
                  </Table>
                </div>
              )}
              {cmp.proficiencyEvents.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-brand-ink font-semibold">Proficiency decisions ({cmp.proficiencyEvents.length})</summary>
                  <ul className="mt-1.5 space-y-0.5">
                    {cmp.proficiencyEvents.map((e: any, i: number) => (
                      <li key={i}>
                        {fmtDate(e.created_at)} • {e.skill_name}: {e.event} at <b>{e.proficiency_level}</b>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {cur.pendingVerifications.length + cur.openAttestations.length > 0 && (
                <div>
                  Pending: {cur.pendingVerifications.map((p: any) => `${p.name} (${p.state})`).join(', ')}
                  {cur.openAttestations.map((a: any) => (
                    <button key={a.id} onClick={() => navigate('attestation', { requestId: a.id, status: 'all' })} className="ml-1.5 text-brand-ink font-semibold cursor-pointer">
                      {a.skill}: {a.status}
                    </button>
                  ))}
                </div>
              )}
            </Block>

            <Block icon={GraduationCap} title="Assessment performance">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">First vs latest attempt</div>
                  <Change c={cmp.assessments.machine.firstVsLatest} empty={cmp.assessments.machine.count ? 'Single attempt' : 'No attempts'} />
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">Earlier vs recent average</div>
                  <Change c={cmp.assessments.machine.earlierVsRecent} empty="Needs two attempts" />
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">Before vs during mentorship</div>
                  <Change c={cmp.assessments.beforeAfterMentorship} empty="No attempts on one side" />
                  <Muted>
                    {cmp.assessments.beforeAfterMentorship.beforeCount} before • {cmp.assessments.beforeAfterMentorship.afterCount} during
                  </Muted>
                </div>
              </div>
              {cur.assessments.length > 0 && (
                <Table
                  head={
                    <>
                      <Th>Attempt</Th>
                      <Th>Automated</Th>
                      <Th>Mentor mark</Th>
                      <Th>Result</Th>
                    </>
                  }
                >
                  {cur.assessments.map((a: any, i: number) => (
                    <tr key={a.id}>
                      <Td>
                        <button onClick={() => navigate('assessment', { attemptId: a.id, status: 'all' })} className="text-brand-ink font-semibold cursor-pointer">
                          #{i + 1} {a.driveTitle || 'Mock drive'}
                        </button>
                        <div className="text-[10.5px] text-[#7E746A]">{fmtDate(a.at, false)}</div>
                      </Td>
                      <Td>{pctText(a.machinePct)}</Td>
                      <Td>{pctText(a.mentorPct)}</Td>
                      <Td>{a.finalResult ? <StatusPill status={a.finalResult} /> : <Muted>Not reviewed</Muted>}</Td>
                    </tr>
                  ))}
                </Table>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">Interview reports ({cmp.interviews.count})</div>
                  <Change c={cmp.interviews.firstVsLatest} empty={cmp.interviews.count ? 'Single report' : 'None yet'} />
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">Walkthrough / viva attempts</div>
                  {cur.vivaAttempts.length === 0 ? (
                    <Muted>None yet</Muted>
                  ) : (
                    cur.vivaAttempts.map((v: any) => (
                      <div key={v.id}>
                        {v.subject_label} #{v.attempt_no}: <b>{pctText(v.score_pct)}</b> {v.outcome && <StatusPill status={v.outcome} />}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </Block>

            <Block icon={ClipboardList} title="Tasks: before vs after mentorship">
              <div className="grid grid-cols-2 gap-3">
                {(['before', 'after'] as const).map((k) => (
                  <div key={k} className="p-2.5 rounded-lg bg-[#F3EFE7]">
                    <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">{k === 'before' ? 'Before mentorship' : 'Since mentorship'}</div>
                    {cmp.tasks[k].total ? (
                      <>
                        <b>{cmp.tasks[k].completionPct}%</b> completed ({cmp.tasks[k].completed}/{cmp.tasks[k].total})
                        <div className="text-[#6A6158]">On time: {pctText(cmp.tasks[k].onTimePct)}</div>
                      </>
                    ) : (
                      <Muted>No tasks</Muted>
                    )}
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-3">
                <span>
                  Completion: <Change c={cmp.tasks.completion} empty="No comparison" />
                </span>
                <span>
                  On-time: <Change c={cmp.tasks.onTime} empty="No comparison" />
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">Pending submissions ({cur.pendingSubmissions.length})</div>
                  {cur.pendingSubmissions.length === 0 ? (
                    <Muted>None</Muted>
                  ) : (
                    cur.pendingSubmissions.map((t: any) => (
                      <div key={t.id}>
                        {t.title} <span className="text-[#7E746A]">• submitted {relative(t.submittedAt)}</span>
                      </div>
                    ))
                  )}
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">
                    Missed deadlines ({cur.missedDeadlines.length}) • late submissions {cur.lateSubmissions}
                  </div>
                  {cur.missedDeadlines.length === 0 ? (
                    <Muted>None</Muted>
                  ) : (
                    cur.missedDeadlines.map((t: any) => (
                      <div key={t.id} className="text-rose-700">
                        {t.title} • due {fmtDate(t.dueDate, false)}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </Block>

            <Block icon={Activity} title="Mentorship activity">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <Fact label="Meetings held">{cur.activity.meetingsCompleted}</Fact>
                <Fact label="Scheduled">{cur.activity.meetingsScheduled}</Fact>
                <Fact label="Missed">{cur.activity.meetingsMissed}</Fact>
                <Fact label="Pending follow-ups">{cur.activity.pendingFollowUps}</Fact>
                <Fact label="Tasks assigned by you">{cur.activity.tasksAssigned}</Fact>
                <Fact label="Feedback given">{cur.activity.feedbackGiven}</Fact>
                <Fact label="Assessment reviews">{cur.activity.assessmentReviews}</Fact>
                <Fact label="Viva attempts">{cur.activity.vivaAttempts}</Fact>
              </div>
              <Muted>
                Last meeting {cur.activity.lastMeeting ? fmtDate(cur.activity.lastMeeting) : 'none'} • last interaction{' '}
                {cur.activity.lastInteraction ? relative(cur.activity.lastInteraction) : 'none'}
              </Muted>
            </Block>

            <Block icon={MessageSquare} title={`Feedback history (${cur.feedback.length})`}>
              {cur.feedback.length === 0 ? (
                <Muted>You have not recorded feedback for this student.</Muted>
              ) : (
                <div className="max-h-64 overflow-y-auto space-y-2">
                  {cur.feedback.map((f: any) => (
                    <div key={f.id} className="p-2.5 rounded-lg bg-[#F3EFE7]">
                      <div className="flex flex-wrap items-center gap-2">
                        <b>{f.category}</b>
                        {f.rating != null && <Pill>{f.rating}/5</Pill>}
                        {!f.shared_with_student && <Pill>Private</Pill>}
                        <span className="text-[#7E746A]">{fmtDate(f.created_at)}</span>
                      </div>
                      {f.strengths && <div>Strengths: {f.strengths}</div>}
                      {f.improvements && <div>Improve: {f.improvements}</div>}
                      {f.comments && <div className="text-[#4A433C]">{f.comments}</div>}
                    </div>
                  ))}
                </div>
              )}
            </Block>
          </div>

          <Block
            icon={HeartHandshake}
            title={`Interventions (${cur.interventions.length})`}
            right={
              st.active && (
                <Button onClick={() => onCreate({ id: st.id, name: st.name, supportFlags: data.summary?.supportFlags || [] })}>
                  <Plus className="w-3.5 h-3.5" /> New
                </Button>
              )
            }
          >
            {data.summary?.supportFlags?.length > 0 && <div className="text-amber-900">Signals: {data.summary.supportFlags.join(' • ')}</div>}
            {cur.interventions.length === 0 ? <Muted>No interventions recorded.</Muted> : <InterventionList items={cur.interventions} onUpdate={st.active && mentoring ? onUpdate : undefined} />}
          </Block>

          {data.history.length > 0 && (
            <Block icon={History} title={`Recorded history (${data.history.length})`}>
              <div className="max-h-56 overflow-y-auto">
                <Table
                  head={
                    <>
                      <Th>When</Th>
                      <Th>Source</Th>
                      <Th>Readiness</Th>
                      <Th>Verified / pending</Th>
                      <Th>Assessment avg</Th>
                      <Th>Tasks</Th>
                    </>
                  }
                >
                  {[...data.history].reverse().map((h: any, i: number) => (
                    <tr key={i}>
                      <Td>{fmtDate(h.at)}</Td>
                      <Td>{h.source}</Td>
                      <Td>{pctText(h.readiness)}</Td>
                      <Td>
                        {h.verified ?? '—'} / {h.pending ?? '—'}
                      </Td>
                      <Td>{pctText(h.assessmentPct)}</Td>
                      <Td>{pctText(h.taskCompletionPct)}</Td>
                    </tr>
                  ))}
                </Table>
              </div>
            </Block>
          )}
        </div>
      )}
    </SidePanel>
  );
};

// ------------------------------------------------------------------------------------------------------------------
// intervention create / update
// ------------------------------------------------------------------------------------------------------------------
const InterventionModal: React.FC<{ student?: any; intervention?: any; onClose: () => void; onDone: () => void }> = ({ student, intervention, onClose, onDone }) => {
  const [form, setForm] = useState({
    reason: student?.supportFlags?.[0] || '',
    learningGaps: intervention?.learning_gaps || '',
    actionPlan: intervention?.action_plan || '',
    observations: intervention?.observations || '',
    priority: 'Medium',
    status: intervention?.status || 'Pending',
    followUpDate: intervention?.follow_up_date?.slice(0, 10) || todayIso(7),
    outcomeNotes: '',
  });
  const { busy, error, run } = useSubmit();
  const set = (k: string, v: any) => setForm({ ...form, [k]: v });
  const closing = intervention && form.status === 'Completed';
  return (
    <Modal title={intervention ? `Update intervention: ${intervention.student_name}` : `Open intervention: ${student.name}`} onClose={onClose} wide>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await run(() =>
            intervention ? post(`/api/mentor/interventions/${intervention.id}`, form, 'PUT') : post('/api/mentor/interventions', { ...form, studentId: student.id }),
          );
          if (ok) {
            onClose();
            onDone();
          }
        }}
      >
        {intervention ? (
          <div className="p-2.5 rounded-lg bg-[#F3EFE7] text-[11.5px]">
            <b>{intervention.reason}</b> • opened {fmtDate(intervention.created_at, false)} at readiness {pctText(intervention.readiness_before)}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Field label="Reason for intervention" className="md:col-span-2">
              <input required value={form.reason} onChange={(e) => set('reason', e.target.value)} className={inputClass} maxLength={300} />
            </Field>
            <Field label="Priority">
              <select value={form.priority} onChange={(e) => set('priority', e.target.value)} className={inputClass}>
                {['Low', 'Medium', 'High'].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </Field>
          </div>
        )}
        {student?.supportFlags?.length > 1 && !intervention && <Muted>Signals on record: {student.supportFlags.join(' • ')}</Muted>}
        <Field label="Identified learning gaps">
          <textarea required={!intervention} rows={3} value={form.learningGaps} onChange={(e) => set('learningGaps', e.target.value)} className={inputClass} />
        </Field>
        <Field label="Recommended actions">
          <textarea required={!intervention} rows={3} value={form.actionPlan} onChange={(e) => set('actionPlan', e.target.value)} className={inputClass} />
        </Field>
        <Field label="Mentor observations" hint="Kept inside the mentor workspace.">
          <textarea rows={2} value={form.observations} onChange={(e) => set('observations', e.target.value)} className={inputClass} />
        </Field>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Status">
            <select value={form.status} onChange={(e) => set('status', e.target.value)} className={inputClass}>
              {(intervention ? ['Pending', 'In Progress', 'Completed'] : ['Pending', 'In Progress']).map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </Field>
          <Field label="Follow-up date">
            <input required type="date" min={intervention ? undefined : todayIso()} value={form.followUpDate} onChange={(e) => set('followUpDate', e.target.value)} className={inputClass} />
          </Field>
        </div>
        {intervention && (
          <Field label={closing ? 'Outcome (required to complete)' : 'Progress note'}>
            <textarea required={closing} rows={3} value={form.outcomeNotes} onChange={(e) => set('outcomeNotes', e.target.value)} className={inputClass} />
          </Field>
        )}
        {intervention && <Muted>Saving recalculates readiness from the student's records and stores the change against the opening score.</Muted>}
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel={intervention ? (closing ? 'Complete intervention' : 'Save update') : 'Open intervention'} />
      </form>
    </Modal>
  );
};
