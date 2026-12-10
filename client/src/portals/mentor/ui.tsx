import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Button, inputClass } from '../../components/admin/ui';

export type Filter = Record<string, any>;

/** Shared by every mentor page: navigation with filters, the student profile drawer and toasts. */
export interface MentorCtx {
  navigate: (page: string, filter?: Filter) => void;
  openStudent: (id: number) => void;
  notify: (message: string, kind?: 'ok' | 'error') => void;
  openSettings: () => void;
  /** What this mentor category may do (mentorship, training, evaluation, verification, feedback). The backend enforces it;
   *  the UI only hides what would be refused. Unknown (still loading) counts as allowed. */
  can: (capability: Capability) => boolean;
}

export type Capability = 'mentorship' | 'training' | 'evaluation' | 'verification' | 'feedback';

export const MentorContext = createContext<MentorCtx>({
  navigate: () => {},
  openStudent: () => {},
  notify: () => {},
  openSettings: () => {},
  can: () => true,
});

export const useMentor = () => useContext(MentorContext);

export interface StudentSummary {
  id: number;
  name: string;
  email: string;
  rollNo: string;
  branch: string;
  batchYear: string;
  academicYear: string | null;
  mentorCategory: string;
  assignments: { id: number; type: string; focus: string | null; programme: string | null; status: string }[];
  coMentors: { name: string; type: string; allocationType: string; focus: string | null }[];
  pendingAttestations: number;
  mentorshipStatus: string;
  allocationType: string;
  cgpa: number;
  backlogs: number;
  readiness: number;
  placementStatus: string;
  githubUsername?: string;
  githubProjectUrl?: string;
  verifiedSkills: string[];
  pendingSkillVerifications: number;
  activeTasks: number;
  submittedTasks: number;
  overdueTasks: number;
  taskCompletionPct: number | null;
  latestAssessmentPct: number | null;
  previousAssessmentPct: number | null;
  latestInterviewScore: string | null;
  declining: boolean;
  lastInteraction: string | null;
  interventionStatus: string | null;
  interventionReason: string | null;
  needsSupport: boolean;
  supportFlags: string[];
  allocationId: number | null;
  allocationStatus: string | null;
  skillFocus: string | null;
  programme: string | null;
  allocationFollowUp: string | null;
  allocatedAt: string | null;
}

export interface RubricCriterion {
  key: string;
  label: string;
}

/** Dates are stored in several formats ('2026-12-10 04:00 PM', ISO with or without Z, plain dates). */
export function parseDate(value?: string | null): Date | null {
  if (!value) return null;
  const v = String(value).trim();
  const ampm = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(v);
  if (ampm) {
    let h = Number(ampm[2]) % 12;
    if (ampm[4].toUpperCase() === 'PM') h += 12;
    return new Date(`${ampm[1]}T${String(h).padStart(2, '0')}:${ampm[3]}:00`);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T00:00:00`);
  // Server-written stamps ("...Z" or "YYYY-MM-DD HH:MM:SS" from CURRENT_TIMESTAMP) are UTC; user-entered ones are local.
  if (/Z$|[+-]\d\d:\d\d$/.test(v)) return new Date(v);
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(v)) return new Date(`${v.replace(' ', 'T').slice(0, 19)}Z`);
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function fmtDate(value?: string | null, withTime = true): string {
  const d = parseDate(value);
  if (!d) return value || '—';
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(String(value).trim());
  return dateOnly || !withTime
    ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
    : d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function relative(value?: string | null): string {
  const d = parseDate(value);
  if (!d) return '—';
  const diff = (d.getTime() - Date.now()) / 86400000;
  const days = Math.round(diff);
  if (Math.abs(diff) < 1 && d.toDateString() === new Date().toDateString()) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

export function todayIso(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const TONES = {
  neutral: 'bg-[#EAE3D5] text-[#4A433C] border-[#CFC4B2]',
  good: 'bg-brand-accent/12 text-brand-accent-ink border-brand-accent/35',
  warn: 'bg-amber-500/15 text-amber-800 border-amber-600/35',
  bad: 'bg-rose-600/12 text-rose-700 border-rose-600/35',
  info: 'bg-brand/15 text-brand-ink border-brand/35',
};
export type Tone = keyof typeof TONES;

export const Pill: React.FC<{ tone?: Tone; children: React.ReactNode; title?: string }> = ({ tone = 'neutral', children, title }) => (
  <span title={title} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-semibold whitespace-nowrap ${TONES[tone]}`}>
    {children}
  </span>
);

