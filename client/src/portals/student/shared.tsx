import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Inbox, Loader2, RefreshCw } from 'lucide-react';
import { apiRequest } from '../../lib/api';

export { Pill, StatusPill, Kpi, Segmented, Field, Modal, FormError, Meter, Table, Th, Td, fmtDate, relative, statusTone } from '../mentor/ui';
export type { Tone } from '../mentor/ui';

/** Props every student page receives from the portal shell. */
export interface StudentPageProps {
  onToast: (message: string) => void;
  onNavigate: (page: string) => void;
}

/** Loads one student endpoint; `reload` re-fetches after a change. Errors are shown, never swallowed. */
export function useStudentApi<T = any>(path: string | null, deps: React.DependencyList = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    setError('');
    try {
      setData(await apiRequest<T>(path));
    } catch (err: any) {
      setError(err?.message || 'Could not load this page.');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload, setData };
}

export const Card: React.FC<{ title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; subtitle?: React.ReactNode }> = ({
  title,
  actions,
  children,
  className = '',
  subtitle,
}) => (
  <section className={`p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3 ${className}`}>
    {(title || actions) && (
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          {title && <h3 className="text-sm font-semibold text-[#17151B]">{title}</h3>}
          {subtitle && <div className="text-[11px] text-[#6A6158] mt-0.5">{subtitle}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    )}
    {children}
  </section>
);

export const Empty: React.FC<{ children: React.ReactNode; action?: React.ReactNode }> = ({ children, action }) => (
  <div className="p-6 rounded-xl border border-dashed border-[#CFC4B2] text-center text-xs text-[#6A6158] space-y-2">
    <Inbox className="w-5 h-5 mx-auto text-[#A89E90]" />
    <div>{children}</div>
    {action}
  </div>
);

export const PageState: React.FC<{ loading: boolean; error: string; onRetry: () => void; label?: string }> = ({ loading, error, onRetry, label }) => {
  if (error)
    return (
      <div role="alert" className="p-4 rounded-2xl bg-rose-600/10 border border-rose-600/30 text-xs text-rose-700 flex items-center justify-between gap-3">
        <span className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" /> {error}
        </span>
        <button onClick={onRetry} className="px-3 py-1.5 rounded-lg bg-[#FFFAF4] border border-rose-600/30 font-semibold cursor-pointer flex items-center gap-1">
          <RefreshCw className="w-3.5 h-3.5" /> Retry
        </button>
      </div>
    );
  if (loading)
    return (
      <div className="p-10 flex items-center justify-center gap-2 text-xs text-[#6A6158]">
        <Loader2 className="w-4 h-4 animate-spin text-brand-ink" /> Loading {label || ''}…
      </div>
    );
  return null;
};

export const Btn: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger'; busy?: boolean }> = ({
  variant = 'secondary',
  busy,
  children,
  className = '',
  disabled,
  ...rest
}) => {
  const tone =
    variant === 'primary'
      ? 'bg-brand hover:bg-brand-strong text-brand-on'
      : variant === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700 text-white'
      : 'bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[#17151B]';
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${tone} ${className}`}
    >
      {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
      {children}
    </button>
  );
};

export const inputCls = 'w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B] focus:outline-none focus:border-brand';

/** Never print null/undefined/"None" in the UI. */
export function show(value: any, fallback = '—'): string {
  if (value === null || value === undefined) return fallback;
  const s = String(value).trim();
  return !s || /^(none|null|undefined|nan)$/i.test(s) ? fallback : s;
}

export function pct(value: any): string {
  return value === null || value === undefined || Number.isNaN(Number(value)) ? '—' : `${Math.round(Number(value) * 10) / 10}%`;
}

/** Categorical chart colours in fixed order (validated: CVD/normal-vision separation pass on #FFFAF4; low contrast, so
 *  multi-series charts always carry a legend and a table view). */
export const SERIES = ['var(--accent)', 'var(--status-warning)', 'var(--status-success)', 'var(--skill-evidence)'];
