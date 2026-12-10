import React, { useMemo, useState } from 'react';
import { UserCheck } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, useApi } from '../../../components/admin/ui';
import { MentorAllocationManager } from '../../../components/MentorAllocationManager';
import { Filter, ListView, Meter, Pill, SearchInput, Segmented, SortTh, StatusPill, Table, Td, Th, fmtDate } from '../../mentor/ui';
import { AssignMentorModal } from '../actions';
import { ExportButtons, Note, Select, Stat, fmt, useDept } from '../shared';

/** Mentor coordination for the department: workload, pending work, students still without a mentor (with ranked
 *  recommendations), the shared allocation manager (department-scoped by the backend) and the allocation history. */
export const MentorsPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { refreshKey, notify, bump } = useDept();
  const [tab, setTab] = useState<string>(filter.tab === 'needs' ? 'needs' : filter.tab || 'coordination');
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/dept/mentors'), [refreshKey]);
  const students = useApi<any>(() => apiRequest('/api/dept/students'), [refreshKey]);
  if (loading && !data) return <Loading label="Loading mentor coordination…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const sm = data.summary;
  const legacyStudents = (students.data?.students || []).map((x: any) => ({
    id: x.id, name: x.name, roll_no: x.rollNo, branch: x.branch, batch_year: x.batchYear, readiness_score: x.readiness,
  }));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
        <Stat label="Mentors involved" value={sm.mentors} />
        <Stat label="Students with a mentor" value={sm.studentsWithMentor} />
        <Stat label="Students without a mentor" value={sm.studentsWithoutMentor} hint={`${sm.flaggedWithoutMentor} of them flagged`} />
        <Stat label="Students with several mentors" value={sm.multiMentorStudents} />
        <Stat label="Pending mentor activities" value={sm.pendingActivities} hint="attestations, vivas, reviews, assessments, overdue follow-ups" />
        <Stat label="Recommendations awaiting T&P" value={sm.pendingRecommendations} />
      </div>
      <Panel
        title={<><UserCheck className="w-4 h-4 text-brand" /> Mentor coordination — {data.department}</>}
        actions={<ExportButtons report="mentors" label="Mentor report" />}
      >
        <Note>{data.policy.rule} {data.policy.canAssignDirectly ? '' : 'Direct assignment is currently disabled by college policy — every choice is sent as a recommendation.'}</Note>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { id: 'coordination', label: 'Mentors & workload', count: data.mentors.length },
            { id: 'needs', label: 'Needs a mentor', count: data.needsMentor.length },
            { id: 'allocations', label: 'Allocations' },
            { id: 'history', label: 'History', count: data.history.length },
          ]}
        />
        {tab === 'coordination' && <MentorTable mentors={data.mentors} />}
        {tab === 'needs' && <NeedsMentor rows={data.needsMentor} />}
        {tab === 'allocations' &&
          (students.loading && !students.data ? (
            <Loading label="Loading students…" />
          ) : (
            <MentorAllocationManager students={legacyStudents} onMessage={(m) => notify(m)} onChanged={() => bump()} />
          ))}
        {tab === 'history' && <History rows={data.history} />}
      </Panel>
    </div>
  );
};

