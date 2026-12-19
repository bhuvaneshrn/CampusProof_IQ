import React, { useState } from 'react';
import { WhyBox } from '../../components/WhyBox';
import { ExternalLink, HeartHandshake, UserPlus, X } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiRequest } from '../../lib/api';
import { Button, Empty, ErrorNote, Loading, useApi } from '../../components/admin/ui';
import { Meter, Pill, Segmented, StatusPill, Table, Td, Th, fmtDate } from '../mentor/ui';
import { AssignMentorModal, InterventionModal } from './actions';
import { BandPill, CATEGORY_LABEL, CATEGORY_TONE, ExportButtons, FLAG_TONE, Note, SERIES, Stat, fmt, fmtPct, useDept } from './shared';
import { useDialogAccessibility } from '../../components/SharedUi';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'skills', label: 'Skills' },
  { id: 'assessments', label: 'Assessments' },
  { id: 'projects', label: 'Projects & GitHub' },
  { id: 'drives', label: 'Drives' },
  { id: 'mentorship', label: 'Mentorship' },
  { id: 'interventions', label: 'Interventions' },
];

/** Everything about one department student: readiness history, skills, assessments, projects, drives, mentors and support. */
export const StudentProfileDrawer: React.FC<{ studentId: number; onClose: () => void }> = ({ studentId, onClose }) => {
  const drawerRef = useDialogAccessibility<HTMLElement>(true, onClose);
  const { refreshKey } = useDept();
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/dept/students/${studentId}/profile`), [studentId, refreshKey]);
  const [tab, setTab] = useState('overview');
  const [modal, setModal] = useState<'' | 'intervention' | 'mentor'>('');
  const s = data?.student;
  const p = data?.personal;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex justify-end" onClick={onClose}>
      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Student profile"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl h-full flex flex-col bg-[#F3EFE7] border-l border-[#CFC4B2] shadow-2xl"
      >
        <header className="bg-[#FFFAF4] border-b border-[#DFD7C8] px-5 py-3.5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-base font-bold text-[#17151B] flex items-center gap-2">
              {s?.name || 'Student profile'} {s && <BandPill band={s.band} />}
              {s?.needsSupport && <Pill tone="bad">Needs support</Pill>}
            </div>
            {s && (
              <div className="text-[11px] text-[#6A6158]">
                {s.rollNo} · {s.branch} · Batch {s.batchYear} · Div {s.division} · {s.email}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {s && (
              <>
                <Button variant="primary" onClick={() => setModal('intervention')}>
                  <HeartHandshake className="w-3.5 h-3.5" /> Create intervention
                </Button>
                <Button onClick={() => setModal('mentor')}>
                  <UserPlus className="w-3.5 h-3.5" /> Assign / recommend mentor
                </Button>
                <ExportButtons report="student_history" params={{ studentId }} label="Participation history" />
              </>
            )}
            <button onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-[#6A6158] hover:bg-[#EAE3D5] cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading && !data ? (
            <Loading label="Loading profile…" />
          ) : error && !data ? (
            <ErrorNote message={error} onRetry={reload} />
          ) : (
            <>
              <Segmented value={tab} onChange={setTab} options={TABS} />
              {tab === 'overview' && <Overview data={data} />}
              {tab === 'skills' && <Skills data={data} />}
              {tab === 'assessments' && <Assessments data={data} />}
              {tab === 'projects' && <Projects data={data} />}
              {tab === 'drives' && <Drives data={data} />}
              {tab === 'mentorship' && <Mentorship data={data} />}
              {tab === 'interventions' && <Interventions data={data} />}
            </>
          )}
        </div>
      </aside>
      {modal === 'intervention' && s && (
        <div onClick={(e) => e.stopPropagation()}>
          <InterventionModal student={{ ...s, recommendations: data.recommendations }} onClose={() => setModal('')} onDone={() => { setModal(''); setTab('interventions'); }} />
        </div>
      )}
      {modal === 'mentor' && s && (
        <div onClick={(e) => e.stopPropagation()}>
          <AssignMentorModal student={s} onClose={() => setModal('')} onDone={() => { setModal(''); setTab('mentorship'); }} />
        </div>
      )}
    </div>
  );
};

const Box: React.FC<{ title: string; children: React.ReactNode; count?: number }> = ({ title, children, count }) => (
  <section className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2.5">
    <h3 className="text-[13px] font-bold text-[#17151B]">
      {title} {count !== undefined && <span className="text-[11px] font-semibold text-[#7E746A]">({count})</span>}
    </h3>
    {children}
  </section>
);

const Overview: React.FC<{ data: any }> = ({ data }) => {
  const s = data.student;
  const p = data.personal;
  const hist = data.readinessHistory.map((h: any) => ({ ...h, label: fmtDate(h.at, false) }));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Stat label="Readiness (canonical)" value={`${s.readiness}%`} />
        <Stat label="CGPA / backlogs" value={`${fmt(p.cgpa)} / ${p.backlogs ?? 0}`} hint={`12th: ${fmt(p.twelfthPct)}%`} />
        <Stat label="Verified skills" value={`${s.verifiedSkillsCount} / ${s.totalSkills}`} hint={`${s.pendingSkillsCount} pending verification`} />
        <Stat label="Latest mock" value={fmtPct(s.latestAssessmentPct)} hint={s.previousAssessmentPct != null ? `previous ${s.previousAssessmentPct}%` : 'no earlier attempt'} />
        <Stat label="Placement" value={s.placementStatus} hint={s.placedCompany ? `${s.placedCompany} · ${s.packageLpa} LPA` : undefined} />
        <Stat label="Drives registered" value={s.driveApplications} hint={`${s.eligibleDrivesCount} eligible · ${s.offers} offers`} />
        <Stat label="Mentors" value={s.mentors.length} hint={s.mentors.map((m: any) => m.name).join(', ') || 'none'} />
        <Stat label="Target role" value={s.gaps.targetRole} hint={(p.targetRoles || []).join(', ')} />
      </div>
      <Box title="Readiness progression">
        {hist.length < 2 ? (
          <Note>Only the current value is recorded so far ({s.readiness}%). History builds as readiness is recalculated.</Note>
        ) : (
          <div className="h-48" role="img" aria-label="Readiness over time">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={hist} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="#EAE3D5" />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#6A6158' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: '#6A6158' }} unit="%" />
                <Tooltip formatter={(v: any) => [`${v}%`, 'Readiness']} />
                <Line type="monotone" dataKey="readiness" stroke={SERIES.primary} strokeWidth={2} dot={{ r: 4 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        <Note>Each point is a stored progress snapshot; the last point is the current calculation.</Note>
      </Box>
      <Box title="Support flags" count={s.flags.length}>
        {s.flags.length === 0 ? (
          <Note>No support flags.</Note>
        ) : (
          <ul className="space-y-1.5">
            {s.flags.map((f: any) => (
              <li key={f.code} className="text-[11.5px] flex gap-2 items-start">
                <Pill tone={FLAG_TONE[f.category]}>{f.label}</Pill>
                <span className="text-[#4A433C]">{f.detail}</span>
              </li>
            ))}
          </ul>
        )}
      </Box>
      <Box title="Recommendations from recorded results" count={data.recommendations.length}>
        {data.recommendations.length === 0 ? (
          <Note>Nothing recommended.</Note>
        ) : (
          <ul className="space-y-1.5">
            {data.recommendations.map((r: any, i: number) => (
              <li key={i} className="text-[11.5px]">
                <Pill tone="info">{r.area}</Pill> <b className="text-[#17151B]">{r.action}</b>
                <div className="text-[10.5px] text-[#7E746A] ml-1">Based on: {r.basis} <WhyBox e={r.explanation} /></div>
              </li>
            ))}
          </ul>
        )}
      </Box>
      {data.batchHistory.length > 0 && (
        <Box title="Batch association changes" count={data.batchHistory.length}>
          {data.batchHistory.map((b: any, i: number) => (
            <div key={i} className="text-[11.5px]">
              {fmtDate(b.at)} — {b.by}: {b.details.from} → {b.details.to} ({b.details.reason})
            </div>
          ))}
        </Box>
      )}
    </div>
  );
};

const Skills: React.FC<{ data: any }> = ({ data }) => (
  <Box title="Skill ledger" count={data.skills.length}>
    {data.skills.length === 0 ? (
      <Empty>No skills recorded.</Empty>
    ) : (
      <Table head={<><Th>Skill</Th><Th>Verification</Th><Th>Verified proficiency</Th><Th>Unverified confidence</Th><Th>Source</Th><Th>Verified by</Th></>}>
        {data.skills.map((k: any) => (
          <tr key={k.name}>
            <Td className="font-semibold">{k.name}</Td>
            <Td><Pill tone={CATEGORY_TONE[k.category]}>{CATEGORY_LABEL[k.category]}</Pill> <span className="text-[10px] text-[#7E746A]">{k.state}</span></Td>
            <Td>{k.verifiedScore != null ? <><Meter value={k.verifiedScore} />{k.proficiencyLevel && <span className="text-[10px]">{k.proficiencyLevel}</span>}</> : '—'}</Td>
            <Td>{k.unverifiedConfidence != null ? `${k.unverifiedConfidence}% (claim)` : '—'}</Td>
            <Td>{fmt(k.source)}</Td>
            <Td>{k.verifiedBy ? `${k.verifiedBy}${k.verifiedAt ? ` · ${fmtDate(k.verifiedAt, false)}` : ''}` : '—'}</Td>
          </tr>
        ))}
      </Table>
    )}
    <Note>Only ledger-verified skills carry a verified proficiency. AI-inferred and self-declared values are shown as unverified claims.</Note>
    {data.student.gaps.missingSkills.length > 0 && (
      <div className="text-[11.5px]">
        Missing for {data.student.gaps.targetRole}: {data.student.gaps.missingSkills.map((m: string) => <Pill key={m} tone="bad">{m}</Pill>)}
      </div>
    )}
  </Box>
);

const Assessments: React.FC<{ data: any }> = ({ data }) => (
  <div className="space-y-4">
    <Box title="Comparison by academic period">
      {data.assessmentByPeriod.length === 0 ? (
        <Note>No assessments attempted.</Note>
      ) : (
        <Table head={<><Th>Academic year</Th><Th>Attempts</Th><Th>Average</Th><Th>Best</Th></>}>
          {data.assessmentByPeriod.map((p: any) => (
            <tr key={p.academicYear}><Td>{p.academicYear}</Td><Td>{p.attempts}</Td><Td>{fmtPct(p.avgPct)}</Td><Td>{fmtPct(p.bestPct)}</Td></tr>
          ))}
        </Table>
      )}
    </Box>
    <Box title="Attempts (newest first)" count={data.assessments.length}>
      {data.assessments.length === 0 ? (
        <Empty>No mock assessment attempts.</Empty>
      ) : (
        <Table head={<><Th>Date</Th><Th>Drive</Th><Th>Score</Th><Th>Change vs previous</Th><Th>Rounds</Th><Th>Mentor review</Th><Th>Weak topics</Th></>}>
          {data.assessments.map((a: any) => (
            <tr key={a.id}>
              <Td>{fmtDate(a.at, false)}</Td>
              <Td>{a.drive}</Td>
              <Td className="font-semibold">{fmtPct(a.scorePct)} {a.qualified && <Pill tone="good">Qualified</Pill>}</Td>
              <Td>{a.delta == null ? '—' : <Pill tone={a.delta > 0 ? 'good' : a.delta < 0 ? 'bad' : 'neutral'}>{a.delta > 0 ? '+' : ''}{a.delta} pts</Pill>}</Td>
              <Td>{a.rounds.map((r: any) => `${r.label} ${r.score}/${r.total}`).join(' · ')}</Td>
              <Td>{a.mentorReview ? `${a.mentorReview.verdict || ''} ${a.mentorReview.mentorPct != null ? `(${a.mentorReview.mentorPct}%)` : ''} — ${a.mentorReview.by}` : <span className="text-[#7E746A]">Pending</span>}</Td>
              <Td>{(a.weakTopics || []).join(', ') || '—'}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Box>
  </div>
);

const Projects: React.FC<{ data: any }> = ({ data }) => (
  <div className="space-y-4">
    <Box title="Project & evidence submissions" count={data.evidence.length}>
      {data.evidence.length === 0 ? (
        <Empty>No evidence submitted.</Empty>
      ) : (
        <Table head={<><Th>Title</Th><Th>Type</Th><Th>Status</Th><Th>Skills</Th><Th>Verified by</Th></>}>
          {data.evidence.map((e: any) => (
            <tr key={e.id}>
              <Td>
                {e.url ? <a href={e.url} target="_blank" rel="noreferrer" className="text-brand-ink font-semibold inline-flex gap-1 items-center">{e.title}<ExternalLink className="w-3 h-3" /></a> : e.title}
              </Td>
              <Td>{e.type}</Td>
              <Td><StatusPill status={e.status} /></Td>
              <Td>{(e.linkedSkills || []).join(', ') || '—'}</Td>
              <Td>{fmt(e.verifiedBy)}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Box>
    <Box title="GitHub verification records" count={data.github.length}>
      {data.personal.githubProjectUrl && (
        <div className="text-[11.5px]">Linked repository: <a href={data.personal.githubProjectUrl} target="_blank" rel="noreferrer" className="text-brand-ink">{data.personal.githubProjectUrl}</a></div>
      )}
      {data.github.length === 0 ? (
        <Note>No mentor GitHub verification recorded.</Note>
      ) : (
        <Table head={<><Th>Repository</Th><Th>Decision</Th><Th>Ownership</Th><Th>Quality</Th><Th>Skills evidenced</Th><Th>Verifier</Th></>}>
          {data.github.map((g: any, i: number) => (
            <tr key={i}><Td className="break-all">{g.repo}</Td><Td><StatusPill status={g.decision} /></Td><Td>{fmt(g.ownership)}</Td><Td>{fmt(g.quality)}</Td><Td>{(g.skills || []).join(', ') || '—'}</Td><Td>{fmt(g.verifier)}</Td></tr>
          ))}
        </Table>
      )}
    </Box>
  </div>
);

const Drives: React.FC<{ data: any }> = ({ data }) => (
  <Box title="Mock-drive & company-drive participation" count={data.participation.length}>
    {data.participation.length === 0 ? (
      <Empty>No drive participation recorded.</Empty>
    ) : (
      <Table head={<><Th>Category</Th><Th>Drive</Th><Th>Date</Th><Th>Attendance</Th><Th>Score</Th><Th>Outcome</Th><Th>Package</Th></>}>
        {data.participation.map((p: any, i: number) => (
          <tr key={i}>
            <Td><Pill tone={p.kind === 'mock' ? 'info' : 'neutral'}>{p.kind === 'mock' ? 'Mock' : 'Company'}</Pill></Td>
            <Td className="font-semibold">{p.name}<div className="text-[10px] text-[#7E746A]">{p.organizer} · AY {fmt(p.academicYear)}</div></Td>
            <Td>{fmt(p.date)}</Td>
            <Td>{fmt(p.attendance)}</Td>
            <Td>{p.scorePct != null ? `${p.scorePct}${p.kind === 'mock' ? '%' : ''}` : '—'}</Td>
            <Td><StatusPill status={p.stage} /></Td>
            <Td>{p.packageLpa ? `${p.packageLpa} LPA` : '—'}</Td>
          </tr>
        ))}
      </Table>
    )}
  </Box>
);

const Mentorship: React.FC<{ data: any }> = ({ data }) => (
  <div className="space-y-4">
    <Box title="Mentor allocations (current & past)" count={data.mentors.length}>
      {data.mentors.length === 0 ? (
        <Empty>No mentor allocated.</Empty>
      ) : (
        <Table head={<><Th>Mentor</Th><Th>Type</Th><Th>Allocation</Th><Th>Status</Th><Th>Since</Th><Th>Follow-up</Th></>}>
          {data.mentors.map((m: any) => (
            <tr key={m.id}><Td className="font-semibold">{m.mentor}</Td><Td>{m.type}</Td><Td>{m.allocationType}{m.focus ? ` · ${m.focus}` : ''}</Td><Td><StatusPill status={m.status} /></Td><Td>{fmtDate(m.startedAt, false)}{m.endedAt ? ` → ${fmtDate(m.endedAt, false)}` : ''}</Td><Td>{fmt(m.followUp)}</Td></tr>
          ))}
        </Table>
      )}
    </Box>
    <Box title="Mentor feedback (shared)" count={data.feedback.length}>
      {data.feedback.length === 0 ? <Note>No feedback recorded.</Note> : data.feedback.map((f: any, i: number) => (
        <div key={i} className="text-[11.5px] p-2 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8]">
          <b>{f.category}</b> {f.rating ? `· ${f.rating}/5` : ''} · {fmtDate(f.at, false)}
          {f.strengths && <div>Strengths: {f.strengths}</div>}
          {f.improvements && <div>Improve: {f.improvements}</div>}
          {f.comments && <div className="text-[#6A6158]">{f.comments}</div>}
        </div>
      ))}
    </Box>
    <Box title="Tasks" count={data.tasks.length}>
      {data.tasks.length === 0 ? <Note>No tasks.</Note> : (
        <Table head={<><Th>Task</Th><Th>Skill</Th><Th>Status</Th><Th>Due</Th><Th>Score</Th></>}>
          {data.tasks.map((t: any) => <tr key={t.id}><Td>{t.title}</Td><Td>{t.skill}</Td><Td><StatusPill status={t.status} /></Td><Td>{fmt(t.due)}</Td><Td>{fmt(t.score)}</Td></tr>)}
        </Table>
      )}
    </Box>
    <Box title="Meetings & follow-ups" count={data.meetings.length}>
      {data.meetings.length === 0 ? <Note>No meetings.</Note> : (
        <Table head={<><Th>When</Th><Th>Title</Th><Th>Status</Th><Th>Follow-up</Th></>}>
          {data.meetings.map((m: any, i: number) => <tr key={i}><Td>{fmtDate(m.at)}</Td><Td>{m.title}</Td><Td><StatusPill status={m.status} /></Td><Td>{m.followUpDate ? `${m.followUpDate} (${m.followUpStatus})` : '—'}</Td></tr>)}
        </Table>
      )}
    </Box>
  </div>
);

const Interventions: React.FC<{ data: any }> = ({ data }) => {
  const { navigate } = useDept();
  return (
    <Box title="Support interventions" count={data.interventions.length}>
      {data.interventions.length === 0 ? (
        <Empty>No interventions yet.</Empty>
      ) : (
        <Table head={<><Th>Reason</Th><Th>Category</Th><Th>Status</Th><Th>Opened</Th><Th>Readiness before → after</Th><Th>Outcome</Th><Th></Th></>}>
          {data.interventions.map((i: any) => (
            <tr key={i.id}>
              <Td className="font-semibold">{i.reason}</Td>
              <Td>{fmt(i.category)}</Td>
              <Td><StatusPill status={i.status} /></Td>
              <Td>{fmtDate(i.createdAt, false)}</Td>
              <Td>{fmt(i.readinessBefore)} → {fmt(i.readinessAfter ?? data.student.readiness)}</Td>
              <Td>{fmt(i.outcome)}</Td>
              <Td><button className="text-brand-ink underline text-[11px] cursor-pointer" onClick={() => navigate('support', { tab: 'interventions', interventionId: i.id })}>Open</button></Td>
            </tr>
          ))}
        </Table>
      )}
    </Box>
  );
};
