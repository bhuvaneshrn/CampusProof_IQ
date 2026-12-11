import React, { useMemo, useState } from 'react';
import { Award, BadgeCheck, CalendarClock, ClipboardList, Download, ExternalLink, FileText, KeyRound, Lightbulb, MessageSquarePlus, Mic, NotebookPen, Printer, Save, Star, Video, X } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import {
  Field,
  Filter,
  FormActions,
  FormError,
  Meter,
  Modal,
  Pill,
  SearchInput,
  Segmented,
  StatusPill,
  StudentLink,
  StudentSelect,
  Table,
  Td,
  Th,
  downloadCsv,
  fmtDate,
  parseDate,
  todayIso,
  useMentor,
  useSubmit,
  ListView,
  usePaged,
} from '../ui';
import { Change } from './progress';
import { Block, Fact, Muted, TrendPill, pctText } from './workspace';

const post = (path: string, body: any, method = 'POST') => apiRequest(path, { method, body: JSON.stringify(body) });

// ================================================================================================================
// Feedback & Reports
// ================================================================================================================
export const ReportsPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const [tab, setTab] = useState<string>(filter.tab || (filter.compose ? 'feedback' : filter.studentId ? 'student' : 'report'));
  const [reportStudent, setReportStudent] = useState<number | null>(filter.studentId ? Number(filter.studentId) : null);
  return (
    <div className="space-y-4">
      <div className="print:hidden">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { id: 'report', label: 'Mentorship overview' },
            { id: 'student', label: 'Student reports' },
            { id: 'feedback', label: 'Student feedback' },
          ]}
        />
      </div>
      {tab === 'report' && (
        <MentorReport
          onOpen={(id) => {
            setReportStudent(id);
            setTab('student');
          }}
        />
      )}
      {tab === 'student' && <StudentReportSection studentId={reportStudent} onSelect={setReportStudent} />}
      {tab === 'feedback' && <FeedbackSection filter={filter} />}
    </div>
  );
};

