import React from 'react';
import { AlertTriangle, CheckCircle2, CircleHelp, Loader2, XCircle } from 'lucide-react';
import { SharedEmpty, SharedError, SharedLoading, SharedPanel } from '../SharedUi';

export type HealthStatus = 'healthy' | 'degraded' | 'unavailable' | 'unknown';

const STATUS_STYLE: Record<HealthStatus, { label: string; className: string; Icon: React.FC<{ className?: string }> }> = {
  healthy: { label: 'Healthy', className: 'semantic-status-surface--success', Icon: CheckCircle2 },
  degraded: { label: 'Degraded', className: 'semantic-status-surface--warning', Icon: AlertTriangle },
  unavailable: { label: 'Unavailable', className: 'semantic-status-surface--error', Icon: XCircle },
  unknown: { label: 'Unknown', className: 'semantic-status-surface--neutral', Icon: CircleHelp },
};

/** Health status pill. Status always comes from a measured check, never from configuration alone. */
export const StatusBadge: React.FC<{ status: HealthStatus | string; title?: string }> = ({ status, title }) => {
  const style = STATUS_STYLE[(status as HealthStatus)] || STATUS_STYLE.unknown;
  const { Icon } = style;
  return (
    <span title={title} className={`semantic-status-label inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${style.className}`}>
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
  <SharedPanel title={title} actions={actions} className={className}>
    {children}
  </SharedPanel>
);

export const Loading: React.FC<{ label: string }> = ({ label }) => (
  <SharedLoading label={label} />
);

export const ErrorNote: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <SharedError message={message} onRetry={onRetry} />
);

export const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <SharedEmpty title={typeof children === 'string' ? children : 'Nothing to show'} />
);

export const Button: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'success' | 'danger' | 'warning' | 'ghost';
  size?: 'default' | 'compact';
  busy?: boolean;
}> = ({
  variant = 'secondary',
  size = 'default',
  busy,
  children,
  className = '',
  disabled,
  ...rest
}) => {
  const variantClass = {
    primary: 'ui-button--primary',
    secondary: 'ui-button--secondary',
    success: 'ui-button--success',
    danger: 'ui-button--danger',
    warning: 'ui-button--warning',
    ghost: 'ui-button--ghost',
  }[variant];
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`ui-button inline-flex items-center gap-1.5 rounded-lg font-semibold cursor-pointer ui-button-size--${size} ${variantClass} ${className}`}
    >
      {busy && <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin" />}
      {children}
    </button>
  );
};

export const inputClass = 'px-3 py-2 rounded-xl border focus:outline-none';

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