export function statusTone(status?: string | null): Tone {
  const s = (status || '').toLowerCase();
  if (['completed', 'verified', 'approved', 'done', 'active', 'evaluated', 'exceeds expectations', 'meets expectations'].includes(s)) return 'good';
  if (['rejected', 'cancelled', 'missed', 'expired', 'dropped', 'not yet competent', 'high'].includes(s)) return 'bad';
  if (['pending', 'needs_revision', 'needs info', 'overdue', 'paused', 'needs improvement', 'claimed', 'medium'].includes(s)) return 'warn';
  if (['scheduled', 'submitted', 'in_progress', 'in progress', 'enrolled', 'evidence-linked', 'observed', 'planned'].includes(s)) return 'info';
  return 'neutral';
}

export const StatusPill: React.FC<{ status?: string | null }> = ({ status }) => (
  <Pill tone={statusTone(status)}>{(status || '—').replace(/_/g, ' ')}</Pill>
);

export const Kpi: React.FC<{
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: React.FC<{ className?: string }>;
  tone?: Tone;
  onClick?: () => void;
}> = ({ label, value, hint, icon: Icon, tone = 'neutral', onClick }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={!onClick}
    className="text-left p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] hover:border-brand hover:shadow-sm transition cursor-pointer disabled:cursor-default group"
  >
    <div className="flex items-center justify-between gap-2 text-[11px] text-[#6A6158] font-medium">
      <span>{label}</span>
      {Icon && (
        <span className={`p-1.5 rounded-lg border ${TONES[tone]}`}>
          <Icon className="w-3.5 h-3.5" />
        </span>
      )}
    </div>
    <div className="dashboard-metric text-[#17151B] mt-1">{value}</div>
    {hint && <div className="text-[10.5px] text-[#7E746A] mt-0.5 group-hover:text-brand-ink">{hint}</div>}
  </button>
);

export const Segmented: React.FC<{ value: string; options: { id: string; label: string; count?: number }[]; onChange: (v: string) => void }> = ({
  value,
  options,
  onChange,
}) => (
  <div role="tablist" className="inline-flex flex-wrap gap-1 p-1 rounded-xl bg-[#EAE3D5]/60 border border-[#DFD7C8]">
    {options.map((o) => (
      <button
        key={o.id}
        role="tab"
        aria-selected={value === o.id}
        onClick={() => onChange(o.id)}
        className={`px-3 py-1.5 rounded-lg text-[11.5px] font-semibold cursor-pointer transition ${
          value === o.id ? 'bg-[#FFFAF4] text-[#17151B] shadow-sm' : 'text-[#6A6158] hover:text-[#17151B]'
        }`}
      >
        {o.label}
        {o.count !== undefined && <span className="ml-1.5 text-[10px] text-[#7E746A]">{o.count}</span>}
      </button>
    ))}
  </div>
);

export const SearchInput: React.FC<{ value: string; onChange: (v: string) => void; placeholder?: string }> = ({ value, onChange, placeholder }) => (
  <label className="relative inline-flex items-center">
    <Search className="w-3.5 h-3.5 absolute left-2.5 text-[#7E746A]" />
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder || 'Search…'}
      className={`${inputClass} pl-8 w-56`}
    />
  </label>
);

