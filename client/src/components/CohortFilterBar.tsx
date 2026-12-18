import React, { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { inputClass } from './admin/ui';
import { Field } from '../portals/mentor/ui';

export interface CohortOptions {
  departments: string[];
  years: { id: string; batch: string; students: number }[];
  batches: string[];
  lockedDepartment: string | null;
  academicYearStart: number;
  totalStudents: number;
}

let cached: Promise<CohortOptions> | null = null;

/** Year / department choices for the signed-in role (a coordinator only ever gets their own department). Loaded once per page load. */
export function useCohortOptions(): CohortOptions | null {
  const [opts, setOpts] = useState<CohortOptions | null>(null);
  useEffect(() => {
    let live = true;
    cached = cached || apiRequest<CohortOptions>('/api/tnp/cohort/filters');
    cached.then((o) => live && setOpts(o)).catch(() => {
      cached = null;       // retry on next mount; the page still works without the year names
    });
    return () => {
      live = false;
    };
  }, []);
  return opts;
}

/** FE / SE / TE / BE selector for pages whose API filters by passing-out batch. Value and onChange use the batch string, so it
 *  drops into any existing `batch` / `batchYear` state ('' or 'ALL' = every year). */
export const YearSelect: React.FC<{ value: string; onChange: (batch: string) => void; allValue?: string; label?: string; compact?: boolean }> = ({ value, onChange, allValue = 'ALL', label = 'Student year', compact }) => {
  const opts = useCohortOptions();
  const sel = (
    <select aria-label={label} value={opts?.years.some((y) => y.batch === value) ? value : allValue} onChange={(e) => onChange(e.target.value)} className={inputClass} disabled={!opts}>
      <option value={allValue}>All years (FE / SE / TE / BE)</option>
      {(opts?.years || []).map((y) => (
        <option key={y.id} value={y.batch}>{y.id} — batch {y.batch} ({y.students})</option>
      ))}
    </select>
  );
  return compact ? sel : <Field label={label}>{sel}</Field>;
};

export interface CohortFilter {
  department: string;
  year: string;      // FE | SE | TE | BE | ''
  view: 'cohort' | 'institution';
}
export const EMPTY_COHORT: CohortFilter = { department: '', year: '', view: 'cohort' };

/** Department + year + cohort/institution switch for the skill analytics views. */
export const CohortFilterBar: React.FC<{ value: CohortFilter; onChange: (v: CohortFilter) => void }> = ({ value, onChange }) => {
  const opts = useCohortOptions();
  const locked = opts?.lockedDepartment || null;
  const inst = value.view === 'institution';
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div role="group" aria-label="View" className="inline-flex p-1 rounded-xl bg-[#EAE3D5]/60 border border-[#DFD7C8]">
        {([['cohort', 'Cohort view'], ['institution', locked ? 'Whole department' : 'Institution overall']] as const).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={value.view === id} onClick={() => onChange({ ...value, view: id })}
            className={`px-3 py-1.5 rounded-lg text-[11.5px] font-semibold cursor-pointer ${value.view === id ? 'bg-[#FFFAF4] text-[#17151B] shadow-sm' : 'text-[#6A6158]'}`}>{label}</button>
        ))}
      </div>
      <Field label="Department">
        <select aria-label="Department" value={locked || value.department} disabled={!!locked || inst} onChange={(e) => onChange({ ...value, department: e.target.value })} className={inputClass}>
          <option value="">{locked ? locked : 'All departments'}</option>
          {!locked && (opts?.departments || []).map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </Field>
      <Field label="Student year">
        <select aria-label="Student year" value={value.year} disabled={inst} onChange={(e) => onChange({ ...value, year: e.target.value })} className={inputClass}>
          <option value="">All years (FE / SE / TE / BE)</option>
          {(opts?.years || ['FE', 'SE', 'TE', 'BE'].map((id) => ({ id, batch: '', students: 0 }))).map((y) => <option key={y.id} value={y.id}>{y.id}{y.batch ? ` — batch ${y.batch} (${y.students})` : ''}</option>)}
        </select>
      </Field>
      {locked && <span className="text-[10.5px] text-[#7E746A] pb-2">Locked to your department.</span>}
    </div>
  );
};
