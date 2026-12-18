import React, { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiRequest } from '../../../lib/api';
import { YearSelect } from '../../../components/CohortFilterBar';
import { Empty, ErrorNote, Loading, Panel, useApi } from '../../../components/admin/ui';
import { Filter, ListView, Meter, Modal, Pill, SearchInput, Segmented, SortTh, Table, Td, Th } from '../../mentor/ui';
import { BatchSelect, CATEGORY_LABEL, CATEGORY_TONE, ExportButtons, Note, SERIES, Select, fmt, qs, rampColor, useDept } from '../shared';

const CELL_MARK: Record<string, string> = { verified: '✓', pending: '…', self_declared: 'S', ai_inferred: 'AI', missing: '✗' };

export const SkillsPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const { navigate } = useDept();
  const [tab, setTab] = useState<string>(filter.tab || 'heatmap');
  const [batch, setBatch] = useState<string>(filter.batch || 'ALL');
  const { data, error, loading, reload } = useApi<any>(() => apiRequest(`/api/dept/skills${qs({ batch })}`), [batch]);
  if (loading && !data) return <Loading label="Loading skill analysis…" />;
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { id: 'heatmap', label: 'Student skill matrix' },
            { id: 'gaps', label: 'Gap analysis' },
            { id: 'distribution', label: 'Technology distribution' },
            { id: 'improvement', label: 'Improvement tracking' },
            { id: 'github', label: 'GitHub evidence' },
          ]}
        />
        <div className="flex gap-2 items-center flex-wrap">
          <BatchSelect value={batch} onChange={setBatch} batches={data.batches} />
          <YearSelect compact label="Student year" value={batch} onChange={setBatch} />
          <ExportButtons report={tab === 'heatmap' ? 'skills' : 'skill_gaps'} params={{ batch }} label="Skill report" />
        </div>
      </div>
      {data.aiSuggestionsPending > 0 && (
        <p className="text-[11px] text-[#6A6158]">
          {data.aiSuggestionsPending} AI skill suggestion(s) await human verification. They are not counted as verified anywhere on this page.
        </p>
      )}
      {tab === 'heatmap' && <Matrix data={data} initialSkill={filter.skill} />}
      {tab === 'gaps' && <Gaps data={data} />}
      {tab === 'distribution' && <Distribution data={data} />}
      {tab === 'improvement' && <Improvement data={data} />}
      {tab === 'github' && (
        <Panel title="GitHub repository evidence" actions={<button className="text-[11px] underline text-brand-ink cursor-pointer" onClick={() => navigate('git_verify')}>Analyse a repository</button>}>
          <Table head={<><Th>Student</Th><Th>Linked</Th><Th>Verification records</Th></>}>
            {data.matrix.map((m: any) => (
              <tr key={m.studentId}>
                <Td className="font-semibold">{m.name}</Td>
                <Td>{m.githubLinked ? <Pill tone="info">Linked</Pill> : <Pill tone="warn">Not linked</Pill>}</Td>
                <Td>
                  {m.github.length === 0 ? <span className="text-[#7E746A]">No mentor verification yet</span> : m.github.map((g: any, i: number) => (
                    <div key={i} className="text-[11px]"><Pill tone={g.decision === 'verified' || g.decision === 'approved' ? 'good' : 'warn'}>{g.decision}</Pill> {g.repo} · quality {fmt(g.quality)} · {(g.skills || []).join(', ')}</div>
                  ))}
                </Td>
              </tr>
            ))}
          </Table>
          <Note>Repository analysis supports skill verification; it does not by itself make a skill verified.</Note>
        </Panel>
      )}
    </div>
  );
};

const Legend: React.FC<{ data: any }> = ({ data }) => (
  <div className="flex flex-wrap gap-3 text-[10.5px] text-[#4A433C] items-center">
    {Object.entries(CELL_MARK).map(([k, mark]) => (
      <span key={k} className="inline-flex items-center gap-1" title={data.definitions[k === 'missing' ? 'missing' : k]}>
        <span className="w-5 h-5 inline-flex items-center justify-center rounded border border-[#CFC4B2] font-bold">{mark}</span> {CATEGORY_LABEL[k]}
      </span>
    ))}
    <span className="inline-flex items-center gap-1">
      Verified proficiency:
      {[40, 60, 80, 95].map((v) => (
        <span key={v} className="px-1.5 rounded" style={{ background: rampColor(v).bg, color: rampColor(v).fg }}>{v}</span>
      ))}
    </span>
    <span>Bold border = required for the student's target role · red outline = below required {data.requiredLevel} ({data.requiredScore})</span>
  </div>
);