export const Field: React.FC<{ label: string; children: React.ReactNode; hint?: string; className?: string }> = ({ label, children, hint, className = '' }) => (
  <label className={`flex flex-col gap-1 text-[11px] font-semibold text-[#4A433C] ${className}`}>
    {label}
    {children}
    {hint && <span className="font-normal text-[10.5px] text-[#7E746A]">{hint}</span>}
  </label>
);

export const Modal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }> = ({ title, onClose, children, wide }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-start sm:items-center justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} rounded-2xl bg-[#FFFAF4] border border-[#CFC4B2] shadow-2xl`}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#DFD7C8]">
          <h3 className="text-sm font-bold text-[#17151B]">{title}</h3>
          <button onClick={onClose} aria-label="Close" className="p-1 rounded-lg text-[#6A6158] hover:bg-[#EAE3D5] cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
};

/** A form inside a modal: submits, shows the server's validation message, closes and refreshes on success. */
export function useSubmit() {
  const { notify } = useMentor();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<any>, success?: string): Promise<boolean> => {
    setBusy(true);
    setError('');
    try {
      const res = await fn();
      notify(success || res?.message || 'Saved.');
      return true;
    } catch (err: any) {
      setError(err?.message || 'Request failed.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

export const FormError: React.FC<{ error: string }> = ({ error }) =>
  error ? (
    <div role="alert" className="p-2.5 rounded-lg bg-rose-600/10 border border-rose-600/30 text-[11.5px] text-rose-700">
      {error}
    </div>
  ) : null;

export const FormActions: React.FC<{ onCancel: () => void; busy?: boolean; submitLabel: string; danger?: boolean }> = ({
  onCancel,
  busy,
  submitLabel,
  danger,
}) => (
  <div className="flex justify-end gap-2 pt-2">
    <Button type="button" onClick={onCancel}>
      Cancel
    </Button>
    <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={busy}>
      {submitLabel}
    </Button>
  </div>
);

/** Active allocated students, for the student pickers in forms. */
export function useMyStudents() {
  const [students, setStudents] = useState<StudentSummary[]>([]);
  useEffect(() => {
    apiRequest<{ students: StudentSummary[] }>('/api/mentor/students')
      .then((r) => setStudents(r.students))
      .catch(() => setStudents([]));
  }, []);
  return students;
}

export const StudentSelect: React.FC<{ value: string; onChange: (v: string) => void; required?: boolean }> = ({ value, onChange, required }) => {
  const students = useMyStudents();
  return (
    <select required={required} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
      <option value="">Select a student…</option>
      {students.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name} ({s.rollNo}, {s.branch})
        </option>
      ))}
    </select>
  );
};

export const StudentMultiSelect: React.FC<{ value: number[]; onChange: (v: number[]) => void }> = ({ value, onChange }) => {
  const students = useMyStudents();
  if (!students.length) return <div className="text-[11px] text-[#7E746A]">No actively allocated students.</div>;
  return (
    <div className="max-h-40 overflow-y-auto rounded-xl border border-[#CFC4B2] bg-[#F3EFE7] p-2 grid grid-cols-1 sm:grid-cols-2 gap-1">
      {students.map((s) => (
        <label key={s.id} className="flex items-center gap-2 text-[11.5px] font-normal text-[#17151B] px-1.5 py-1 rounded hover:bg-[#EAE3D5] cursor-pointer">
          <input
            type="checkbox"
            checked={value.includes(s.id)}
            onChange={(e) => onChange(e.target.checked ? [...value, s.id] : value.filter((x) => x !== s.id))}
          />
          {s.name} <span className="text-[#7E746A]">({s.branch})</span>
        </label>
      ))}
    </div>
  );
};

