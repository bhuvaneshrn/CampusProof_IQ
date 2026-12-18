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
      {/* welcome */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div aria-hidden="true" className="w-12 h-12 rounded-full bg-brand text-brand-on flex items-center justify-center text-base font-bold shrink-0">
            {String(st.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w: string) => w[0]?.toUpperCase()).join('')}
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#17151B] truncate">
              {new Date().getHours() < 12 ? 'Good morning' : new Date().getHours() < 17 ? 'Good afternoon' : 'Good evening'}, {show(String(st.name || '').split(/\s+/)[0])}
            </h2>
            <div className="text-xs text-[#6A6158]">
              {[show(st.department, ''), st.academicYear ? `AY ${st.academicYear}` : '', st.division ? `Div ${st.division}` : '', st.batch ? `Batch ${st.batch}` : '', st.rollNo ? `ID ${st.rollNo}` : '']
                .filter(Boolean)
                .join(' • ')}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Pill tone="info">Target role: {show(st.targetRole, 'Not set')}</Pill>
          <button onClick={() => onNavigate('profile')} className="cursor-pointer" aria-label="Open profile">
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
