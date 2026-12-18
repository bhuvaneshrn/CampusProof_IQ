'use client';

import { YearSelect, useCohortOptions } from './CohortFilterBar';
import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, downloadFile } from '../lib/api';

const card = 'p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2';

/** The six placement KPIs with how each is calculated, branch and package outcomes, before/after, and a reconciliation with the source records. */
export const KpiReportPanel: React.FC<{ onMessage: (m: string) => void }> = ({ onMessage }) => {
  const [dept, setDept] = useState('');
  const [batch, setBatch] = useState('');
  const opts = useCohortOptions();
  const [data, setData] = useState<any>(null);
  const qs = new URLSearchParams({ ...(dept ? { department: dept } : {}), ...(batch ? { batchYear: batch } : {}) });
  const load = useCallback(async () => {
    try { setData(await apiRequest<any>(`/api/tnp/reports/kpis?${qs}`)); } catch (e: any) { onMessage(e.message); }
  }, [dept, batch]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  const get = (f: string, ext: string) => downloadFile(`/api/tnp/reports/kpis?${qs}&format=${f}`, `Placement_KPIs.${ext}`).catch((e: any) => onMessage(e.message));
  if (!data) return <div className={card}>Loading KPI report…</div>;
  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex flex-wrap justify-between gap-2 items-center">
          <b className="text-sm text-[#17151B]">Placement KPIs · {data.students} students</b>
          <div className="flex flex-wrap gap-2 items-center">
            <select aria-label="Department" value={opts?.lockedDepartment || dept} disabled={!!opts?.lockedDepartment} onChange={(e) => setDept(e.target.value)} className="px-2 py-1 rounded-lg border border-[#CFC4B2]">
              <option value="">All departments</option>
              {(opts?.departments || []).map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <YearSelect compact allValue="" label="Student year" value={batch} onChange={setBatch} />
            <button onClick={() => get('pdf', 'pdf')} className="px-3 py-1 rounded-lg border border-[#CFC4B2] font-semibold">PDF</button>
            <button onClick={() => get('xlsx', 'xlsx')} className="px-3 py-1 rounded-lg bg-brand-accent text-brand-accent-on font-semibold">Excel</button>
            <button onClick={() => get('csv', 'csv')} className="px-3 py-1 rounded-lg border border-[#CFC4B2] font-semibold">CSV</button>
          </div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          {data.named.map((n: any) => (
            <div key={n.key} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]" title={n.basis}>
              <div className="text-[#6A6158]">{n.label}</div>
              <div className="text-xl font-bold text-[#17151B]">{n.value == null ? '—' : `${n.value}${n.unit === '%' ? '%' : ` ${n.unit}`}`}</div>
              <div className="text-[10px] text-[#7E746A]">{n.value == null ? n.reason : `${n.numerator}${n.denominator != null ? ` of ${n.denominator}` : ' applications'}`}</div>
              <div className="text-[10px] text-[#9A8F80]">{n.basis}</div>
            </div>
          ))}
        </div>
      </div>

      <div className={card}>
        <b className="text-sm text-[#17151B]">Branch outcomes and packages</b>
        <table className="w-full text-left"><thead><tr className="text-[#6A6158]"><th>Branch</th><th>Students</th><th>Placed</th><th>Rate</th><th>Avg LPA</th><th>Median</th><th>Min–Max</th><th>Recorded</th></tr></thead>
          <tbody>{data.branches.map((b: any) => (
            <tr key={b.branch} className="border-t border-[#DFD7C8]"><td>{b.branch}</td><td>{b.total}</td><td>{b.placed}</td><td>{b.placementRate ?? '—'}%</td><td>{b.avgPackageLpa ?? '—'}</td><td>{b.medianPackageLpa ?? '—'}</td><td>{b.minPackageLpa != null ? `${b.minPackageLpa}–${b.maxPackageLpa}` : '—'}</td><td>{b.packagesRecorded}/{b.placed}</td></tr>
          ))}</tbody></table>
        <div className="text-[#6A6158]">Package is the recorded placement package, else the offer on the Offered or Joined application.</div>
      </div>

      <div className={card}>
        <b className="text-sm text-[#17151B]">Before and after (mock assessments)</b>
        {data.beforeAfter.students === 0 ? <div className="text-[#7E746A]">{data.beforeAfter.reason}</div> :
          <div>{data.beforeAfter.students} students with two or more attempts: average change <b>{data.beforeAfter.avgChangePct} points</b>, {data.beforeAfter.improvedShare}% improved. <span className="text-[#6A6158]">{data.beforeAfter.basis}</span></div>}
      </div>

      <div className={card}>
        <b className="text-sm text-[#17151B]">Reconciliation with source records {data.reconciliation.clean ? '· all consistent' : '· needs attention'}</b>
        {data.reconciliation.issues.map((i: any) => (
          <div key={i.key} className={i.count ? 'text-amber-800' : 'text-[#4A433C]'}>{i.count ? `${i.count} student(s): ` : 'OK: '}{i.label}</div>
        ))}
      </div>
    </div>
  );
};