const MentorReport: React.FC<{ onOpen: (id: number) => void }> = ({ onOpen }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/reports'), []);
  if (loading && !data) return <Loading label="Building report…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const t = data.totals || {};
  const exportCsv = () =>
    downloadCsv(
      `mentorship-report-${new Date().toISOString().slice(0, 10)}.csv`,
      (data.students || []).map((s: any) => ({
        Student: s.name,
        'Roll No': s.rollNo,
        Branch: s.branch,
        Allocation: s.allocationStatus,
        'Readiness %': s.readiness,
        CGPA: s.cgpa,
        'Verified skills': s.verifiedSkills,
        'Pending verifications': s.pendingSkillVerifications,
        'Task completion %': s.taskCompletionPct ?? '',
        'Overdue tasks': s.overdueTasks,
        'Latest assessment %': s.latestAssessmentPct ?? '',
        'Meetings held': s.meetingsHeld,
        'Feedback entries': s.feedbackCount,
        'Avg feedback rating': s.avgRating ?? '',
        'Mentor evaluations': s.evaluations,
        'Avg evaluation %': s.avgEvaluationPct ?? '',
        'Attestations approved': s.attestationsApproved,
        'Support flags': s.supportFlags,
      })),
    );

  return (
    <div className="space-y-4 print:space-y-2" id="mentor-report">
      <Panel
        title={`Mentorship report — ${data.mentor.name}`}
        actions={
          <>
            <Button onClick={exportCsv} disabled={!(data.students || []).length}>
              <Download className="w-3.5 h-3.5" /> Export CSV
            </Button>
            <Button onClick={() => window.print()}>
              <Printer className="w-3.5 h-3.5" /> Print
            </Button>
          </>
        }
      >
        <div className="text-[11px] text-[#6A6158]">Generated {fmtDate(data.generatedAt)} from live records.</div>
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2">
          {[
            ['Students', t.students],
            ['Active', t.active],
            ['Avg readiness', t.avgReadiness == null ? '—' : `${t.avgReadiness}%`],
            ['Need support', t.needsSupport],
            ['Meetings held', t.meetingsHeld],
            ['Feedback given', t.feedbackGiven],
            ['Evaluations', t.evaluations],
            ['Attestations ✓ / ✕', `${t.attestationsApproved} / ${t.attestationsRejected}`],
          ].map(([l, v]) => (
            <div key={String(l)} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
              <div className="text-[10.5px] text-[#6A6158]">{l}</div>
              <div className="text-base font-bold text-[#17151B]">{v}</div>
            </div>
          ))}
        </div>
      </Panel>
      <Panel title="Per-student outcomes">
        {(data.students || []).length === 0 ? (
          <Empty>No students to report on.</Empty>
        ) : (
          <Table
            head={
              <>
                <Th>Student</Th>
                <Th>Readiness</Th>
                <Th>Tasks</Th>
                <Th>Assessment</Th>
                <Th>Meetings</Th>
                <Th>Feedback</Th>
                <Th>Your evaluations</Th>
                <Th>Attested</Th>
                <Th>Flags</Th>
                <Th />
              </>
            }
          >
            {(data.students || []).map((s: any) => (
              <tr key={s.id}>
                <Td>
                  <StudentLink id={s.id} name={s.name} />
                  <div className="text-[10.5px] text-[#7E746A]">
                    {s.branch} • {s.allocationStatus}
                  </div>
                </Td>
                <Td>
                  <Meter value={s.readiness} />
                </Td>
                <Td>
                  {s.taskCompletionPct == null ? '—' : `${s.taskCompletionPct}% done`}
                  {s.overdueTasks > 0 && <div className="text-rose-700">{s.overdueTasks} overdue</div>}
                </Td>
                <Td>{s.latestAssessmentPct == null ? '—' : `${s.latestAssessmentPct}%`}</Td>
                <Td>{s.meetingsHeld}</Td>
                <Td>
                  {s.feedbackCount}
                  {s.avgRating != null && <span className="text-[#6A6158]"> (avg {s.avgRating}/5)</span>}
                </Td>
                <Td>
                  {s.evaluations}
                  {s.avgEvaluationPct != null && <span className="text-[#6A6158]"> (avg {s.avgEvaluationPct}%)</span>}
                </Td>
                <Td>{s.attestationsApproved}</Td>
                <Td className="max-w-[200px] text-amber-900">{(s.supportFlags || []).join(' • ') || '—'}</Td>
                <Td>
                  <Button onClick={() => onOpen(s.id)}>
                    <FileText className="w-3.5 h-3.5" /> Report
                  </Button>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </div>
  );
};

const FeedbackSection: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/feedback'), []);
  const [composing, setComposing] = useState<boolean>(!!filter.compose || !!filter.studentId);
  const [category, setCategory] = useState('all');
  const [q, setQ] = useState('');

  if (loading && !data) return <Loading label="Loading feedback…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const rows: any[] = data.feedback;
  const shown = rows.filter(
    (f) =>
      (category === 'all' || f.category === category) &&
      (!q || `${f.student_name} ${f.strengths} ${f.improvements} ${f.comments}`.toLowerCase().includes(q.toLowerCase())),
  );

  return (
    <Panel
      title="Student feedback"
      actions={
        <>
          <SearchInput value={q} onChange={setQ} placeholder="Student or text…" />
          <Button variant="primary" onClick={() => setComposing(true)}>
            <MessageSquarePlus className="w-3.5 h-3.5" /> Record feedback
          </Button>
        </>
      }
    >
      <Segmented
        value={category}
        onChange={setCategory}
        options={['all', ...data.categories].map((c: string) => ({ id: c, label: c === 'all' ? 'All' : c, count: c === 'all' ? rows.length : rows.filter((f) => f.category === c).length }))}
      />
      {shown.length === 0 ? (
        <Empty>No feedback recorded yet.</Empty>
      ) : (
        <ListView items={shown}>
          {(lv) => (
            <>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {lv.items.map((f) => (
            <div key={f.id} className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-[11.5px] space-y-1.5">
              <div className="flex justify-between gap-2">
                <div>
                  <StudentLink id={f.student_id} name={f.student_name} /> <Pill tone="info">{f.category}</Pill>
                </div>
                <div className="flex items-center gap-2">
                  {f.rating && (
                    <span className="inline-flex items-center gap-0.5 text-amber-700 font-semibold">
                      <Star className="w-3.5 h-3.5 fill-current" /> {f.rating}/5
                    </span>
                  )}
                  <span className="text-[#7E746A]">{fmtDate(f.created_at, false)}</span>
                </div>
              </div>
              {f.strengths && (
                <div>
                  <b>Strengths:</b> {f.strengths}
                </div>
              )}
              {f.improvements && (
                <div>
                  <b>To improve:</b> {f.improvements}
                </div>
              )}
              {f.comments && <div className="text-[#4A433C]">{f.comments}</div>}
              <div className="text-[10.5px] text-[#7E746A]">{f.shared_with_student ? 'Shared with the student' : 'Private staff note'}</div>
            </div>
          ))}
        </div>
            {lv.pager}
          </>
        )}
        </ListView>
      )}
      {composing && <FeedbackModal initialStudent={filter.studentId} categories={data.categories} onClose={() => setComposing(false)} onDone={reload} />}
    </Panel>
  );
};

const FeedbackModal: React.FC<{ initialStudent?: number; categories: string[]; onClose: () => void; onDone: () => void }> = ({ initialStudent, categories, onClose, onDone }) => {
  const [form, setForm] = useState({
    studentId: initialStudent ? String(initialStudent) : '',
    category: 'General',
    rating: 0,
    strengths: '',
    improvements: '',
    comments: '',
    sharedWithStudent: true,
  });
  const { busy, error, run } = useSubmit();
  const set = (k: string, v: any) => setForm({ ...form, [k]: v });
  return (
    <Modal title="Record feedback" onClose={onClose} wide>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => post('/api/mentor/feedback', { ...form, rating: form.rating || null }), 'Feedback recorded.')) {
            onClose();
            onDone();
          }
        }}
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="Student">
            <StudentSelect required value={form.studentId} onChange={(v) => set('studentId', v)} />
          </Field>
          <Field label="Category">
            <select value={form.category} onChange={(e) => set('category', e.target.value)} className={inputClass}>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="Rating">
            <div className="flex gap-1 py-1" role="radiogroup" aria-label="Rating">
              {[1, 2, 3, 4, 5].map((n) => (
                <button type="button" key={n} role="radio" aria-checked={form.rating === n} onClick={() => set('rating', form.rating === n ? 0 : n)} className="cursor-pointer">
                  <Star className={`w-5 h-5 ${n <= form.rating ? 'text-amber-500 fill-current' : 'text-[#CFC4B2]'}`} />
                </button>
              ))}
            </div>
          </Field>
        </div>
        <Field label="Strengths">
          <textarea rows={2} value={form.strengths} onChange={(e) => set('strengths', e.target.value)} className={inputClass} />
        </Field>
        <Field label="Areas to improve">
          <textarea rows={2} value={form.improvements} onChange={(e) => set('improvements', e.target.value)} className={inputClass} />
        </Field>
        <Field label="Comments">
          <textarea rows={3} value={form.comments} onChange={(e) => set('comments', e.target.value)} className={inputClass} />
        </Field>
        <label className="flex items-center gap-2 text-[11.5px]">
          <input type="checkbox" checked={form.sharedWithStudent} onChange={(e) => set('sharedWithStudent', e.target.checked)} />
          Share with the student (they get a notification). Untick for a private staff note.
        </label>
        <FormError error={error} />
        <FormActions onCancel={onClose} busy={busy} submitLabel="Save feedback" />
      </form>
    </Modal>
  );
};

