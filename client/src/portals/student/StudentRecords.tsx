import { RegistrationWindowText } from '../../components/MockRegistration';
import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Info, Lock, Scale, XCircle } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { AppealModal } from './StudentEvidence';
import { MockDriveHistory } from './StudentMockHistory';
import { Btn, Card, Empty, PageState, Pill, Segmented, StudentPageProps, Table, Td, Th, Tone, fmtDate, pct, show, statusTone, useStudentApi } from './shared';

const Delta: React.FC<{ c: any }> = ({ c }) =>
  c?.deltaPoints == null ? null : (
    <span className={c.deltaPoints > 0 ? 'text-brand-accent-ink' : c.deltaPoints < 0 ? 'text-rose-700' : 'text-[#6A6158]'} title={c.directionLabel}>
      {c.deltaPoints > 0 ? '+' : ''}
      {c.deltaPoints} pts vs previous ({pct(c.previousPct)})
    </span>
  );

// ---------------------------------------------------------------------------------------------------------------------
// assessment history
// ---------------------------------------------------------------------------------------------------------------------
export const AssessmentHistoryPage: React.FC<StudentPageProps> = ({ onNavigate }) => {
  const { data: d, error, loading, reload } = useStudentApi<any>('/api/student/assessments');
  const [tab, setTab] = useState('history');
  const [open, setOpen] = useState<number | null>(null);
  if (!d) return <PageState loading={loading} error={error} onRetry={reload} label="your assessments" />;
  const mocks: any[] = d.mockAttempts || []; // newest first (server order)
  return (
    <div className="space-y-5">
      <div className="p-3 rounded-2xl bg-brand/10 border border-brand/30 text-[11px] text-[#2D2824] flex gap-2">
        <Info className="w-4 h-4 text-brand-ink shrink-0" />
        <span>{d.scoringNote} {d.formula}</span>
      </div>
      {(d.pending || []).length > 0 && (
        <Card title="Pending assessments">
          <ul className="space-y-1.5 text-xs">
            {d.pending.map((p: any, i: number) => (
              <li key={i} className="flex justify-between gap-2 p-2 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8]">
                <span>{p.kind === 'coding' ? 'Coding test' : 'Mock drive'}: {p.title} {p.date ? `• ${fmtDate(p.date)}` : ''} • {p.status}</span>
                <Btn onClick={() => onNavigate(p.kind === 'coding' ? 'coding' : 'mock')}>Open</Btn>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { id: 'history', label: 'Mock Drive History' },
          { id: 'mock', label: 'Attempt details', count: mocks.length },
          { id: 'coding', label: 'Coding tests', count: (d.coding || []).length },
          { id: 'interviews', label: 'AI mock interviews', count: (d.interviews || []).length },
        ]}
      />

      {tab === 'history' && <MockDriveHistory onNavigate={onNavigate} />}

      {tab === 'mock' &&
        (mocks.length === 0 ? (
          <Empty action={<Btn onClick={() => onNavigate('mock')}>Open mock drives</Btn>}>No mock drive attempts yet.</Empty>
        ) : (
          mocks.map((m) => (
            <Card
              key={m.id}
              title={`Attempt ${m.attemptNo}: ${m.title}`}
              subtitle={`${fmtDate(m.date)} • month ${m.month}${m.proctoring && m.proctoring !== 'CLEAN' ? ` • proctoring: ${m.proctoring}` : ''}`}
              actions={
                <>
                  <span className="text-sm font-bold text-[#17151B]">
                    {m.score}/{m.max} ({pct(m.pct)})
                  </span>
                  <Pill tone={m.qualified ? 'good' : 'neutral'}>{m.qualified ? 'Qualified' : 'Not qualified'}</Pill>
                </>
              }
            >
              <div className="text-[11px]"><Delta c={m.comparison} /></div>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                {(m.rounds || []).map((r: any) => (
                  <div key={r.key} className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] text-xs">
                    <div className="text-[11px] text-[#6A6158]">{r.label}</div>
                    <div className="font-bold">{r.score}/{r.total} <span className="font-normal text-[#6A6158]">({pct(r.pct)})</span></div>
                    <div className="text-[10px] text-[#7E746A]">Scored by: {r.scoredBy}</div>
                  </div>
                ))}
              </div>
              {m.aiSummary && (m.aiSummary.systemFeedback || (m.aiSummary.weakTopics || []).length > 0 || m.aiSummary.feedback) && (
                <div className="p-2.5 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-1">
                  <div className="text-[11px] font-semibold text-[#4A433C]">Feedback (advisory — does not change the score)</div>
                  {m.aiSummary.systemFeedback && <div>{m.aiSummary.systemFeedback}</div>}
                  {m.aiSummary.feedback && <div>{m.aiSummary.feedback}</div>}
                  {(m.aiSummary.weakTopics || []).length > 0 && (
                    <div className="flex flex-wrap gap-1">Weak topics: {m.aiSummary.weakTopics.map((t: string) => <Pill key={t} tone="warn">{t}</Pill>)}</div>
                  )}
                  {(m.aiSummary.improvements || []).length > 0 && <div>Improve: {m.aiSummary.improvements.join('; ')}</div>}
                </div>
              )}
              {(m.lostMarks || []).length > 0 && (
                <div className="p-2.5 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#4A433C]">Where you lost marks</div>
                  {(m.weakTopicSummary || []).length > 0 && (
                    <div className="flex flex-wrap gap-1">{m.weakTopicSummary.map((t: any) => <Pill key={t.topic} tone="warn">{t.topic}: −{t.marksLost}</Pill>)}</div>
                  )}
                  {m.lostMarks.map((l: any, i: number) => (
                    <div key={i} className="border-t border-[#EAE3D5] pt-1">
                      <b>{l.round} · {l.item}</b> <span className="text-rose-700">−{l.marksLost}</span> <span className="text-[#7E746A]">[{l.topic}]</span>
                      {l.question && <div>{l.question}</div>}
                      <div className="text-[#6A6158]">Your answer: {l.yourAnswer}{l.correctAnswer ? ` · Correct: ${l.correctAnswer}` : ''}</div>
                      {l.explanation && <div className="text-[#6A6158]">{l.explanation}</div>}
                    </div>
                  ))}
                </div>
              )}
              {(m.mentorReviews || []).map((r: any, i: number) => (
                <div key={i} className="p-2.5 rounded-lg bg-brand-accent/10 border border-brand-accent/30 text-xs">
                  Mentor review by {show(r.mentor)}{r.pct != null ? ` — ${pct(r.pct)}` : ''}{r.verdict ? ` • ${r.verdict}` : ''}: {show(r.comments || r.recommendations)}
                </div>
              ))}
              <button onClick={() => setOpen(open === m.id ? null : m.id)} className="text-[11px] text-brand-ink flex items-center gap-1 cursor-pointer">
                {open === m.id ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />} Question-level detail
              </button>
              {open === m.id && (
                <Table head={<><Th>Section</Th><Th>Question</Th><Th>Your answer</Th><Th>Marks</Th></>}>
                  {(m.items || []).map((it: any) => (
                    <tr key={it.key}>
                      <Td>{it.sectionLabel}{it.number ? ` #${it.number}` : ''}</Td>
                      <Td className="max-w-md">
                        {it.question}
                        {it.note && <div className="text-[10.5px] text-[#7E746A]">{it.note}</div>}
                      </Td>
                      <Td>
                        {it.code ? <pre className="font-mono text-[10.5px] whitespace-pre-wrap max-w-xs">{it.code}</pre> : show(it.answer)}
                        {it.correct != null && (it.correct ? <CheckCircle2 className="w-3.5 h-3.5 text-brand-accent-ink inline ml-1" /> : <XCircle className="w-3.5 h-3.5 text-rose-700 inline ml-1" />)}
                      </Td>
                      <Td>{it.machineMarks ?? '—'}/{it.maxMarks ?? '—'}</Td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
          ))
        ))}

      {tab === 'coding' &&
        ((d.coding || []).length === 0 ? (
          <Empty action={<Btn onClick={() => onNavigate('coding')}>Take a coding test</Btn>}>No coding tests yet.</Empty>
        ) : (
          <Card title="Coding tests">
            <Table head={<><Th>Test</Th><Th>Status</Th><Th>Machine score</Th><Th>Change</Th><Th>Date</Th></>}>
              {d.coding.map((c: any) => (
                <tr key={c.id}>
                  <Td className="font-semibold">{c.title}</Td>
                  <Td><Pill tone={statusTone(c.status)}>{c.statusLabel}</Pill></Td>
                  <Td>{c.score != null ? `${c.score}/${c.max} (${pct(c.pct)})` : '—'}</Td>
                  <Td><Delta c={c.comparison} /></Td>
                  <Td>{fmtDate(c.date)}</Td>
                </tr>
              ))}
            </Table>
            <Btn onClick={() => onNavigate('coding')}>Open coding tests</Btn>
          </Card>
        ))}

      {tab === 'interviews' &&
        ((d.interviews || []).length === 0 ? (
          <Empty action={<Btn onClick={() => onNavigate('mock')}>Open mock drives</Btn>}>No AI mock interviews yet.</Empty>
        ) : (
          d.interviews.map((iv: any) => (
            <Card
              key={iv.id}
              title={show(iv.title, 'AI mock interview')}
              subtitle={`${show(iv.role, '')} ${iv.evaluatedAt ? `• evaluated ${fmtDate(iv.evaluatedAt)}` : ''}`}
              actions={
                <>
                  {iv.score != null && <strong className="text-sm">{iv.score}/{iv.max}</strong>}
                  <Pill tone={statusTone(iv.statusLabel)}>{iv.statusLabel}</Pill>
                </>
              }
            >
              {iv.verdict && <div className="text-xs font-semibold">Verdict: {iv.verdict}</div>}
              {Object.keys(iv.criteria || {}).length > 0 && (
                <div className="flex flex-wrap gap-2 text-[11px]">
                  {Object.entries(iv.criteria).map(([k, v]) => (
                    <Pill key={k}>{k.replace('Score', '').replace(/([A-Z])/g, ' $1').toLowerCase()}: {String(v)}</Pill>
                  ))}
                </div>
              )}
              {iv.feedback && <div className="text-xs text-[#2D2824]">{iv.feedback}</div>}
              {(iv.strengths || []).length > 0 && <div className="text-xs">Strengths: {iv.strengths.join('; ')}</div>}
              {(iv.improvements || []).length > 0 && <div className="text-xs">Improve: {iv.improvements.join('; ')}</div>}
              {iv.provider && <div className="text-[10.5px] text-[#7E746A]">Evaluated by AI ({iv.provider}); mentor reviews, if any, are shown separately.</div>}
              {(iv.mentorReviews || []).map((r: any, i: number) => (
                <div key={i} className="p-2 rounded-lg bg-brand-accent/10 border border-brand-accent/30 text-xs">Mentor review by {show(r.mentor)}{r.pct != null ? ` (${pct(r.pct)})` : ''}: {show(r.summary || r.recommendations)}</div>
              ))}
            </Card>
          ))
        ))}
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------------------------
// recruitment drives
// ---------------------------------------------------------------------------------------------------------------------
const STAGE_TONE: Record<string, Tone> = { Registered: 'info', Shortlisted: 'info', Interviewing: 'warn', Offered: 'good', Joined: 'good', Rejected: 'bad' };

export type DrivesView = 'available' | 'eligibility' | 'applications' | 'outcomes';
const VIEW_FILTER: Record<DrivesView, string> = { available: 'all', eligibility: 'all', applications: 'applied', outcomes: 'applied' };

export const PlacementsPage: React.FC<StudentPageProps & { view?: DrivesView }> = ({ onToast, onNavigate, view = 'available' }) => {
  const { data: d, error, loading, reload } = useStudentApi<any>('/api/student/placements');
  const [filterState, setFilter] = useState('');
  const filter = filterState || VIEW_FILTER[view];
  const [busy, setBusy] = useState<number | null>(null);
  const [appeal, setAppeal] = useState<any>(null);
  const [openRules, setOpenRules] = useState<number | null>(null);
  if (!d) return <PageState loading={loading} error={error} onRetry={reload} label="recruitment drives" />;
  const rulesOpen = (id: number) => view === 'eligibility' || openRules === id;
  const drives: any[] = d.drives || [];
  const shown = drives.filter((x) =>
    filter === 'all' ? true : filter === 'open' ? x.registrationOpen && !x.application : filter === 'applied' ? !!x.application : filter === 'eligible' ? x.eligible : !x.eligible
  );
  const s = d.summary || {};

  const register = async (id: number) => {
    setBusy(id);
    try {
      const res = await apiRequest(`/api/student/drives/${id}/register`, { method: 'POST' });
      onToast(res.message || (res.registered ? 'Registered.' : 'Not eligible.'));
      await reload();
      setOpenRules(res.registered ? null : id);
    } catch (err: any) {
      onToast(err?.message || 'Registration failed.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      {d.finalPlacement && (
        <div className="p-4 rounded-2xl bg-brand-accent/10 border border-brand-accent/35 text-sm text-brand-accent-ink font-semibold">
          Placed: {show(d.finalPlacement.company)}{d.finalPlacement.packageLpa ? ` — ${d.finalPlacement.packageLpa} LPA` : ''}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {(view === 'available' || view === 'eligibility') ? <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'all', label: 'All', count: drives.length },
            { id: 'open', label: 'Open to register', count: drives.filter((x) => x.registrationOpen && !x.application).length },
            { id: 'applied', label: 'My applications', count: s.applied ?? 0 },
            { id: 'eligible', label: 'Eligible', count: drives.filter((x) => x.eligible).length },
            { id: 'ineligible', label: 'Not eligible', count: drives.filter((x) => !x.eligible).length },
          ]}
        /> : <div className="text-xs text-[#6A6158]">{view === 'applications' ? 'Drives you have registered for, with every update from the T&P Officer and recruiter.' : 'Shortlisting, interview, selection and offer updates for the drives you applied to.'}</div>}
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          {Object.entries(s.stages || {}).map(([k, v]) => (
            <Pill key={k} tone={STAGE_TONE[k]}>
              {k}: {v as number}
            </Pill>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <Empty>{view === 'applications' || view === 'outcomes' ? 'You have not applied to any company drive yet. Open Available Drives to register.' : drives.length ? 'No drives match this filter.' : 'No recruitment drives have been published for your college yet.'}</Empty>
      ) : (
        shown.map((x) => {
          const app = x.application;
          const failed = (x.rules || []).filter((r: any) => !r.passed);
          return (
            <Card
              key={x.id}
              title={`${x.company} — ${x.role}`}
              subtitle={[
                x.packageLpa ? `${x.packageLpa} LPA` : '',
                show(x.location, ''),
                x.driveDate ? `Drive ${fmtDate(x.driveDate, false)}` : '',
                show(x.venue, ''),
                x.deadline ? `Register by ${fmtDate(x.deadline, false)}` : '',
                `${show(x.organizer, '')} • AY ${show(x.academicYear)}`,
              ]
                .filter(Boolean)
                .join(' • ')}
              actions={
                <>
                  <Pill tone={x.eligible ? 'good' : 'bad'}>{x.eligible ? 'Eligible' : `Not eligible (${failed.length} rule${failed.length === 1 ? '' : 's'})`}</Pill>
                  {app && <Pill tone={STAGE_TONE[app.stage] || 'info'}>{app.stage}</Pill>}
                </>
              }
            >
              <div className="text-[11px] text-[#4A433C]">
                Must-have: {(x.mustHaveSkills || []).join(', ') || '—'} • Preferred: {(x.preferredSkills || []).join(', ') || '—'} • Policy {show(x.policyName)} {show(x.policyVersion, '')}
                {x.jdVersion ? ` • JD ${x.jdVersion}` : ''}
              </div>
              <div className="flex flex-wrap gap-2">
                {!app && x.registrationOpen && (
                  <Btn variant="primary" busy={busy === x.id} onClick={() => register(x.id)}>
                    {x.eligible ? 'Register' : 'Check eligibility & register'}
                  </Btn>
                )}
                {!app && !x.registrationOpen && <Pill>Registration closed</Pill>}
                <Btn disabled={view === 'eligibility'} onClick={() => setOpenRules(openRules === x.id ? null : x.id)}>{rulesOpen(x.id) ? 'Hide' : 'Why?'} eligibility rules</Btn>
                {!x.eligible && (
                  <Btn onClick={() => setAppeal(x)}>
                    <Scale className="w-3.5 h-3.5" /> Appeal
                  </Btn>
                )}
              </div>
              {rulesOpen(x.id) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {(x.rules || []).map((r: any, i: number) => (
                    <div key={i} className={`p-2.5 rounded-lg border text-xs ${r.passed ? 'bg-brand-accent/10 border-brand-accent/30' : 'bg-rose-600/10 border-rose-600/30'}`}>
                      <div className="font-semibold flex items-center gap-1">
                        {r.passed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />} {r.rule}
                      </div>
                      <div className="text-[11px] text-[#4A433C]">Yours: {show(r.actual, 'Not recorded')}</div>
                    </div>
                  ))}
                  {x.mockBasis && (
                    <div className="p-2.5 rounded-lg border border-[#DFD7C8] bg-[#F3EFE7] text-[11px] text-[#4A433C]">
                      Mock result used: {x.mockBasis.available ? `${pct(x.mockBasis.percentage)} (${x.mockBasis.sourceMonth})` : 'none in the current or previous month'}
                    </div>
                  )}
                </div>
              )}
              {app && (
                <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-xs space-y-2">
                  <div className="text-[11px] text-[#6A6158]">
                    Registered {fmtDate(app.registeredAt)} • last update {fmtDate(app.updatedAt)}
                    {app.eligibleAtRegistration === false ? ' • registered while not eligible' : ''}
                  </div>
                  {app.interviewSlot && <div>Interview slot: <strong>{app.interviewSlot}</strong></div>}
                  <div className="flex flex-wrap items-center gap-1.5">
                    Rounds:
                    {(app.rounds || []).map((r: any, i: number) => (
                      <Pill key={i} tone={r.result ? statusTone(r.result) : 'neutral'}>
                        {r.round}: {r.result || 'awaiting'}
                      </Pill>
                    ))}
                  </div>
                  {app.feedback && <div>Feedback: {app.feedback}</div>}
                  {app.rejectionReason && <div className="text-rose-700">Reason: {app.rejectionReason}</div>}
                  {app.offerStatus && (
                    <div className="font-semibold text-brand-accent-ink">
                      Offer: {app.offerStatus}
                      {app.offerPackageLpa ? ` — ${app.offerPackageLpa} LPA` : ''}
                    </div>
                  )}
                </div>
              )}
            </Card>
          );
        })
      )}

      {view === 'eligibility' && <Card title="Eligibility decision history" subtitle="Recorded whenever your eligibility for a drive was evaluated and changed.">
        {(d.decisions || []).length === 0 ? (
          <Empty>No decisions recorded yet.</Empty>
        ) : (
          <Table head={<><Th>When</Th><Th>Drive</Th><Th>Result</Th><Th>Failed rules</Th><Th>Mock basis</Th><Th>Trigger</Th></>}>
            {d.decisions.map((x: any, i: number) => {
              const drv = drives.find((y) => y.id === x.driveId);
              return (
                <tr key={i}>
                  <Td>{fmtDate(x.at)}</Td>
                  <Td>{drv ? `${drv.company} — ${drv.role}` : `Drive #${x.driveId}`}</Td>
                  <Td><Pill tone={x.eligible ? 'good' : 'bad'}>{x.eligible ? 'Eligible' : 'Not eligible'}</Pill></Td>
                  <Td>{(x.rules || []).filter((r: any) => !r.passed).map((r: any) => r.rule).join('; ') || '—'}</Td>
                  <Td>{x.mockPct != null ? `${pct(x.mockPct)} (${x.mockSourceMonth})` : '—'}</Td>
                  <Td>{x.trigger}</Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>}

      {appeal && (
        <AppealModal
          title={`Appeal eligibility: ${appeal.company} — ${appeal.role}`}
          path="/api/student/appeals"
          extra={{ driveId: appeal.id }}
          onClose={() => setAppeal(null)}
          onDone={(m) => {
            setAppeal(null);
            onToast(m);
            onNavigate('appeals');
          }}
        />
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------------------------
// college mock drives: grouped by academic year and month, with the eligibility basis explained
// ---------------------------------------------------------------------------------------------------------------------
const startMs = (md: any): number | null => {
  const at = md?.schedule?.startsAt ? Date.parse(md.schedule.startsAt) : NaN;
  return Number.isNaN(at) ? null : at;
};

export const MockDriveBoard: React.FC<{ mockData: any; onRegister: (id: number) => void; onOpen: (id: number) => void; activeId: number | null; renderInterview?: (drive: any) => React.ReactNode }> = ({
  mockData,
  onRegister,
  onOpen,
  activeId,
  renderInterview,
}) => {
  const drives: any[] = mockData?.mockDrives || [];
  const groups = useMemo(() => {
    const out: Record<string, Record<string, any[]>> = {};
    for (const md of drives) {
      const y = md.academicYear || 'Unassigned year';
      const m = md.monthLabel || 'No month';
      ((out[y] ||= {})[m] ||= []).push(md);
    }
    return out;
  }, [drives]);
  const [year, setYear] = useState<string>('');
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);
  // Start stays disabled until the T&P Officer's date and time, when the server enforces start times (MOCK_ENFORCE_START).
  // The clock tick above re-enables it the moment that time passes, with no refresh.
  const lockedUntilStart = (md: any) => md.schedule?.started === false && (startMs(md) ?? 0) > now;
  const years = Object.keys(groups).sort().reverse();
  const current = year || years[0];
  const basis = drives[0]?.mockBasis || mockData?.mockEligibility;
  const decisions: any[] = mockData?.decisions || [];

  if (drives.length === 0) return <Empty>No college mock drives have been published yet.</Empty>;
  return (
    <Card
      title="College mock drives"
      subtitle="Grouped by academic year and month. Eligibility uses your current month's mock result; the previous month is used only when there is no result this month."
      actions={years.length > 1 && <Segmented value={current} onChange={setYear} options={years.map((y) => ({ id: y, label: y }))} />}
    >
      {basis && (
        <div className="p-2.5 rounded-lg bg-brand/10 border border-brand/30 text-[11px] text-[#2D2824] flex gap-2">
          <Info className="w-4 h-4 text-brand-ink shrink-0" />
          <span>
            Your eligibility basis: {basis.explanation || (basis.available ? `${pct(basis.percentage)} (${basis.sourceMonth})` : 'no mock result in the current or previous month')}
            {basis.requiredPct != null ? ` • required: ${basis.requiredPct}%` : ''}
          </span>
        </div>
      )}
      {Object.keys(groups[current] || {})
        .sort()
        .reverse()
        .map((month) => (
          <div key={month} className="space-y-2">
            <div className="text-[11px] font-semibold text-[#6A6158] uppercase tracking-wide">{month}</div>
            {groups[current][month].map((md: any) => {
              const reg = md.registration;
              const att = reg?.attendance;
              return (
                <div key={md.id} className="space-y-2">
                <div className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${activeId === md.id ? 'border-brand bg-brand/5' : 'border-[#DFD7C8] bg-[#F3EFE7]'}`}>
                  <div className="text-xs space-y-0.5">
                    <div className="text-sm font-semibold text-[#17151B]">{md.title}</div>
                    <div className="text-[11px] text-[#6A6158]">
                      {show(md.target_role)} • {md.roundsCount} rounds ({(md.roundsConfig || []).join(', ')}) • {fmtDate(md.scheduledDate, false)} {md.scheduledTime || ''} • {md.durationMinutes} min
                      {!md.registrationEndsAt && md.registrationDeadline ? ` • register by ${fmtDate(md.registrationDeadline, false)}` : ''}
                    </div>
                    <RegistrationWindowText start={md.registrationStartsAt} end={md.registrationEndsAt} />
                    {!md.eligible && (md.eligibilityReasons || []).length > 0 && <div className="text-[11px] text-rose-700">Not eligible: {md.eligibilityReasons.join('; ')}</div>}
                    {(md.myAttempts || []).length > 0 && (
                      <div className="text-[11px] text-[#4A433C]">
                        Your results: {md.myAttempts.map((a: any) => `${a.score}/${a.total} (${pct(a.pct)})${a.qualified ? ' ✓' : ''}`).join(', ')}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone={md.computedStatus === 'completed' ? 'neutral' : md.computedStatus === 'live' ? 'warn' : 'info'}>{lockedUntilStart(md) ? 'upcoming' : md.computedStatus}</Pill>
                    {!reg &&
                      (md.registrationOpen && md.eligible ? (
                        <Btn variant="primary" onClick={() => onRegister(md.id)}>Register</Btn>
                      ) : (
                        <Pill tone={md.eligible ? 'neutral' : 'bad'}>{md.eligible ? (md.registrationStatus === 'upcoming' ? 'Registration opens soon' : 'Registration closed') : 'Not eligible'}</Pill>
                      ))}
                    {reg && md.computedStatus !== 'completed' && (
                      <div className="flex flex-col items-end gap-0.5">
                        <button
                          type="button"
                          disabled={lockedUntilStart(md)}
                          aria-disabled={lockedUntilStart(md)}
                          title={lockedUntilStart(md) ? 'Opens at the scheduled date and time.' : 'Start the mock drive'}
                          onClick={() => onOpen(md.id)}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-brand-on disabled:cursor-not-allowed disabled:bg-[#EAE3D5] disabled:text-[#7E746A]"
                        >
                          {lockedUntilStart(md) && <Lock aria-hidden="true" className="h-3.5 w-3.5" />} Start
                        </button>
                        {lockedUntilStart(md) && startMs(md) && (
                          <span className="text-[10.5px] text-[#7E746A]">Opens {new Date(startMs(md)!).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                {reg && !lockedUntilStart(md) && md.aiInterview && renderInterview && (
                  <details className="ml-3 pl-3 border-l-2 border-brand/30" open={md.aiInterview.submission?.status === 'questions_generated'}>
                    <summary className="text-xs font-semibold text-brand-ink cursor-pointer">AI interview round for this drive</summary>
                    <div className="pt-2">{renderInterview(md)}</div>
                  </details>
                )}
                </div>
              );
            })}
          </div>
        ))}
      {decisions.length > 0 && (
        <details className="text-[11px] text-[#4A433C]">
          <summary className="cursor-pointer">Eligibility decision history ({decisions.length})</summary>
          <ul className="mt-1 space-y-0.5">
            {decisions.map((x, i) => (
              <li key={i}>
                {fmtDate(x.at)} — {drives.find((m) => m.id === x.driveId)?.title || `Mock drive #${x.driveId}`}: {x.eligible ? 'eligible' : 'not eligible'}
                {x.mockPct != null ? ` (mock ${pct(x.mockPct)}, ${x.mockSourceMonth})` : ''} • {x.trigger}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
};
