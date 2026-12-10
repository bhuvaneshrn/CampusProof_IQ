import React, { createContext, useContext, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { downloadFile } from '../../lib/api';
import { Button, inputClass } from '../../components/admin/ui';
import { Filter, Pill, Tone } from '../mentor/ui';

/** Department portal context: navigation that carries a filter (KPI drill-downs), the student profile drawer and toasts. */
export interface DeptCtx {
  navigate: (page: string, filter?: Filter) => void;
  openStudent: (id: number) => void;
  notify: (message: string, kind?: 'ok' | 'error') => void;
  refreshKey: number;
  bump: () => void;
}
export const DeptContext = createContext<DeptCtx>({ navigate: () => {}, openStudent: () => {}, notify: () => {}, refreshKey: 0, bump: () => {} });
export const useDept = () => useContext(DeptContext);

/** Chart colours: categorical slots 1 and 2 of the validated reference palette (blue = mock / single series, orange = company). */
export const SERIES = { primary: '#257de0', secondary: '#f47230' };
/** Sequential blue ramp for proficiency (light = low, dark = high). Cells also print their value, so colour is never the only cue. */
const RAMP = ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac'];
export function rampColor(score: number | null | undefined): { bg: string; fg: string } {
  if (score == null) return { bg: 'transparent', fg: '#17151B' };
  const i = Math.max(0, Math.min(RAMP.length - 1, Math.floor((score / 100) * RAMP.length)));
  return { bg: RAMP[i], fg: i >= 3 ? '#ffffff' : '#0e3d7e' };
}

export const BAND_TONE: Record<string, Tone> = { high: 'good', medium: 'warn', low: 'bad' };
export const BandPill: React.FC<{ band: string }> = ({ band }) => <Pill tone={BAND_TONE[band] || 'neutral'}>{band}</Pill>;

export const CATEGORY_LABEL: Record<string, string> = {
  verified: 'Verified',
  pending: 'Pending verification',
  self_declared: 'Self-declared',
  ai_inferred: 'AI-inferred',
  missing: 'Missing',
};
export const CATEGORY_TONE: Record<string, Tone> = { verified: 'good', pending: 'info', self_declared: 'warn', ai_inferred: 'neutral', missing: 'bad' };

export const FLAG_TONE: Record<string, Tone> = { academic: 'warn', technical: 'info', assessment: 'bad', placement: 'neutral' };

export function qs(params: Record<string, any>): string {
  const p = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '' && v !== 'ALL') p.set(k, String(v));
  });
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Academic year (June–May) containing today, in the backend's format, e.g. "2026-27". */
export function currentAy(now = new Date()): string {
  const start = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

export const fmtPct =(v: number | null | undefined) => (v == null ? '—' : `${v}%`);
export const fmt = (v: any) => (v === null || v === undefined || v === '' ? '—' : String(v));

/** PDF + Excel export of one department report with the current filters. */
export const ExportButtons: React.FC<{ report: string; params?: Record<string, any>; label?: string }> = ({ report, params = {}, label }) => {
  const { notify } = useDept();
  const [busy, setBusy] = useState('');
  const go = async (format: 'pdf' | 'xlsx') => {
    setBusy(format);
    try {
      await downloadFile(`/api/dept/reports/${report}${qs({ ...params, format })}`, `${report}.${format}`);
      notify(`${label || 'Report'} exported (${format === 'pdf' ? 'PDF' : 'Excel'}).`);
    } catch (e: any) {
      notify(e?.message || 'Export failed.', 'error');
    } finally {
      setBusy('');
    }
  };
  return (
    <span className="inline-flex gap-1.5">
      <Button onClick={() => go('pdf')} busy={busy === 'pdf'} title="Download PDF">
        <FileText className="w-3.5 h-3.5" /> PDF
      </Button>
      <Button onClick={() => go('xlsx')} busy={busy === 'xlsx'} title="Download Excel workbook">
        <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
      </Button>
    </span>
  );
};

export const Select: React.FC<{ value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; label: string }> = ({
  value,
  onChange,
  options,
  label,
}) => (
  <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
    {options.map((o) => (
      <option key={o.value} value={o.value}>
        {o.label}
      </option>
    ))}
  </select>
);

export const BatchSelect: React.FC<{ value: string; onChange: (v: string) => void; batches: string[] }> = ({ value, onChange, batches }) => (
  <Select label="Batch" value={value} onChange={onChange} options={[{ value: 'ALL', label: 'All batches' }, ...batches.map((b) => ({ value: b, label: `Batch ${b}` }))]} />
);

export const AySelect: React.FC<{ value: string; onChange: (v: string) => void; years: string[] }> = ({ value, onChange, years }) => (
  <Select label="Academic year" value={value} onChange={onChange} options={years.map((y) => ({ value: y, label: `AY ${y}` }))} />
);

/** A small "what this means" line under a chart or table. */
export const Note: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="text-[10.5px] text-[#7E746A] leading-snug">{children}</p>;

export const Stat: React.FC<{ label: string; value: React.ReactNode; hint?: string }> = ({ label, value, hint }) => (
  <div className="p-3 rounded-xl bg-[#F3EFE7]/70 border border-[#DFD7C8]">
    <div className="text-[10.5px] text-[#6A6158]">{label}</div>
    <div className="text-base font-bold text-[#17151B]">{value}</div>
    {hint && <div className="text-[10px] text-[#7E746A]">{hint}</div>}
  </div>
);

export const DownloadIcon = Download;