/** Score each criterion 0..scale; the total is shown live. */
export const RubricInput: React.FC<{
  rubric: RubricCriterion[];
  scale: number;
  value: Record<string, number>;
  onChange: (v: Record<string, number>) => void;
}> = ({ rubric, scale, value, onChange }) => {
  const total = rubric.reduce((sum, c) => sum + (value[c.key] ?? 0), 0);
  const scored = rubric.filter((c) => value[c.key] !== undefined).length;
  return (
    <div className="space-y-2">
      {rubric.map((c) => (
        <div key={c.key} className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
          <span className="text-[#2D2824]">{c.label}</span>
          <div className="flex gap-1" role="radiogroup" aria-label={c.label}>
            {Array.from({ length: scale + 1 }, (_, n) => (
              <button
                type="button"
                key={n}
                role="radio"
                aria-checked={value[c.key] === n}
                onClick={() => onChange({ ...value, [c.key]: n })}
                className={`w-7 h-7 rounded-lg text-[11px] font-bold border cursor-pointer ${
                  value[c.key] === n ? 'bg-brand-accent text-brand-accent-on border-brand-accent' : 'bg-[#F3EFE7] border-[#CFC4B2] text-[#4A433C] hover:border-brand'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="text-right text-[11.5px] font-bold text-[#17151B]">
        Total {total} / {rubric.length * scale} {scored < rubric.length && <span className="font-normal text-[#7E746A]">({rubric.length - scored} not scored)</span>}
      </div>
    </div>
  );
};

export const RubricView: React.FC<{ rubric: RubricCriterion[]; scores: Record<string, number>; scale: number }> = ({ rubric, scores, scale }) => (
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
    {rubric.map((c) => (
      <div key={c.key} className="flex justify-between gap-2">
        <span className="text-[#6A6158]">{c.label}</span>
        <span className="font-semibold text-[#17151B]">
          {scores?.[c.key] ?? '—'}/{scale}
        </span>
      </div>
    ))}
  </div>
);

export const StudentLink: React.FC<{ id: number; name?: string | null }> = ({ id, name }) => {
  const { openStudent } = useMentor();
  return (
    <button onClick={() => openStudent(id)} className="font-semibold text-[#17151B] hover:text-brand-ink hover:underline cursor-pointer text-left">
      {name || `Student #${id}`}
    </button>
  );
};

export const Meter: React.FC<{ value: number | null | undefined; max?: number }> = ({ value, max = 100 }) => {
  const pct = value == null ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  const color = pct >= 75 ? 'bg-brand-accent' : pct >= 55 ? 'bg-amber-500' : 'bg-rose-500';
  return (
    <div className="flex items-center gap-2 min-w-[90px]">
      <div className="flex-1 h-1.5 rounded-full bg-[#EAE3D5] overflow-hidden">
        <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-[11px] font-semibold text-[#17151B] w-9 text-right">{value == null ? '—' : `${Math.round(value)}%`}</span>
    </div>
  );
};

export function downloadCsv(filename: string, rows: Record<string, any>[]) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const esc = (v: any) => {
    const s = v == null ? '' : Array.isArray(v) ? v.join('; ') : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const Th: React.FC<{ children?: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <th className={`px-3 py-2.5 font-semibold text-left ${className}`}>{children}</th>
);
export const Td: React.FC<{ children?: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <td className={`px-3 py-2.5 align-top ${className}`}>{children}</td>
);
export const Table: React.FC<{ head: React.ReactNode; children: React.ReactNode }> = ({ head, children }) => (
  <div className="overflow-x-auto rounded-xl border border-[#DFD7C8]">
    <table className="w-full text-xs">
      <thead className="bg-[#F3EFE7] text-[#6A6158]">
        <tr>{head}</tr>
      </thead>
      <tbody className="divide-y divide-[#DFD7C8] bg-[#FFFAF4]">{children}</tbody>
    </table>
  </div>
);

// ----------------------------------------------------------------------------------------------------------------
// pagination
// ----------------------------------------------------------------------------------------------------------------
/** Splits a (filtered, sorted) list into pages. The page resets to the first one whenever the list itself changes
 *  (a new filter or search), so a user never lands on an empty page past the end. */
export function usePaged<T>(items: T[], pageSize = 25) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const signature = `${items.length}:${(items[0] as any)?.id ?? ''}:${(items[items.length - 1] as any)?.id ?? ''}`;
  useEffect(() => setPage(0), [signature]);
  const current = Math.min(page, pages - 1);
  const slice = items.slice(current * pageSize, current * pageSize + pageSize);
  const pager = <Pager page={current} pages={pages} total={items.length} pageSize={pageSize} onPage={setPage} />;
  return { items: slice, pager, page: current };
}

export const Pager: React.FC<{ page: number; pages: number; total: number; pageSize: number; onPage: (p: number) => void }> = ({
  page,
  pages,
  total,
  pageSize,
  onPage,
}) => {
  if (pages <= 1) return null;
  const first = page * pageSize + 1;
  const last = Math.min(total, first + pageSize - 1);
  const near = Array.from(new Set([0, page - 1, page, page + 1, pages - 1])).filter((p) => p >= 0 && p < pages).sort((a, b) => a - b);
  const btn = 'min-w-[28px] h-7 px-2 rounded-lg text-[11px] font-semibold border cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[#6A6158]">
      <span>
        Showing {first}–{last} of {total}
      </span>
      <span className="flex items-center gap-1">
        <button className={`${btn} border-[#CFC4B2] bg-[#FFFAF4]`} onClick={() => onPage(page - 1)} disabled={page === 0} aria-label="Previous page">
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
        {near.map((p, i) => (
          <React.Fragment key={p}>
            {i > 0 && p - near[i - 1] > 1 && <span className="px-0.5">…</span>}
            <button
              className={`${btn} ${p === page ? 'bg-brand-accent text-brand-accent-on border-transparent' : 'border-[#CFC4B2] bg-[#FFFAF4] text-[#2D2824]'}`}
              onClick={() => onPage(p)}
              aria-current={p === page ? 'page' : undefined}
            >
              {p + 1}
            </button>
          </React.Fragment>
        ))}
        <button className={`${btn} border-[#CFC4B2] bg-[#FFFAF4]`} onClick={() => onPage(page + 1)} disabled={page >= pages - 1} aria-label="Next page">
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </span>
    </nav>
  );
};

// ----------------------------------------------------------------------------------------------------------------
// sorting
// ----------------------------------------------------------------------------------------------------------------
export type SortDir = 'asc' | 'desc';
type Accessor<T> = (item: T) => string | number | null | undefined;

/** Client-side sorting by named columns. Empty values always go last, whichever the direction. */
export function useSort<T>(items: T[], accessors: Record<string, Accessor<T>>, initial: { key: string; dir: SortDir }) {
  const [sort, setSort] = useState(initial);
  const sorted = useMemo(() => {
    const get = accessors[sort.key];
    if (!get) return items;
    const factor = sort.dir === 'asc' ? 1 : -1;
    return [...items].sort((a, b) => {
      const x = get(a);
      const y = get(b);
      const ex = x === null || x === undefined || x === '';
      const ey = y === null || y === undefined || y === '';
      if (ex || ey) return ex === ey ? 0 : ex ? 1 : -1;
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * factor;
      return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' }) * factor;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, sort]);
  const toggle = (key: string) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  return { sorted, sort, toggle, setSort };
}

/** A table header that sorts its column. */
export const SortTh: React.FC<{ label: string; column: string; sort: { key: string; dir: SortDir }; onSort: (key: string) => void; className?: string }> = ({
  label,
  column,
  sort,
  onSort,
  className = '',
}) => {
  const active = sort.key === column;
  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className={`px-3 py-2.5 font-semibold text-left ${className}`} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => onSort(column)} className="inline-flex items-center gap-1 cursor-pointer hover:text-[#17151B]">
        {label} <Icon className={`w-3 h-3 ${active ? 'text-[#17151B]' : 'opacity-50'}`} />
      </button>
    </th>
  );
};

/** A sort picker for card lists (where there are no column headers). */
export const SortSelect: React.FC<{ options: { id: string; label: string; dir: SortDir }[]; sort: { key: string; dir: SortDir }; onChange: (s: { key: string; dir: SortDir }) => void }> = ({
  options,
  sort,
  onChange,
}) => (
  <select
    aria-label="Sort by"
    value={`${sort.key}:${sort.dir}`}
    onChange={(e) => {
      const [key, dir] = e.target.value.split(':');
      onChange({ key, dir: dir as SortDir });
    }}
    className={inputClass}
  >
    {options.map((o) => (
      <option key={`${o.id}:${o.dir}`} value={`${o.id}:${o.dir}`}>
        Sort: {o.label}
      </option>
    ))}
  </select>
);

// ----------------------------------------------------------------------------------------------------------------
// confirmation dialog
// ----------------------------------------------------------------------------------------------------------------
export interface ConfirmOptions {
  title: string;
  message: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  /** Ask for a reason in the dialog; required when reasonRequired. */
  reasonLabel?: string;
  reasonRequired?: boolean;
}

/** `const { confirm, dialog } = useConfirm()`; render {dialog}; `await confirm({...})` resolves to the reason text
 *  ('' when no reason was asked for) when confirmed, or null when cancelled. Replaces window.confirm/prompt. */
export function useConfirm() {
  const [state, setState] = useState<{ opts: ConfirmOptions; resolve: (v: string | null) => void } | null>(null);
  const confirm = (opts: ConfirmOptions) => new Promise<string | null>((resolve) => setState({ opts, resolve }));
  const close = (value: string | null) => {
    state?.resolve(value);
    setState(null);
  };
  const dialog = state ? <ConfirmDialog {...state.opts} onResolve={close} /> : null;
  return { confirm, dialog };
}

const ConfirmDialog: React.FC<ConfirmOptions & { onResolve: (v: string | null) => void }> = ({
  title,
  message,
  confirmLabel,
  danger,
  reasonLabel,
  reasonRequired,
  onResolve,
}) => {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  return (
    <Modal title={title} onClose={() => onResolve(null)}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (reasonRequired && !reason.trim()) return setError(`${reasonLabel || 'A reason'} is required.`);
          onResolve(reason.trim());
        }}
      >
        <div className="text-[12px] text-[#2D2824]">{message}</div>
        {reasonLabel && (
          <Field label={reasonRequired ? reasonLabel : `${reasonLabel} (optional)`}>
            <textarea autoFocus rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className={`${inputClass} w-full`} />
          </Field>
        )}
        <FormError error={error} />
        <FormActions onCancel={() => onResolve(null)} submitLabel={confirmLabel} danger={danger} />
      </form>
    </Modal>
  );
};

/** Sorting + pagination for a list computed after a page's loading/error returns (where hooks cannot go): the list
 *  view owns that state. With no initialSort the list keeps the page's own order until a column is chosen. */
export function ListView<T>({
  items,
  pageSize = 20,
  accessors = {},
  initialSort = { key: '', dir: 'asc' },
  children,
}: {
  items: T[];
  pageSize?: number;
  accessors?: Record<string, Accessor<T>>;
  initialSort?: { key: string; dir: SortDir };
  children: (view: { items: T[]; pager: React.ReactNode; sort: { key: string; dir: SortDir }; toggle: (key: string) => void; setSort: (s: { key: string; dir: SortDir }) => void }) => React.ReactNode;
}) {
  const { sorted, sort, toggle, setSort } = useSort(items, accessors, initialSort);
  const { items: page, pager } = usePaged(sorted, pageSize);
  return <>{children({ items: page, pager, sort, toggle, setSort })}</>;
}
