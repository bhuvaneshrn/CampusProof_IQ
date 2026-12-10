import React, { useState } from 'react';
import { Bell, CalendarClock, CheckCheck, ExternalLink, Info, Lock, Mail, MapPin, Users } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Btn, Card, Empty, PageState, Pill, Segmented, StudentPageProps, Table, Td, Th, Tone, fmtDate, pct, relative, show, statusTone, useStudentApi } from './shared';

// ---------------------------------------------------------------------------------------------------------------------
// mentorship
// ---------------------------------------------------------------------------------------------------------------------
export const MentorshipPage: React.FC<StudentPageProps> = ({ onNavigate }) => {
  const { data: d, error, loading, reload } = useStudentApi<any>('/api/student/mentorship');
  const [tab, setTab] = useState('upcoming');
  if (!d) return <PageState loading={loading} error={error} onRetry={reload} label="your mentorship" />;
  const meetings: any[] = tab === 'upcoming' ? d.upcomingMeetings || [] : d.meetings || [];

  return (
    <div className="space-y-5">
      <div className="p-3 rounded-2xl bg-brand/10 border border-brand/30 text-[11px] text-[#2D2824] flex gap-2">
        <Lock className="w-4 h-4 text-brand-ink shrink-0" /> {d.policy}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {(d.mentors || []).length === 0 ? (
          <Empty>No mentor is allocated to you yet.</Empty>
        ) : (
          d.mentors.map((m: any) => (
            <Card
              key={m.allocationId}
              title={<span className="flex items-center gap-1.5"><Users className="w-4 h-4 text-brand-ink" /> {show(m.mentor?.name)}</span>}
              subtitle={[show(m.mentor?.type, ''), show(m.mentor?.department, ''), `since ${fmtDate(m.since, false)}`].filter(Boolean).join(' • ')}
              actions={<Pill tone="info">{show(m.purpose)}</Pill>}
            >
              <div className="text-xs text-[#2D2824] space-y-1">
                <div>Focus: <strong>{show(m.skillFocus)}</strong>{m.programme ? ` • Programme: ${m.programme}` : ''}</div>
                {m.mentor?.bio && <div className="text-[#4A433C]">{m.mentor.bio}</div>}
                <div className="flex flex-wrap gap-3 text-[11px] text-[#6A6158]">
                  {m.mentor?.email && <span className="flex items-center gap-1"><Mail className="w-3 h-3" /> {m.mentor.email}</span>}
                  {m.mentor?.officeHours && <span className="flex items-center gap-1"><CalendarClock className="w-3 h-3" /> {m.mentor.officeHours}</span>}
                </div>
                {(m.mentor?.skills || []).length > 0 && (
                  <div className="flex flex-wrap gap-1">{m.mentor.skills.map((s: string) => <Pill key={s}>{s}</Pill>)}</div>
                )}
                <div className="grid grid-cols-4 gap-2 pt-1 text-[11px]">
                  <span>Open tasks <strong>{m.tasks?.open ?? 0}</strong></span>
                  <span>In review <strong>{m.tasks?.awaitingReview ?? 0}</strong></span>
                  <span className={m.tasks?.overdue ? 'text-rose-700' : ''}>Overdue <strong>{m.tasks?.overdue ?? 0}</strong></span>
                  <span>Done <strong>{m.tasks?.completed ?? 0}</strong></span>
                </div>
                <div className="text-[11px] text-[#6A6158]">
                  Upcoming meetings: {m.upcomingMeetings ?? 0} • Next follow-up: {m.followUpDate ? fmtDate(m.followUpDate, false) : 'not set'}
                </div>
              </div>
            </Card>
          ))
        )}
      </div>

      <Card
        title="Meetings"
        actions={<Segmented value={tab} onChange={setTab} options={[{ id: 'upcoming', label: 'Upcoming', count: (d.upcomingMeetings || []).length }, { id: 'all', label: 'All', count: (d.meetings || []).length }]} />}
      >
        {meetings.length === 0 ? (
          <Empty>{tab === 'upcoming' ? 'No upcoming meetings.' : 'No meetings yet.'}</Empty>
        ) : (
          <div className="space-y-2">
            {meetings.map((m) => (
              <div key={m.id} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#17151B]">{m.title}</span>
                  <Pill tone={statusTone(m.status)}>{m.status}</Pill>
                </div>
                <div className="text-[11px] text-[#6A6158] flex flex-wrap gap-3">
                  <span>{fmtDate(m.scheduledAt)} ({relative(m.scheduledAt)})</span>
                  <span>{m.durationMinutes} min • {show(m.type)}</span>
                  <span className="flex items-center gap-1"><MapPin className="w-3 h-3" /> {show(m.mode)} {m.location ? `— ${m.location}` : ''}</span>
                  <span>with {show(m.mentorName)}</span>
                </div>
                {m.agenda && <div className="text-[#4A433C]">{m.agenda}</div>}
                {m.recommendations && <div>Recommendations: {m.recommendations}</div>}
                {m.actionItems && <div>Action items: {m.actionItems}</div>}
                {m.followUpDate && <div className="text-[11px]">Follow-up: {fmtDate(m.followUpDate, false)} ({m.followUpStatus})</div>}
              </div>
            ))}
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card title="Mentor feedback shared with you">
          {(d.feedback || []).length === 0 ? (
            <Empty>No feedback has been shared with you yet.</Empty>
          ) : (
            <div className="space-y-2">
              {d.feedback.map((f: any) => (
                <div key={f.id} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-xs space-y-1">
                  <div className="flex justify-between">
                    <strong>{show(f.mentorName)} • {show(f.category)}</strong>
                    <span className="text-[11px] text-[#6A6158]">{fmtDate(f.createdAt)}{f.rating != null ? ` • rating ${f.rating}/5` : ''}</span>
                  </div>
                  {f.strengths && <div>Strengths: {f.strengths}</div>}
                  {f.improvements && <div>To improve: {f.improvements}</div>}
                  {f.comments && <div className="text-[#4A433C]">{f.comments}</div>}
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="Follow-ups & open items">
          <div className="space-y-3 text-xs">
            <div>
              <div className="text-[11px] font-semibold text-[#4A433C] mb-1">Follow-ups</div>
              {(d.followUps || []).length === 0 ? <div className="text-[#7E746A]">None scheduled.</div> : d.followUps.map((f: any, i: number) => (
                <div key={i}>{fmtDate(f.date, false)} — {f.what} (with {show(f.with)})</div>
              ))}
            </div>
            <div>
              <div className="text-[11px] font-semibold text-[#4A433C] mb-1 flex justify-between">
                Mentor tasks <button onClick={() => onNavigate('learning')} className="text-brand-ink cursor-pointer">Open tasks →</button>
              </div>
              {(d.pendingTasks || []).length === 0 ? <div className="text-[#7E746A]">No open tasks.</div> : d.pendingTasks.map((t: any) => (
                <div key={t.id} className="flex justify-between gap-2 py-0.5">
                  <span>{t.title} {t.due ? `• due ${fmtDate(t.due, false)}` : ''}</span>
                  <Pill tone={statusTone(t.status)}>{t.statusLabel}</Pill>
                </div>
              ))}
            </div>
            <div>
              <div className="text-[11px] font-semibold text-[#4A433C] mb-1 flex justify-between">
                Skill attestations <button onClick={() => onNavigate('skills')} className="text-brand-ink cursor-pointer">Open →</button>
              </div>
              {(d.pendingAttestations || []).length === 0 ? <div className="text-[#7E746A]">No open attestation requests.</div> : d.pendingAttestations.map((a: any) => (
                <div key={a.id} className="flex justify-between gap-2 py-0.5">
                  <span>{a.skill}</span>
                  <Pill tone={a.status === 'resubmission_requested' ? 'warn' : 'info'}>{a.statusLabel}</Pill>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>

      {(d.programmes || []).length > 0 && (
        <Card title="Training programmes">
          <Table head={<><Th>Programme</Th><Th>Area</Th><Th>Mentor</Th><Th>Dates</Th><Th>Progress</Th><Th>Status</Th></>}>
            {d.programmes.map((p: any, i: number) => (
              <tr key={i}>
                <Td className="font-semibold">{p.title}</Td>
                <Td>{show(p.skillArea)}</Td>
                <Td>{show(p.mentorName)}</Td>
                <Td>{fmtDate(p.start, false)} – {fmtDate(p.end, false)}</Td>
                <Td>{pct(p.progress)}</Td>
                <Td><Pill tone={statusTone(p.status)}>{p.status}</Pill></Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      <Card title="Allocation history" subtitle="Read-only. Ask your T&P officer or department coordinator for changes.">
        <Table head={<><Th>Mentor</Th><Th>Purpose</Th><Th>Focus</Th><Th>Status</Th><Th>From</Th><Th>To</Th><Th>Reason</Th></>}>
          {(d.history || []).map((h: any) => (
            <tr key={h.allocationId}>
              <Td>{show(h.mentorName)} <div className="text-[10.5px] text-[#7E746A]">{show(h.mentorType, '')}</div></Td>
              <Td>{show(h.purpose)}</Td>
              <Td>{show(h.skillFocus)}</Td>
              <Td><Pill tone={statusTone(h.status)}>{h.status}</Pill></Td>
              <Td>{fmtDate(h.startedAt, false)}</Td>
              <Td>{h.endedAt ? fmtDate(h.endedAt, false) : '—'}</Td>
              <Td>{show(h.endReason)}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------------------------
// walkthroughs & vivas
// ---------------------------------------------------------------------------------------------------------------------
export const EvaluationsPage: React.FC<StudentPageProps> = () => {
  const { data: d, error, loading, reload } = useStudentApi<any>('/api/student/evaluations');
  const [filter, setFilter] = useState('all');
  if (!d) return <PageState loading={loading} error={error} onRetry={reload} label="your evaluations" />;
  const sessions: any[] = d.sessions || [];
  const shown = filter === 'all' ? sessions : sessions.filter((s) => s.studentStatus === filter);
  return (
    <div className="space-y-5">
      <Card
        title="Project walkthroughs & vivas"
        subtitle="Scheduled by your mentor or assessor. You see the outcome, score and feedback; internal evaluator notes are not shown."
        actions={
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[{ id: 'all', label: 'All', count: sessions.length }, ...['Pending', 'Scheduled', 'Completed', 'Cancelled'].map((k) => ({ id: k, label: k, count: d.counts?.[k] ?? 0 }))]}
          />
        }
      >
        {shown.length === 0 ? (
          <Empty>{sessions.length ? 'No sessions with this status.' : 'No walkthrough or viva has been scheduled for you yet.'}</Empty>
        ) : (
          <div className="space-y-3">
            {shown.map((s) => (
              <div key={s.id} className="p-3.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-[#17151B]">{show(s.title)}</div>
                    <div className="text-[11px] text-[#6A6158]">
                      {show(s.type)} • {s.project ? `${s.project} • ` : ''}with {show(s.mentorName)}
                    </div>
                  </div>
                  <Pill tone={statusTone(s.studentStatus)}>{s.statusLabel}</Pill>
                </div>
                {s.scheduledAt && (
                  <div className="text-[11px] text-[#4A433C]">
                    {fmtDate(s.scheduledAt)} ({relative(s.scheduledAt)}) • {s.durationMinutes ?? '—'} min • {show(s.mode)} {s.location ? `— ${s.location}` : ''}
                  </div>
                )}
                {s.instructions && <div className="p-2 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">Instructions: {s.instructions}</div>}
                {s.projectUrl && (
                  <a href={s.projectUrl} target="_blank" rel="noreferrer noopener" className="text-brand-ink underline flex items-center gap-1 text-[11px]">
                    <ExternalLink className="w-3 h-3" /> {s.projectUrl}
                  </a>
                )}
                {s.cancelReason && <div className="text-rose-700">Cancelled: {s.cancelReason}</div>}
                {(s.attempts || []).map((a: any) => (
                  <div key={a.attempt} className="p-2.5 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] space-y-1">
                    <div className="flex flex-wrap justify-between gap-2 font-semibold">
                      <span>Attempt {a.attempt} • {show(a.evaluator)} • {fmtDate(a.evaluatedAt)}</span>
                      <span>
                        {a.score ?? '—'}/{a.max ?? '—'} ({pct(a.pct)}) {a.outcomeLabel ? `• ${a.outcomeLabel}` : ''}
                        {a.trendLabel && a.previousPct != null ? ` • ${a.trendLabel} vs ${pct(a.previousPct)}` : ''}
                      </span>
                    </div>
                    {a.comments && <div>{a.comments}</div>}
                    {a.strengths && <div>Strengths: {a.strengths}</div>}
                    {a.recommendations && <div>Recommendations: {a.recommendations}</div>}
                    {(a.questions || []).length > 0 && (
                      <ul className="list-disc ml-4 text-[11px] text-[#4A433C]">
                        {a.questions.map((q: any, i: number) => (
                          <li key={i}>
                            {q.question}
                            {q.rating != null ? ` — rated ${q.rating}` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </Card>
      {(d.comparison || []).length > 0 && (
        <Card title="Attempt comparison by subject">
          <Table head={<><Th>Subject</Th><Th>Attempts</Th><Th>Latest trend</Th></>}>
            {d.comparison.map((c: any, i: number) => (
              <tr key={i}>
                <Td>{show(c.subject)}</Td>
                <Td>{c.attempts.map((x: any) => `#${x.attempt}: ${pct(x.pct)}`).join(' → ')}</Td>
                <Td>{show(c.latestTrend)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------------------------
// support plans (interventions)
// ---------------------------------------------------------------------------------------------------------------------
export const SupportPage: React.FC<StudentPageProps> = ({ onNavigate }) => {
  const { data: d, error, loading, reload } = useStudentApi<any>('/api/student/interventions');
  if (!d) return <PageState loading={loading} error={error} onRetry={reload} label="your support plans" />;
  const list: any[] = d.interventions || [];
  return (
    <div className="space-y-5">
      <div className="p-3 rounded-2xl bg-brand/10 border border-brand/30 text-[11px] text-[#2D2824] flex gap-2">
        <Info className="w-4 h-4 text-brand-ink shrink-0" /> {d.note}
      </div>
      {list.length === 0 ? (
        <Empty>You have no support plans. If you need help, talk to your mentor.</Empty>
      ) : (
        list.map((iv) => (
          <Card
            key={iv.id}
            title={`${show(iv.category)} support plan`}
            subtitle={`Opened ${fmtDate(iv.openedAt, false)}${iv.mentor?.name ? ` • with ${iv.mentor.name}` : ''}${iv.followUpDate ? ` • next follow-up ${fmtDate(iv.followUpDate, false)}` : ''}`}
            actions={<><Pill tone={statusTone(iv.priority)}>{show(iv.priority)} priority</Pill><Pill tone={statusTone(iv.status)}>{iv.status}</Pill></>}
          >
            <div className="text-xs space-y-1.5 text-[#2D2824]">
              {iv.reason && <div><strong>Why:</strong> {iv.reason}</div>}
              {(iv.flags || []).length > 0 && <div className="flex flex-wrap gap-1">{iv.flags.map((f: string) => <Pill key={f} tone="warn">{f}</Pill>)}</div>}
              {iv.objectives && <div><strong>Objectives:</strong> {iv.objectives}</div>}
              {iv.expectedOutcomes && <div><strong>Expected outcomes:</strong> {iv.expectedOutcomes}</div>}
              {iv.actionPlan && <div><strong>Action plan:</strong> {iv.actionPlan}</div>}
              {iv.outcome && <div><strong>Outcome:</strong> {iv.outcome}</div>}
              {iv.progress?.readinessBefore != null && (
                <div>
                  Readiness: {pct(iv.progress.readinessBefore)} → {pct(iv.progress.readinessNow)}
                  {iv.progress.change != null && ` (${iv.progress.change >= 0 ? '+' : ''}${iv.progress.change} pts)`}
                </div>
              )}
            </div>
            {(iv.requiredActivities || []).length > 0 && (
              <div>
                <div className="text-[11px] font-semibold text-[#4A433C] mb-1 flex justify-between">
                  Required activities <button onClick={() => onNavigate('learning')} className="text-brand-ink cursor-pointer">Open tasks →</button>
                </div>
                {iv.requiredActivities.map((t: any) => (
                  <div key={t.id} className="flex justify-between text-xs py-0.5">
                    <span>{t.title} {t.due ? `• due ${fmtDate(t.due, false)}` : ''}</span>
                    <Pill tone={statusTone(t.status)}>{show(t.status)}</Pill>
                  </div>
                ))}
              </div>
            )}
            {(iv.followUps || []).length > 0 && (
              <Table head={<><Th>Follow-up</Th><Th>Mode</Th><Th>Agenda</Th><Th>Status</Th></>}>
                {iv.followUps.map((f: any, i: number) => (
                  <tr key={i}>
                    <Td>{fmtDate(f.date, false)}</Td>
                    <Td>{show(f.mode)}</Td>
                    <Td>{show(f.agenda)}</Td>
                    <Td><Pill tone={statusTone(f.status)}>{show(f.status)}</Pill></Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        ))
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------------------------
// notifications
// ---------------------------------------------------------------------------------------------------------------------
const CAT_TONE: Record<string, Tone> = { success: 'good', warning: 'warn', error: 'bad', info: 'info' };

export const NotificationsPage: React.FC<StudentPageProps & { onUnreadChange?: (n: number) => void }> = ({ onNavigate, onToast, onUnreadChange }) => {
  const { data: d, error, loading, reload, setData } = useStudentApi<any>('/api/student/notifications');
  const [group, setGroup] = useState('all');
  const [onlyUnread, setOnlyUnread] = useState(false);
  if (!d) return <PageState loading={loading} error={error} onRetry={reload} label="notifications" />;
  const items: any[] = d.items || [];
  const groups = Array.from(new Set(items.map((i) => i.group)));
  const shown = items.filter((i) => (group === 'all' || i.group === group) && (!onlyUnread || !i.read));

  const markRead = async (id: number) => {
    try {
      await apiRequest(`/api/student/notifications/${id}/read`, { method: 'POST' });
      const next = items.map((i) => (i.id === id ? { ...i, read: true } : i));
      const unread = next.filter((i) => !i.read).length;
      setData({ ...d, items: next, unread });
      onUnreadChange?.(unread);
    } catch (err: any) {
      onToast(err?.message || 'Could not update the notification.');
    }
  };
  const markAll = async () => {
    try {
      const res = await apiRequest('/api/student/notifications/read-all', { method: 'POST' });
      setData({ ...d, items: items.map((i) => ({ ...i, read: true })), unread: 0 });
      onUnreadChange?.(0);
      onToast(res.message || 'All notifications marked as read.');
    } catch (err: any) {
      onToast(err?.message || 'Could not update notifications.');
    }
  };

  return (
    <div className="space-y-5">
      <Card
        title={<span className="flex items-center gap-1.5"><Bell className="w-4 h-4 text-brand-ink" /> Notifications ({d.unread} unread)</span>}
        actions={
          <>
            <Segmented value={group} onChange={setGroup} options={[{ id: 'all', label: 'All', count: items.length }, ...groups.map((g) => ({ id: g, label: g, count: items.filter((i) => i.group === g).length }))]} />
            <label className="text-[11px] flex items-center gap-1 cursor-pointer">
              <input type="checkbox" checked={onlyUnread} onChange={(e) => setOnlyUnread(e.target.checked)} /> Unread only
            </label>
            <Btn onClick={markAll} disabled={!d.unread}><CheckCheck className="w-3.5 h-3.5" /> Mark all read</Btn>
          </>
        }
      >
        {shown.length === 0 ? (
          <Empty>{items.length ? 'Nothing matches this filter.' : 'You have no notifications.'}</Empty>
        ) : (
          <ul className="space-y-2">
            {shown.map((n) => (
              <li key={n.id} className={`p-3 rounded-xl border text-xs flex flex-wrap items-start justify-between gap-2 ${n.read ? 'bg-[#FFFAF4] border-[#DFD7C8]' : 'bg-brand/10 border-brand/30'}`}>
                <div className="space-y-0.5">
                  <div className="font-semibold text-[#17151B] flex items-center gap-1.5">
                    {!n.read && <span className="w-2 h-2 rounded-full bg-brand-ink" aria-label="unread" />} {n.title}
                  </div>
                  <div className="text-[#4A433C]">{n.message}</div>
                  <div className="text-[10.5px] text-[#7E746A]">{fmtDate(n.createdAt)} • {n.group}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Pill tone={CAT_TONE[n.category] || 'neutral'}>{n.category}</Pill>
                  {!n.read && <Btn onClick={() => markRead(n.id)}>Mark read</Btn>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Reminders (next 7 days)">
        {(d.reminders || []).length === 0 ? (
          <Empty>No upcoming deadlines.</Empty>
        ) : (
          <ul className="space-y-1.5">
            {d.reminders.map((r: any, i: number) => (
              <li key={i}>
                <button onClick={() => onNavigate(r.page)} className="w-full text-left text-xs p-2 rounded-lg border border-[#DFD7C8] hover:border-brand flex justify-between gap-2 cursor-pointer">
                  <span>{r.title}</span>
                  <span className="text-[#6A6158]">{fmtDate(r.date)} ({relative(r.date)})</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
};
