import React, { useMemo, useState } from 'react';
import {
  AlarmClock,
  AlertTriangle,
  Award,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  HeartHandshake,
  ListChecks,
  UserCheck,
  Users,
  Video,
} from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Empty, ErrorNote, Loading, Panel, useApi } from '../../../components/admin/ui';
import {
  Filter,
  Kpi,
  Meter,
  Pill,
  SearchInput,
  Segmented,
  StudentLink,
  StudentSummary,
  Table,
  Td,
  Th,
  fmtDate,
  relative,
  useMentor,
  SortDir,
  SortSelect,
  SortTh,
  usePaged,
  useSort,
} from '../ui';

const ACTION_LABELS: Record<string, string> = {
  attestation: 'Attestations',
  assessment: 'Assessments',
  interview: 'Interviews',
  submission: 'Submissions',
  deadline: 'Missed deadlines',
  viva: 'Vivas',
  follow_up: 'Follow-ups',
  declining: 'Declining',
  feedback: 'Feedback',
};

export const DashboardPage: React.FC<{ filter: Filter }> = () => {
  const { navigate } = useMentor();
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/dashboard'), [], 60000);
  const [kind, setKind] = useState('all');

  if (loading && !data) return <Loading label="Loading mentor workspace…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const { kpis, mentor } = data;
  const actions = data.actionCentre.filter((a: any) => kind === 'all' || a.kind === kind);
  const kinds = Array.from(new Set<string>(data.actionCentre.map((a: any) => a.kind)));

  return (
    <div className="space-y-6">
      <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-base font-bold text-[#17151B]">Welcome back, {mentor.name}</div>
          <div className="text-[11.5px] text-[#6A6158]">
            {mentor.mentorType} • {mentor.department || 'No department set'} • {mentor.officeHours ? `Office hours: ${mentor.officeHours}` : 'Office hours not set'}
          </div>
        </div>
        <div className="min-w-[220px]">
          <div className="text-[11px] text-[#6A6158] mb-1">
            Workload: {mentor.activeStudents} of {mentor.maxCapacity} students
          </div>
          <Meter value={mentor.workloadPct} />
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
        <Kpi label="Assigned students" value={kpis.totalAssigned} hint="All allocations, incl. completed" icon={Users} onClick={() => navigate('students', { include: 'all' })} />
        <Kpi label="Under mentorship" value={kpis.underMentorship} hint="Active allocations" icon={UserCheck} tone="good" onClick={() => navigate('students')} />
        <Kpi label="Pending attestations" value={kpis.pendingAttestations} hint="Awaiting your decision" icon={ClipboardCheck} tone={kpis.pendingAttestations ? 'warn' : 'neutral'} onClick={() => navigate('attestation', { status: 'pending' })} />
        <Kpi label="Assessments to evaluate" value={kpis.assessmentsAwaiting} hint="Mock tests & interviews" icon={Award} tone={kpis.assessmentsAwaiting ? 'warn' : 'neutral'} onClick={() => navigate('assessment', { status: 'pending' })} />
        <Kpi label="Active mentorship tasks" value={kpis.activeTasks} hint="Assigned by you, open" icon={ListChecks} tone="info" onClick={() => navigate('tasks', { status: 'active', mine: true })} />
        <Kpi label="Submissions to review" value={kpis.submissionsAwaiting} hint="Submitted or under review" icon={FileCheck2} tone={kpis.submissionsAwaiting ? 'warn' : 'neutral'} onClick={() => navigate('tasks', { status: 'review' })} />
        <Kpi label="Overdue learning tasks" value={kpis.overdueTasks} hint="Past due date, not submitted" icon={AlarmClock} tone={kpis.overdueTasks ? 'bad' : 'neutral'} onClick={() => navigate('tasks', { status: 'overdue' })} />
        <Kpi label="Upcoming vivas" value={kpis.upcomingVivas} hint="Walkthroughs & vivas" icon={Video} tone="info" onClick={() => navigate('walkthrough', { status: 'scheduled' })} />
        <Kpi label="Upcoming meetings" value={kpis.upcomingMeetings} hint="Scheduled with students" icon={CalendarClock} tone="info" onClick={() => navigate('meetings', { view: 'upcoming' })} />
        <Kpi label="Pending follow-ups" value={kpis.pendingFollowUps} hint="Open meeting follow-ups" icon={HeartHandshake} tone={kpis.pendingFollowUps ? 'warn' : 'neutral'} onClick={() => navigate('meetings', { view: 'followups' })} />
        <Kpi label="Need extra support" value={kpis.needsSupport} hint="Low readiness, backlogs, overdue…" icon={AlertTriangle} tone={kpis.needsSupport ? 'bad' : 'neutral'} onClick={() => navigate('progress', { filter: 'support' })} />
        <Kpi label="Completed this week" value={kpis.completedThisWeek} hint="Your recorded activities" icon={CheckCircle2} tone="good" onClick={() => navigate('history', { range: '7' })} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Panel
          className="xl:col-span-2"
          title={
            <>
              Pending action centre <Pill tone={data.actionCentre.length ? 'warn' : 'good'}>{data.actionCentre.length}</Pill>
            </>
          }
        >
          {kinds.length > 1 && (
            <Segmented
              value={kind}
              onChange={setKind}
              options={[
                { id: 'all', label: 'All', count: data.actionCentre.length },
                ...kinds.map((k) => ({ id: k, label: ACTION_LABELS[k] || k, count: data.actionCentre.filter((a: any) => a.kind === k).length })),
              ]}
            />
          )}
          {actions.length === 0 ? (
            <Empty>Nothing needs your attention right now.</Empty>
          ) : (
            <ul className="divide-y divide-[#DFD7C8] rounded-xl border border-[#DFD7C8] overflow-hidden max-h-[460px] overflow-y-auto">
              {actions.map((a: any, i: number) => (
                <li key={i} className="flex items-center justify-between gap-3 px-3 py-2.5 bg-[#FFFAF4] hover:bg-[#F3EFE7]">
                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold text-[#17151B] truncate flex items-center gap-1.5">
                      {a.severity === 'high' && <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />}
                      {a.title}
                    </div>
                    <div className="text-[11px] text-[#6A6158] truncate">{a.detail}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Pill tone={a.severity === 'high' ? 'bad' : 'info'}>{ACTION_LABELS[a.kind] || a.kind}</Pill>
                    <button
                      onClick={() => navigate(a.page, a.filter)}
                      className="px-2.5 py-1 rounded-lg bg-brand-accent text-brand-accent-on text-[11px] font-semibold cursor-pointer"
                    >
                      Open
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Coming up">
          {data.upcoming.length === 0 ? (
            <Empty>No meetings or vivas scheduled.</Empty>
          ) : (
            <ul className="space-y-2">
              {data.upcoming.map((u: any) => (
                <li key={`${u.type}${u.id}`}>
                  <button
                    onClick={() => navigate(u.type === 'meeting' ? 'meetings' : 'walkthrough', u.type === 'meeting' ? { view: 'upcoming' } : { status: 'scheduled' })}
                    className="w-full text-left p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] hover:border-brand cursor-pointer"
                  >
                    <div className="flex justify-between gap-2 text-[11px]">
                      <Pill tone="info">{u.type}</Pill>
                      <span className="text-[#6A6158]">{relative(u.at)}</span>
                    </div>
                    <div className="text-[12px] font-semibold text-[#17151B] mt-1">{u.title}</div>
                    <div className="text-[11px] text-[#6A6158]">
                      {u.studentName} • {fmtDate(u.at)}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Recently active students" actions={<button onClick={() => navigate('students')} className="text-[11px] font-semibold text-brand-ink cursor-pointer">View all →</button>}>
        {data.recentStudents.length === 0 ? (
          <Empty>No students are allocated to you yet. The T&P cell assigns students under Mentor Allocation.</Empty>
        ) : (
          <StudentTable students={data.recentStudents} />
        )}
      </Panel>

      <Panel title="Recent mentor activity" actions={<button onClick={() => navigate('history')} className="text-[11px] font-semibold text-brand-ink cursor-pointer">Full history →</button>}>
        {data.recentActivity.length === 0 ? (
          <Empty>No recorded activity yet.</Empty>
        ) : (
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {data.recentActivity.slice(0, 8).map((a: any) => (
              <li key={a.id} className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] text-[11.5px] flex justify-between gap-2">
                <span className="font-semibold text-[#17151B]">{humanAction(a.action)}</span>
                <span className="text-[#6A6158] shrink-0">{fmtDate(a.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
};

export function humanAction(action: string): string {
  return action
    .replace(/^MENTOR_/, '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}

const STATUS_TONE: Record<string, 'good' | 'warn' | 'bad' | 'neutral' | 'info'> = {
  'On track': 'good',
  'Needs support': 'bad',
  Intervention: 'warn',
  Paused: 'neutral',
  Completed: 'info',
  Reassigned: 'neutral',
};

const Assignments: React.FC<{ s: StudentSummary }> = ({ s }) => (
  <div className="space-y-0.5 max-w-[220px]">
    {s.assignments.length ? (
      s.assignments.map((a) => (
        <div key={a.id} className="text-[11px]">
          <Pill tone="info">{a.type}</Pill> <span className="text-[#2D2824]">{a.focus || '—'}</span>
        </div>
      ))
    ) : (
      <span className="text-[#7E746A]">{s.skillFocus || '—'}</span>
    )}
    {s.coMentors.length > 0 && (
      <div className="text-[10.5px] text-[#7E746A]" title={s.coMentors.map((c) => `${c.name} (${c.type}: ${c.focus || c.allocationType})`).join('\n')}>
        + {s.coMentors.map((c) => c.type).join(', ')}
      </div>
    )}
  </div>
);

const STUDENT_SORT: Record<string, (s: StudentSummary) => string | number | null> = {
  name: (s) => s.name,
  year: (s) => s.academicYear,
  readiness: (s) => s.readiness,
  verified: (s) => s.verifiedSkills.length,
  pending: (s) => s.pendingSkillVerifications,
  tasks: (s) => s.taskCompletionPct,
  assessment: (s) => s.latestAssessmentPct,
  interaction: (s) => s.lastInteraction,
  status: (s) => s.mentorshipStatus,
};

const StudentTable: React.FC<{
  students: StudentSummary[];
  detailed?: boolean;
  sort?: { key: string; dir: SortDir };
  onSort?: (key: string) => void;
}> = ({ students, detailed, sort, onSort }) => {
  const H = (label: string, column: string) =>
    sort && onSort ? <SortTh label={label} column={column} sort={sort} onSort={onSort} /> : <Th>{label}</Th>;
  return (
  <Table
    head={
      <>
        {H('Student', 'name')}
        {detailed && H('Year', 'year')}
        {detailed && <Th>Your role & focus</Th>}
        {H('Readiness', 'readiness')}
        {H('Verified competencies', 'verified')}
        {H('Pending verif.', 'pending')}
        {H('Tasks', 'tasks')}
        {H('Latest assessment', 'assessment')}
        {H('Last interaction', 'interaction')}
        {H('Mentorship status', 'status')}
      </>
    }
  >
    {students.map((s) => (
      <tr key={s.id} className="hover:bg-[#F3EFE7]">
        <Td>
          <StudentLink id={s.id} name={s.name} />
          <div className="text-[10.5px] text-[#7E746A]">
            {s.rollNo} • {s.branch} • CGPA {s.cgpa}
          </div>
        </Td>
        {detailed && (
          <Td>
            {s.academicYear || '—'}
            <div className="text-[10.5px] text-[#7E746A]">Batch {s.batchYear}</div>
          </Td>
        )}
        {detailed && (
          <Td>
            <div className="text-[11px] font-semibold text-[#2D2824] mb-0.5">{s.mentorCategory}</div>
            <Assignments s={s} />
          </Td>
        )}
        <Td>
          <Meter value={s.readiness} />
        </Td>
        <Td>
          <div className="flex flex-wrap gap-1 max-w-[220px]">
            {s.verifiedSkills.length ? s.verifiedSkills.slice(0, 4).map((v) => <Pill key={v} tone="good">✓ {v}</Pill>) : <span className="text-[#7E746A]">None</span>}
            {s.verifiedSkills.length > 4 && <Pill>+{s.verifiedSkills.length - 4}</Pill>}
          </div>
        </Td>
        <Td>
          {s.pendingSkillVerifications}
          {s.pendingAttestations > 0 && <div className="text-[10.5px] text-amber-800">{s.pendingAttestations} attestation(s)</div>}
        </Td>
        <Td>
          {s.activeTasks} active
          {s.submittedTasks > 0 && <div className="text-[10.5px] text-brand-ink font-semibold">{s.submittedTasks} to review</div>}
          {s.overdueTasks > 0 && <div className="text-[10.5px] text-rose-700 font-semibold">{s.overdueTasks} overdue</div>}
        </Td>
        <Td>
          {s.latestAssessmentPct == null ? '—' : `${s.latestAssessmentPct}%`}
          {s.declining && <div className="text-rose-700 text-[10.5px] font-semibold">↓ from {s.previousAssessmentPct}%</div>}
          {s.latestInterviewScore && <div className="text-[10.5px] text-[#7E746A]">Interview {s.latestInterviewScore}</div>}
        </Td>
        <Td>{s.lastInteraction ? relative(s.lastInteraction) : <span className="text-[#7E746A]">None yet</span>}</Td>
        <Td>
          <Pill tone={STATUS_TONE[s.mentorshipStatus] || 'neutral'} title={s.supportFlags.join(' • ') || s.interventionReason || ''}>
            {s.mentorshipStatus}
          </Pill>
        </Td>
      </tr>
    ))}
  </Table>
);
};

const StudentCards: React.FC<{ students: StudentSummary[] }> = ({ students }) => (
  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
    {students.map((s) => (
      <div key={s.id} className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2 text-[11.5px]">
        <div className="flex justify-between gap-2">
          <div>
            <StudentLink id={s.id} name={s.name} />
            <div className="text-[10.5px] text-[#7E746A]">
              {s.rollNo} • {s.branch} • {s.academicYear || `Batch ${s.batchYear}`}
            </div>
          </div>
          <Pill tone={STATUS_TONE[s.mentorshipStatus] || 'neutral'}>{s.mentorshipStatus}</Pill>
        </div>
        <Meter value={s.readiness} />
        <div>
          <span className="font-semibold">{s.mentorCategory}</span>
          <Assignments s={s} />
        </div>
        <div className="grid grid-cols-3 gap-1 text-center">
          {[
            ['Verified', s.verifiedSkills.length],
            ['Pending', s.pendingSkillVerifications],
            ['Active tasks', s.activeTasks],
            ['To review', s.submittedTasks],
            ['Assessment', s.latestAssessmentPct == null ? '—' : `${s.latestAssessmentPct}%`],
            ['Last contact', s.lastInteraction ? relative(s.lastInteraction) : '—'],
          ].map(([l, v]) => (
            <div key={String(l)} className="p-1.5 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">
              <div className="text-[9.5px] text-[#6A6158]">{l}</div>
              <div className="font-bold text-[#17151B] text-[11.5px]">{v}</div>
            </div>
          ))}
        </div>
        {s.supportFlags.length > 0 && <div className="text-[10.5px] text-amber-900">{s.supportFlags.join(' • ')}</div>}
      </div>
    ))}
  </div>
);

export const MyStudentsPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const [include, setInclude] = useState<string>(filter.include || 'active');
  const { data, error, loading, reload } = useApi<{ students: StudentSummary[] }>(
    () => apiRequest(`/api/mentor/students?include=${include}`),
    [include],
  );
  const [q, setQ] = useState('');
  const [branch, setBranch] = useState('');
  const [year, setYear] = useState('');
  const [view, setView] = useState<string>(filter.view || 'all');
  const [layout, setLayout] = useState<string>(() => (typeof window !== 'undefined' && localStorage.getItem('cp_mentor_students_layout')) || 'table');

  const students = data?.students || [];
  const branches = useMemo(() => Array.from(new Set(students.map((s) => s.branch))).sort(), [students]);
  const years = useMemo(() => Array.from(new Set(students.map((s) => s.academicYear).filter(Boolean) as string[])).sort(), [students]);
  const matchesView = (s: StudentSummary, v: string) =>
    v === 'all' ||
    (v === 'support' && s.needsSupport && s.allocationStatus === 'active') ||
    (v === 'pending' && s.pendingSkillVerifications > 0) ||
    (v === 'review' && s.submittedTasks > 0) ||
    (v === 'ontrack' && s.mentorshipStatus === 'On track');
  const filtered = students.filter((s) => {
    const text = `${s.name} ${s.rollNo} ${s.email} ${s.verifiedSkills.join(' ')} ${s.assignments.map((a) => a.focus).join(' ')}`.toLowerCase();
    return (!q || text.includes(q.toLowerCase())) && (!branch || s.branch === branch) && (!year || s.academicYear === year) && matchesView(s, view);
  });
  const { sorted, sort, toggle, setSort } = useSort(filtered, STUDENT_SORT, { key: 'name', dir: 'asc' });
  const { items: shown, pager } = usePaged(sorted, 20);

  return (
    <Panel
      title={`My students (${filtered.length})`}
      actions={
        <>
          <SearchInput value={q} onChange={setQ} placeholder="Name, roll no, skill…" />
          <select value={branch} onChange={(e) => setBranch(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs">
            <option value="">All departments</option>
            {branches.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
          <select value={year} onChange={(e) => setYear(e.target.value)} className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs">
            <option value="">All years</option>
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
          <Segmented
            value={include}
            onChange={setInclude}
            options={[
              { id: 'active', label: 'Current' },
              { id: 'all', label: 'Incl. past' },
            ]}
          />
          {layout === 'cards' && (
            <SortSelect
              sort={sort}
              onChange={setSort}
              options={[
                { id: 'name', label: 'Name A–Z', dir: 'asc' },
                { id: 'readiness', label: 'Readiness, lowest first', dir: 'asc' },
                { id: 'readiness', label: 'Readiness, highest first', dir: 'desc' },
                { id: 'pending', label: 'Most pending verifications', dir: 'desc' },
                { id: 'interaction', label: 'Least recent interaction', dir: 'asc' },
              ]}
            />
          )}
          <Segmented
            value={layout}
            onChange={(v) => {
              setLayout(v);
              localStorage.setItem('cp_mentor_students_layout', v);
            }}
            options={[
              { id: 'table', label: 'Table' },
              { id: 'cards', label: 'Cards' },
            ]}
          />
        </>
      }
    >
      <Segmented
        value={view}
        onChange={setView}
        options={[
          { id: 'all', label: 'All' },
          { id: 'support', label: 'Needs support' },
          { id: 'pending', label: 'Pending verifications' },
          { id: 'review', label: 'Work to review' },
          { id: 'ontrack', label: 'On track' },
        ].map((o) => ({ ...o, count: students.filter((s) => matchesView(s, o.id)).length }))}
      />
      {error && <ErrorNote message={error} onRetry={reload} />}
      {loading ? (
        <Loading label="Loading students…" />
      ) : filtered.length === 0 ? (
        <Empty>{students.length ? 'No students match these filters.' : 'No students are allocated to you yet. The T&P cell assigns them under Mentor Allocation.'}</Empty>
      ) : (
        <>
          {layout === 'cards' ? <StudentCards students={shown} /> : <StudentTable students={shown} detailed sort={sort} onSort={toggle} />}
          {pager}
        </>
      )}
    </Panel>
  );
};
