import React, { useState } from 'react';
import { WhyBox } from '../../components/WhyBox';
import { LearningOutcomesPanel } from '../../components/LearningOutcomesPanel';
import { Info, Table2, LineChart as LineIcon } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Btn, Card, Empty, PageState, Pill, Segmented, SERIES, StudentPageProps, Table, Td, Th, Tone, fmtDate, pct, show, useStudentApi } from './shared';

const GAP_TONE: Record<string, Tone> = { verified: 'good', awaiting_verification: 'info', weak_evidence: 'warn', expired: 'bad', missing: 'bad' };
const SKILL_TONE: Record<string, Tone> = { verified: 'good', pending: 'info', self_declared: 'neutral', ai_inferred: 'neutral', expired: 'bad' };

/** Target-role gap analysis. One definition of "open gap", computed by the server and shared with every portal. */
export const SkillsGapPage: React.FC<StudentPageProps & { onGenerateTasks?: (role: string) => void; view?: 'gap' | 'recommendations' }> = ({ onNavigate, onGenerateTasks, view = 'gap' }) => {
  const [role, setRole] = useState('');
  const { data, error, loading, reload } = useStudentApi<any>(`/api/student/skills/analysis${role ? `?role=${encodeURIComponent(role)}` : ''}`, [role]);
  if (!data) return <PageState loading={loading} error={error} onRetry={reload} label="your skill analysis" />;
  const g = data.gaps || {};
  const labels = data.gapCategoryLabels || g.categoryLabels || {};
  const items: any[] = g.items || [];
  const order = ['missing', 'expired', 'weak_evidence', 'awaiting_verification', 'verified'];

  return (
    <div className="space-y-5">
      {view === 'recommendations' && <LearningOutcomesPanel />}
      <Card
        title="Target role"
        actions={
          <>
            <select
              aria-label="Target role"
              value={role || g.targetRole || ''}
              onChange={(e) => setRole(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
            >
              {(data.roles || []).map((r: string) => (
                <option key={r}>{r}</option>
              ))}
            </select>
            {onGenerateTasks && (
              <Btn variant="primary" onClick={() => onGenerateTasks(role || g.targetRole)}>
                Generate learning tasks for my gaps
              </Btn>
            )}
          </>
        }
      >
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Metric label="Open learning gaps" value={g.openGapsCount ?? 0} tone={(g.openGapsCount ?? 0) ? 'warn' : 'good'} />
          <Metric label="Missing skills" value={g.missingSkillsCount ?? 0} />
          <Metric label="Weak-evidence skills" value={g.weakEvidenceSkillsCount ?? 0} hint={g.expiredSkills?.length ? `incl. ${g.expiredSkills.length} expired` : undefined} />
          <Metric label="Required skills covered" value={`${(g.verifiedSkills || []).length}/${g.requiredCount ?? items.length}`} hint="verified" />
        </div>
        <div className="p-3 rounded-xl bg-brand/10 border border-brand/30 text-[11px] text-[#2D2824] flex gap-2">
          <Info className="w-4 h-4 text-brand-ink shrink-0" />
          <span>{g.definitionLong}</span>
        </div>
        {role && role !== data.roles?.[0] && <div className="text-[11px] text-[#7E746A]">Viewing a different role does not change your saved target role (edit it in your profile).</div>}
      </Card>

      {view === 'gap' && (<Card title={`Skill-by-skill for ${show(g.targetRole)}`} subtitle="Every required skill appears once, with the reason for its category.">
        {items.length === 0 ? (
          <Empty>No skill requirements are defined for this role.</Empty>
        ) : (
          <Table head={<><Th>Skill</Th><Th>Requirement</Th><Th>Category</Th><Th>Counts as gap</Th><Th>Reason</Th></>}>
            {[...items]
              .sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category))
              .map((i) => (
                <tr key={i.skill}>
                  <Td className="font-semibold text-[#17151B]">{i.skill}</Td>
                  <Td>{i.requirement}</Td>
                  <Td>
                    <Pill tone={GAP_TONE[i.category] || 'neutral'}>{labels[i.category] || i.category}</Pill>
                  </Td>
                  <Td>{i.isGap ? 'Yes' : 'No'}</Td>
                  <Td className="text-[#4A433C]">{i.reason}</Td>
                </tr>
              ))}
          </Table>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          <Btn onClick={() => onNavigate('learning_path')}>Open my learning path</Btn>
          <Btn onClick={() => onNavigate('learning')}>Learning tasks</Btn>
          <Btn onClick={() => onNavigate('workshops')}>Assigned workshops</Btn>
        </div>
      </Card>)}

      {view === 'recommendations' && (<Card title="Recommended next steps">
        {(data.recommendations || []).length === 0 ? (
          <Empty>No recommendations — every required skill is verified.</Empty>
        ) : (
          <ul className="space-y-2">
            {data.recommendations.map((r: any, i: number) => (
              <li key={i} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#17151B]">{r.action}</div>
                  <div className="text-[11px] text-[#6A6158]">Why: {r.why}</div>
                  <WhyBox e={r.explanation} />
                </div>
                {r.next && (
                  <Btn onClick={() => onNavigate(r.next === 'attestations' ? 'skills' : r.next)}>Open</Btn>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          <Btn onClick={() => onNavigate('workshops')}>Relevant workshops</Btn>
          <Btn onClick={() => onNavigate('learning_path')}>Learning path</Btn>
          <Btn onClick={() => onNavigate('drives')}>Relevant opportunities</Btn>
        </div>
      </Card>)}
    </div>
  );
};

/** Skill inventory with verified proficiency kept apart from AI/system confidence. */
export const SkillInventory: React.FC = () => {
  const { data, error, loading, reload } = useStudentApi<any>('/api/student/skills/analysis');
  const [filter, setFilter] = useState('all');
  if (!data) return <PageState loading={loading} error={error} onRetry={reload} label="skills" />;
  const inv: any[] = data.inventory || [];
  const labels = data.categoryLabels || {};
  const shown = filter === 'all' ? inv : inv.filter((s) => s.category === filter);
  return (
    <Card
      title="Skill verification status"
      subtitle={data.notes?.verifiedProficiency}
      actions={
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[{ id: 'all', label: 'All', count: inv.length }, ...Object.keys(labels).map((k) => ({ id: k, label: labels[k], count: data.counts?.[k] ?? 0 }))]}
        />
      }
    >
      {shown.length === 0 ? (
        <Empty>No skills in this category.</Empty>
      ) : (
        <Table head={<><Th>Skill</Th><Th>Status</Th><Th>Verified proficiency</Th><Th>Evidence confidence (system)</Th><Th>Evidence</Th><Th>Expires</Th></>}>
          {shown.map((s) => (
            <tr key={s.id}>
              <Td>
                <div className="font-semibold text-[#17151B]">{s.name}</div>
                <div className="text-[10.5px] text-[#7E746A]">{show(s.source, '')}</div>
              </Td>
              <Td>
                <Pill tone={SKILL_TONE[s.category] || 'neutral'}>{s.categoryLabel}</Pill>
                {s.openAttestation && <div className="text-[10.5px] text-brand-ink mt-1">Attestation open</div>}
              </Td>
              <Td>
                {s.verifiedProficiency || s.verifiedScore != null ? (
                  <span>
                    {show(s.verifiedProficiency, '')}
                    {s.verifiedScore != null ? ` (${s.verifiedScore})` : ''}
                    <div className="text-[10.5px] text-[#7E746A]">
                      {show(s.verifiedBy, '')} {s.verifiedAt ? `• ${fmtDate(s.verifiedAt, false)}` : ''}
                    </div>
                  </span>
                ) : (
                  <span className="text-[#7E746A]">Not verified</span>
                )}
              </Td>
              <Td>{s.evidenceConfidence != null ? `${s.evidenceConfidence}%` : '—'}</Td>
              <Td>
                {s.evidenceCount} linked • {s.verifiedEvidenceCount} verified
              </Td>
              <Td>{s.expiresAt ? fmtDate(s.expiresAt, false) : '—'}</Td>
            </tr>
          ))}
        </Table>
      )}
      <div className="text-[10.5px] text-[#7E746A]">{data.notes?.evidenceConfidence}</div>
    </Card>
  );
};

const Metric: React.FC<{ label: string; value: React.ReactNode; hint?: string; tone?: Tone }> = ({ label, value, hint, tone }) => (
  <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
    <div className="text-[11px] text-[#6A6158]">{label}</div>
    <div className={`text-xl font-bold ${tone === 'warn' ? 'text-amber-800' : tone === 'good' ? 'text-brand-accent-ink' : 'text-[#17151B]'}`}>{value}</div>
    {hint && <div className="text-[10.5px] text-[#7E746A]">{hint}</div>}
  </div>
);

// ---------------------------------------------------------------------------------------------------------------------
// progress
// ---------------------------------------------------------------------------------------------------------------------
/** A chart with a chart/table toggle, a title, axis labels and an empty state. */
const ChartCard: React.FC<{
  title: string;
  subtitle?: string;
  rows: any[];
  columns: { key: string; label: string; fmt?: (v: any) => string }[];
  empty: string;
  children: React.ReactElement;
}> = ({ title, subtitle, rows, columns, empty, children }) => {
  const [table, setTable] = useState(false);
  return (
    <Card
      title={title}
      subtitle={subtitle}
      actions={
        rows.length > 0 && (
          <button onClick={() => setTable((t) => !t)} className="text-[11px] text-brand-ink flex items-center gap-1 cursor-pointer" aria-pressed={table}>
            {table ? <LineIcon className="w-3.5 h-3.5" /> : <Table2 className="w-3.5 h-3.5" />} {table ? 'Chart' : 'Table'}
          </button>
        )
      }
    >
      {rows.length === 0 ? (
        <Empty>{empty}</Empty>
      ) : table ? (
        <Table head={columns.map((c) => <Th key={c.key}>{c.label}</Th>)}>
          {rows.map((r, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <Td key={c.key}>{c.fmt ? c.fmt(r[c.key]) : show(r[c.key])}</Td>
              ))}
            </tr>
          ))}
        </Table>
      ) : (
        <div className="h-64" role="img" aria-label={title}>
          <ResponsiveContainer width="100%" height="100%">
            {children}
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
};

const axis = { fontSize: 11, stroke: '#6A6158' };
const pctFmt = (v: any) => (v == null ? '—' : `${v}%`);

export const ProgressPage: React.FC<StudentPageProps> = ({ onNavigate }) => {
  const { data: d, error, loading, reload } = useStudentApi<any>('/api/student/progress');
  if (!d) return <PageState loading={loading} error={error} onRetry={reload} label="your progress" />;
  const readiness = (d.readiness || []).map((r: any) => ({ ...r, label: fmtDate(r.date, false) }));
  const mocks: any[] = d.mockAttempts || [];
  const coding = (d.codingAttempts || []).map((c: any, i: number) => ({ ...c, label: c.label || `Test ${i + 1}` }));
  const taskRows = Object.entries(d.tasks || {}).map(([stage, count]) => ({ stage, count }));
  const placementRows = Object.entries(d.placements || {}).map(([stage, count]) => ({ stage, count }));
  const now = d.readinessNow || {};

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <ChartCard
          title="Placement readiness over time"
          subtitle={`Current: ${now.score ?? '—'}% (same formula as your dashboard). Points are snapshots taken when your records changed.`}
          rows={readiness}
          columns={[{ key: 'label', label: 'Date' }, { key: 'readiness', label: 'Readiness', fmt: pctFmt }, { key: 'source', label: 'What changed' }]}
          empty="No readiness snapshots yet. They are recorded when assessments, verifications or tasks change your profile."
        >
          <LineChart data={readiness} margin={{ top: 8, right: 16, bottom: 22, left: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#DFD7C8" />
            <XAxis dataKey="label" {...axis} label={{ value: 'Date', position: 'insideBottom', offset: -12, fontSize: 11 }} />
            <YAxis domain={[0, 100]} {...axis} unit="%" label={{ value: 'Readiness', angle: -90, position: 'insideLeft', fontSize: 11 }} />
            <Tooltip formatter={(v: any) => [`${v}%`, 'Readiness']} labelFormatter={(l, p: any) => `${l}${p?.[0]?.payload?.source ? ` — ${p[0].payload.source}` : ''}`} />
            <Line type="monotone" dataKey="readiness" name="Readiness" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 4 }} />
          </LineChart>
        </ChartCard>

        <ChartCard
          title="Mock drive scores by attempt"
          subtitle="Each round as a percentage of its maximum, so rounds with different marks are comparable."
          rows={mocks}
          columns={[
            { key: 'label', label: 'Attempt' },
            { key: 'date', label: 'Date' },
            { key: 'title', label: 'Mock drive' },
            { key: 'overallPct', label: 'Overall', fmt: pctFmt },
            { key: 'aptitudePct', label: 'Aptitude', fmt: pctFmt },
            { key: 'machinePct', label: 'Machine test', fmt: pctFmt },
            { key: 'interviewPct', label: 'Interview', fmt: pctFmt },
          ]}
          empty="No mock drive attempts yet."
        >
          <LineChart data={mocks} margin={{ top: 8, right: 16, bottom: 22, left: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#DFD7C8" />
            <XAxis dataKey="label" {...axis} label={{ value: 'Attempt', position: 'insideBottom', offset: -12, fontSize: 11 }} />
            <YAxis domain={[0, 100]} {...axis} unit="%" label={{ value: 'Score', angle: -90, position: 'insideLeft', fontSize: 11 }} />
            <Tooltip formatter={(v: any, n: any) => [v == null ? '—' : `${v}%`, n]} labelFormatter={(l, p: any) => `${l} — ${p?.[0]?.payload?.title || ''} (${p?.[0]?.payload?.date || ''})`} />
            <Legend verticalAlign="top" height={28} wrapperStyle={{ fontSize: 11 }} />
            <Line type="monotone" dataKey="overallPct" name="Overall" stroke={SERIES[0]} strokeWidth={2.5} dot={{ r: 4 }} />
            <Line type="monotone" dataKey="aptitudePct" name="Aptitude" stroke={SERIES[1]} strokeWidth={2} dot={{ r: 4 }} connectNulls />
            <Line type="monotone" dataKey="machinePct" name="Machine test" stroke={SERIES[2]} strokeWidth={2} dot={{ r: 4 }} connectNulls />
            <Line type="monotone" dataKey="interviewPct" name="Interview" stroke={SERIES[3]} strokeWidth={2} dot={{ r: 4 }} connectNulls />
          </LineChart>
        </ChartCard>

        <ChartCard
          title="Coding test scores"
          subtitle="Machine score per completed coding test."
          rows={coding}
          columns={[{ key: 'label', label: 'Test' }, { key: 'date', label: 'Date' }, { key: 'title', label: 'Topic' }, { key: 'pct', label: 'Score', fmt: pctFmt }]}
          empty="No completed coding tests yet."
        >
          <LineChart data={coding} margin={{ top: 8, right: 16, bottom: 22, left: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#DFD7C8" />
            <XAxis dataKey="label" {...axis} label={{ value: 'Test', position: 'insideBottom', offset: -12, fontSize: 11 }} />
            <YAxis domain={[0, 100]} {...axis} unit="%" label={{ value: 'Score', angle: -90, position: 'insideLeft', fontSize: 11 }} />
            <Tooltip formatter={(v: any) => [`${v}%`, 'Machine score']} labelFormatter={(l, p: any) => `${l} — ${p?.[0]?.payload?.title || ''}`} />
            <Line type="monotone" dataKey="pct" name="Machine score" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 4 }} />
          </LineChart>
        </ChartCard>

        <ChartCard
          title="Learning tasks by stage"
          rows={taskRows.filter((r: any) => r.count > 0)}
          columns={[{ key: 'stage', label: 'Stage' }, { key: 'count', label: 'Tasks' }]}
          empty="No learning tasks yet."
        >
          <BarChart data={taskRows} margin={{ top: 8, right: 16, bottom: 22, left: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#DFD7C8" vertical={false} />
            <XAxis dataKey="stage" {...axis} interval={0} fontSize={10} />
            <YAxis allowDecimals={false} {...axis} label={{ value: 'Tasks', angle: -90, position: 'insideLeft', fontSize: 11 }} />
            <Tooltip formatter={(v: any) => [v, 'Tasks']} />
            <Bar dataKey="count" name="Tasks" fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={36} />
          </BarChart>
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card title="Monthly best mock result" subtitle="Used for mock-drive eligibility: the current month first, the previous month only as a fallback.">
          {(d.mockMonthly || []).length === 0 ? (
            <Empty>No monthly results yet.</Empty>
          ) : (
            <Table head={<><Th>Month</Th><Th>Best</Th><Th>Attempts</Th></>}>
              {d.mockMonthly.map((m: any) => (
                <tr key={m.month}>
                  <Td>{m.month}</Td>
                  <Td>{pct(m.bestPct)}</Td>
                  <Td>{m.attempts}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <Card title="Learning gaps now" subtitle={`Target role: ${show(d.gaps?.targetRole)}`}>
          <div className="text-xs text-[#2D2824] space-y-1">
            <div>Open gaps: <strong>{d.gaps?.open ?? 0}</strong></div>
            <div>Missing: {d.gaps?.missing ?? 0} • Weak evidence: {d.gaps?.weakEvidence ?? 0} • Expired: {d.gaps?.expired ?? 0}</div>
            <button onClick={() => onNavigate('gap')} className="text-brand-ink hover:underline cursor-pointer">Open gap analysis →</button>
          </div>
        </Card>
        <Card title="Recruitment pipeline">
          {placementRows.every((r: any) => !r.count) ? (
            <Empty>You have not applied to a recruitment drive yet.</Empty>
          ) : (
            <ul className="text-xs text-[#2D2824] space-y-1">
              {placementRows.map((r: any) => (
                <li key={r.stage} className="flex justify-between">
                  <span>{r.stage}</span>
                  <strong>{r.count as number}</strong>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="How readiness is calculated">
        <Table head={<><Th>Component</Th><Th>Max points</Th><Th>Your points</Th><Th>Your input</Th><Th>Rule</Th></>}>
          {(now.components || []).map((c: any) => (
            <tr key={c.key}>
              <Td className="font-semibold">{c.label}</Td>
              <Td>{c.weight}</Td>
              <Td>{c.points}</Td>
              <Td>{show(c.input)}</Td>
              <Td className="text-[#4A433C]">{c.rule}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
};
