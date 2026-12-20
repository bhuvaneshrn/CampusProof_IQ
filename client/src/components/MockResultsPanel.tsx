import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Award, ClipboardCheck, FileSpreadsheet, FileText, Percent, RotateCcw, Users } from 'lucide-react';
import { apiRequest, downloadFile } from '../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, inputClass } from './admin/ui';
import { Field, Kpi, Pager, Pill, SearchInput, Table, Td, Th } from '../portals/mentor/ui';
import { MockResultModal, fmtPct, pctTone } from './MockResultDetail';

type Filters = Record<'academicYear' | 'batch' | 'department' | 'studentYear' | 'driveId' | 'dateFrom' | 'dateTo' | 'status' | 'search', string>;
const EMPTY: Filters = { academicYear: '', batch: '', department: '', studentYear: '', driveId: '', dateFrom: '', dateTo: '', status: '', search: '' };

const EXPORT_KINDS = [
  { id: 'filtered', label: 'Current filtered results' },
  { id: 'all', label: 'All available results (ignores filters)' },
  { id: 'department', label: 'Department-wise' },
  { id: 'year', label: 'Year-wise (FE / SE / TE / BE)' },
  { id: 'consolidated', label: 'Consolidated mock drive report' },
];

const SORTS = [
  { id: 'date', label: 'Date' },
  { id: 'name', label: 'Student' },
  { id: 'score', label: 'Score %' },
  { id: 'department', label: 'Department' },
  { id: 'drive', label: 'Mock drive' },
];

function query(params: Record<string, any>): string {
  const p = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => v !== '' && v !== undefined && v !== null && p.set(k, String(v)));
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Breakdown rows with an inline bar of the average. The number is printed, so the bar is never the only cue. */
const Breakdown: React.FC<{ title: string; rows: any[] }> = ({ title, rows }) => (
  <div className="p-3 rounded-xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2">
    <div className="text-[11px] font-bold text-[#4A433C]">{title}</div>
    {rows.length === 0 ? (
      <div className="text-[11px] text-[#7E746A]">No data for the selected filters.</div>
    ) : (
      rows.map((g) => (
        <div key={g.name} className="space-y-0.5">
          <div className="flex justify-between gap-2 text-[11px]">
            <span className="font-semibold text-[#17151B]">{g.name}</span>
            <span className="text-[#6A6158]">{g.students} student(s) • avg {fmtPct(g.avgPct)} • best {fmtPct(g.highestPct)}</span>
          </div>
          <div className="h-1.5 rounded-full bg-[#EAE3D5] overflow-hidden" aria-hidden="true">
            <div className="h-full bg-brand-accent" style={{ width: `${g.avgPct ?? 0}%` }} />
          </div>
        </div>
      ))
    )}
  </div>
);

/** Results tab for T&P staff. The server decides what the caller may see (a department coordinator is locked to their own
 *  department), so this component only offers what /options returns and shows what /mock-results returns. */
