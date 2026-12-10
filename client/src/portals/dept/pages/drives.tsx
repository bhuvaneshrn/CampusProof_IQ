import React, { useMemo, useState } from 'react';
import { Briefcase, Calendar, GraduationCap } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiRequest } from '../../../lib/api';
import { Empty, ErrorNote, Loading, Panel, useApi } from '../../../components/admin/ui';
import { Filter, ListView, Modal, Pill, SearchInput, Segmented, SortTh, StatusPill, Table, Td, Th } from '../../mentor/ui';
import { AySelect, BatchSelect, ExportButtons, Note, SERIES, Select, Stat, fmt, fmtPct, qs, useDept } from '../shared';

// ----------------------------------------------------------------------------------------------------------------
// drive lists (separate pages per category)
// ----------------------------------------------------------------------------------------------------------------
export const MockDrivesPage: React.FC<{ filter: Filter }> = ({ filter }) => <DriveListPage kind="mock" filter={filter} />;
export const CompanyDrivesPage: React.FC<{ filter: Filter }> = ({ filter }) => <DriveListPage kind="company" filter={filter} />;

const DriveListPage: React.FC<{ kind: 'mock' | 'company'; filter: Filter }> = ({ kind, filter }) => {
  const [ay, setAy] = useState<string>(filter.academicYear || '');
  const [batch, setBatch] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(filter.driveId || null);
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/dept/drives${qs({ academicYear: ay, category: kind, batch })}`), [ay, kind, batch]);
  const months = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.months || [])
      .map((m: any) => ({ ...m, drives: m.drives.filter((d: any) => (status === 'ALL' || d.status === status) && (!t || `${d.name} ${d.organizer} ${d.role}`.toLowerCase().includes(t))) }))
      .filter((m: any) => m.drives.length);
  }, [data, status, q]);
  if (loading && !data) return <Loading label="Loading drives…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const title = kind === 'mock' ? 'College Mock Drives' : 'Company Recruitment Drives';
  const Icon = kind === 'mock' ? GraduationCap : Briefcase;
  return (
    <Panel
      title={<><Icon className="w-4 h-4 text-brand" /> {title} — {data.department} participation</>}
      actions={
        <>
          <AySelect value={ay || data.academicYear} onChange={setAy} years={data.academicYears} />
          <BatchSelect value={batch} onChange={setBatch} batches={data.batches} />
          <ExportButtons report="drives" params={{ academicYear: ay || data.academicYear, category: kind, batch }} label={`${title} report`} />
        </>
      }
    >
      <div className="flex flex-wrap gap-2">
        <SearchInput value={q} onChange={setQ} placeholder={kind === 'mock' ? 'Drive or role…' : 'Company or role…'} />
        <Select label="Status" value={status} onChange={setStatus} options={[{ value: 'ALL', label: 'All statuses' }, { value: 'upcoming', label: 'Upcoming' }, { value: 'ongoing', label: 'Ongoing' }, { value: 'completed', label: 'Completed' }]} />
      </div>
      {months.length === 0 ? (
        <Empty>No {title.toLowerCase()} in AY {ay || data.academicYear}{status !== 'ALL' ? ` with status ${status}` : ''}. Pick another academic year to see historical drives.</Empty>
      ) : (
        months.map((m: any) => (
          <section key={m.month} className="space-y-2">
            <h4 className="text-[11.5px] font-bold text-[#4A433C] flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5" /> {monthLabel(m.month)} · {m.drives.length} drive{m.drives.length > 1 ? 's' : ''}</h4>
            <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
              {m.drives.map((d: any) => (
                <button key={d.id} onClick={() => setOpen(d.id)} className="text-left p-4 rounded-xl border border-[#DFD7C8] bg-[#FFFAF4] hover:border-brand cursor-pointer space-y-2">
                  <div className="flex justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-[#17151B]">{d.name}</div>
                      <div className="text-[10.5px] text-[#6A6158]">{d.organizer} · {d.role} · {d.date}{d.time ? ` ${d.time}` : ''}</div>
                    </div>
                    <StatusPill status={d.status} />
                  </div>
                  {d.description && <div className="text-[10.5px] text-[#7E746A] line-clamp-2">{d.description}</div>}
                  <div className="grid grid-cols-4 gap-1 text-[10.5px] text-center">
                    {[['Eligible', d.counts.eligible], ['Registered', d.counts.registered], ['Attended', d.counts.attended], ['Qualified', d.counts.qualified]].map(([l, v]) => (
                      <div key={l as string} className="p-1 rounded bg-[#F3EFE7]"><div className="font-bold text-[#17151B]">{v}</div>{l}</div>
                    ))}
                    {kind === 'company' &&
                      [['Absent', d.counts.absent], ['Shortlisted', d.counts.shortlisted], ['Rejected', d.counts.rejected], ['Selected', d.counts.selected]].map(([l, v]) => (
                        <div key={l as string} className="p-1 rounded bg-[#F3EFE7]"><div className="font-bold text-[#17151B]">{v}</div>{l}</div>
                      ))}
                  </div>
                  {kind === 'company' && d.recruitment.packageLpa != null && <div className="text-[10.5px]">Package {d.recruitment.packageLpa} LPA · {fmt(d.recruitment.location)}</div>}
                </button>
              ))}
            </div>
          </section>
        ))
      )}
      <Note>Counts cover {data.department} students only. Eligibility is evaluated with each drive's own rules (policy, CGPA, 12th %, verified skills, mock score).</Note>
      {open !== null && <DriveDetail kind={kind} id={open} batch={batch} onClose={() => setOpen(null)} />}
    </Panel>
  );
};

function monthLabel(m: string) {
  const [y, mo] = m.split('-');
  const d = new Date(Number(y), Number(mo) - 1, 1);
  return Number.isNaN(d.getTime()) ? m : d.toLocaleString(undefined, { month: 'long', year: 'numeric' });
}

const DriveDetail: React.FC<{ kind: 'mock' | 'company'; id: number; batch: string; onClose: () => void }> = ({ kind, id, batch, onClose }) => {
  const { openStudent } = useDept();
  const [outcome, setOutcome] = useState('ALL');
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/dept/drives/${kind}/${id}${qs({ batch })}`), [kind, id, batch]);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.students || []).filter((r: any) => (outcome === 'ALL' || r.stage === outcome) && (!t || `${r.name} ${r.rollNo}`.toLowerCase().includes(t)));
  }, [data, outcome, q]);
  const outcomes: string[] = Array.from(new Set<string>((data?.students || []).map((r: any) => r.stage)));
  const d = data?.drive;
  return (
    <Modal title={d ? d.name : 'Drive'} onClose={onClose} wide>
      {loading && !data ? (
        <Loading label="Loading participation…" />
      ) : error && !data ? (
        <ErrorNote message={error} onRetry={reload} />
      ) : (
        <div className="space-y-4 text-[11.5px]">
          <div className="flex flex-wrap justify-between gap-2">
            <div className="text-[#4A433C]">
              <b>{d.category}</b> · {d.organizer} · {d.role} · {d.date} · <StatusPill status={d.status} />
              <div className="text-[10.5px] text-[#7E746A]">
                {kind === 'company'
                  ? `Package ${fmt(d.recruitment.packageLpa)} LPA · ${fmt(d.recruitment.location)} · must-have: ${(d.recruitment.mustHave || []).join(', ') || '—'}${d.recruitment.policy ? ` · policy ${d.recruitment.policy.name} ${d.recruitment.policy.version} (CGPA ≥ ${d.recruitment.policy.minCgpa}, backlogs ≤ ${d.recruitment.policy.maxBacklogs})` : ''}`
                  : `Min CGPA ${fmt(d.recruitment.minCgpa)} · min 12th ${fmt(d.recruitment.minTwelfthPct)}% · ${fmt(d.recruitment.durationMinutes)} min · rounds: ${(d.rounds || []).join(', ') || '—'}`}
              </div>
              {d.description && <div className="text-[10.5px] text-[#7E746A]">{d.description}</div>}
            </div>
            <ExportButtons report="drive" params={{ driveKind: kind, driveId: id, batch }} label="Drive report" />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
            <Stat label="Registration (of eligible)" value={fmtPct(data.rates.registrationPct)} />
            <Stat label="Attendance (of registered)" value={fmtPct(data.rates.attendancePct)} />
            <Stat label="Qualification (of attended)" value={fmtPct(data.rates.qualificationPct)} />
            {kind === 'company' && <Stat label="Shortlist rate" value={fmtPct(data.rates.shortlistPct)} />}
            {kind === 'company' && <Stat label="Selection (of registered)" value={fmtPct(data.rates.selectionPct)} />}
          </div>
          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <div className="font-bold mb-1">Participation funnel (students)</div>
              <div className="h-48" role="img" aria-label="Students at each stage">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.funnel} layout="vertical" margin={{ top: 0, right: 16, left: 10, bottom: 0 }}>
                    <CartesianGrid horizontal={false} stroke="#EAE3D5" />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10, fill: '#6A6158' }} />
                    <YAxis type="category" dataKey="stage" tick={{ fontSize: 10, fill: '#4A433C' }} width={80} />
                    <Tooltip formatter={(v: any) => [`${v} students`, 'Students']} cursor={{ fill: '#F3EFE7' }} />
                    <Bar dataKey="count" fill={SERIES.primary} radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="space-y-3">
              <div>
                <div className="font-bold mb-1">Round-wise performance</div>
                {data.rounds.length === 0 ? <Note>No round results recorded.</Note> : (
                  <Table head={<><Th>Round</Th><Th>Participants</Th><Th>Passed</Th><Th>Pass rate</Th><Th>Avg score</Th></>}>
                    {data.rounds.map((r: any) => <tr key={r.round}><Td>{r.round}</Td><Td>{r.participants}</Td><Td>{r.passed}</Td><Td>{fmtPct(r.passRatePct)}</Td><Td>{fmt(r.avgScorePct)}</Td></tr>)}
                  </Table>
                )}
              </div>
              <div>
                <div className="font-bold mb-1">Batch-wise</div>
                <Table head={<><Th>Batch</Th><Th>Students</Th><Th>Eligible</Th><Th>Registered</Th><Th>Attended</Th><Th>Qualified</Th><Th>Selected</Th></>}>
                  {data.batches.map((b: any) => <tr key={b.batch}><Td>{b.batch}</Td><Td>{b.students}</Td><Td>{b.eligible}</Td><Td>{b.registered}</Td><Td>{b.attended}</Td><Td>{b.qualified}</Td><Td>{b.selected}</Td></tr>)}
                </Table>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <SearchInput value={q} onChange={setQ} placeholder="Student…" />
            <Select label="Outcome" value={outcome} onChange={setOutcome} options={[{ value: 'ALL', label: 'All outcomes' }, ...outcomes.map((o) => ({ value: o, label: o }))]} />
          </div>
          <ListView items={rows} accessors={{ name: (r: any) => r.name, score: (r: any) => r.scorePct, stage: (r: any) => r.stage, cgpa: (r: any) => Number(r.cgpa || 0) }} initialSort={{ key: 'name', dir: 'asc' }} pageSize={15}>
            {({ items, pager, sort, toggle }) => (
              <>
                <Table head={<><SortTh label="Student" column="name" sort={sort} onSort={toggle} /><SortTh label="CGPA" column="cgpa" sort={sort} onSort={toggle} /><Th>Eligible</Th><Th>Registered</Th><Th>Attendance</Th><SortTh label="Score" column="score" sort={sort} onSort={toggle} /><Th>Rounds</Th><SortTh label="Outcome" column="stage" sort={sort} onSort={toggle} /></>}>
                  {items.map((r: any) => (
                    <tr key={r.studentId}>
                      <Td><button className="font-semibold hover:underline cursor-pointer" onClick={() => { onClose(); openStudent(r.studentId); }}>{r.name}</button><div className="text-[10px] text-[#7E746A]">{r.rollNo} · {r.batchYear}</div></Td>
                      <Td>{r.cgpa}</Td>
                      <Td>
                        {r.eligible ? <Pill tone="good">Yes</Pill> : <Pill tone="bad" title={(r.eligibilityReasons || []).filter((x: any) => !x.passed).map((x: any) => `${x.rule}: ${x.actual}`).join('; ')}>No</Pill>}
                      </Td>
                      <Td>{r.registered ? 'Yes' : 'No'}</Td>
                      <Td>{fmt(r.attendance)}</Td>
                      <Td>{r.scorePct != null ? r.scorePct : '—'}</Td>
                      <Td>{Array.isArray(r.rounds) ? r.rounds.map((x: any) => `${x.label} ${x.score}/${x.total}`).join(' · ') || '—' : Object.entries(r.rounds || {}).map(([k, v]: any) => `${k}: ${typeof v === 'object' ? v.result ?? v.score : v}`).join(' · ') || '—'}</Td>
                      <Td><StatusPill status={r.stage} />{r.offerPackageLpa ? <div className="text-[10px]">{r.offerPackageLpa} LPA</div> : null}{r.rejectionReason && <div className="text-[10px] text-rose-700">{r.rejectionReason}</div>}</Td>
                    </tr>
                  ))}
                </Table>
                {pager}
              </>
            )}
          </ListView>
          <Note>Hover “No” under Eligible for the rules a student did not meet.</Note>
        </div>
      )}
    </Modal>
  );
};