// ================================================================================================================
// Student reports (student-wise, from records)
// ================================================================================================================
const StudentReportSection: React.FC<{ studentId: number | null; onSelect: (id: number | null) => void }> = ({ studentId, onSelect }) => {
  const list = useApi<any>(() => apiRequest('/api/mentor/reports/students'), []);
  const students: any[] = list.data?.students || [];
  return (
    <div className="space-y-4">
      <Panel
        title="Student report"
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <select value={studentId ?? ''} onChange={(e) => onSelect(e.target.value ? Number(e.target.value) : null)} className={inputClass} aria-label="Student">
              <option value="">Choose a student…</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.rollNo}){s.active ? '' : ' — past allocation'}
                </option>
              ))}
            </select>
            {studentId && (
              <Button onClick={() => window.print()}>
                <Printer className="w-3.5 h-3.5" /> Print
              </Button>
            )}
          </div>
        }
      >
        {list.error && !list.data ? (
          <ErrorNote message={list.error} onRetry={list.reload} />
        ) : !studentId ? (
          <Empty>Choose one of your allocated students to see their progress report. Reports are built from their recorded activity.</Empty>
        ) : (
          <StudentReport studentId={studentId} />
        )}
      </Panel>
    </div>
  );
};

const Sub: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">{label}</div>
    {children}
  </div>
);

