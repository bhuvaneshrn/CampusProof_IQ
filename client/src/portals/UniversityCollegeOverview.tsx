import { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

type Cohort = {
  batch_year: string | null;
  branch: string | null;
  students: number;
  placed: number;
  needs_support: number;
  readiness: number | null;
};

type MockEvent = {
  id: number;
  kind: 'drive' | 'interview';
  title: string;
  target_role: string | null;
  schedule: string | null;
  scheduled_time?: string;
  academic_year: string | null;
  status: string | null;
  approval_status?: string;
  duration_minutes: number | null;
  description: string | null;
  drive_category?: string;
  company_name?: string;
  organizer?: string;
  rounds?: unknown;
  question_count?: number;
  registration_starts_at?: string;
  registration_ends_at?: string;
  registration_deadline?: string;
  min_cgpa?: number | null;
  min_twelfth_pct?: number | null;
  registered: number;
  attended?: number;
  completed: number;
  qualified?: number;
};

type CompanyDrive = {
  id: number;
  company_name: string;
  role_title: string;
  drive_date: string | null;
  academic_year: string | null;
  status: string | null;
  applications: number;
  offers: number;
};

type Overview = {
  cohorts: Cohort[];
  departments: { code: string; name: string }[];
  mockEvents: MockEvent[];
  companyDrives: CompanyDrive[];
};

const surface = 'rounded-xl border border-[#DFD7C8] bg-[#F3EFE7] p-4';
const input = 'rounded-lg border border-[#DFD7C8] bg-[#FFFAF4] px-3 py-2 text-sm text-[#17151B]';
const percentage = (part: number, total: number) => total ? `${(100 * part / total).toFixed(1)}%` : '?';
const label = (value: string | null) => value?.replace(/_/g, ' ') || '?';
const hasValue = (value: string | number | null | undefined): value is string | number => value != null && value !== '';

function MockDetails({ event }: { event: MockEvent }) {
  const rounds = Array.isArray(event.rounds) ? event.rounds.flatMap((round) =>
    typeof round === 'string' ? [round] : typeof round?.name === 'string' ? [round.name] : []) : [];
  const fields = [
    ['Academic year', event.academic_year],
    ['Approval', event.approval_status && label(event.approval_status)],
    ['Organizer', event.organizer],
    ['Company', event.company_name],
    ['Duration', event.duration_minutes != null ? `${event.duration_minutes} min` : null],
    ['Registration opens', event.registration_starts_at],
    ['Registration closes', event.registration_ends_at || event.registration_deadline],
    ['Rounds', rounds.join(', ')],
    ['Interview questions', event.question_count],
    ['Minimum CGPA', event.min_cgpa],
    ['Minimum Class XII score', event.min_twelfth_pct != null ? `${event.min_twelfth_pct}%` : null],
    ['Attendance', event.attended],
    ['Qualified', event.qualified],
  ];

  return (
    <details className="rounded-lg border border-[#DFD7C8] bg-[#FFFAF4]">
      <summary className="cursor-pointer px-4 py-3">
        <span className="font-semibold text-[#17151B]">{event.title}</span>
        <span className="mt-1 block pl-4 text-xs text-[#6A6158]">
          {[event.drive_category || (event.kind === 'interview' ? 'AI mock interview' : 'Mock drive'),
            event.target_role, event.schedule, event.scheduled_time, label(event.status),
            `${event.registered} registered`, `${event.completed} completed`].filter(Boolean).join(' ? ')}
        </span>
      </summary>
      <div className="space-y-3 border-t border-[#DFD7C8] px-4 py-3">
        {event.description && <p className="whitespace-pre-wrap text-sm text-[#4A433C]">{event.description}</p>}
        <dl className="grid gap-x-4 gap-y-2 text-xs sm:grid-cols-2 lg:grid-cols-3">
          {fields.map(([name, value]) => hasValue(value) && (
            <div key={name}>
              <dt className="text-[#6A6158]">{name}</dt>
              <dd className="font-medium text-[#17151B]">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </details>
  );
}

export function UniversityCollegeOverview({ collegeId, universityId }: { collegeId: number; universityId: number }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [academicYear, setAcademicYear] = useState('');
  const [batchYear, setBatchYear] = useState('');
  const [kind, setKind] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    let active = true;
    setError('');
    apiRequest(`/api/university/colleges/${collegeId}/overview?universityId=${universityId}`)
      .then((result: Overview) => { if (active) setOverview(result); })
      .catch((err: Error) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [collegeId, universityId, retry]);

  if (error) return (
    <div role="alert" className={surface}>
      <p className="text-sm text-[#17151B]">{error}</p>
      <button type="button" className="mt-2 text-sm font-semibold text-brand-ink underline"
        onClick={() => setRetry((value) => value + 1)}>Retry</button>
    </div>
  );
  if (!overview) return <p role="status" className="text-sm text-[#6A6158]">Loading college details?</p>;

  const years = [...new Set([...overview.mockEvents, ...overview.companyDrives].map((event) => event.academic_year))]
    .sort((a, b) => (b || '').localeCompare(a || ''));
  const batches = [...new Set(overview.cohorts.map((row) => row.batch_year))]
    .sort((a, b) => (b || '').localeCompare(a || ''));
  const cohortRows = overview.cohorts.filter((row) => !batchYear || (row.batch_year || 'unknown') === batchYear);
  const cohort = cohortRows.reduce((sum, row) => ({
    students: sum.students + row.students, placed: sum.placed + row.placed, support: sum.support + row.needs_support,
  }), { students: 0, placed: 0, support: 0 });
  const inAcademicYear = (event: { academic_year: string | null }) =>
    !academicYear || (event.academic_year || 'unknown') === academicYear;
  const match = search.trim().toLowerCase();
  const mockEvents = overview.mockEvents.filter((event) => inAcademicYear(event)
    && (!kind || event.kind === kind)
    && [event.title, event.target_role, event.organizer, event.company_name].some((value) => value?.toLowerCase().includes(match)));
  const companyDrives = overview.companyDrives.filter(inAcademicYear);

  return (
    <div className="space-y-5">
      <section className={surface}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h4 className="font-bold text-[#17151B]">Student cohorts</h4>
            {overview.departments.length > 0 && <p className="mt-1 text-xs text-[#6A6158]">
              {overview.departments.map((department) => department.name || department.code).join(' ? ')}
            </p>}
          </div>
          <label className="flex flex-col gap-1 text-xs text-[#4A433C]">
            Graduation batch
            <select className={input} value={batchYear} onChange={(event) => setBatchYear(event.target.value)}>
              <option value="">All batches</option>
              {batches.map((batch) => <option key={batch || 'unknown'} value={batch || 'unknown'}>{batch || 'Unspecified batch'}</option>)}
            </select>
          </label>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ['Students', cohort.students], ['Placed', cohort.placed], ['Placement rate', percentage(cohort.placed, cohort.students)],
            ['Needs support', cohort.support],
          ].map(([name, value]) => <div key={name} className="rounded-lg bg-[#FFFAF4] p-3">
            <div className="text-xs text-[#6A6158]">{name}</div>
            <div className="text-lg font-bold text-brand-ink">{value}</div>
          </div>)}
        </div>
        <p className="mt-2 text-xs text-[#6A6158]">Support counts students with readiness below 70 or active backlogs.</p>
        {cohortRows.length ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-sm text-[#4A433C]">
              <thead><tr>{['Batch', 'Branch', 'Students', 'Placed', 'Placement rate', 'Avg. readiness'].map((heading) =>
                <th scope="col" key={heading} className="p-2">{heading}</th>)}</tr></thead>
              <tbody>{cohortRows.map((row) => (
                <tr key={JSON.stringify([row.batch_year, row.branch])} className="border-t border-[#DFD7C8]">
                  <td className="p-2">{row.batch_year || 'Unspecified'}</td><td className="p-2">{row.branch || 'Unspecified'}</td>
                  <td className="p-2">{row.students}</td><td className="p-2">{row.placed}</td>
                  <td className="p-2">{percentage(row.placed, row.students)}</td>
                  <td className="p-2">{row.readiness != null ? `${Math.round(row.readiness)}%` : '?'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="mt-3 text-sm text-[#6A6158]">No student cohort records.</p>}
      </section>

      <section className={surface}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h4 className="font-bold text-[#17151B]">Mock and recruitment activity</h4>
          <label className="flex flex-col gap-1 text-xs text-[#4A433C]">
            Academic year
            <select className={input} value={academicYear} onChange={(event) => setAcademicYear(event.target.value)}>
              <option value="">All academic years</option>
              {years.map((year) => <option key={year || 'unknown'} value={year || 'unknown'}>{year || 'Unscheduled'}</option>)}
            </select>
          </label>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ['Mock events', mockEvents.length],
            ['Mock registrations', mockEvents.reduce((sum, event) => sum + event.registered, 0)],
            ['Mock completions', mockEvents.reduce((sum, event) => sum + event.completed, 0)],
            ['Company drives', companyDrives.length],
          ].map(([name, value]) => <div key={name} className="rounded-lg bg-[#FFFAF4] p-3">
            <div className="text-xs text-[#6A6158]">{name}</div>
            <div className="text-lg font-bold text-brand-ink">{value}</div>
          </div>)}
        </div>

        <div className="my-4 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-[#4A433C]">
            Mock event type
            <select className={input} value={kind} onChange={(event) => setKind(event.target.value)}>
              <option value="">All mock events</option>
              <option value="drive">Mock drives</option>
              <option value="interview">AI mock interviews</option>
            </select>
          </label>
          <label className="flex flex-1 flex-col gap-1 text-xs text-[#4A433C]">
            Search mock events
            <input className={input} type="search" value={search} placeholder="Title, role, organizer, or company"
              onChange={(event) => setSearch(event.target.value)} />
          </label>
        </div>
        <div className="space-y-2">
          {mockEvents.length ? mockEvents.map((event) => <MockDetails key={`${event.kind}:${event.id}`} event={event} />)
            : <p role="status" className="text-sm text-[#6A6158]">No mock events match these filters.</p>}
        </div>

        <h5 className="mt-6 font-semibold text-[#17151B]">Company drives</h5>
        {companyDrives.length ? (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[34rem] text-left text-sm text-[#4A433C]">
              <thead><tr>{['Company', 'Role', 'Date', 'Status', 'Applications', 'Offers'].map((heading) =>
                <th scope="col" key={heading} className="p-2">{heading}</th>)}</tr></thead>
              <tbody>{companyDrives.map((drive) => <tr key={drive.id} className="border-t border-[#DFD7C8]">
                <td className="p-2">{drive.company_name}</td><td className="p-2">{drive.role_title}</td>
                <td className="p-2">{drive.drive_date || '?'}</td><td className="p-2">{label(drive.status)}</td>
                <td className="p-2">{drive.applications}</td><td className="p-2">{drive.offers}</td>
              </tr>)}</tbody>
            </table>
          </div>
        ) : <p className="mt-2 text-sm text-[#6A6158]">No company drives for this academic year.</p>}
      </section>
    </div>
  );
}
