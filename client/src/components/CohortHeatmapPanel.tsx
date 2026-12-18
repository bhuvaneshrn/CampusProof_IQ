import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet, FileText, GraduationCap, TrendingDown, TrendingUp, Minus, Users, X } from 'lucide-react';
import { apiRequest, downloadFile } from '../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass } from './admin/ui';
import { Field, Kpi, Pager, Pill, Segmented, Table, Td, Th } from '../portals/mentor/ui';
import { rampColor } from '../portals/dept/shared';
import { CohortFilter, CohortFilterBar, EMPTY_COHORT } from './CohortFilterBar';

const STRONG_LABEL = 70;
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v}%`);
const STATUS_TONE: Record<string, 'good' | 'warn' | 'bad' | 'neutral'> = { strong: 'good', developing: 'warn', weak: 'bad', 'no data': 'neutral' };

function query(p: Record<string, any>) {
  const q = new URLSearchParams();
  Object.entries(p).forEach(([k, v]) => v !== '' && v !== undefined && v !== null && q.set(k, String(v)));
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** A heat cell: colour from the score, the number is always printed so colour is never the only cue. */
const Heat: React.FC<{ value: number | null | undefined; n?: number; title?: string }> = ({ value, n, title }) => {
  if (value === null || value === undefined) return <span className="inline-block px-2 py-1 rounded-md text-[10.5px] text-[#7E746A] border border-dashed border-[#CFC4B2]" title="No evidence recorded yet">no data</span>;
  const c = rampColor(value);
  return (
    <span title={title || `${n ?? '?'} student(s) with evidence`} className="inline-block min-w-[3.25rem] text-center px-2 py-1 rounded-md text-[11px] font-bold" style={{ background: c.bg, color: c.fg }}>
      {value}
    </span>
  );
};

const TrendIcon: React.FC<{ trend: string }> = ({ trend }) =>
  trend === 'rising' ? <TrendingUp className="w-3.5 h-3.5 text-emerald-700" aria-label="rising" /> : trend === 'falling' ? <TrendingDown className="w-3.5 h-3.5 text-rose-700" aria-label="falling" /> : trend === 'steady' ? <Minus className="w-3.5 h-3.5 text-[#6A6158]" aria-label="steady" /> : null;

const Demand: React.FC<{ d: any }> = ({ d }) =>
  d.demandPct === null ? (
    <span className="text-[11px] text-[#7E746A]">no postings</span>
  ) : (
    <div className="min-w-[8rem] space-y-0.5">
      <div className="flex items-center gap-1.5 text-[11px]">
        <b>{pct(d.demandPct)}</b>
        <TrendIcon trend={d.trend} />
        <span className="text-[#7E746A]">{d.trend === 'insufficient data' ? 'trend: insufficient data' : d.changePts !== null ? `${d.changePts > 0 ? '+' : ''}${d.changePts} pts` : ''}</span>
      </div>
      <div className="h-1.5 rounded-full bg-[#EAE3D5] overflow-hidden" aria-hidden="true"><div className="h-full bg-brand" style={{ width: `${d.demandPct}%` }} /></div>
      <div className="flex flex-wrap gap-1">{d.tags.map((t: string) => <Pill key={t} tone={t === 'Declining' ? 'bad' : t === 'Emerging' ? 'info' : 'warn'}>{t}</Pill>)}</div>
    </div>
  );

/** Cohort skill heatmap: proficiency by skill category next to industry demand (separate measures) with a gap, year and department
 *  comparisons, and a drill-down into skills and students. Scope and permissions are decided by the server. */
export const CohortHeatmapPanel: React.FC<{ onMessage?: (m: string, kind?: 'ok' | 'error') => void; onOpenStudent?: (id: number) => void }> = ({ onMessage, onOpenStudent }) => {
  const [f, setF] = useState<CohortFilter>(EMPTY_COHORT);
  const [days, setDays] = useState(90);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [compare, setCompare] = useState('year');
  const [cat, setCat] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [dErr, setDErr] = useState('');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<'asc' | 'desc'>('asc');
  const [busy, setBusy] = useState('');
  const seq = useRef(0);
  const params = useMemo(() => ({ department: f.department, year: f.year, view: f.view, days }), [f, days]);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    setError('');
    try {
      const r = await apiRequest(`/api/tnp/skill-heatmap${query(params)}`);
      if (mine === seq.current) setData(r);
    } catch (e: any) {
      if (mine === seq.current) setError(e?.message || 'Could not load the heatmap.');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [params]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => { setPage(1); }, [cat, params, sort]);
  useEffect(() => {
    if (!cat) { setDetail(null); return; }
    let live = true;
    setDErr('');
    apiRequest(`/api/tnp/skill-heatmap/category/${cat}${query({ ...params, page, pageSize: 15, sort })}`).then((r) => live && setDetail(r)).catch((e) => live && setDErr(e?.message || 'Could not load this category.'));
    return () => { live = false; };
  }, [cat, params, page, sort]);

  const exportNow = async (format: 'xlsx' | 'pdf' | 'csv') => {
    setBusy(format);
    try {
      await downloadFile(`/api/tnp/skill-heatmap/export${query({ ...params, format })}`, `Cohort_Skill_Heatmap.${format}`);
      onMessage?.(`Heatmap exported (${format.toUpperCase()}).`, 'ok');
    } catch (e: any) {
      onMessage?.(e?.message || 'Export failed.', 'error');
    } finally { setBusy(''); }
  };

  const cats: any[] = data?.categories || [];
  const ind = data?.industry;
  const strong = cats.filter((c) => c.status === 'strong').length;
  const weak = cats.filter((c) => c.status === 'weak');
  const train = cats.filter((c) => c.needsTraining);
  const matrix = compare === 'year' ? data?.byYear : data?.byDepartment;

  return (
    <div className="space-y-4">
      <Panel title={<><GraduationCap className="w-4 h-4 text-brand" /> Cohort skill heatmap</>}
        actions={<>
          <Button onClick={() => exportNow('pdf')} busy={busy === 'pdf'}><FileText className="w-3.5 h-3.5" /> PDF</Button>
          <Button onClick={() => exportNow('xlsx')} busy={busy === 'xlsx'}><FileSpreadsheet className="w-3.5 h-3.5" /> Excel</Button>
          <Button onClick={() => exportNow('csv')} busy={busy === 'csv'}><Download className="w-3.5 h-3.5" /> CSV</Button>
        </>}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <CohortFilterBar value={f} onChange={(v) => { setF(v); setCat(null); }} />
          <Field label="Industry window">
            <select aria-label="Industry window" value={days} onChange={(e) => setDays(Number(e.target.value))} className={inputClass}>
              <option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={180}>Last 180 days</option>
            </select>
          </Field>
        </div>
      </Panel>

      {error && <ErrorNote message={error} onRetry={load} />}
      {!data && loading && <Loading label="Building the skill heatmap…" />}
      {data && (
        <div className={loading ? 'opacity-60 transition-opacity space-y-4' : 'space-y-4'} aria-busy={loading}>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Kpi label="Students in view" value={data.scope.students} icon={Users} hint={`${data.scope.department || 'All departments'} • ${data.scope.year || 'all years'}`} />
            <Kpi label="Strong categories" value={strong} tone="good" hint={`average ${STRONG_LABEL}+`} />
            <Kpi label="Weak categories" value={weak.length} tone="bad" hint={weak.map((c) => c.label).slice(0, 2).join(', ') || 'none'} />
            <Kpi label="Need extra training" value={train.length} tone="warn" hint="low scores or demand gap" />
          </div>

          <div className="p-3 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] text-[11px] text-[#4A433C] space-y-1">
            <div>
              <b>Industry data:</b> {ind.currentPostings} posting(s) in the last {ind.windowDays} days (previous window: {ind.previousPostings}) •
              sources: {Object.entries(ind.sources).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'} • last updated {ind.latestIngestedAt ? String(ind.latestIngestedAt).replace('T', ' ').slice(0, 16) : 'never'}
            </div>
            {ind.notes.map((n: string, i: number) => <div key={i} role="note" className="p-2 rounded-lg bg-amber-500/10 text-amber-900">{n}</div>)}
          </div>

          <Panel title="Skill categories — proficiency vs industry demand">
            {data.scope.students === 0 ? <Empty>No students match this department / year.</Empty> : (
              <Table head={<><Th>Skill category</Th><Th>Proficiency (avg %)</Th><Th>Strong</Th><Th>Weak</Th><Th>Ready</Th><Th>Industry demand</Th><Th>Gap</Th><Th>Drill down</Th></>}>
                {cats.map((c) => (
                  <tr key={c.key} className={cat === c.key ? 'bg-brand/10' : ''}>
                    <Td className="font-semibold text-[#17151B]">{c.label}
                      <div className="mt-0.5"><Pill tone={STATUS_TONE[c.status]}>{c.status}</Pill></div></Td>
                    <Td><Heat value={c.avgScore} n={c.withData} /><div className="text-[10px] text-[#7E746A] mt-0.5">{c.withData}/{c.students} with evidence</div></Td>
                    <Td>{pct(c.strongPct)}</Td>
                    <Td>{pct(c.weakPct)}</Td>
                    <Td><span title="Students scoring 60+ out of everyone in scope">{pct(c.readyPct)}</span></Td>
                    <Td><Demand d={c.demand} /></Td>
                    <Td>{c.gapPts === null ? <span className="text-[#7E746A]">n/a</span> : <b className={c.gapPts >= 20 ? 'text-rose-700' : ''}>{c.gapPts} pts</b>}</Td>
                    <Td><Button size="compact" onClick={() => setCat(cat === c.key ? null : c.key)} aria-expanded={cat === c.key}>{cat === c.key ? 'Close' : 'Skills & students'}</Button></Td>
                  </tr>
                ))}
              </Table>
            )}
            <p className="text-[10.5px] text-[#7E746A]">{data.method}</p>
            <p className="text-[10.5px] text-[#7E746A]">{ind.method}</p>
          </Panel>

          {train.length > 0 && (
            <Panel title="Where extra training would help">
              <ul className="space-y-1.5 text-xs">
                {train.map((c) => (
                  <li key={c.key} className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8]">
                    <span><b>{c.label}</b> — {c.trainingReason}</span>
                    <Button size="compact" onClick={() => setCat(c.key)}>See students</Button>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          {cat && (
            <Panel title={`${detail?.label || 'Category'} — skills and students`} actions={<Button size="compact" onClick={() => setCat(null)} aria-label="Close drill-down"><X className="w-3.5 h-3.5" /></Button>}>
              {dErr && <ErrorNote message={dErr} />}
              {!detail && !dErr && <Loading label="Loading category…" />}
              {detail && (
                <div className="space-y-4">
                  <div>
                    <h4 className="text-[11px] font-bold text-[#4A433C] mb-1.5">Individual skills (verified by students vs asked for by employers)</h4>
                    <Table head={<><Th>Skill</Th><Th>Verified students</Th><Th>Avg verified level</Th><Th>Ready</Th><Th>Industry demand</Th><Th>Gap</Th></>}>
                      {detail.skills.map((s: any) => (
                        <tr key={s.skill}>
                          <Td className="font-semibold">{s.skill}</Td>
                          <Td>{s.verifiedStudents}</Td>
                          <Td>{s.avgVerifiedScore === null ? <span className="text-[#7E746A]">no data</span> : <Heat value={s.avgVerifiedScore} n={s.verifiedStudents} />}</Td>
                          <Td>{pct(s.readyPct)}</Td>
                          <Td><Demand d={s.demand} /></Td>
                          <Td>{s.gapPts === null ? 'n/a' : `${s.gapPts} pts`}</Td>
                        </tr>
                      ))}
                    </Table>
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <h4 className="text-[11px] font-bold text-[#4A433C]">Students ({detail.withData} with evidence, {detail.noEvidence} without)</h4>
                      <select aria-label="Student order" value={sort} onChange={(e) => setSort(e.target.value as 'asc' | 'desc')} className={`${inputClass} text-xs`}>
                        <option value="asc">Weakest first</option><option value="desc">Strongest first</option>
                      </select>
                    </div>
                    <Table head={<><Th>Student</Th><Th>Roll no.</Th><Th>Dept</Th><Th>Year</Th><Th>Score</Th><Th>Evidence</Th></>}>
                      {detail.students.map((s: any) => (
                        <tr key={s.studentId}>
                          <Td className="font-semibold">{onOpenStudent ? <button className="underline text-brand-ink cursor-pointer" onClick={() => onOpenStudent(s.studentId)}>{s.name}</button> : s.name}</Td>
                          <Td>{s.rollNo || '—'}</Td><Td>{s.department || '—'}</Td><Td>{s.year || '—'}</Td>
                          <Td><Heat value={s.score} /></Td>
                          <Td className="text-[#6A6158]">{s.evidence ? Object.entries(s.sources).map(([k, v]) => `${k} ${v}`).join(', ') : 'none yet'}</Td>
                        </tr>
                      ))}
                    </Table>
                    <Pager page={detail.page - 1} pages={detail.pages} total={detail.total} pageSize={detail.pageSize} onPage={(p) => setPage(p + 1)} />
                  </div>
                </div>
              )}
            </Panel>
          )}

          <Panel title="Compare the same skill across groups" actions={<Segmented value={compare} onChange={setCompare} options={[{ id: 'year', label: 'By year (FE–BE)' }, { id: 'dept', label: 'By department' }]} />}>
            {!matrix || matrix.length === 0 ? <Empty>Nothing to compare.</Empty> : (
              <Table head={<><Th>{compare === 'year' ? 'Year' : 'Department'}</Th><Th>Students</Th>{cats.map((c) => <Th key={c.key} className="text-center min-w-[6rem]">{c.label}</Th>)}</>}>
                {matrix.map((g: any) => (
                  <tr key={g.group}>
                    <Td className="font-semibold">{g.group}</Td><Td>{g.students}</Td>
                    {cats.map((c) => <Td key={c.key} className="text-center"><Heat value={g.cells[c.key].avgScore} n={g.cells[c.key].withData} /></Td>)}
                  </tr>
                ))}
              </Table>
            )}
            <p className="text-[10.5px] text-[#7E746A]">
              Cells are average category scores of students with evidence; the year comparison ignores the year filter and the department comparison ignores the department filter, so groups stay comparable. {data.scope.locked ? 'Your account sees your own department only.' : ''}
            </p>
          </Panel>
        </div>
      )}
    </div>
  );
};
