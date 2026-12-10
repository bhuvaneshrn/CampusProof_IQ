import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpenCheck,
  Briefcase,
  CalendarClock,
  ClipboardCheck,
  GraduationCap,
  HeartHandshake,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiRequest } from '../../../lib/api';
import { Empty, ErrorNote, Loading, Panel, useApi } from '../../../components/admin/ui';
import { Filter, Kpi, ListView, Meter, Pill, SearchInput, SortTh, StatusPill, Table, Td, Th } from '../../mentor/ui';
import { AySelect, BandPill, BatchSelect, ExportButtons, FLAG_TONE, Note, SERIES, Select, fmt, fmtPct, qs, useDept } from '../shared';

// ----------------------------------------------------------------------------------------------------------------
// dashboard
// ----------------------------------------------------------------------------------------------------------------
export const DashboardPage: React.FC<{ filter: Filter }> = () => {
  const { navigate } = useDept();
  const [batch, setBatch] = useState('ALL');
  const [ay, setAy] = useState('');
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/dept/overview${qs({ batch, academicYear: ay })}`), [batch, ay]);

  if (loading && !data) return <Loading label="Loading department dashboard…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const k = data.kpis;
  const d = data.definitions;
  const bf = batch === 'ALL' ? {} : { batch };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#17151B]">{data.department} Department</h2>
          <p className="text-xs text-[#6A6158]">Every figure is computed from stored records; click a card to open the matching students or analysis.</p>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <BatchSelect value={batch} onChange={setBatch} batches={data.batches} />
          <AySelect value={ay || data.academicYear} onChange={setAy} years={data.academicYears} />
          <ExportButtons report="summary" params={{ batch, academicYear: ay || data.academicYear }} label="Department summary" />
        </div>
      </div>

      <section aria-label="Students and readiness" className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
        <Kpi label="Students" value={k.totalStudents} icon={Users} hint="Open directory" onClick={() => navigate('students', bf)} />
        <Kpi label="Avg readiness" value={`${k.avgReadiness}%`} icon={TrendingUp} tone="info" hint={d.readiness.slice(0, 60) + '…'} onClick={() => navigate('students', { ...bf, sort: 'readiness' })} />
        <Kpi label="High readiness" value={k.bands.high} icon={ShieldCheck} tone="good" hint="75–100" onClick={() => navigate('students', { ...bf, band: 'high' })} />
        <Kpi label="Medium readiness" value={k.bands.medium} icon={TrendingUp} tone="warn" hint="55–74" onClick={() => navigate('students', { ...bf, band: 'medium' })} />
        <Kpi label="Low readiness" value={k.bands.low} icon={AlertTriangle} tone="bad" hint="0–54" onClick={() => navigate('students', { ...bf, band: 'low' })} />
        <Kpi label="Flagged for support" value={k.flagged} icon={HeartHandshake} tone="bad" hint="Open support list" onClick={() => navigate('support', bf)} />
      </section>

      <section aria-label="Placement" className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
        <Kpi label="Placed" value={k.placed} icon={Award} tone="good" hint={`${k.placementPct}% · avg ${fmt(k.avgPackageLpa)} LPA`} onClick={() => navigate('students', { ...bf, placement: 'placed' })} />
        <Kpi label="Unplaced" value={k.unplaced} icon={UserX} hint="Open list" onClick={() => navigate('students', { ...bf, placement: 'unplaced' })} />
        <Kpi label="Eligible (≥1 drive)" value={k.eligible} icon={UserCheck} tone="info" hint={d.eligible} onClick={() => navigate('students', { ...bf, eligible: 'yes' })} />
        <Kpi label="Actively participating" value={k.activelyParticipating} icon={Briefcase} hint="Registered / attempted a drive" onClick={() => navigate('students', { ...bf, participating: 'yes' })} />
        <Kpi label="Upcoming drives" value={k.upcomingDrives} icon={CalendarClock} tone="info" hint={`${k.completedDrives} completed this year`} onClick={() => navigate('drives_company')} />
        <Kpi label="Verified skill coverage" value={`${k.verifiedSkillCoveragePct}%`} icon={ShieldCheck} tone="good" hint="Of required target-role skills" onClick={() => navigate('skills', { tab: 'gaps' })} />
      </section>

      <section aria-label="Assessments and mentorship" className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
        <Kpi label="Assessment participation" value={`${k.assessmentParticipationPct}%`} icon={BookOpenCheck} hint={`${k.assessmentParticipants} students · ${k.assessmentAttempts} attempts`} onClick={() => navigate('students', { ...bf, flag: 'assessment' })} />
        <Kpi label="Avg assessment score" value={fmtPct(k.avgAssessmentPct)} icon={GraduationCap} hint="Machine-scored rounds that ran" onClick={() => navigate('reports', { report: 'assessments' })} />
        <Kpi label="Pending evaluations" value={k.pendingEvaluations} icon={ClipboardCheck} tone="warn" hint={`${k.completedEvaluations} evaluated`} onClick={() => navigate('mentors', { tab: 'coordination' })} />
        <Kpi label="With a mentor" value={k.studentsWithMentor} icon={UserPlus} tone="good" hint={`${k.studentsWithoutMentor} without`} onClick={() => navigate('students', { ...bf, mentor: 'with' })} />
        <Kpi label="Flagged, no mentor" value={k.flaggedWithoutMentor} icon={UserX} tone="bad" hint="Needs mentorship" onClick={() => navigate('mentors', { tab: 'needs' })} />
        <Kpi label="Active interventions" value={k.activeInterventions} icon={HeartHandshake} tone="warn" hint={`${k.overdueFollowUps} overdue follow-ups`} onClick={() => navigate('support', { tab: 'interventions' })} />
      </section>

      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Readiness distribution">
          <div className="h-56" role="img" aria-label="Number of students in each 10-point readiness range">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.readinessDistribution} margin={{ top: 8, right: 8, left: -18, bottom: 4 }}>
                <CartesianGrid vertical={false} stroke="#EAE3D5" />
                <XAxis dataKey="range" tick={{ fontSize: 10, fill: '#6A6158' }} label={{ value: 'Readiness (%)', position: 'insideBottom', offset: -2, fontSize: 10, fill: '#6A6158' }} height={34} />
                <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#6A6158' }} />
                <Tooltip cursor={{ fill: '#F3EFE7' }} formatter={(v: any) => [`${v} students`, 'Students']} labelFormatter={(l) => `Readiness ${l}%`} />
                <Bar dataKey="students" fill={SERIES.primary} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <Note>{d.readiness}</Note>
        </Panel>
        <Panel title="Students flagged for support, by category">
          <div className="grid grid-cols-2 gap-2">
            {Object.entries(k.flaggedByCategory).map(([cat, n]: any) => (
              <button key={cat} onClick={() => navigate('support', { ...bf, category: cat })} className="p-3 rounded-xl border border-[#DFD7C8] bg-[#F3EFE7]/60 text-left hover:border-brand cursor-pointer">
                <Pill tone={FLAG_TONE[cat]}>{cat}</Pill>
                <div className="text-lg font-bold text-[#17151B] mt-1">{n}</div>
                <div className="text-[10.5px] text-[#7E746A]">students · open list</div>
              </button>
            ))}
          </div>
          <Note>{d.flagged}</Note>
        </Panel>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Batch-wise distribution" actions={<button className="text-[11px] text-brand-ink underline cursor-pointer" onClick={() => navigate('batches')}>Manage batches</button>}>
          {data.batchDistribution.length === 0 ? (
            <Empty>No students in this department.</Empty>
          ) : (
            <Table head={<><Th>Batch (graduating)</Th><Th>Students</Th><Th>Placed</Th><Th>Flagged</Th><Th>Avg readiness</Th></>}>
              {data.batchDistribution.map((b: any) => (
                <tr key={b.batch} className="hover:bg-[#F3EFE7]/60 cursor-pointer" onClick={() => navigate('students', { batch: b.batch })}>
                  <Td className="font-semibold">{b.batchName || `Batch ${b.batch}`}</Td>
                  <Td>{b.students}</Td>
                  <Td>{b.placed}</Td>
                  <Td>{b.flagged}</Td>
                  <Td><Meter value={b.avgReadiness} /></Td>
                </tr>
              ))}
            </Table>
          )}
        </Panel>
        <Panel title="Major skill gaps" actions={<button className="text-[11px] text-brand-ink underline cursor-pointer" onClick={() => navigate('skills', { tab: 'gaps' })}>Full analysis</button>}>
          {data.topSkillGaps.length === 0 ? (
            <Empty>No required-skill gaps recorded.</Empty>
          ) : (
            <Table head={<><Th>Skill</Th><Th>Required by</Th><Th>Verified</Th><Th>Gap</Th><Th>Coverage</Th></>}>
              {data.topSkillGaps.map((g: any) => (
                <tr key={g.skill} className="hover:bg-[#F3EFE7]/60 cursor-pointer" onClick={() => navigate('skills', { tab: 'heatmap', skill: g.skill })}>
                  <Td className="font-semibold">{g.skill}</Td>
                  <Td>{g.requiredBy}</Td>
                  <Td>{g.requiredVerified}</Td>
                  <Td>{g.gapCount}</Td>
                  <Td><Meter value={g.requiredCoveragePct} /></Td>
                </tr>
              ))}
            </Table>
          )}
        </Panel>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <DriveList title="Upcoming drives & activities" items={data.upcomingDrives} />
        <DriveList title="Recently completed drives" items={data.recentDrives} />
      </div>
    </div>
  );
};

const DriveList: React.FC<{ title: string; items: any[] }> = ({ title, items }) => {
  const { navigate } = useDept();
  return (
    <Panel title={title}>
      {items.length === 0 ? (
        <Empty>No drives in this period.</Empty>
      ) : (
        <ul className="divide-y divide-[#DFD7C8]">
          {items.map((i) => (
            <li key={`${i.kind}-${i.id}`}>
              <button
                className="w-full text-left py-2.5 flex flex-wrap justify-between gap-2 hover:bg-[#F3EFE7]/60 px-1 rounded cursor-pointer"
                onClick={() => navigate(i.kind === 'mock' ? 'drives_mock' : 'drives_company', { driveId: i.id, academicYear: i.academicYear })}
              >
                <span>
                  <span className="text-xs font-semibold text-[#17151B]">{i.name}</span>
                  <span className="block text-[10.5px] text-[#6A6158]">
                    {i.category} · {i.date} · {i.organizer}
                  </span>
                </span>
                <span className="text-[10.5px] text-[#4A433C] flex items-center gap-2">
                  Reg {i.counts.registered}/{i.counts.eligible} eligible
                  {i.kind === 'company' && <> · Selected {i.counts.selected}</>}
                  <StatusPill status={i.status} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
};

// ----------------------------------------------------------------------------------------------------------------
// student directory
// ----------------------------------------------------------------------------------------------------------------
export const StudentsPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { openStudent } = useDept();
  const [batch, setBatch] = useState<string>(filter.batch || 'ALL');
  const [band, setBand] = useState<string>(filter.band || 'ALL');
  const [placement, setPlacement] = useState<string>(filter.placement || 'ALL');
  const [flag, setFlag] = useState<string>(filter.flag || 'ALL');
  const [mentor, setMentor] = useState<string>(filter.mentor || 'ALL');
  const [eligible, setEligible] = useState<string>(filter.eligible || 'ALL');
  const [participating, setParticipating] = useState<string>(filter.participating || 'ALL');
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/dept/students${qs({ batch })}`), [batch]);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.students || []).filter(
      (s: any) =>
        (band === 'ALL' || s.band === band) &&
        (placement === 'ALL' || (placement === 'placed' ? s.placementStatus === 'placed' : s.placementStatus !== 'placed')) &&
        (flag === 'ALL' || (flag === 'any' ? s.needsSupport : flag === 'none' ? !s.needsSupport : s.flagCategories.includes(flag))) &&
        (mentor === 'ALL' || (mentor === 'with' ? s.mentors.length > 0 : s.mentors.length === 0)) &&
        (eligible === 'ALL' || (eligible === 'yes' ? s.eligibleDrivesCount > 0 : s.eligibleDrivesCount === 0)) &&
        (participating === 'ALL' || (participating === 'yes' ? s.activelyParticipating : !s.activelyParticipating)) &&
        (!t || `${s.name} ${s.rollNo} ${s.email}`.toLowerCase().includes(t)),
    );
  }, [data, band, placement, flag, mentor, eligible, participating, q]);

  if (loading && !data) return <Loading label="Loading students…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const accessors = {
    name: (s: any) => s.name,
    batch: (s: any) => s.batchYear,
    cgpa: (s: any) => Number(s.cgpa || 0),
    readiness: (s: any) => s.readiness,
    verified: (s: any) => s.verifiedSkillsCount,
    mock: (s: any) => s.latestAssessmentPct,
    drives: (s: any) => s.driveApplications,
    flags: (s: any) => s.flags.length,
  };
  const reset = () => {
    setBand('ALL'); setPlacement('ALL'); setFlag('ALL'); setMentor('ALL'); setEligible('ALL'); setParticipating('ALL'); setQ('');
  };
  return (
    <Panel
      title={`Student directory — ${data.department} (${rows.length} of ${data.students.length})`}
      actions={<ExportButtons report="students" params={{ batch }} label="Student report" />}
    >
      <div className="flex flex-wrap gap-2 items-center">
        <SearchInput value={q} onChange={setQ} placeholder="Name, roll no, email…" />
        <BatchSelect value={batch} onChange={setBatch} batches={data.batches} />
        <Select label="Readiness band" value={band} onChange={setBand} options={[{ value: 'ALL', label: 'All readiness' }, { value: 'high', label: 'High (75+)' }, { value: 'medium', label: 'Medium (55–74)' }, { value: 'low', label: 'Low (<55)' }]} />
        <Select label="Placement" value={placement} onChange={setPlacement} options={[{ value: 'ALL', label: 'Placed & unplaced' }, { value: 'placed', label: 'Placed' }, { value: 'unplaced', label: 'Unplaced' }]} />
        <Select label="Support flag" value={flag} onChange={setFlag} options={[{ value: 'ALL', label: 'Any flag status' }, { value: 'any', label: 'Flagged (any)' }, { value: 'none', label: 'Not flagged' }, { value: 'academic', label: 'Academic' }, { value: 'technical', label: 'Technical' }, { value: 'assessment', label: 'Assessment' }, { value: 'placement', label: 'Placement' }]} />
        <Select label="Mentor" value={mentor} onChange={setMentor} options={[{ value: 'ALL', label: 'Mentor: any' }, { value: 'with', label: 'With mentor' }, { value: 'without', label: 'Without mentor' }]} />
        <Select label="Eligibility" value={eligible} onChange={setEligible} options={[{ value: 'ALL', label: 'Eligibility: any' }, { value: 'yes', label: 'Eligible for ≥1 drive' }, { value: 'no', label: 'Not eligible' }]} />
        <Select label="Participation" value={participating} onChange={setParticipating} options={[{ value: 'ALL', label: 'Participation: any' }, { value: 'yes', label: 'Participating' }, { value: 'no', label: 'Not participating' }]} />
        <button onClick={reset} className="text-[11px] text-brand-ink underline cursor-pointer">Clear filters</button>
      </div>
      {rows.length === 0 ? (
        <Empty>No students match these filters.</Empty>
      ) : (
        <ListView items={rows} accessors={accessors} initialSort={filter.sort ? { key: filter.sort, dir: 'asc' } : { key: 'name', dir: 'asc' }} pageSize={20}>
          {({ items, pager, sort, toggle }) => (
            <>
              <Table
                head={
                  <>
                    <SortTh label="Student" column="name" sort={sort} onSort={toggle} />
                    <SortTh label="Batch" column="batch" sort={sort} onSort={toggle} />
                    <SortTh label="CGPA" column="cgpa" sort={sort} onSort={toggle} />
                    <SortTh label="Readiness" column="readiness" sort={sort} onSort={toggle} />
                    <SortTh label="Verified skills" column="verified" sort={sort} onSort={toggle} />
                    <SortTh label="Latest mock" column="mock" sort={sort} onSort={toggle} />
                    <SortTh label="Drives" column="drives" sort={sort} onSort={toggle} />
                    <Th>Placement</Th>
                    <Th>Mentors</Th>
                    <SortTh label="Flags" column="flags" sort={sort} onSort={toggle} />
                  </>
                }
              >
                {items.map((s: any) => (
                  <tr key={s.id} className="hover:bg-[#F3EFE7]/60">
                    <Td>
                      <button onClick={() => openStudent(s.id)} className="font-semibold text-[#17151B] hover:text-brand-ink hover:underline cursor-pointer text-left">
                        {s.name}
                      </button>
                      <div className="text-[10.5px] text-[#7E746A]">{s.rollNo} · Div {s.division}</div>
                    </Td>
                    <Td>{s.batchYear}</Td>
                    <Td>{s.cgpa}{s.backlogs ? <span className="text-rose-700"> · {s.backlogs} BL</span> : null}</Td>
                    <Td>
                      <Meter value={s.readiness} />
                      <BandPill band={s.band} />
                    </Td>
                    <Td>{s.verifiedSkillsCount}<span className="text-[#7E746A]"> / {s.totalSkills}</span></Td>
                    <Td>{fmtPct(s.latestAssessmentPct)}</Td>
                    <Td>{s.driveApplications}<span className="text-[#7E746A]"> ({s.eligibleDrivesCount} elig.)</span></Td>
                    <Td>
                      <StatusPill status={s.placementStatus} />
                      {s.placedCompany && <div className="text-[10.5px] text-[#6A6158]">{s.placedCompany} · {s.packageLpa} LPA</div>}
                    </Td>
                    <Td>{s.mentors.length ? s.mentors.map((m: any) => m.name).join(', ') : <span className="text-[#7E746A]">None</span>}</Td>
                    <Td>
                      <div className="flex flex-wrap gap-1 max-w-[220px]">
                        {s.flags.length === 0 ? <span className="text-[#7E746A]">—</span> : s.flags.map((f: any) => <Pill key={f.code} tone={FLAG_TONE[f.category]} title={f.detail}>{f.label}</Pill>)}
                      </div>
                    </Td>
                  </tr>
                ))}
              </Table>
              {pager}
            </>
          )}
        </ListView>
      )}
      <Note>Readiness, flags and eligibility use the same calculations as the dashboard, reports and every other portal. Click a name for the full progress profile.</Note>
    </Panel>
  );
};