const Matrix: React.FC<{ data: any; initialSkill?: string }> = ({ data, initialSkill }) => {
  const { openStudent } = useDept();
  const [q, setQ] = useState('');
  const [tech, setTech] = useState<string>(initialSkill || 'ALL');
  const [status, setStatus] = useState('ALL');
  const [minScore, setMinScore] = useState('0');
  const [scope, setScope] = useState('tracked');
  const [drill, setDrill] = useState<string | null>(null);
  const skills: string[] = useMemo(() => {
    let s: string[] = scope === 'tracked' ? data.skills.filter((x: string) => data.tracked.includes(x) || data.gaps.some((g: any) => g.skill === x)) : data.skills;
    if (tech !== 'ALL') s = s.filter((x) => x === tech);
    return s;
  }, [data, scope, tech]);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return data.matrix.filter((m: any) => {
      if (t && !`${m.name} ${m.rollNo}`.toLowerCase().includes(t)) return false;
      if (status === 'ALL' && minScore === '0') return true;
      return skills.some((sk) => {
        const c = m.cells[sk];
        const cat = c?.category || 'absent';
        const okStatus = status === 'ALL' || cat === status;
        const okScore = minScore === '0' || (c?.verifiedScore ?? -1) >= Number(minScore);
        return okStatus && okScore;
      });
    });
  }, [data, q, status, minScore, skills]);
  return (
    <Panel title={`Student-wise skill matrix (${rows.length} students × ${skills.length} skills)`}>
      <div className="flex flex-wrap gap-2 items-center">
        <SearchInput value={q} onChange={setQ} placeholder="Student…" />
        <Select label="Skill set" value={scope} onChange={setScope} options={[{ value: 'tracked', label: 'Tracked & required skills' }, { value: 'all', label: 'All recorded skills' }]} />
        <Select label="Technology" value={tech} onChange={setTech} options={[{ value: 'ALL', label: 'All technologies' }, ...data.skills.map((s: string) => ({ value: s, label: s }))]} />
        <Select label="Verification status" value={status} onChange={setStatus} options={[{ value: 'ALL', label: 'Any verification' }, ...Object.keys(CELL_MARK).map((k) => ({ value: k, label: CATEGORY_LABEL[k] }))]} />
        <Select label="Minimum verified proficiency" value={minScore} onChange={setMinScore} options={[{ value: '0', label: 'Any proficiency' }, { value: '40', label: 'Beginner+ (40)' }, { value: '60', label: 'Intermediate+ (60)' }, { value: '80', label: 'Advanced+ (80)' }]} />
      </div>
      <Legend data={data} />
      {rows.length === 0 ? (
        <Empty>No students match.</Empty>
      ) : (
        <div className="overflow-auto rounded-xl border border-[#DFD7C8] max-h-[65vh]">
          <table className="text-[11px] border-collapse">
            <thead className="bg-[#F3EFE7] text-[#6A6158] sticky top-0 z-10">
              <tr>
                <th className="px-3 py-2 text-left sticky left-0 bg-[#F3EFE7] min-w-[170px]">Student</th>
                {skills.map((sk) => (
                  <th key={sk} className="px-1 py-2 font-semibold">
                    <button onClick={() => setDrill(sk)} className="hover:text-brand-ink hover:underline cursor-pointer whitespace-nowrap" title={`Who has ${sk}?`}>{sk}</button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((m: any) => (
                <tr key={m.studentId} className="border-t border-[#EAE3D5]">
                  <td className="px-3 py-1.5 sticky left-0 bg-[#FFFAF4]">
                    <button onClick={() => openStudent(m.studentId)} className="font-semibold hover:underline cursor-pointer text-left">{m.name}</button>
                    <div className="text-[10px] text-[#7E746A]">{m.targetRole} · {m.readiness}%</div>
                  </td>
                  {skills.map((sk) => {
                    const c = m.cells[sk];
                    if (!c) return <td key={sk} className="p-0.5"><div className="w-12 h-8 rounded bg-transparent" aria-label="not recorded" /></td>;
                    const col = rampColor(c.verifiedScore);
                    const title = `${sk}: ${CATEGORY_LABEL[c.category]}${c.state ? ` (${c.state})` : ''}${c.verifiedScore != null ? ` · verified ${c.verifiedScore}${c.proficiencyLevel ? ` ${c.proficiencyLevel}` : ''}` : ''}${c.unverifiedConfidence != null ? ` · unverified confidence ${c.unverifiedConfidence}%` : ''}${c.required ? ' · required' : ''}${c.belowRequired ? ' · below required level' : ''}${c.source ? ` · source: ${c.source}` : ''}`;
                    return (
                      <td key={sk} className="p-0.5">
                        <div
                          title={title}
                          aria-label={title}
                          className={`w-12 h-8 rounded flex items-center justify-center font-bold ${c.required ? 'border-2 border-[#4A433C]' : 'border border-[#DFD7C8]'} ${c.belowRequired ? 'outline outline-2 outline-rose-500' : ''} ${c.category === 'missing' ? 'text-rose-700 bg-rose-600/10' : ''}`}
                          style={c.verifiedScore != null ? { background: col.bg, color: col.fg } : undefined}
                        >
                          {c.verifiedScore != null ? c.verifiedScore : CELL_MARK[c.category]}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Note>{data.definitions.ai_inferred} Click a skill name for the students behind it; hover a cell for its source.</Note>
      {drill && <SkillDrill data={data} skill={drill} onClose={() => setDrill(null)} />}
    </Panel>
  );
};

const SkillDrill: React.FC<{ data: any; skill: string; onClose: () => void }> = ({ data, skill, onClose }) => {
  const { openStudent } = useDept();
  const rows = data.matrix.map((m: any) => ({ ...m, cell: m.cells[skill] })).sort((a: any, b: any) => (b.cell?.verifiedScore ?? -1) - (a.cell?.verifiedScore ?? -1));
  const agg = data.distribution.find((d: any) => d.skill === skill);
  return (
    <Modal title={`${skill} — student drill-down`} onClose={onClose} wide>
      {agg && (
        <p className="text-[11.5px] mb-2">
          Verified {agg.verified} · pending {agg.pending} · self-declared {agg.selfDeclared} · AI-inferred {agg.aiInferred} · not recorded {agg.absent}
          {agg.requiredBy ? ` · required by ${agg.requiredBy} (${agg.missing} missing, ${agg.belowRequired} below level)` : ''}
        </p>
      )}
      <Table head={<><Th>Student</Th><Th>Status</Th><Th>Verified proficiency</Th><Th>Unverified confidence</Th><Th>Required</Th><Th>Source</Th></>}>
        {rows.map((m: any) => (
          <tr key={m.studentId}>
            <Td><button className="font-semibold hover:underline cursor-pointer" onClick={() => { onClose(); openStudent(m.studentId); }}>{m.name}</button></Td>
            <Td>{m.cell ? <Pill tone={CATEGORY_TONE[m.cell.category]}>{CATEGORY_LABEL[m.cell.category]}</Pill> : <span className="text-[#7E746A]">Not recorded</span>}</Td>
            <Td>{m.cell?.verifiedScore != null ? <Meter value={m.cell.verifiedScore} /> : '—'}</Td>
            <Td>{m.cell?.unverifiedConfidence != null ? `${m.cell.unverifiedConfidence}%` : '—'}</Td>
            <Td>{m.cell?.required ? 'Yes' : 'No'}</Td>
            <Td>{fmt(m.cell?.source)}</Td>
          </tr>
        ))}
      </Table>
    </Modal>
  );
};

const Gaps: React.FC<{ data: any }> = ({ data }) => (
  <div className="space-y-4">
    <Panel title="Department skill gaps (target-role requirements)">
      {data.gaps.length === 0 ? (
        <Empty>No required skills recorded for these students.</Empty>
      ) : (
        <>
          <div className="h-64" role="img" aria-label="Students with a gap per required skill">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.gaps.slice(0, 12)} layout="vertical" margin={{ top: 4, right: 16, left: 30, bottom: 16 }}>
                <CartesianGrid horizontal={false} stroke="#EAE3D5" />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10, fill: '#6A6158' }} label={{ value: 'Students with a gap (missing, unverified or below level)', position: 'insideBottom', offset: -8, fontSize: 10, fill: '#6A6158' }} />
                <YAxis type="category" dataKey="skill" tick={{ fontSize: 10, fill: '#4A433C' }} width={90} />
                <Tooltip formatter={(v: any) => [`${v} students`, 'Gap']} cursor={{ fill: '#F3EFE7' }} />
                <Bar dataKey="gapCount" fill={SERIES.primary} radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <ListView items={data.gaps} accessors={{ skill: (g: any) => g.skill, req: (g: any) => g.requiredBy, gap: (g: any) => g.gapCount, cov: (g: any) => g.requiredCoveragePct }} initialSort={{ key: 'gap', dir: 'desc' }}>
            {({ items, pager, sort, toggle }) => (
              <>
                <Table head={<><SortTh label="Skill" column="skill" sort={sort} onSort={toggle} /><SortTh label="Required by" column="req" sort={sort} onSort={toggle} /><Th>Verified at level</Th><Th>Below level</Th><Th>Unverified</Th><Th>Missing</Th><SortTh label="Gap" column="gap" sort={sort} onSort={toggle} /><SortTh label="Coverage" column="cov" sort={sort} onSort={toggle} /><Th>Avg verified score</Th></>}>
                  {items.map((g: any) => (
                    <tr key={g.skill}><Td className="font-semibold">{g.skill}</Td><Td>{g.requiredBy}</Td><Td>{g.requiredVerified}</Td><Td>{g.belowRequired}</Td><Td>{g.weak}</Td><Td>{g.missing}</Td><Td className="font-bold">{g.gapCount}</Td><Td><Meter value={g.requiredCoveragePct} /></Td><Td>{fmt(g.avgVerifiedScore)}</Td></tr>
                  ))}
                </Table>
                {pager}
              </>
            )}
          </ListView>
        </>
      )}
      <Note>Required skills come from each student's first target role. “Below level” = verified but under {data.requiredLevel} ({data.requiredScore}).</Note>
    </Panel>
    <Panel title="Batch-wise skill gaps">
      {data.batchGaps.length === 0 ? <Empty>No batches.</Empty> : (
        <div className="grid md:grid-cols-2 gap-3">
          {data.batchGaps.map((b: any) => (
            <div key={b.batch}>
              <div className="text-xs font-bold mb-1">Batch {b.batch} · {b.students} students</div>
              <Table head={<><Th>Skill</Th><Th>Required</Th><Th>Verified</Th><Th>Gap</Th></>}>
                {b.gaps.slice(0, 8).map((g: any) => <tr key={g.skill}><Td>{g.skill}</Td><Td>{g.required}</Td><Td>{g.verified}</Td><Td className="font-bold">{g.gap}</Td></tr>)}
              </Table>
            </div>
          ))}
        </div>
      )}
    </Panel>
  </div>
);

const Distribution: React.FC<{ data: any }> = ({ data }) => (
  <Panel title={`Technology distribution (${data.students} students)`}>
    <ListView items={data.distribution} accessors={{ skill: (d: any) => d.skill, verified: (d: any) => d.verified, cov: (d: any) => d.coveragePct }} initialSort={{ key: 'verified', dir: 'desc' }} pageSize={25}>
      {({ items, pager, sort, toggle }) => (
        <>
          <Table head={<><SortTh label="Technology" column="skill" sort={sort} onSort={toggle} /><SortTh label="Verified" column="verified" sort={sort} onSort={toggle} /><Th>Pending verification</Th><Th>Self-declared</Th><Th>AI-inferred</Th><Th>Not recorded</Th><SortTh label="Verified coverage" column="cov" sort={sort} onSort={toggle} /><Th>Avg verified score</Th></>}>
            {items.map((d: any) => (
              <tr key={d.skill}><Td className="font-semibold">{d.skill}{d.tracked && <span className="text-[10px] text-[#7E746A]"> · tracked</span>}</Td><Td>{d.verified}</Td><Td>{d.pending}</Td><Td>{d.selfDeclared}</Td><Td>{d.aiInferred}</Td><Td>{d.absent}</Td><Td><Meter value={d.coveragePct} /></Td><Td>{fmt(d.avgVerifiedScore)}</Td></tr>
            ))}
          </Table>
          {pager}
        </>
      )}
    </ListView>
    <Note>Counts are students. Only “Verified” contributes to coverage; the other columns are shown so gaps between claims and verified evidence are visible.</Note>
  </Panel>
);

const Improvement: React.FC<{ data: any }> = ({ data }) => (
  <div className="grid lg:grid-cols-2 gap-4">
    <Panel title="Verified skills since the first progress record">
      {data.improvement.length === 0 ? <Empty>No progress snapshots yet. They are recorded as readiness changes, mentors are allocated and progress is reviewed.</Empty> : (
        <Table head={<><Th>Student</Th><Th>Since</Th><Th>Verified then → now</Th><Th>Readiness then → now</Th></>}>
          {data.improvement.map((r: any) => (
            <tr key={r.studentId}><Td className="font-semibold">{r.name}</Td><Td>{String(r.since).slice(0, 10)}</Td><Td>{r.verifiedThen} → {r.verifiedNow} <Pill tone={r.delta > 0 ? 'good' : r.delta < 0 ? 'bad' : 'neutral'}>{r.delta > 0 ? '+' : ''}{r.delta}</Pill></Td><Td>{fmt(r.readinessThen)} → {r.readinessNow}</Td></tr>
          ))}
        </Table>
      )}
    </Panel>
    <Panel title="Skills verified per month">
      {data.verificationTimeline.length === 0 ? <Empty>No verification dates recorded.</Empty> : (
        <div className="h-56" role="img" aria-label="Skills verified per month">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.verificationTimeline} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#EAE3D5" />
              <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#6A6158' }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#6A6158' }} />
              <Tooltip formatter={(v: any) => [`${v} skills`, 'Verified']} cursor={{ fill: '#F3EFE7' }} />
              <Bar dataKey="verified" fill={SERIES.primary} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      <Note>Assessment, mentoring and training lead to verifications; each bar counts ledger verifications dated in that month.</Note>
    </Panel>
  </div>
);