const MentorTable: React.FC<{ mentors: any[] }> = ({ mentors }) => {
  const { openStudent } = useDept();
  const [type, setType] = useState('ALL');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const types = Array.from(new Set<string>(mentors.map((m) => m.type).filter(Boolean)));
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return mentors.filter((m) => (type === 'ALL' || m.type === type) && (!t || `${m.name} ${(m.skills || []).join(' ')}`.toLowerCase().includes(t)));
  }, [mentors, type, q]);
  const pendingTotal = (m: any) => m.pending.attestations + m.pending.vivas + m.pending.taskReviews + m.pending.assessments + m.pending.overdueFollowUps;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <SearchInput value={q} onChange={setQ} placeholder="Mentor or skill…" />
        <Select label="Mentor type" value={type} onChange={setType} options={[{ value: 'ALL', label: 'All mentor types' }, ...types.map((t) => ({ value: t, label: t }))]} />
      </div>
      {rows.length === 0 ? (
        <Empty>No mentors match. Mentors are added by the T&amp;P cell / College Admin.</Empty>
      ) : (
        <ListView items={rows} accessors={{ name: (m: any) => m.name, workload: (m: any) => m.workloadPct, dept: (m: any) => m.deptStudents, pending: pendingTotal }} initialSort={{ key: 'pending', dir: 'desc' }} pageSize={15}>
          {({ items, pager, sort, toggle }) => (
            <>
              <Table
                head={
                  <>
                    <SortTh label="Mentor" column="name" sort={sort} onSort={toggle} />
                    <Th>Type</Th>
                    <SortTh label="Workload" column="workload" sort={sort} onSort={toggle} />
                    <SortTh label="Our students" column="dept" sort={sort} onSort={toggle} />
                    <SortTh label="Pending work" column="pending" sort={sort} onSort={toggle} />
                    <Th>Skills</Th>
                    <Th></Th>
                  </>
                }
              >
                {items.map((m: any) => (
                  <React.Fragment key={m.id}>
                    <tr>
                      <Td><b>{m.name}</b><div className="text-[10px] text-[#7E746A]">{fmt(m.department)} · {fmt(m.email)}</div></Td>
                      <Td>{m.type}{m.assignableByMe ? <div><Pill tone="good">you can assign</Pill></div> : <div><Pill>recommend only</Pill></div>}</Td>
                      <Td className="min-w-[120px]"><Meter value={m.workloadPct} /><div className="text-[10px]">{m.activeTotal}/{m.capacity} · {m.capacityLeft} free</div></Td>
                      <Td>{m.deptStudents}</Td>
                      <Td className="text-[10.5px]">
                        {pendingTotal(m) === 0 ? 'None' : (
                          <>
                            {m.pending.attestations > 0 && <div>{m.pending.attestations} attestation(s)</div>}
                            {m.pending.vivas > 0 && <div>{m.pending.vivas} viva / walkthrough(s)</div>}
                            {m.pending.taskReviews > 0 && <div>{m.pending.taskReviews} task review(s)</div>}
                            {m.pending.assessments > 0 && <div>{m.pending.assessments} assessment evaluation(s)</div>}
                            {m.pending.overdueFollowUps > 0 && <div className="text-rose-700">{m.pending.overdueFollowUps} overdue follow-up(s)</div>}
                          </>
                        )}
                      </Td>
                      <Td className="text-[10.5px] max-w-[200px]">{(m.skills || []).join(', ') || '—'}</Td>
                      <Td><Button onClick={() => setOpen(open === m.id ? null : m.id)} disabled={!m.students.length}>{open === m.id ? 'Hide' : 'Students'}</Button></Td>
                    </tr>
                    {open === m.id && (
                      <tr>
                        <td colSpan={7} className="p-2 bg-[#F3EFE7]/60">
                          <Table head={<><Th>Student</Th><Th>Type</Th><Th>Focus</Th><Th>Status</Th><Th>Follow-up</Th><Th>Readiness at start → now</Th></>}>
                            {m.students.map((x: any) => (
                              <tr key={x.allocationId}>
                                <Td><button className="font-semibold hover:underline cursor-pointer" onClick={() => openStudent(x.studentId)}>{x.name}</button></Td>
                                <Td>{x.allocationType}</Td>
                                <Td>{fmt(x.focus)}</Td>
                                <Td><StatusPill status={x.status} /></Td>
                                <Td>{fmtDate(x.followUp, false)}</Td>
                                <Td>{x.readinessAtStart != null ? `${x.readinessAtStart}% → ` : ''}{x.readiness}%{x.readinessAtStart != null && <Delta v={x.readiness - x.readinessAtStart} />}</Td>
                              </tr>
                            ))}
                          </Table>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </Table>
              {pager}
            </>
          )}
        </ListView>
      )}
    </>
  );
};

const Delta: React.FC<{ v: number }> = ({ v }) => {
  const r = Math.round(v * 10) / 10;
  if (!r) return null;
  return <span className={`ml-1 font-semibold ${r > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>({r > 0 ? '+' : ''}{r})</span>;
};

const NeedsMentor: React.FC<{ rows: any[] }> = ({ rows }) => {
  const { openStudent } = useDept();
  const [q, setQ] = useState('');
  const [assign, setAssign] = useState<{ student: any; mentor?: any } | null>(null);
  const list = rows.filter((r) => !q || r.name.toLowerCase().includes(q.trim().toLowerCase()));
  if (!rows.length) return <Empty>Every student in the department has at least one mentor.</Empty>;
  return (
    <>
      <SearchInput value={q} onChange={setQ} placeholder="Student…" />
      <Note>Ranked by skill overlap with the student's gaps, then same department, then spare capacity. Flagged students are listed first.</Note>
      <ListView items={list} pageSize={12}>
        {({ items, pager }) => (
          <>
            <div className="grid md:grid-cols-2 gap-3">
              {items.map((r: any) => (
                <div key={r.studentId} className="p-3 rounded-xl border border-[#DFD7C8] bg-white/60 space-y-2 text-[11.5px]">
                  <div className="flex justify-between gap-2">
                    <button className="font-bold hover:underline cursor-pointer" onClick={() => openStudent(r.studentId)}>{r.name}</button>
                    <span>Readiness {r.readiness}%</span>
                  </div>
                  {r.flags.length > 0 && <div className="flex flex-wrap gap-1">{r.flags.map((f: string) => <Pill key={f} tone="warn">{f}</Pill>)}</div>}
                  {r.recommendations.length === 0 ? (
                    <Note>No mentor with free capacity. Ask the T&amp;P cell to add capacity.</Note>
                  ) : (
                    r.recommendations.map((m: any) => (
                      <div key={m.mentorId} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#F3EFE7]/70">
                        <div>
                          <b>{m.name}</b> <span className="text-[10.5px]">({m.type}{m.department ? `, ${m.department}` : ''})</span>
                          <div className="text-[10px] text-[#7E746A]">{m.reason}</div>
                        </div>
                        <Button onClick={() => setAssign({ student: { id: r.studentId, name: r.name }, mentor: m })}>{m.assignableByMe ? 'Assign' : 'Recommend'}</Button>
                      </div>
                    ))
                  )}
                  <Button onClick={() => setAssign({ student: { id: r.studentId, name: r.name } })}>Choose another mentor…</Button>
                </div>
              ))}
            </div>
            {pager}
          </>
        )}
      </ListView>
      {assign && <AssignMentorModal student={assign.student} mentor={assign.mentor} onClose={() => setAssign(null)} onDone={() => setAssign(null)} />}
    </>
  );
};

const History: React.FC<{ rows: any[] }> = ({ rows }) => {
  const { openStudent } = useDept();
  const [q, setQ] = useState('');
  const list = rows.filter((h) => !q || `${h.student} ${h.mentor} ${h.event}`.toLowerCase().includes(q.trim().toLowerCase()));
  if (!rows.length) return <Empty>No mentor allocation history yet.</Empty>;
  return (
    <>
      <SearchInput value={q} onChange={setQ} placeholder="Student, mentor or event…" />
      <ListView items={list} pageSize={20}>
        {({ items, pager }) => (
          <>
            <Table head={<><Th>When</Th><Th>Student</Th><Th>Mentor</Th><Th>Event</Th><Th>Note</Th><Th>By</Th><Th>Now</Th></>}>
              {items.map((h: any, i: number) => (
                <tr key={`${h.allocationId}-${i}`}>
                  <Td>{fmtDate(h.at)}</Td>
                  <Td><button className="hover:underline cursor-pointer" onClick={() => openStudent(h.studentId)}>{h.student}</button></Td>
                  <Td>{h.mentor}<div className="text-[10px] text-[#7E746A]">{h.mentorType}</div></Td>
                  <Td>{fmt(h.event)}</Td>
                  <Td className="max-w-[260px]">{fmt(h.note)}</Td>
                  <Td>{fmt(h.by)}</Td>
                  <Td><StatusPill status={h.status} /></Td>
                </tr>
              ))}
            </Table>
            {pager}
          </>
        )}
      </ListView>
    </>
  );
};
