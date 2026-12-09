import React, { useState } from 'react';
import { Activity, Database, History, RefreshCw, ServerCrash } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, StatusBadge, formatDuration, formatTime, LiveIndicator, useApi } from './ui';

const HISTORY_COLORS: Record<string, string> = {
  healthy: 'bg-brand-accent',
  degraded: 'bg-amber-500',
  unavailable: 'bg-rose-600',
  unknown: 'bg-[#CFC4B2]',
};

/** System Health & DB: every value here comes from a live check run by the backend when the page loads. */
export const HealthPage: React.FC<{ compact?: boolean; onOpenConnectors?: () => void }> = ({ compact, onOpenConnectors }) => {
  const health = useApi<any>(() => apiRequest('/api/main-admin/health'), [], 30000);
  const history = useApi<any>(() => apiRequest('/api/main-admin/health/history?hours=168'), [health.data?.checkedAt]);
  const [running, setRunning] = useState(false);

  const rerun = async () => {
    setRunning(true);
    await health.reload();
    setRunning(false);
  };

  if (health.loading && !health.data) return <Loading label="Running live health checks..." />;
  if (health.error && !health.data) return <ErrorNote message={health.error} onRetry={health.reload} />;
  const h = health.data;
  const comps: any[] = h.components || [];
  const db = comps.find((c) => c.key === 'database');
  const api = comps.find((c) => c.key === 'api');

  return (
    <div className="space-y-5">
      <Panel
        title={
          <>
            <Activity className="w-4 h-4 text-brand-ink" /> Platform status <StatusBadge status={h.overall} />
          </>
        }
        actions={
          <>
            <LiveIndicator updatedAt={health.updatedAt} everySeconds={30} />
            <span className="text-[11px] text-[#6A6158]">Checked {formatTime(h.checkedAt)}</span>
            <Button onClick={rerun} busy={running}>
              <RefreshCw className="w-3.5 h-3.5" /> Run checks now
            </Button>
          </>
        }
      >
        {health.error && <ErrorNote message={health.error} />}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {comps.map((c) => (
            <div key={c.key} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#17151B]">{c.name}</span>
                <StatusBadge status={c.status} />
              </div>
              <div className="text-[11px] text-[#4A433C] leading-snug">{c.reason}</div>
              {c.latencyMs != null && <div className="text-[11px] text-[#6A6158]">Latency: {c.latencyMs} ms</div>}
            </div>
          ))}
        </div>
      </Panel>

      {!compact && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Panel title={<><Database className="w-4 h-4 text-brand-ink" /> Database connectivity</>}>
            <dl className="grid grid-cols-2 gap-y-1.5 text-xs">
              <dt className="text-[#6A6158]">Engine</dt>
              <dd className="font-semibold text-[#17151B]">{db?.engine || '—'}</dd>
              <dt className="text-[#6A6158]">Round-trip latency</dt>
              <dd className="font-semibold text-[#17151B]">{db?.latencyMs != null ? `${db.latencyMs} ms` : '—'}</dd>
              <dt className="text-[#6A6158]">Schema migration</dt>
              <dd className="font-semibold text-[#17151B]">{db?.migration || (db?.engine?.startsWith('sqlite') ? 'n/a (SQLite)' : '—')}</dd>
              <dt className="text-[#6A6158]">Connection pool</dt>
              <dd className="font-semibold text-[#17151B]">
                {db?.pool?.max ? `${db.pool.inUse ?? '?'} in use / ${db.pool.idle ?? '?'} idle / max ${db.pool.max}` : 'n/a'}
              </dd>
            </dl>
          </Panel>

          <Panel title={<><Activity className="w-4 h-4 text-brand-ink" /> API responses (last 15 minutes, this server process)</>}>
            <dl className="grid grid-cols-2 gap-y-1.5 text-xs">
              <dt className="text-[#6A6158]">Requests</dt>
              <dd className="font-semibold text-[#17151B]">{api?.traffic?.requests ?? '—'}</dd>
              <dt className="text-[#6A6158]">Server errors (5xx)</dt>
              <dd className="font-semibold text-[#17151B]">
                {api?.traffic?.errors5xx ?? '—'} {api?.traffic?.errorRatePct != null && `(${api.traffic.errorRatePct}%)`}
              </dd>
              <dt className="text-[#6A6158]">Latency p50 / p95</dt>
              <dd className="font-semibold text-[#17151B]">
                {api?.traffic?.p50Ms ?? '—'} ms / {api?.traffic?.p95Ms ?? '—'} ms
              </dd>
              <dt className="text-[#6A6158]">Process uptime</dt>
              <dd className="font-semibold text-[#17151B]">{formatDuration(api?.processUptimeSeconds)}</dd>
            </dl>
          </Panel>
        </div>
      )}

      {!compact && (
        <Panel title={<><History className="w-4 h-4 text-brand-ink" /> Uptime history (last 7 days)</>}>
          {history.error && <ErrorNote message={history.error} onRetry={history.reload} />}
          {history.data && history.data.snapshots.length === 0 && <Empty>No checks recorded yet.</Empty>}
          {history.data && history.data.snapshots.length > 0 && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                {Object.entries(history.data.availability as Record<string, any>).map(([key, v]) => (
                  <div key={key} className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
                    <div className="text-[11px] uppercase text-[#6A6158]">{key}</div>
                    <div className="text-lg font-bold text-[#17151B]">{v.availabilityPct}%</div>
                    <div className="text-[11px] text-[#6A6158]">
                      {v.up}/{v.checks} checks answered
                    </div>
                  </div>
                ))}
              </div>
              <div>
                <div className="text-[11px] text-[#6A6158] mb-1">Overall status per check (newest on the right)</div>
                <div className="flex flex-wrap gap-1" aria-label="Health check history">
                  {[...history.data.snapshots].reverse().slice(-120).map((s: any, i: number) => (
                    <span
                      key={i}
                      title={`${formatTime(s.at)}: ${s.overall}`}
                      className={`w-2.5 h-5 rounded-sm ${HISTORY_COLORS[s.overall] || HISTORY_COLORS.unknown}`}
                    />
                  ))}
                </div>
              </div>
              <p className="text-[11px] text-[#6A6158]">{history.data.note}</p>
            </>
          )}
        </Panel>
      )}

      {!compact && (
        <Panel title={<><ServerCrash className="w-4 h-4 text-brand-ink" /> Recent server errors</>}>
          {(h.recentErrors || []).length === 0 ? (
            <Empty>No server errors recorded by this API process.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[#6A6158]">
                  <tr>
                    <th className="py-2 pr-3">Time</th>
                    <th className="py-2 pr-3">Request</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Exception</th>
                    <th className="py-2 pr-3">Request ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DFD7C8]">
                  {h.recentErrors.map((e: any) => (
                    <tr key={e.requestId}>
                      <td className="py-2 pr-3 whitespace-nowrap">{formatTime(e.at)}</td>
                      <td className="py-2 pr-3 font-mono">
                        {e.method} {e.route}
                      </td>
                      <td className="py-2 pr-3 text-rose-700 font-semibold">{e.status}</td>
                      <td className="py-2 pr-3">{e.exceptionType || '—'}</td>
                      <td className="py-2 pr-3 font-mono text-[10px] text-[#6A6158]">{e.requestId}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      <Panel
        title="Integrations"
        actions={onOpenConnectors && <Button onClick={onOpenConnectors}>Manage connectors</Button>}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          {(h.integrations || []).map((c: any) => (
            <div key={c.id} className="p-2.5 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#17151B]">{c.name}</span>
              <StatusBadge status={c.status} title={c.statusReason} />
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
};