const RecordLink: React.FC<{ link?: { page: string; filter: Record<string, any> } | null; label?: string }> = ({ link, label = 'Open' }) => {
  const { navigate } = useMentor();
  if (!link) return null;
  return (
    <button onClick={() => navigate(link.page, link.filter)} className="text-brand-ink font-semibold cursor-pointer inline-flex items-center gap-0.5 print:hidden">
      {label} <ExternalLink className="w-3 h-3" />
    </button>
  );
};

const StudentReport: React.FC<{ studentId: number }> = ({ studentId }) => {
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/mentor/reports/students/${studentId}`), [studentId]);
  if (loading && !data) return <Loading label="Building report…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const r = data;
  const st = r.student;
  const comp = r.competencies || {};
  return (
    <div className="space-y-4" id="student-report">
      <div className="flex flex-wrap justify-between gap-3 p-4 rounded-2xl bg-[#F3EFE7] border border-[#DFD7C8]">
        <div>
          <div className="text-base font-bold text-[#17151B]">{st.name}</div>
          <div className="text-[11.5px] text-[#4A433C]">
            {st.rollNo} • {st.branch} • batch {st.batchYear || '—'} • CGPA {st.cgpa ?? '—'} • {st.backlogs ?? 0} backlog(s) • {st.placementStatus || 'Not placed'}
          </div>
          <Muted>
            Mentor {r.mentor} • {r.mentorshipStart ? `mentoring since ${fmtDate(r.mentorshipStart, false)}` : 'no allocation date'} • generated {fmtDate(r.generatedAt)} from
            platform records{!st.active && ' • past allocation (read-only)'}
          </Muted>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Fact label="Readiness">{pctText(r.readiness?.current)}</Fact>
          <Fact label="Verified skills">{(comp?.verified || []).length}</Fact>
          <Fact label="Task completion">{r.tasks?.summary?.total ? `${r.tasks.summary.completionPct}%` : '—'}</Fact>
          <Fact label="Interview readiness">{r.interviewReadiness?.latest?.readiness || '—'}</Fact>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Block icon={BadgeCheck} title="Competency progress">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Sub label="Readiness since mentorship">
              <Change c={r.readiness?.sinceMentorship} empty="No record from before mentorship" />
            </Sub>
            <Sub label="Last readiness change">
              <Change c={r.readiness?.previous} empty="Unchanged since first recorded" />
            </Sub>
          </div>
          {comp?.baselineAt && (
            <Muted>
              Skills compared with the {String(comp.baselineLabel || '').toLowerCase()} record of {fmtDate(comp.baselineAt, false)}: {comp.counts.improved} improved,{' '}
              {comp.counts.declined} declined, {comp.counts.unchanged} unchanged, {comp.counts.new} new.
            </Muted>
          )}
          {(comp?.items || []).length > 0 && (
            <Table
              head={
                <>
                  <Th>Skill</Th>
                  <Th>Before</Th>
                  <Th>Now</Th>
                  <Th>Change</Th>
                </>
              }
            >
              {(comp?.items || []).map((c: any) => (
                <tr key={c.name}>
                  <Td>{c.name}</Td>
                  <Td className="text-[#6A6158]">{c.before ? [c.before.state, c.before.proficiency].filter(Boolean).join(' • ') : '—'}</Td>
                  <Td>{c.current ? [c.current.state, c.current.proficiency].filter(Boolean).join(' • ') : '—'}</Td>
                  <Td>{c.change === 'new' ? <Pill tone="info">New</Pill> : c.change === 'removed' ? <Pill>Removed</Pill> : c.change ? <TrendPill trend={c.change} /> : '—'}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Block>

        <Block icon={Award} title="Assessment performance">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Sub label="First vs latest">
              <Change c={r.assessments.machine.firstVsLatest} empty={r.assessments.machine.count ? 'Single attempt' : 'No attempts'} />
            </Sub>
            <Sub label="Earlier vs recent">
              <Change c={r.assessments.machine.earlierVsRecent} empty="Needs two attempts" />
            </Sub>
            <Sub label="Before vs during mentorship">
              <Change c={r.assessments.beforeAfterMentorship} empty="No attempts on one side" />
            </Sub>
          </div>
          {r.assessments.attempts.length === 0 ? (
            <Muted>No assessment attempts.</Muted>
          ) : (
            <Table
              head={
                <>
                  <Th>Attempt</Th>
                  <Th>Automated</Th>
                  <Th>Mentor</Th>
                  <Th>Result</Th>
                </>
              }
            >
              {r.assessments.attempts.map((a: any, i: number) => (
                <tr key={a.id}>
                  <Td>
                    #{i + 1} {a.title} <span className="text-[#7E746A]">• {fmtDate(a.at, false)}</span>{' '}
                    <RecordLink link={{ page: 'assessment', filter: { attemptId: a.id, status: 'all' } }} />
                    {a.weakTopics.length > 0 && <div className="text-[10.5px] text-[#6A6158]">Weak: {a.weakTopics.join(', ')}</div>}
                  </Td>
                  <Td>{pctText(a.machinePct)}</Td>
                  <Td>{pctText(a.mentorPct)}</Td>
                  <Td>{a.finalResult ? <StatusPill status={a.finalResult} /> : <Muted>Not reviewed</Muted>}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Block>

        <Block icon={NotebookPen} title={`Attestation history (${r.attestations.items.length})`}>
          <Muted>
            {r.attestations.approved} approved • {r.attestations.rejected} rejected • {r.attestations.open} open
          </Muted>
          {r.attestations.items.length === 0 ? (
            <Muted>No attestation requests.</Muted>
          ) : (
            r.attestations.items.map((a: any) => (
              <div key={a.id} className="p-2.5 rounded-lg bg-[#F3EFE7]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <b>{a.skill}</b> {a.proficiency && <Pill>{a.proficiency}</Pill>} <StatusPill status={a.status} />
                    {a.attempts > 1 && <span className="text-[#6A6158]"> • {a.attempts} attempts</span>}
                  </span>
                  <RecordLink link={{ page: 'attestation', filter: { requestId: a.id, status: 'all' } }} />
                </div>
                <div className="text-[10.5px] text-[#6A6158]">{a.trail.map((t: any) => `${fmtDate(t.at, false)} ${t.event}${t.by ? ` (${t.by})` : ''}`).join(' → ')}</div>
              </div>
            ))
          )}
        </Block>

        <Block icon={ClipboardList} title="Mentorship task completion">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <Fact label="Completed">{`${r.tasks.summary.completed}/${r.tasks.summary.total}`}</Fact>
            <Fact label="On time">{pctText(r.tasks.summary.onTimePct)}</Fact>
            <Fact label="Overdue">{r.tasks.summary.overdue}</Fact>
            <Fact label="Average score">{r.tasks.summary.averageScore ?? '—'}</Fact>
          </div>
          <Sub label="Completion before vs after mentorship">
            <Change c={r.tasks.completion} empty={r.tasks.before.total ? 'No tasks since mentorship' : 'No tasks from before mentorship'} />
          </Sub>
          {r.tasks.items.length > 0 && (
            <div className="max-h-56 overflow-y-auto">
              <Table
                head={
                  <>
                    <Th>Task</Th>
                    <Th>Status</Th>
                    <Th>Due</Th>
                    <Th>Score</Th>
                  </>
                }
              >
                {r.tasks.items.map((t: any) => (
                  <tr key={t.id}>
                    <Td>
                      {t.title} <span className="text-[#7E746A]">• {t.skill}</span>
                    </Td>
                    <Td>
                      <StatusPill status={t.status} />
                    </Td>
                    <Td>{t.dueDate ? fmtDate(t.dueDate, false) : '—'}</Td>
                    <Td>{t.score ?? '—'}</Td>
                  </tr>
                ))}
              </Table>
            </div>
          )}
        </Block>

        <Block icon={Video} title="Walkthrough & viva performance">
          <Sub label="First vs latest attempt">
            <Change c={r.vivas.comparison.firstVsLatest} empty={r.vivas.items.length ? 'Single evaluation' : 'No evaluations'} />
          </Sub>
          {r.vivas.items.map((v: any) => (
            <div key={v.id} className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-[#F3EFE7]">
              <span>
                <b>{v.subject}</b> attempt {v.attempt} • {pctText(v.scorePct)} {v.outcome && <StatusPill status={v.outcome} />} <TrendPill trend={v.trend} />
                <span className="text-[#7E746A]"> • {fmtDate(v.at, false)} by {v.by}</span>
              </span>
              <RecordLink link={{ page: 'walkthrough', filter: { requestId: v.requestId } }} />
            </div>
          ))}
        </Block>

        <Block icon={Mic} title="Interview readiness">
          {r.interviewReadiness.latest ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill status={r.interviewReadiness.latest.readiness} /> <b>{pctText(r.interviewReadiness.latest.pct)}</b>
                <span className="text-[#6A6158]">
                  in “{r.interviewReadiness.latest.title}” ({fmtDate(r.interviewReadiness.latest.at, false)})
                </span>
                <RecordLink link={{ page: 'rubric', filter: { reportId: r.interviewReadiness.latest.id } }} />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {r.interviewReadiness.latest.criteria.map((c: any) => (
                  <div key={c.key} className="text-[11px]">
                    {c.label}: <b>{c.score ?? '—'}/10</b>
                  </div>
                ))}
              </div>
              <Sub label={`Across ${r.interviewReadiness.items.length} report(s)`}>
                <Change c={r.interviewReadiness.comparison.firstVsLatest} empty="Single report" />
              </Sub>
            </>
          ) : (
            <Muted>No interview rubric reports yet.</Muted>
          )}
        </Block>

        <Block icon={CalendarClock} title="Mentorship record">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <Fact label="Meetings held">{r.mentorship.meetingsHeld}</Fact>
            <Fact label="Missed">{r.mentorship.meetingsMissed}</Fact>
            <Fact label="Follow-ups done">{r.mentorship.followUpsCompleted}</Fact>
            <Fact label="Follow-ups pending">{r.mentorship.followUpsPending}</Fact>
            <Fact label="Feedback given">{r.mentorship.feedbackGiven}</Fact>
          </div>
          {r.mentorship.interventions.map((i: any) => (
            <div key={i.id}>
              Intervention “{i.reason}” <StatusPill status={i.status} /> • readiness {pctText(i.readinessBefore)}
              {i.readinessAfter != null && ` → ${pctText(i.readinessAfter)}`} • opened {fmtDate(i.openedAt, false)}
            </div>
          ))}
        </Block>

        <Block icon={NotebookPen} title={`Mentor observations (${r.observations.length})`}>
          <Muted>Only your own notes appear here; other mentors' private notes are not shared.</Muted>
          {r.observations.length === 0 ? (
            <Muted>No observations recorded.</Muted>
          ) : (
            <div className="max-h-72 overflow-y-auto space-y-1.5">
              {r.observations.map((o: any, i: number) => (
                <div key={i} className="p-2 rounded-lg bg-[#F3EFE7]">
                  <div className="flex justify-between gap-2 text-[10.5px] text-[#7E746A]">
                    <span className="font-semibold">{o.source}</span>
                    <span>
                      {fmtDate(o.at, false)} <RecordLink link={o.link} />
                    </span>
                  </div>
                  <div className="whitespace-pre-wrap">{o.text}</div>
                </div>
              ))}
            </div>
          )}
        </Block>
      </div>

      <Block icon={Lightbulb} title={`Improvement recommendations (${r.recommendations.length})`}>
        {r.recommendations.length === 0 ? (
          <Muted>No recommendations recorded.</Muted>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
            {r.recommendations.map((o: any, i: number) => (
              <div key={i} className="p-2.5 rounded-lg bg-[#F3EFE7]">
                <div className="flex justify-between gap-2 text-[10.5px] text-[#7E746A]">
                  <span className="font-semibold">
                    {o.source}
                    {o.by && ` • ${o.by}`}
                  </span>
                  <span>
                    {fmtDate(o.at, false)} <RecordLink link={o.link} />
                  </span>
                </div>
                <div className="whitespace-pre-wrap">{o.text}</div>
              </div>
            ))}
          </div>
        )}
      </Block>
    </div>
  );
};

// ================================================================================================================
// My History: chronological log of the mentor's completed activities
// ================================================================================================================
const EMPTY_FILTERS = { studentId: '', type: '', outcome: '', status: '', from: '', to: '' };

export const HistoryPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { navigate } = useMentor();
  const [f, setF] = useState({
    ...EMPTY_FILTERS,
    studentId: filter.studentId ? String(filter.studentId) : '',
    type: filter.type || '',
    from: filter.range ? todayIso(-Number(filter.range)) : '',
  });
  const [q, setQ] = useState('');
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/mentor/history${qs ? `?${qs}` : ''}`), [qs]);
  const set = (k: keyof typeof EMPTY_FILTERS, v: string) => setF({ ...f, [k]: v });

  const items: any[] = data?.items || [];
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? items.filter((a) => `${a.title} ${a.studentName} ${a.comments} ${a.outcome} ${a.status}`.toLowerCase().includes(needle)) : items;
  }, [items, q]);
  const { items: pageItems, pager: historyPager } = usePaged(shown, 50);
  const byDay = useMemo(() => {
    const out: [string, any[]][] = [];
    pageItems.forEach((a) => {
      const key = parseDate(a.at)?.toDateString() || 'Date not recorded';
      const last = out[out.length - 1];
      if (last && last[0] === key) last[1].push(a);
      else out.push([key, [a]]);
    });
    return out;
  }, [pageItems]);

  if (loading && !data) return <Loading label="Loading history…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  const facets = data.facets;
  const active = Object.values(f).some(Boolean) || !!q;

  return (
    <Panel
      title={`My history (${data.matched === data.total ? data.total : `${shown.length} of ${data.total}`})`}
      actions={
        <>
          <SearchInput value={q} onChange={setQ} placeholder="Search titles, comments…" />
          <Button
            onClick={() =>
              downloadCsv(
                `mentor-history-${new Date().toISOString().slice(0, 10)}.csv`,
                shown.map((a) => ({
                  When: a.at,
                  Activity: a.typeLabel,
                  Title: a.title,
                  Student: a.studentName || '',
                  'Roll No': a.rollNo || '',
                  Outcome: a.outcome || '',
                  Status: a.status || '',
                  Mentor: a.mentor || '',
                  Comments: a.comments || '',
                })),
              )
            }
            disabled={!shown.length}
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </Button>
        </>
      }
    >
      <div className="text-[11px] text-[#6A6158]">
        Every attestation, verification, evaluation, review, task, meeting, follow-up and piece of feedback you completed, newest first. Built from the records
        themselves.
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-7 gap-2 items-end">
        <Field label="Student">
          <select value={f.studentId} onChange={(e) => set('studentId', e.target.value)} className={inputClass}>
            <option value="">All students</option>
            {facets.students.map((s: any) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.count})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Activity type">
          <select value={f.type} onChange={(e) => set('type', e.target.value)} className={inputClass}>
            <option value="">All activities</option>
            {facets.types
              .filter((t: any) => t.count > 0)
              .map((t: any) => (
                <option key={t.value} value={t.value}>
                  {t.label} ({t.count})
                </option>
              ))}
          </select>
        </Field>
        <Field label="Outcome">
          <select value={f.outcome} onChange={(e) => set('outcome', e.target.value)} className={inputClass}>
            <option value="">Any outcome</option>
            {facets.outcomes.map((o: any) => (
              <option key={o.value} value={o.value}>
                {o.label} ({o.count})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select value={f.status} onChange={(e) => set('status', e.target.value)} className={inputClass}>
            <option value="">Any status</option>
            {facets.statuses.map((o: any) => (
              <option key={o.value} value={o.value}>
                {o.label} ({o.count})
              </option>
            ))}
          </select>
        </Field>
        <Field label="From">
          <input type="date" value={f.from} max={f.to || undefined} onChange={(e) => set('from', e.target.value)} className={inputClass} />
        </Field>
        <Field label="To">
          <input type="date" value={f.to} min={f.from || undefined} onChange={(e) => set('to', e.target.value)} className={inputClass} />
        </Field>
        <div className="pb-0.5">
          <Button
            disabled={!active}
            onClick={() => {
              setF(EMPTY_FILTERS);
              setQ('');
            }}
          >
            <X className="w-3.5 h-3.5" /> Clear filters
          </Button>
        </div>
      </div>
      {byDay.length === 0 ? (
        <Empty>{data.total ? 'No activity matches these filters.' : 'No completed activity yet. Decisions, reviews, meetings and feedback you record appear here.'}</Empty>
      ) : (
        <div className="space-y-4">
          {byDay.map(([day, list]) => (
            <div key={day}>
              <div className="text-[11px] font-bold text-[#7E746A] uppercase tracking-wide mb-1.5">
                {day} <span className="font-semibold normal-case">({list.length})</span>
              </div>
              <ol className="space-y-1.5 border-l-2 border-[#DFD7C8] pl-3">
                {list.map((a) => (
                  <li key={a.id} className="p-3 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] text-[11.5px] space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="text-[#7E746A] tabular-nums">{parseDate(a.at)?.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) || '—'}</span>
                        <Pill>{a.typeLabel}</Pill>
                        <b className="text-[#17151B]">{a.title}</b>
                        {a.outcome && <Pill tone={a.tone}>{a.outcome}</Pill>}
                        {a.status && <span className="text-[#6A6158]">{a.status}</span>}
                      </div>
                      {a.link && (
                        <Button onClick={() => navigate(a.link.page, a.link.filter)}>
                          Open record <ExternalLink className="w-3 h-3" />
                        </Button>
                      )}
                    </div>
                    <div className="text-[#4A433C]">
                      {a.studentId ? <StudentLink id={a.studentId} name={a.studentName} /> : <span>—</span>}
                      {a.rollNo && <span className="text-[#7E746A]"> ({a.rollNo})</span>}
                      <span className="text-[#7E746A]"> • by {a.mentor}</span>
                      {a.score != null && a.type !== 'feedback' && (
                        <span className="text-[#7E746A]"> • score {['assessment_review', 'interview_review', 'viva'].includes(a.type) ? pctText(a.score) : a.score}</span>
                      )}
                    </div>
                    {a.comments && <div className="text-[#4A433C] whitespace-pre-wrap">{a.comments}</div>}
                  </li>
                ))}
              </ol>
            </div>
          ))}
          {historyPager}
        </div>
      )}
    </Panel>
  );
};

// ================================================================================================================
// Profile & Settings
// ================================================================================================================
export const ProfilePage: React.FC<{ filter: Filter }> = () => {
  const { openSettings } = useMentor();
  const { data, error, loading, reload } = useApi<any>(() => apiRequest('/api/mentor/profile'), []);
  if (loading && !data) return <Loading label="Loading profile…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  return <ProfileForm key={data.mentor.id} data={data} onSaved={reload} openSettings={openSettings} />;
};

const ProfileForm: React.FC<{ data: any; onSaved: () => void; openSettings: () => void }> = ({ data, onSaved, openSettings }) => {
  const m = data.mentor;
  const [form, setForm] = useState({ bio: m.bio || '', officeHours: m.officeHours || '', phone: m.phone || '', department: m.department || '', skills: (m.skills || []).join(', ') });
  const { busy, error, run } = useSubmit();
  const set = (k: string, v: any) => setForm({ ...form, [k]: v });
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <Panel title="Mentor profile" className="lg:col-span-2">
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const skills = form.skills.split(',').map((s: string) => s.trim()).filter(Boolean);
            if (await run(() => post('/api/mentor/profile', { ...form, skills }, 'PUT'), 'Profile saved.')) onSaved();
          }}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Field label="Name">
              <input disabled value={data.user.name} className={`${inputClass} opacity-70`} />
            </Field>
            <Field label="Email">
              <input disabled value={data.user.email} className={`${inputClass} opacity-70`} />
            </Field>
            <Field label="Department">
              <input value={form.department} onChange={(e) => set('department', e.target.value)} className={inputClass} />
            </Field>
            <Field label="Contact phone">
              <input value={form.phone} onChange={(e) => set('phone', e.target.value)} className={inputClass} />
            </Field>
          </div>
          <Field label="Office hours / availability" hint="Shown on your dashboard; students see it with meeting invitations.">
            <input value={form.officeHours} onChange={(e) => set('officeHours', e.target.value)} className={inputClass} placeholder="e.g. Tue & Thu, 3–5 PM, Lab 2" />
          </Field>
          <Field label="Areas of expertise" hint="Comma-separated. The T&P cell uses this to match students to you.">
            <input value={form.skills} onChange={(e) => set('skills', e.target.value)} className={inputClass} />
          </Field>
          <Field label="Bio">
            <textarea rows={4} value={form.bio} onChange={(e) => set('bio', e.target.value)} className={inputClass} />
          </Field>
          <FormError error={error} />
          <div className="flex justify-end">
            <Button type="submit" variant="primary" busy={busy}>
              <Save className="w-3.5 h-3.5" /> Save profile
            </Button>
          </div>
        </form>
      </Panel>
      <div className="space-y-6">
        <Panel title="Assignment details">
          <div className="text-[11.5px] space-y-1.5">
            <div>
              <b>Mentor type:</b> {m.mentorType}
            </div>
            <div>
              <b>Status:</b> {m.status}
            </div>
            <div>
              <b>Capacity:</b> {m.activeStudents} / {m.maxCapacity} students
            </div>
            <Meter value={m.workloadPct} />
            <div className="text-[10.5px] text-[#7E746A]">Mentor type, capacity and allocations are set by the T&P cell.</div>
          </div>
        </Panel>
        <Panel title="Account security">
          <div className="text-[11.5px] text-[#4A433C]">Change your sign-in password.</div>
          <Button onClick={openSettings}>
            <KeyRound className="w-3.5 h-3.5" /> Change password
          </Button>
        </Panel>
      </div>
    </div>
  );
};