export const MockResultsPanel: React.FC<{ onMessage?: (m: string, kind?: 'ok' | 'error') => void }> = ({ onMessage }) => {
  const [opts, setOpts] = useState<any>(null);
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);        // search is debounced; dropdowns apply at once
  const [sort, setSort] = useState('date');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<{ id: number; studentId: number; name: string } | null>(null);
  const [kind, setKind] = useState('filtered');
  const [busy, setBusy] = useState('');
  const [fmt, setFmt] = useState<'pdf' | 'xlsx' | 'csv'>('pdf');
  const [showMore, setShowMore] = useState(false);
  const seq = useRef(0);

  const set = (k: keyof Filters, v: string) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPage(1);
  };
  useEffect(() => {
    const t = window.setTimeout(() => setApplied(filters), filters.search !== applied.search ? 350 : 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  useEffect(() => {
    apiRequest('/api/tnp/mock-results/options').then(setOpts).catch((e) => setError(e?.message || 'Could not load filters.'));
  }, []);

  const dateBad = !!(applied.dateFrom && applied.dateTo && applied.dateFrom > applied.dateTo);
  const params = useMemo(() => ({ ...applied, sort, dir }), [applied, sort, dir]);
  const load = useCallback(async () => {
    if (dateBad) return;
    const mine = ++seq.current;
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest(`/api/tnp/mock-results${query({ ...params, page, pageSize })}`);
      if (mine === seq.current) setData(res);
    } catch (e: any) {
      if (mine === seq.current) setError(e?.message || 'Could not load results.');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [params, page, pageSize, dateBad]);
  useEffect(() => {
    load();
  }, [load]);

  const exportNow = async (format: 'pdf' | 'xlsx' | 'csv', exportKind = kind, extra: Record<string, any> = {}) => {
    const tag = `${exportKind}:${format}`;
    setBusy(tag);
    try {
      await downloadFile(`/api/tnp/mock-results/export${query({ ...params, ...extra, kind: exportKind, format })}`, `Mock_Results_${exportKind}.${format}`);
      onMessage?.(`Results exported (${format.toUpperCase()}).`, 'ok');
    } catch (e: any) {
      onMessage?.(e?.message || 'Export failed.', 'error');
    } finally {
      setBusy('');
    }
  };

  const locked = opts?.lockedDepartment as string | null;
  const stats = data?.stats;
  const anyFilter = Object.entries(filters).some(([k, v]) => v && !(k === 'department' && locked));
  const sel = (k: keyof Filters, label: string, options: { value: string; label: string }[], allLabel: string, disabled = false) => (
    <Field label={label}>
      <select aria-label={label} value={k === 'department' && locked ? locked : filters[k]} disabled={disabled} onChange={(e) => set(k, e.target.value)} className={inputClass}>
        <option value="">{allLabel}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </Field>
  );
  const same = (xs: string[] = []) => xs.map((x) => ({ value: x, label: x }));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Students attempted" value={stats?.students ?? '—'} hint={stats ? `${stats.completed} completed · ${stats.attempts} attempt(s)` : undefined} icon={Users} />
        <Kpi label="Average score" value={fmtPct(stats?.avgPct)} icon={Percent} />
        <Kpi label="Highest score" value={fmtPct(stats?.highestPct)} hint={stats?.highestStudent ? `${stats.highestStudent.name} · ${stats.highestStudent.drive}` : undefined} icon={Award} tone="info" />
        <Kpi label="Qualified" value={stats?.qualified ?? '—'} hint={stats?.attempts ? `${Math.round((stats.qualified * 100) / stats.attempts)}% of attempts` : undefined} icon={ClipboardCheck} tone="good" />
      </div>

      <Panel title={<>Filters{locked ? <Pill tone="info">Department: {locked}</Pill> : null}</>}
        actions={<>
          <Button onClick={() => setShowMore((v) => !v)}>{showMore ? 'Fewer filters' : 'More filters'}</Button>
          <Button onClick={() => { setFilters(EMPTY); setPage(1); }} disabled={!anyFilter}><RotateCcw className="w-3.5 h-3.5" /> Reset</Button>
        </>}>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {sel('academicYear', 'Academic year', same(opts?.academicYears), 'All years')}
          {sel('department', 'Department', same(opts?.departments), 'All departments', !!locked)}
          {sel('driveId', 'Mock drive', (opts?.drives || []).map((d: any) => ({ value: String(d.id), label: d.name })), 'All mock drives')}
          <Field label="Search"><SearchInput value={filters.search} onChange={(v) => set('search', v)} placeholder="Name, roll no. or drive" /></Field>
        </div>
        {showMore && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {sel('batch', 'Passing-out batch', same(opts?.batches), 'All batches')}
            {sel('studentYear', 'Student year', same(opts?.studentYears), 'FE / SE / TE / BE')}
            {sel('status', 'Completion', same(opts?.statuses), 'Any status')}
            <Field label="Assessed from"><input type="date" value={filters.dateFrom} max={filters.dateTo || undefined} onChange={(e) => set('dateFrom', e.target.value)} className={inputClass} /></Field>
            <Field label="Assessed to"><input type="date" value={filters.dateTo} min={filters.dateFrom || undefined} onChange={(e) => set('dateTo', e.target.value)} className={inputClass} /></Field>
          </div>
        )}
        {dateBad && <p role="alert" className="text-[11px] text-rose-700">“From” must be on or before “To”.</p>}
      </Panel>

      {stats && (
        <div className="grid md:grid-cols-2 gap-3">
          <Breakdown title="Department-wise performance" rows={stats.byDepartment} />
          <Breakdown title="Year-wise performance" rows={stats.byYear} />
        </div>
      )}

      <Panel title="Results" actions={
        <>
          <select aria-label="Sort by" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }} className={`${inputClass} text-xs`}>
            {SORTS.map((s) => <option key={s.id} value={s.id}>Sort: {s.label}</option>)}
          </select>
          <Button onClick={() => { setDir((d) => (d === 'asc' ? 'desc' : 'asc')); setPage(1); }} aria-label="Toggle sort direction">{dir === 'asc' ? 'Ascending' : 'Descending'}</Button>
          <select aria-label="Export type" value={kind} onChange={(e) => setKind(e.target.value)} className={`${inputClass} text-xs`}>
            {EXPORT_KINDS.map((k) => <option key={k.id} value={k.id}>Export: {k.label}</option>)}
          </select>
          <select aria-label="Export format" value={fmt} onChange={(e) => setFmt(e.target.value as 'pdf' | 'xlsx' | 'csv')} className={`${inputClass} text-xs`}>
            <option value="pdf">PDF</option><option value="xlsx">Excel</option><option value="csv">CSV</option>
          </select>
          <Button onClick={() => exportNow(fmt)} busy={busy === `${kind}:${fmt}`} disabled={dateBad}><FileText className="w-3.5 h-3.5" /> Export</Button>
        </>
      }>
        {error && <ErrorNote message={error} onRetry={load} />}
        {!data && loading && <Loading label="Loading results…" />}
        {data && (
          <div className={loading ? 'opacity-60 transition-opacity' : ''} aria-busy={loading}>
            {data.rows.length === 0 ? (
              <Empty>{anyFilter ? 'No results match these filters.' : 'No mock drive attempts yet.'}</Empty>
            ) : (
              <>
                <Table head={<><Th>Student</Th><Th>Dept · Year</Th><Th>Mock drive</Th><Th>Status</Th><Th>Score</Th><Th>Actions</Th></>}>
                  {data.rows.map((r: any) => (
                    <tr key={r.id} className="hover:bg-[#F3EFE7]/60">
                      <Td><div className="font-semibold text-[#17151B]">{r.studentName}</div><div className="text-[10px] text-[#7E746A]">{r.rollNo || '—'}</div></Td>
                      <Td>{r.department || '—'} · {r.studentYear || '—'}<div className="text-[10px] text-[#7E746A]">{r.batch}</div></Td>
                      <Td className="max-w-[14rem]">{r.driveName}<div className="text-[10px] text-[#7E746A]">{[r.company, r.date].filter(Boolean).join(' · ')}</div></Td>
                      <Td><Pill tone={r.completed ? 'good' : 'warn'}>{r.status}</Pill></Td>
                      <Td>{r.score}/{r.max} <Pill tone={pctTone(r.pct)}>{fmtPct(r.pct)}</Pill>{r.proctoring !== 'CLEAN' && <div className="text-[10px] text-rose-700">proctoring: {r.proctoring}</div>}</Td>
                      <Td>
                        <span className="inline-flex gap-1">
                          <Button size="compact" onClick={() => setOpen({ id: r.id, studentId: r.studentId, name: r.studentName })}>View</Button>
                          <Button size="compact" title="Download this student's results as PDF" aria-label={`Export ${r.studentName} as PDF`} busy={busy === 'student:pdf'}
                            onClick={() => exportNow('pdf', 'student', { studentId: r.studentId, driveId: '', department: locked || '', studentYear: '', academicYear: '', batch: '', status: '', dateFrom: '', dateTo: '', search: '' })}>
                            <FileText className="w-3.5 h-3.5" />
                          </Button>
                        </span>
                      </Td>
                    </tr>
                  ))}
                </Table>
                <Pager page={data.page - 1} pages={data.pages} total={data.total} pageSize={data.pageSize} onPage={(p) => setPage(p + 1)} />
              </>
            )}
          </div>
        )}
      </Panel>

      {open && (
        <MockResultModal
          staff
          title={`Result — ${open.name}`}
          path={`/api/tnp/mock-results/${open.id}`}
          onClose={() => setOpen(null)}
          footer={
            <>
              <Button onClick={() => exportNow('pdf', 'student', { studentId: open.studentId, driveId: '', studentYear: '', academicYear: '', batch: '', status: '', dateFrom: '', dateTo: '', search: '' })}><FileText className="w-3.5 h-3.5" /> All of this student's results (PDF)</Button>
              <Button onClick={() => exportNow('xlsx', 'student', { studentId: open.studentId, driveId: '', studentYear: '', academicYear: '', batch: '', status: '', dateFrom: '', dateTo: '', search: '' })}><FileSpreadsheet className="w-3.5 h-3.5" /> Excel</Button>
            </>
          }
        />
      )}
    </div>
  );
};
