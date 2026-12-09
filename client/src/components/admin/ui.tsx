import React from 'react';
import { AlertTriangle, CheckCircle2, CircleHelp, Loader2, XCircle } from 'lucide-react';

export type HealthStatus = 'healthy' | 'degraded' | 'unavailable' | 'unknown';

const STATUS_STYLE: Record<HealthStatus, { label: string; className: string; Icon: React.FC<{ className?: string }> }> = {
  healthy: { label: 'Healthy', className: 'bg-brand-accent/12 text-brand-accent-ink border-brand-accent/35', Icon: CheckCircle2 },
  degraded: { label: 'Degraded', className: 'bg-amber-500/15 text-amber-800 border-amber-600/35', Icon: AlertTriangle },
  unavailable: { label: 'Unavailable', className: 'bg-rose-600/12 text-rose-700 border-rose-600/35', Icon: XCircle },
  unknown: { label: 'Unknown', className: 'bg-[#EAE3D5] text-[#4A433C] border-[#CFC4B2]', Icon: CircleHelp },
};

/** Health status pill. Status always comes from a measured check, never from configuration alone. */
export const StatusBadge: React.FC<{ status: HealthStatus | string; title?: string }> = ({ status, title }) => {
  const style = STATUS_STYLE[(status as HealthStatus)] || STATUS_STYLE.unknown;
  const { Icon } = style;
  return (
    <span title={title} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${style.className}`}>
      <Icon className="w-3.5 h-3.5" /> {style.label}
    </span>
  );
};

export const Panel: React.FC<{ title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string }> = ({
  title,
  actions,
  children,
  className = '',
}) => (
  <section className={`p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-3 ${className}`}>
    {(title || actions) && (
      <div className="flex flex-wrap items-center justify-between gap-2">
        {title && <h3 className="text-sm font-bold text-[#17151B] flex items-center gap-2">{title}</h3>}
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    )}
    {children}
  </section>
);

export const Loading: React.FC<{ label: string }> = ({ label }) => (
  <div className="p-10 flex justify-center items-center text-xs text-[#6A6158]">
    <Loader2 className="w-4 h-4 animate-spin mr-2" /> {label}
  </div>
);

export const ErrorNote: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div role="alert" className="p-3 rounded-xl bg-rose-600/10 border border-rose-600/30 text-xs text-rose-700 flex items-center justify-between gap-3">
    <span className="flex items-center gap-1.5">
      <AlertTriangle className="w-4 h-4 shrink-0" /> {message}
    </span>
    {onRetry && (
      <button onClick={onRetry} className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold cursor-pointer">
        Retry
      </button>
    )}
  </div>
);

export const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="p-6 text-center text-xs text-[#6A6158] rounded-xl border border-dashed border-[#CFC4B2]">{children}</div>
);

export const Button: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger'; busy?: boolean }> = ({
  variant = 'secondary',
  busy,
  children,
  className = '',
  disabled,
  ...rest
}) => {
  const styles = {
    primary: 'bg-brand-accent text-brand-accent-on hover:bg-brand-ink',
    secondary: 'bg-transparent text-brand-accent border border-brand-accent hover:bg-brand hover:text-brand-ink',
    danger: 'bg-brand-accent text-brand-accent-on hover:bg-brand-ink',
  }[variant];
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${styles} ${className}`}
    >
      {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
      {children}
    </button>
  );
};

export const inputClass = 'px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B] focus:outline-none focus:border-brand';

/** Timestamps from the API are UTC ("2026-12-08 10:00:00" or ISO). Show them in the viewer's local time. */
export function formatTime(value?: string | null): string {
  if (!value) return '—';
  const iso = /[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function formatDuration(seconds?: number | null): string {
  if (seconds == null) return '—';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

/**
 * Load a JSON endpoint with loading / error state and a reload function.
 * With refreshMs, the data is re-fetched in the background on that interval while the browser tab is visible
 * (and once immediately when the tab becomes visible again). Background refreshes do not show a spinner, and a
 * failed one keeps the last good data on screen with the error shown beside it.
 */
export function useApi<T>(loader: () => Promise<T>, deps: React.DependencyList = [], refreshMs?: number) {
  const [data, setData] = React.useState<T | null>(null);
  const [error, setError] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [updatedAt, setUpdatedAt] = React.useState<Date | null>(null);
  const inFlight = React.useRef(false);

  const fetchData = React.useCallback(async (silent: boolean) => {
    if (inFlight.current && silent) return;
    inFlight.current = true;
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      setData(await loader());
      setUpdatedAt(new Date());
      if (silent) setError('');
    } catch (err: any) {
      setError(err?.message || 'Request failed.');
    } finally {
      inFlight.current = false;
      if (!silent) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const reload = React.useCallback(() => fetchData(false), [fetchData]);

  React.useEffect(() => {
    reload();
  }, [reload]);

  React.useEffect(() => {
    if (!refreshMs) return;
    const tick = () => {
      if (document.visibilityState === 'visible') fetchData(true);
    };
    const timer = window.setInterval(tick, refreshMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [fetchData, refreshMs]);

  return { data, setData, error, loading, reload, updatedAt };
}

/** "Live • updated 14:02:31" marker for auto-refreshing panels. */
export const LiveIndicator: React.FC<{ updatedAt: Date | null; everySeconds: number }> = ({ updatedAt, everySeconds }) => (
  <span className="inline-flex items-center gap-1.5 text-[11px] text-[#6A6158]" title={`Refreshes every ${everySeconds}s while this tab is open`}>
    <span className="w-1.5 h-1.5 rounded-full bg-brand-accent animate-pulse" />
    Live{updatedAt ? ` • updated ${updatedAt.toLocaleTimeString()}` : ''}
  </span>
);
