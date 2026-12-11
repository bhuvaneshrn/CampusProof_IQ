import React, { useState } from 'react';
import { WhyBox } from '../../components/WhyBox';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Bell,
  Briefcase,
  CalendarClock,
  ClipboardCheck,
  Code2,
  FolderCheck,
  GitBranch,
  LifeBuoy,
  Puzzle,
  Target,
  Users,
} from 'lucide-react';
import { Line, LineChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, Empty, Kpi, Modal, PageState, Pill, SERIES, StudentPageProps, fmtDate, pct, relative, show, useStudentApi } from './shared';

const KIND_TONE: Record<string, any> = { drive: 'info', meeting: 'good', task: 'warn', viva: 'info', mock: 'info', followup: 'neutral', appeal: 'warn' };

export const StudentOverview: React.FC<StudentPageProps> = ({ onNavigate }) => {
  const { data: d, error, loading, reload } = useStudentApi<any>('/api/student/overview');
  const [showFormula, setShowFormula] = useState(false);
  if (!d) return <PageState loading={loading} error={error} onRetry={reload} label="your dashboard" />;

  const r = d.readiness || {};
  const ev = d.evidence || {};
  const sk = d.skills || {};
  const gaps = d.gaps || {};
  const asm = d.assessments || {};
  const pl = d.placements || {};
  const gh = d.projects?.github || {};
  const mt = d.mentorship || {};
  const tasks = d.tasks || {};
  const st = d.student || {};

  return (
    <div className="space-y-5">
      <PageState loading={false} error={error} onRetry={reload} />
      {/* identity strip */}
      <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-base font-bold text-[#17151B]">{show(st.name)}</div>
          <div className="text-xs text-[#6A6158]">
            {[show(st.department, ''), st.division ? `Div ${st.division}` : '', st.batch ? `Batch ${st.batch}` : '', show(st.rollNo, ''), st.academicYear ? `AY ${st.academicYear}` : '']
              .filter(Boolean)
              .join(' • ')}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Pill tone="info">Target role: {show(st.targetRole, 'Not set')}</Pill>
          <button onClick={() => onNavigate('profile')} className="cursor-pointer">
            <Pill tone={(st.profileCompletion?.pct ?? 0) >= 90 ? 'good' : 'warn'}>Profile {st.profileCompletion?.pct ?? 0}% complete</Pill>
          </button>
        </div>
      </div>

      {/* KPI row: every card opens the page that explains its number */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <Kpi label="Placement readiness" value={`${r.score ?? 0}%`} hint="How this is calculated →" icon={Activity} tone="info" onClick={() => setShowFormula(true)} />
        <Kpi
          label="Skills"
          value={`${sk.byCategory?.verified ?? 0}/${sk.total ?? 0}`}
          hint={`verified • ${sk.byCategory?.pending ?? 0} pending • ${sk.byCategory?.expired ?? 0} expired`}
          icon={Puzzle}
          tone="good"
          onClick={() => onNavigate('skills')}
        />
        <Kpi
          label="Open learning gaps"
          value={gaps.openGapsCount ?? 0}
          hint={`${gaps.missingSkillsCount ?? 0} missing + ${gaps.weakEvidenceSkillsCount ?? 0} weak`}
          icon={Target}
          tone={(gaps.openGapsCount ?? 0) > 0 ? 'warn' : 'good'}
          onClick={() => onNavigate('gap')}
        />
        <Kpi
          label="Evidence"
          value={`${ev.verified ?? 0}/${ev.total ?? 0}`}
          hint={`verified • ${ev.pending ?? 0} pending • ${(ev.resubmission ?? 0) + (ev.rejected ?? 0)} to fix`}
          icon={FolderCheck}
          tone={(ev.resubmission ?? 0) + (ev.rejected ?? 0) > 0 ? 'bad' : 'neutral'}
          onClick={() => onNavigate('evidence')}
        />
        <Kpi
          label="Assessments"
          value={asm.mockCompleted + asm.codingCompleted || 0}
          hint={`${asm.mockCompleted ?? 0} mock • ${asm.codingCompleted ?? 0} coding • ${asm.pending ?? 0} pending`}
          icon={ClipboardCheck}
          onClick={() => onNavigate('assessments')}
        />
        <Kpi
          label="Recruitment drives"
          value={pl.applied ?? 0}
          hint={`applied • ${pl.eligibleOpen ?? 0} open & eligible • ${pl.offers ?? 0} offers`}
          icon={Briefcase}
          onClick={() => onNavigate('drives')}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card title="Next actions" subtitle="Generated from your records — each opens the page where you can act." className="lg:col-span-2">
          {(d.nextActions || []).length === 0 ? (
            <Empty>Nothing needs your attention right now.</Empty>
          ) : (
            <ul className="space-y-2">
              {d.nextActions.map((a: any, i: number) => (
                <li key={i}>
                  <button
                    onClick={() => onNavigate(a.page)}
                    className="w-full text-left p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] hover:border-brand flex items-center justify-between gap-3 text-xs text-[#17151B] cursor-pointer"
                  >
                    <span>{a.text}</span>
                    <ArrowRight className="w-4 h-4 text-brand-ink shrink-0" />
                  </button>
                  <WhyBox e={a.explanation} className="block px-3 pb-1" />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Coming up (next 7 days)" actions={<Bell className="w-4 h-4 text-[#6A6158]" />}>
          {(d.reminders || []).length === 0 ? (
            <Empty>No deadlines, meetings or drives in the next 7 days.</Empty>
          ) : (
            <ul className="space-y-2">
              {d.reminders.map((m: any, i: number) => (
                <li key={i}>
                  <button onClick={() => onNavigate(m.page)} className="w-full text-left p-2.5 rounded-xl border border-[#DFD7C8] hover:border-brand cursor-pointer">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#17151B]">{m.title}</span>
                      <Pill tone={KIND_TONE[m.kind] || 'neutral'}>{m.kind}</Pill>
                    </div>
                    <div className="text-[11px] text-[#6A6158]">
                      {fmtDate(m.date)} • {relative(m.date)}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card
          title="Mock drive performance"
          subtitle="Overall machine score per attempt (%)"
          actions={
            <button onClick={() => onNavigate('assessments')} className="text-xs text-brand-ink hover:underline cursor-pointer">
              All attempts →
            </button>
          }
          className="lg:col-span-2"
        >
          {(asm.trend || []).length === 0 ? (
            <Empty action={<button onClick={() => onNavigate('mock')} className="text-xs text-brand-ink underline cursor-pointer">Open college mock drives</button>}>
              You have not completed a mock drive yet.
            </Empty>
          ) : (
            <div className="h-48" role="img" aria-label="Mock drive overall score by attempt">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={asm.trend} margin={{ top: 8, right: 16, bottom: 18, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#DFD7C8" />
                  <XAxis dataKey="label" fontSize={11} stroke="#6A6158" label={{ value: 'Attempt', position: 'insideBottom', offset: -10, fontSize: 11 }} />
                  <YAxis domain={[0, 100]} fontSize={11} stroke="#6A6158" unit="%" />
                  <Tooltip formatter={(v: any) => [`${v}%`, 'Overall score']} labelFormatter={(l, p: any) => `${l}${p?.[0]?.payload?.date ? ` — ${p[0].payload.date}` : ''}`} />
                  <Line type="monotone" dataKey="pct" name="Overall score" stroke={SERIES[0]} strokeWidth={2.5} dot={{ r: 4 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="grid grid-cols-3 gap-2 text-[11px] text-[#4A433C]">
            <div>
              Latest mock: <strong>{asm.latest ? `${pct(asm.latest.pct)}` : '—'}</strong>
              {asm.latest?.comparison?.deltaPoints != null && (
                <span className={asm.latest.comparison.deltaPoints >= 0 ? 'text-brand-accent-ink' : 'text-rose-700'}>
                  {' '}
                  ({asm.latest.comparison.deltaPoints >= 0 ? '+' : ''}
                  {asm.latest.comparison.deltaPoints} pts)
                </span>
              )}
            </div>
            <div>
              Latest coding test: <strong>{asm.latestCoding ? pct(asm.latestCoding.pct) : '—'}</strong>
            </div>
            <div>
              Eligibility basis: <strong>{d.mockDrives?.eligibilityBasis?.available ? `${pct(d.mockDrives.eligibilityBasis.percentage)} (${d.mockDrives.eligibilityBasis.sourceMonth})` : 'No mock result'}</strong>
            </div>
          </div>
        </Card>

        <Card title="Mentorship" actions={<button onClick={() => onNavigate('mentorship')} className="text-xs text-brand-ink hover:underline cursor-pointer">Open →</button>}>
          {(mt.mentors || []).length === 0 ? (
            <Empty>No mentor is allocated to you yet. Your T&amp;P officer or department coordinator assigns mentors.</Empty>
          ) : (
            <ul className="space-y-2">
              {mt.mentors.map((m: any, i: number) => (
                <li key={i} className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                  <div className="text-xs font-semibold text-[#17151B] flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-brand-ink" /> {show(m.name)}
                  </div>
                  <div className="text-[11px] text-[#6A6158]">{[show(m.type, ''), show(m.purpose, ''), show(m.skillFocus, '')].filter(Boolean).join(' • ')}</div>
                </li>
              ))}
            </ul>
          )}
          <div className="text-[11px] text-[#4A433C] grid grid-cols-2 gap-1">
            <span>Open mentor tasks: <strong>{mt.pendingTasks ?? 0}</strong></span>
            <span>Upcoming meetings: <strong>{mt.upcomingMeetings ?? 0}</strong></span>
            <span className="col-span-2">
              Next follow-up: <strong>{mt.nextFollowUp ? `${fmtDate(mt.nextFollowUp.date)} with ${show(mt.nextFollowUp.with)}` : 'None scheduled'}</strong>
            </span>
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Kpi label="Learning tasks" value={tasks.open ?? 0} hint={`open • ${tasks.overdue ?? 0} overdue • ${tasks.awaitingReview ?? 0} in review`} icon={BookOpen} tone={(tasks.overdue ?? 0) > 0 ? 'bad' : 'neutral'} onClick={() => onNavigate('learning')} />
        <Kpi
          label="GitHub & projects"
          value={gh.accountConnected ? `@${gh.username}` : 'Not connected'}
          hint={`${d.projects?.verified ?? 0} verified project(s) • ${gh.verifiedRepoCount ?? 0} verified repo(s)`}
          icon={GitBranch}
          onClick={() => onNavigate('projects')}
        />
        <Kpi
          label="Interviews & vivas"
          value={(d.interviews?.pending ?? 0) + (d.interviews?.vivasScheduled ?? 0)}
          hint={`pending • ${d.interviews?.completed ?? 0} AI interviews done • ${d.interviews?.vivasCompleted ?? 0} vivas done`}
          icon={CalendarClock}
          onClick={() => onNavigate('evaluations')}
        />
        <Kpi
          label="Support plans"
          value={d.support?.active ?? 0}
          hint={d.support?.nextFollowUp ? `next follow-up ${fmtDate(d.support.nextFollowUp.date, false)}` : 'active support plans'}
          icon={LifeBuoy}
          onClick={() => onNavigate('support')}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card title="Learning gaps for your target role" subtitle={gaps.definitionLong}>
          {(gaps.openGapsCount ?? 0) === 0 ? (
            <Empty>No open gaps for {show(gaps.targetRole, 'your target role')}.</Empty>
          ) : (
            <div className="space-y-2 text-xs">
              {(gaps.missingSkills || []).length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[#6A6158] w-28">Missing:</span>
                  {gaps.missingSkills.map((s: string) => <Pill key={s} tone="bad">{s}</Pill>)}
                </div>
              )}
              {(gaps.weakEvidenceSkills || []).length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[#6A6158] w-28">Weak evidence:</span>
                  {gaps.weakEvidenceSkills.map((s: string) => <Pill key={s} tone="warn">{s}</Pill>)}
                </div>
              )}
              <button onClick={() => onNavigate('gap')} className="text-xs text-brand-ink hover:underline cursor-pointer">
                See the reason for each skill →
              </button>
            </div>
          )}
        </Card>

        <Card title="Recent activity">
          {(d.recentActivity || []).length === 0 ? (
            <Empty>No activity recorded yet.</Empty>
          ) : (
            <ul className="divide-y divide-[#DFD7C8]">
              {d.recentActivity.slice(0, 8).map((a: any, i: number) => (
                <li key={i}>
                  <button onClick={() => a.page && onNavigate(a.page)} className="w-full text-left py-2 flex items-center justify-between gap-3 cursor-pointer">
                    <span className="text-xs text-[#17151B]">{a.text}</span>
                    <span className="text-[10.5px] text-[#7E746A] shrink-0">{relative(a.at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <button onClick={() => onNavigate('coding')} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] hover:border-brand text-left cursor-pointer">
          <div className="text-sm font-semibold text-[#17151B] flex items-center gap-2">
            <Code2 className="w-4 h-4 text-brand-ink" /> Practise a coding test
          </div>
          <div className="text-xs text-[#6A6158] mt-1">Generated questions, real test cases, machine-scored results.</div>
        </button>
        <button onClick={() => onNavigate('mock')} className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] hover:border-brand text-left cursor-pointer">
          <div className="text-sm font-semibold text-[#17151B] flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-brand-ink" /> College mock drives
          </div>
          <div className="text-xs text-[#6A6158] mt-1">
            {(d.mockDrives?.upcoming || []).length
              ? `${d.mockDrives.upcoming.length} upcoming • ${d.mockDrives.upcoming.filter((u: any) => u.registered).length} registered`
              : 'No upcoming mock drives scheduled.'}
          </div>
        </button>
      </div>

      {showFormula && (
        <Modal title={`Placement readiness: ${r.score ?? 0}%`} onClose={() => setShowFormula(false)} wide>
          <p className="text-xs text-[#4A433C] mb-3">
            The same score is used on every page and by your mentors and T&amp;P officer. It is the sum of the components below.
          </p>
          <div className="space-y-2">
            {(r.components || []).map((c: any) => (
              <div key={c.key} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                <div className="flex items-center justify-between text-xs font-semibold text-[#17151B]">
                  <span>{c.label}</span>
                  <span>
                    {c.points} / {c.weight}
                  </span>
                </div>
                <div className="text-[11px] text-[#4A433C] mt-0.5">Your input: {show(c.input)}</div>
                <div className="text-[10.5px] text-[#7E746A]">Rule: {c.rule}</div>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
};