// ----------------------------------------------------------------------------------------------------------------
// analytics
// ----------------------------------------------------------------------------------------------------------------
export const AnalyticsPage: React.FC<{ filter: Filter }> = () => {
  const [ay, setAy] = useState('');
  const [batch, setBatch] = useState('ALL');
  const [category, setCategory] = useState('ALL');
  const meta = useApi<any>(() => apiRequest('/api/dept/drives'), []);
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/dept/drive-analytics${qs({ academicYear: ay, batch, category })}`), [ay, batch, category]);
  if ((loading && !data) || !meta.data) return <Loading label="Loading drive analytics…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const c = data.conversion;
  const params = { academicYear: ay || meta.data.academicYear, batch, category };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <div className="flex flex-wrap gap-2">
          <AySelect value={ay || meta.data.academicYear} onChange={setAy} years={meta.data.academicYears} />
          <BatchSelect value={batch} onChange={setBatch} batches={meta.data.batches} />
          <Select label="Category" value={category} onChange={setCategory} options={[{ value: 'ALL', label: 'Mock & company drives' }, { value: 'mock', label: 'College mock drives' }, { value: 'company', label: 'Company recruitment drives' }]} />
        </div>
        <ExportButtons report="drives" params={params} label="Drive participation" />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
        <Stat label="Drives" value={data.drivesCount} />
        <Stat label="Registration (of eligible)" value={fmtPct(c.registrationPct)} hint={`${data.totals.registered} / ${data.totals.eligible}`} />
        <Stat label="Attendance (of registered)" value={fmtPct(c.attendancePct)} hint={`${data.totals.attended} attended`} />
        <Stat label="Qualification (of attended)" value={fmtPct(c.qualificationPct)} hint={`${data.totals.qualified} qualified`} />
        <Stat label="Shortlist (company)" value={fmtPct(c.shortlistPct)} hint={`${data.companyTotals.shortlisted} shortlisted`} />
        <Stat label="Selection (company)" value={fmtPct(c.selectionPct)} hint={`${data.companyTotals.selected} selected`} />
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Conversion funnel (student registrations summed across drives)">
          <div className="h-56" role="img" aria-label="Registrations at each stage">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.funnel} layout="vertical" margin={{ top: 0, right: 16, left: 10, bottom: 0 }}>
                <CartesianGrid horizontal={false} stroke="#EAE3D5" />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10, fill: '#6A6158' }} />
                <YAxis type="category" dataKey="stage" tick={{ fontSize: 10, fill: '#4A433C' }} width={80} />
                <Tooltip formatter={(v: any) => [v, 'Student-drive records']} cursor={{ fill: '#F3EFE7' }} />
                <Bar dataKey="count" fill={SERIES.primary} radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <Note>Eligible vs ineligible across drives: {data.eligibility.eligible} eligible, {data.eligibility.ineligible} ineligible student-drive pairs. Shortlisted and selected apply to company drives.</Note>
        </Panel>
        <Panel title="Month-wise drives" actions={<ExportButtons report="monthly" params={params} label="Monthly report" />}>
          {data.monthly.length === 0 ? <Empty>No drives.</Empty> : (
            <div className="h-56" role="img" aria-label="Mock and company drives per month">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.monthly} margin={{ top: 8, right: 8, left: -18, bottom: 0 }} barGap={2}>
                  <CartesianGrid vertical={false} stroke="#EAE3D5" />
                  <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#6A6158' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#6A6158' }} label={{ value: 'Drives', angle: -90, position: 'insideLeft', offset: 24, fontSize: 10, fill: '#6A6158' }} />
                  <Tooltip cursor={{ fill: '#F3EFE7' }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="mockDrives" name="Mock drives" fill={SERIES.primary} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="companyDrives" name="Company drives" fill={SERIES.secondary} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          <Table head={<><Th>Month</Th><Th>Registered</Th><Th>Attended</Th><Th>Selected</Th></>}>
            {data.monthly.map((m: any) => <tr key={m.month}><Td>{m.month}</Td><Td>{m.registered}</Td><Td>{m.attended}</Td><Td>{m.selected}</Td></tr>)}
          </Table>
        </Panel>
      </div>
      <Panel title="Batch-wise participation & selection" actions={<ExportButtons report="batch_drives" params={params} label="Batch-wise drive report" />}>
        <Table head={<><Th>Batch</Th><Th>Students</Th><Th>Participated</Th><Th>Participation</Th><Th>Mock participants</Th><Th>Company participants</Th><Th>Selected</Th><Th>Selection</Th><Th>Placed (overall)</Th></>}>
          {data.batches.map((b: any) => <tr key={b.batch}><Td className="font-semibold">{b.batch}</Td><Td>{b.students}</Td><Td>{b.participated}</Td><Td>{fmtPct(b.participationPct)}</Td><Td>{b.mockParticipants}</Td><Td>{b.companyParticipants}</Td><Td>{b.selected}</Td><Td>{fmtPct(b.selectionPct)}</Td><Td>{b.placed}</Td></tr>)}
        </Table>
      </Panel>
      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Company-wise participation & selection" actions={<ExportButtons report="companies" params={params} label="Company report" />}>
          {data.companies.length === 0 ? <Empty>No company drives.</Empty> : (
            <Table head={<><Th>Company</Th><Th>Drives</Th><Th>Eligible</Th><Th>Registered</Th><Th>Attended</Th><Th>Shortlisted</Th><Th>Selected</Th><Th>Selection</Th></>}>
              {data.companies.map((x: any) => <tr key={x.company}><Td className="font-semibold">{x.company}</Td><Td>{x.drives}</Td><Td>{x.eligible}</Td><Td>{x.registered}</Td><Td>{x.attended}</Td><Td>{x.shortlisted}</Td><Td>{x.selected}</Td><Td>{fmtPct(x.selectionPct)}</Td></tr>)}
            </Table>
          )}
        </Panel>
        <Panel title="Round-wise participation & performance">
          {data.rounds.length === 0 ? <Empty>No round results recorded.</Empty> : (
            <Table head={<><Th>Round</Th><Th>Participants</Th><Th>Avg score</Th></>}>
              {data.rounds.map((r: any) => <tr key={r.round}><Td>{r.round}</Td><Td>{r.participants}</Td><Td>{fmt(r.avgScorePct)}</Td></tr>)}
            </Table>
          )}
        </Panel>
      </div>
      <Panel title="Historical comparison across academic years" actions={<ExportButtons report="drives" params={{ ...params, academicYear: 'ALL' }} label="All-years report" />}>
        <Table head={<><Th>Academic year</Th><Th>Drives</Th><Th>Mock</Th><Th>Company</Th><Th>Registered</Th><Th>Attended</Th><Th>Selected</Th><Th>Registration</Th><Th>Selection</Th></>}>
          {data.history.map((h: any) => <tr key={h.academicYear}><Td className="font-semibold">{h.academicYear}</Td><Td>{h.drives}</Td><Td>{h.mockDrives}</Td><Td>{h.companyDrives}</Td><Td>{h.registered}</Td><Td>{h.attended}</Td><Td>{h.selected}</Td><Td>{fmtPct(h.registrationPct)}</Td><Td>{fmtPct(h.selectionPct)}</Td></tr>)}
        </Table>
      </Panel>
    </div>
  );
};

// ----------------------------------------------------------------------------------------------------------------
// leaderboards
// ----------------------------------------------------------------------------------------------------------------
export const LeaderboardPage: React.FC<{ filter: Filter }> = () => {
  const { openStudent } = useDept();
  const [tab, setTab] = useState('mock');
  const [ay, setAy] = useState('');
  const [batch, setBatch] = useState('ALL');
  const meta = useApi<any>(() => apiRequest('/api/dept/drives'), []);
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/dept/leaderboards${qs({ academicYear: ay, batch })}`), [ay, batch]);
  if ((loading && !data) || !meta.data) return <Loading label="Loading leaderboards…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const rows = tab === 'mock' ? data.mockDriveLeaderboard : data.companyDriveLeaderboard;
  return (
    <Panel
      title={`Annual leaderboard — ${tab === 'mock' ? 'College Mock Drives' : 'Company Recruitment Drives'} (${data.academicYear})`}
      actions={
        <>
          <AySelect value={ay || data.academicYear} onChange={setAy} years={data.academicYears} />
          <BatchSelect value={batch} onChange={setBatch} batches={meta.data.batches} />
          <ExportButtons report="leaderboard" params={{ academicYear: ay || data.academicYear, batch }} label="Leaderboard" />
        </>
      }
    >
      <Segmented value={tab} onChange={setTab} options={[{ id: 'mock', label: 'College Mock Drives', count: data.mockDriveLeaderboard.length }, { id: 'company', label: 'Company Recruitment Drives', count: data.companyDriveLeaderboard.length }]} />
      <p className="text-[11px] text-[#4A433C]"><b>Scoring:</b> {tab === 'mock' ? data.scoringCriteria.mockDrives : data.scoringCriteria.companyDrives}. Ranks are within the department; the college rank is shown alongside.</p>
      {rows.length === 0 ? (
        <Empty>No recorded results for {data.academicYear}. Pick an earlier academic year for historical leaderboards.</Empty>
      ) : (
        <Table
          head={
            <>
              <Th>Rank</Th><Th>College rank</Th><Th>Student</Th><Th>Batch</Th>
              {tab === 'mock' ? <><Th>Attempts</Th><Th>Qualified</Th><Th>Avg</Th><Th>Best</Th></> : <><Th>Drives</Th><Th>Shortlists</Th><Th>Offers</Th><Th>Company / package</Th></>}
              <Th>Score</Th>
            </>
          }
        >
          {rows.map((r: any) => (
            <tr key={r.studentId}>
              <Td className="font-extrabold text-brand">#{r.rank}</Td>
              <Td>#{r.collegeRank}</Td>
              <Td><button className="font-semibold hover:underline cursor-pointer" onClick={() => openStudent(r.studentId)}>{r.name}</button><div className="text-[10px] text-[#7E746A]">{r.rollNo}</div></Td>
              <Td>{r.batchYear}</Td>
              {tab === 'mock' ? (
                <><Td>{r.attemptsCount}</Td><Td>{r.qualifiedCount}</Td><Td>{r.avgScorePct}%</Td><Td>{r.bestScorePct}%</Td></>
              ) : (
                <><Td>{r.drivesParticipated}</Td><Td>{r.shortlistedCount}</Td><Td>{r.offersCount}</Td><Td>{r.placedCompany ? `${r.placedCompany} (${r.packageLpa} LPA)` : '—'}</Td></>
              )}
              <Td className="font-bold">{r.leaderboardScore}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Panel>
  );
};
