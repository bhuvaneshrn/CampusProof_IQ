import React, { useMemo, useState } from 'react';
import { FileBarChart } from 'lucide-react';
import { apiRequest } from '../../../lib/api';
import { Empty, ErrorNote, Loading, Panel, inputClass, useApi } from '../../../components/admin/ui';
import { Field, Filter, ListView, Table, Td, Th } from '../../mentor/ui';
import { AySelect, BatchSelect, ExportButtons, Note, Select, currentAy, fmt, qs } from '../shared';

/** Which filters each report honours on the backend (others would be ignored, so they are not shown). */
const USES: Record<string, Array<'ay' | 'category' | 'month' | 'dates' | 'student' | 'drive'>> = {
  companies: ['ay'],
  drives: ['ay', 'category', 'month', 'dates'],
  monthly: ['ay', 'category', 'month', 'dates'],
  batch_drives: ['ay', 'category'],
  drive: ['drive'],
  student_history: ['student', 'category', 'dates'],
  assessments: ['dates'],
  leaderboard: ['ay'],
  interventions: ['dates'],
};

/** Department reports: pick a report, set its filters, preview it from the same data the export uses, then download PDF / Excel. */
export const ReportsPage: React.FC<{ filter: Filter }> = ({ filter }) => {
  const catalog = useApi<any>(() => apiRequest('/api/dept/reports'), []);
  const [kind, setKind] = useState<string>(filter.report || 'summary');
  const [f, setF] = useState<Record<string, string>>({ batch: 'ALL', academicYear: currentAy(), category: 'ALL', month: '', dateFrom: '', dateTo: '', studentId: '', drive: '' });
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  const uses = USES[kind] || [];
  const params = useMemo(() => {
    const [driveKind, driveId] = f.drive ? f.drive.split(':') : ['', ''];
    const p: Record<string, any> = { batch: f.batch };
    if (uses.includes('ay')) p.academicYear = f.academicYear;
    if (uses.includes('category')) p.category = f.category;
    if (uses.includes('month')) p.month = f.month;
    if (uses.includes('dates')) Object.assign(p, { dateFrom: f.dateFrom, dateTo: f.dateTo });
    if (uses.includes('student')) p.studentId = f.studentId;
    if (uses.includes('drive')) Object.assign(p, { driveKind, driveId });
    return p;
  }, [f, uses]);
  const datesBad = !!(f.dateFrom && f.dateTo && f.dateFrom > f.dateTo && uses.includes('dates'));
  const needsDrive = kind === 'drive' && !f.drive;
  const key = JSON.stringify([kind, params]);
  const preview = useApi<any>(
    () => (datesBad || needsDrive ? Promise.resolve(null) : apiRequest(`/api/dept/reports/${kind}${qs({ ...params, format: 'json' })}`)),
    [key, datesBad, needsDrive],
  );
  if (catalog.loading && !catalog.data) return <Loading label="Loading reports…" />;
  if (catalog.error && !catalog.data) return <ErrorNote message={catalog.error} onRetry={catalog.reload} />;
  const c = catalog.data;
  const title = c.reports.find((r: any) => r.id === kind)?.title || kind;
  const drives = (c.drives as any[]).filter((d) => d.academicYear === f.academicYear);
  return (
    <div className="space-y-4">
      <Panel title={<><FileBarChart className="w-4 h-4 text-brand" /> Department reports — {c.department}</>}>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Field label="Report" className="sm:col-span-2">
            <select value={kind} onChange={(e) => setKind(e.target.value)} className={inputClass}>
              {c.reports.map((r: any) => <option key={r.id} value={r.id}>{r.title}</option>)}
            </select>
          </Field>
          <Field label="Batch">
            <BatchSelect value={f.batch} onChange={(v) => set('batch', v)} batches={c.batches} />
          </Field>
          {(uses.includes('ay') || uses.includes('drive')) && (
            <Field label="Academic year">
              <AySelect value={f.academicYear} onChange={(v) => set('academicYear', v)} years={c.academicYears.includes(f.academicYear) ? c.academicYears : [f.academicYear, ...c.academicYears]} />
            </Field>
          )}
          {uses.includes('category') && (
            <Field label="Category">
              <Select label="Category" value={f.category} onChange={(v) => set('category', v)} options={[{ value: 'ALL', label: 'Mock & company drives' }, { value: 'mock', label: 'College mock drives' }, { value: 'company', label: 'Company recruitment drives' }]} />
            </Field>
          )}
          {uses.includes('month') && (
            <Field label="Month">
              <input type="month" value={f.month} onChange={(e) => set('month', e.target.value)} className={inputClass} />
            </Field>
          )}
          {uses.includes('dates') && (
            <>
              <Field label="From">
                <input type="date" value={f.dateFrom} onChange={(e) => set('dateFrom', e.target.value)} className={inputClass} />
              </Field>
              <Field label="To">
                <input type="date" value={f.dateTo} onChange={(e) => set('dateTo', e.target.value)} className={inputClass} />
              </Field>
            </>
          )}
          {uses.includes('student') && (
            <Field label="Student" hint="Leave empty for every student.">
              <select value={f.studentId} onChange={(e) => set('studentId', e.target.value)} className={inputClass}>
                <option value="">All students</option>
                {c.students.map((s: any) => <option key={s.id} value={s.id}>{s.name} ({s.rollNo})</option>)}
              </select>
            </Field>
          )}
          {uses.includes('drive') && (
            <Field label="Drive" className="sm:col-span-2">
              <select required value={f.drive} onChange={(e) => set('drive', e.target.value)} className={inputClass}>
                <option value="">Choose a drive…</option>
                {drives.map((d: any) => <option key={`${d.kind}:${d.id}`} value={`${d.kind}:${d.id}`}>{d.kind === 'mock' ? 'Mock' : 'Company'} · {d.name} · {d.date}</option>)}
              </select>
            </Field>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Note>The preview below and both downloads are built from the same query, so they always match. Exports are recorded in the audit log.</Note>
          {!datesBad && !needsDrive && <ExportButtons report={kind} params={params} label={title} />}
        </div>
        {datesBad && <p className="text-[11px] text-rose-700">“From” must be on or before “To”.</p>}
      </Panel>

      {needsDrive ? (
        <Empty>Choose a drive to see its report.</Empty>
      ) : datesBad ? null : preview.loading && !preview.data ? (
        <Loading label="Building report…" />
      ) : preview.error ? (
        <ErrorNote message={preview.error} onRetry={preview.reload} />
      ) : preview.data ? (
        <Panel title={preview.data.title}>
          <Note>{preview.data.subtitle}</Note>
          {preview.data.sections.length === 0 ? (
            <Empty>No data for these filters.</Empty>
          ) : (
            preview.data.sections.map((s: any, i: number) => <Section key={`${kind}-${i}`} section={s} />)
          )}
        </Panel>
      ) : null}
    </div>
  );
};

const Section: React.FC<{ section: { title: string; headers: string[]; rows: any[][]; note?: string } }> = ({ section }) => (
  <section className="space-y-1.5">
    <h4 className="text-xs font-bold text-[#17151B]">{section.title} <span className="font-normal text-[#7E746A]">· {section.rows.length} row{section.rows.length === 1 ? '' : 's'}</span></h4>
    {section.note && <Note>{section.note}</Note>}
    {section.rows.length === 0 ? (
      <p className="text-[11px] text-[#7E746A]">No rows.</p>
    ) : (
      <ListView items={section.rows} pageSize={15}>
        {({ items, pager }) => (
          <>
            <Table head={<>{section.headers.map((h) => <Th key={h}>{h}</Th>)}</>}>
              {items.map((r, ri) => (
                <tr key={ri}>{r.map((v, ci) => <Td key={ci}>{typeof v === 'boolean' ? (v ? 'Yes' : 'No') : fmt(v)}</Td>)}</tr>
              ))}
            </Table>
            {pager}
          </>
        )}
      </ListView>
    )}
  </section>
);
