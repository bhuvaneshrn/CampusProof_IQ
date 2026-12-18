import React, { useEffect, useState } from 'react';
import { ArrowRight, CalendarOff, GraduationCap, Percent, Search } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Btn, Card, Empty, Meter, PageState, Pill, StudentPageProps, Table, Td, Th, Tone, fmtDate, inputCls, relative, show, useStudentApi } from './shared';

// Pages added for the seven-section Student Portal. Every one reads records that already exist (the overview, placements,
// mentorship, target-company and skill-analysis endpoints), so nothing is stored twice and the T&P / mentor / recruiter
// portals stay the single source of truth.

const KIND_TONE: Record<string, Tone> = { drive: 'info', meeting: 'good', task: 'warn', viva: 'info', mock: 'info', followup: 'neutral', appeal: 'warn' };
const KIND_LABEL: Record<string, string> = {
  drive: 'Company drive',
  meeting: 'Mentor meeting',
  task: 'Learning task',
  viva: 'Walkthrough / viva',
  mock: 'Mock drive',
  followup: 'Follow-up',
  appeal: 'Appeal',
};

// ---------------------------------------------------------------------------------------------------------------------
// Home > Upcoming Activities
// ---------------------------------------------------------------------------------------------------------------------
export const StudentUpcoming: React.FC<StudentPageProps> = ({ onNavigate }) => {
  const ov = useStudentApi<any>('/api/student/overview');
  const pl = useStudentApi<any>('/api/student/placements');
  if (!ov.data) return <PageState loading={ov.loading} error={ov.error} onRetry={ov.reload} label="your upcoming activities" />;
  const reminders: any[] = ov.data.reminders || [];
  const mocks: any[] = ov.data.mockDrives?.upcoming || [];
  const openDrives: any[] = (pl.data?.drives || []).filter((x: any) => x.registrationOpen && !x.application);

  return (
    <div className="space-y-5">
      <PageState loading={false} error={pl.error} onRetry={pl.reload} />
      <Card title="Next 7 days" subtitle="Deadlines, meetings, vivas and drives from your own records.">
        {reminders.length === 0 ? (
          <Empty>Nothing is due in the next 7 days.</Empty>
        ) : (
          <ul className="space-y-2">
            {reminders.map((m, i) => (
              <li key={i}>
                <button onClick={() => onNavigate(m.page)} className="w-full text-left p-3 rounded-xl border border-[#DFD7C8] hover:border-brand flex flex-wrap items-center justify-between gap-2 cursor-pointer">
                  <span>
                    <span className="block text-xs font-semibold text-[#17151B]">{m.title}</span>
                    <span className="text-[11px] text-[#6A6158]">
                      {fmtDate(m.date)} • {relative(m.date)}
                    </span>
                  </span>
                  <Pill tone={KIND_TONE[m.kind] || 'neutral'}>{KIND_LABEL[m.kind] || m.kind}</Pill>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card
          title="Company drives open for registration"
          actions={
            <Btn onClick={() => onNavigate('drives')}>
              All drives <ArrowRight className="w-3.5 h-3.5" />
            </Btn>
          }
        >
          {pl.loading && !pl.data ? (
            <Empty>Loading drives…</Empty>
          ) : openDrives.length === 0 ? (
            <Empty>No company drive is open for registration right now.</Empty>
          ) : (
            <ul className="space-y-2">
              {openDrives.slice(0, 6).map((x) => (
                <li key={x.id} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-xs flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong className="text-[#17151B]">{x.company}</strong> — {x.role}
                    <span className="block text-[11px] text-[#6A6158]">{x.deadline ? `Register by ${fmtDate(x.deadline, false)}` : 'No deadline set'}</span>
                  </span>
                  <Pill tone={x.eligible ? 'good' : 'bad'}>{x.eligible ? 'Eligible' : 'Not eligible'}</Pill>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Upcoming mock drives"
          actions={
            <Btn onClick={() => onNavigate('mock')}>
              Mock drives <ArrowRight className="w-3.5 h-3.5" />
            </Btn>
          }
        >
          {mocks.length === 0 ? (
            <Empty>No mock drive is scheduled.</Empty>
          ) : (
            <ul className="space-y-2">
              {mocks.map((m, i) => (
                <li key={i} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-xs flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong className="text-[#17151B]">{m.title}</strong>
                    <span className="block text-[11px] text-[#6A6158]">{fmtDate(m.scheduledDate || m.date, false)}</span>
                  </span>
                  <Pill tone={m.registered ? 'good' : 'neutral'}>{m.registered ? 'Registered' : 'Not registered'}</Pill>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------------------------
// Events: the platform has no events service yet. Say so plainly instead of showing invented data.
// ---------------------------------------------------------------------------------------------------------------------
const EVENT_COPY: Record<string, { title: string; needs: string }> = {
  events: { title: 'View Events', needs: 'a list of college events (title, description, date, venue, eligibility, registration deadline) published by the T&P Officer' },
  event_registrations: { title: 'My Registrations', needs: 'an event-registration record per student with a status, so registrations can be shown, changed or cancelled' },
  event_history: { title: 'Event History', needs: 'attendance and outcome records for events, kept separate from company-drive applications' },
};

export const StudentEvents: React.FC<StudentPageProps & { view: string }> = ({ view, onNavigate }) => {
  const c = EVENT_COPY[view] || EVENT_COPY.events;
  return (
    <Card title={c.title}>
      <div className="p-6 rounded-xl border border-dashed border-[#CFC4B2] space-y-3 text-xs text-[#4A433C]" role="status">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#17151B]">
          <CalendarOff className="w-4 h-4 text-brand-ink" /> Events are not available yet
        </div>
        <p>
          This build of CampusProof IQ has no events service: there is no event table or API, and the T&amp;P Officer portal has no way to publish events. To avoid
          showing made-up data, this page stays empty until that exists.
        </p>
        <p>
          Missing integration: <strong>{c.needs}</strong>. Events must stay separate from company-drive applications and from workshops assigned by the T&amp;P Officer.
        </p>
        <div className="flex flex-wrap gap-2">
          <Btn onClick={() => onNavigate('drives')}>Company drives</Btn>
          <Btn onClick={() => onNavigate('workshops')}>Assigned workshops</Btn>
        </div>
      </div>
    </Card>
  );
};

// ---------------------------------------------------------------------------------------------------------------------
// Learning > Assigned Workshops (training programmes the T&P Officer enrolled the student in)
// ---------------------------------------------------------------------------------------------------------------------
export const StudentWorkshops: React.FC<StudentPageProps> = ({ onNavigate }) => {
  const m = useStudentApi<any>('/api/student/mentorship');
  const g = useStudentApi<any>('/api/student/skills/analysis');
  if (!m.data) return <PageState loading={m.loading} error={m.error} onRetry={m.reload} label="your workshops" />;
  const programmes: any[] = m.data.programmes || [];
  const gapSkills = new Set<string>(
    ((g.data?.gaps?.items || []) as any[]).filter((i) => i.isGap).map((i) => String(i.skill).toLowerCase())
  );
  const closes = (p: any) => [...gapSkills].some((s) => String(p.skillArea || '').toLowerCase().includes(s) || s.includes(String(p.skillArea || '').toLowerCase()) && p.skillArea);
  const active = programmes.filter((p) => !['completed', 'cancelled'].includes(String(p.status).toLowerCase()));

  return (
    <div className="space-y-5">
      <PageState loading={false} error={g.error} onRetry={g.reload} />
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <Card><div className="text-[11px] text-[#6A6158]">Assigned</div><div className="text-2xl font-bold text-[#17151B]">{programmes.length}</div></Card>
        <Card><div className="text-[11px] text-[#6A6158]">In progress</div><div className="text-2xl font-bold text-[#17151B]">{active.length}</div></Card>
        <Card><div className="text-[11px] text-[#6A6158]">Linked to a skill gap</div><div className="text-2xl font-bold text-[#17151B]">{programmes.filter(closes).length}</div></Card>
      </div>
      <Card
        title="Workshops assigned by your T&P Officer"
        subtitle="These are enrolments made for you. They are separate from open college events."
        actions={<Btn onClick={() => onNavigate('gap')}>See my skill gaps</Btn>}
      >
        {programmes.length === 0 ? (
          <Empty action={<Btn onClick={() => onNavigate('gap')}>Review skill gaps</Btn>}>
            <GraduationCap className="w-5 h-5 mx-auto mb-1 text-brand-ink" />
            No workshop has been assigned to you yet. When your T&amp;P Officer enrols you, it appears here automatically.
          </Empty>
        ) : (
          <Table head={<><Th>Workshop</Th><Th>Skill area</Th><Th>Mentor</Th><Th>Dates</Th><Th>Mode</Th><Th>Progress</Th><Th>Status</Th></>}>
            {programmes.map((p, i) => (
              <tr key={i}>
                <Td className="font-semibold text-[#17151B]">
                  {p.title}
                  {closes(p) && <span className="ml-2"><Pill tone="warn">Closes a skill gap</Pill></span>}
                </Td>
                <Td>{show(p.skillArea)}</Td>
                <Td>{show(p.mentorName)}</Td>
                <Td>{[p.start && fmtDate(p.start, false), p.end && fmtDate(p.end, false)].filter(Boolean).join(' → ') || '—'}</Td>
                <Td>{show(p.mode)}</Td>
                <Td className="min-w-[110px]"><Meter value={Number(p.progress) || 0} /><span className="text-[10.5px] text-[#6A6158]">{Number(p.progress) || 0}%</span></Td>
                <Td><Pill tone={String(p.status).toLowerCase() === 'completed' ? 'good' : 'info'}>{show(p.status)}</Pill></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------------------------
// Target & Gap > Target Roles
// ---------------------------------------------------------------------------------------------------------------------
export const TargetRolesPage: React.FC<StudentPageProps & { onChanged?: () => void }> = ({ onToast, onNavigate, onChanged }) => {
  const [role, setRole] = useState('');
  const [typed, setTyped] = useState('');
  const [suggest, setSuggest] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  // Suggestions for the search box (catalog roles that contain what was typed).
  useEffect(() => {
    const id = window.setTimeout(() => {
      apiRequest<{ matches: string[] }>(`/api/student/roles/search?q=${encodeURIComponent(typed)}`).then((r) => setSuggest(r.matches || [])).catch(() => {});
    }, 200);
    return () => window.clearTimeout(id);
  }, [typed]);
  const { data, error, loading, reload } = useStudentApi<any>(`/api/student/skills/analysis${role ? `?role=${encodeURIComponent(role)}` : ''}`, [role]);
  const prof = useStudentApi<any>('/api/student/overview');
  if (!data) return <PageState loading={loading} error={error} onRetry={reload} label="target roles" />;
  const g = data.gaps || {};
  const viewing: string = data.roleInfo?.name || role || g.targetRole || '';
  const saved: string = prof.data?.student?.targetRole || g.targetRole || '';
  const items: any[] = g.items || [];
  const roleList: string[] = data.roles || [];
  const extraRole = viewing && !roleList.includes(viewing) ? viewing : '';   // a role the student typed that is not in the built-in list
  const roleSource: string = data.roleInfo?.source || 'catalog';

  const lookUp = (e: React.FormEvent) => {
    e.preventDefault();
    const t = typed.trim();
    if (t) setRole(t);
  };

  const setAsTarget = async () => {
    setBusy(true);
    try {
      await apiRequest('/api/student/profile', { method: 'PUT', body: JSON.stringify({ targetRoles: [viewing] }) });
      onToast(`${viewing} is now your target role.`);
      await Promise.all([prof.reload(), reload()]);
      onChanged?.();
    } catch (err: any) {
      onToast(err?.message || 'Could not save the target role.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageState loading={false} error={prof.error} onRetry={prof.reload} />
      <Card title="Browse roles" subtitle={`Your saved target role: ${show(saved, 'not set')}`}>
        <form onSubmit={lookUp} className="flex flex-wrap items-center gap-2" role="search">
          <div className="relative min-w-[16rem] flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7E746A]" />
            <input
              list="role-suggestions"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              maxLength={60}
              placeholder="Type any role you are aiming for, e.g. Data Analyst, UI/UX Designer, DevOps Engineer"
              aria-label="Role you are aiming for"
              className={`${inputCls} pl-9`}
            />
            <datalist id="role-suggestions">{suggest.map((m) => <option key={m} value={m} />)}</datalist>
          </div>
          <Btn variant="primary" type="submit" busy={loading && !!role} disabled={!typed.trim()}>Show required skills</Btn>
        </form>
        <p className="mt-2 text-[11px] text-[#6A6158]">Not in the list? Type it. The skills for that role are worked out for you and compared with your verified skills.</p>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Available roles">
          {extraRole && (
            <button onClick={() => setRole(extraRole)} aria-pressed className="px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer bg-brand text-brand-on">
              {extraRole}{extraRole === saved ? ' ✓' : ''}
            </button>
          )}
          {roleList.map((r: string) => (
            <button
              key={r}
              onClick={() => setRole(r)}
              aria-pressed={viewing === r}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${viewing === r ? 'bg-brand text-brand-on' : 'bg-[#FFFAF4] border border-[#DFD7C8] text-[#4A433C]'}`}
            >
              {r}
              {r === saved ? ' ✓' : ''}
            </button>
          ))}
        </div>
      </Card>
      <Card
        title={`Required skills for ${show(viewing)}`}
        subtitle="Your status against each requirement, from your own verified records."
        actions={
          <>
            <Btn variant="primary" busy={busy} onClick={setAsTarget} disabled={!viewing || viewing === saved}>
              {viewing === saved ? 'Current target role' : 'Set as my target role'}
            </Btn>
            <Btn onClick={() => onNavigate('gap')}>Skill gap</Btn>
          </>
        }
      >
        {roleSource !== 'catalog' && (
          <div role="note" className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-[#4A433C]">
            {roleSource === 'ai'
              ? 'This role is not in our built-in list, so the required skills below were suggested by AI from the role name. Treat them as a good starting point and check them against real job descriptions.'
              : 'This role is not in our built-in list and the AI service is not available right now, so these skills are a rough estimate from the role name. Check them against real job descriptions.'}
          </div>
        )}
        {items.length === 0 ? (
          <Empty>No skill requirements are defined for this role.</Empty>
        ) : (
          <Table head={<><Th>Skill</Th><Th>Requirement</Th><Th>Your status</Th></>}>
            {items.map((i) => (
              <tr key={i.skill}>
                <Td className="font-semibold text-[#17151B]">{i.skill}</Td>
                <Td>{i.requirement}</Td>
                <Td><Pill tone={i.isGap ? 'warn' : 'good'}>{(data.gapCategoryLabels || g.categoryLabels || {})[i.category] || i.category}</Pill></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------------------------
// Target & Gap > Company-wise Fit
// ---------------------------------------------------------------------------------------------------------------------
const STATUS_LABEL: Record<string, string> = { met: 'Verified', awaiting_verification: 'Awaiting verification', claimed_only: 'Declared only', expired: 'Expired', missing: 'Not on profile' };
const STATUS_TONE: Record<string, Tone> = { met: 'good', awaiting_verification: 'info', claimed_only: 'warn', expired: 'bad', missing: 'bad' };

export const CompanyFitPage: React.FC<StudentPageProps> = ({ onNavigate }) => {
  const { data, error, loading, reload } = useStudentApi<any>('/api/student/target-companies');
  if (!data) return <PageState loading={loading} error={error} onRetry={reload} label="company-wise fit" />;
  const items: any[] = data.items || [];
  if (items.length === 0) {
    return (
      <Card title="Company-wise fit">
        <Empty action={<Btn variant="primary" onClick={() => onNavigate('target_companies')}>Choose target companies</Btn>}>
          <Percent className="w-5 h-5 mx-auto mb-1 text-brand-ink" />
          Select at least one target company to see how well your verified skills match its published requirements.
        </Empty>
      </Card>
    );
  }
  return (
    <div className="space-y-5">
      {items.map((c) => {
        const all = [...(c.mustHave || []).map((m: any) => ({ ...m, kind: 'Must-have' })), ...(c.preferred || []).map((m: any) => ({ ...m, kind: 'Preferred' }))];
        const missing = all.filter((m) => m.status !== 'met');
        const matched = all.filter((m) => m.status === 'met');
        return (
          <Card
            key={c.id}
            title={`${c.company}${c.role ? ` — ${c.role}` : ''}`}
            subtitle={c.hasRequirements ? `Drive ${String(c.driveDate || '').slice(0, 10)} • requirements ${c.requirementVersion?.jd || ''}` : undefined}
            actions={c.hasRequirements && c.readyPct != null ? <Pill tone={c.readyPct >= 70 ? 'good' : c.readyPct >= 40 ? 'warn' : 'bad'}>{c.readyPct}% fit</Pill> : undefined}
          >
            {!c.hasRequirements ? (
              <Empty>{c.reason || 'This company has no published requirements yet.'}</Empty>
            ) : (
              <>
                <div>
                  <Meter value={c.readyPct ?? 0} />
                  <div className="text-[11px] text-[#6A6158] mt-1">
                    {c.mustHaveMet} of {c.mustHaveTotal} must-have skills proven
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1.5">
                    <div className="font-semibold text-[#17151B]">Matched skills ({matched.length})</div>
                    {matched.length === 0 ? <div className="text-[#6A6158]">None verified yet.</div> : matched.map((m) => (
                      <div key={m.kind + m.skill} className="flex items-center justify-between gap-2"><span>{m.skill} <span className="text-[#9A8F80]">({m.kind})</span></span><Pill tone="good">Verified</Pill></div>
                    ))}
                  </div>
                  <div className="space-y-1.5">
                    <div className="font-semibold text-[#17151B]">Missing or unverified ({missing.length})</div>
                    {missing.length === 0 ? <div className="text-[#6A6158]">Every required skill is verified.</div> : missing.map((m) => (
                      <div key={m.kind + m.skill} className="flex items-center justify-between gap-2"><span>{m.skill} <span className="text-[#9A8F80]">({m.kind})</span></span><Pill tone={STATUS_TONE[m.status] || 'neutral'}>{STATUS_LABEL[m.status] || m.status}</Pill></div>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {missing.length > 0 && <Btn variant="primary" onClick={() => onNavigate('evidence')}>Submit evidence for missing skills</Btn>}
                  <Btn onClick={() => onNavigate('recommendations')}>Improvement recommendations</Btn>
                  <Btn onClick={() => onNavigate('eligibility')}>Eligibility rules</Btn>
                </div>
              </>
            )}
          </Card>
        );
      })}
    </div>
  );
};
