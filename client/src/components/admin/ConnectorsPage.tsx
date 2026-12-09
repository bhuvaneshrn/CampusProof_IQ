import React, { useState } from 'react';
import { GitBranch, KeyRound, ListChecks, Plug, PlugZap, RefreshCw } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, StatusBadge, formatTime, inputClass, LiveIndicator, useApi } from './ui';

const CREDENTIAL_SOURCE: Record<string, string> = {
  console: 'Stored encrypted (set from this console)',
  environment: 'Deployment environment variable',
};

/** Dedicated integration management: one card per connector with live test, recovery and write-only credentials. */
export const ConnectorsPage: React.FC = () => {
  const list = useApi<any>(() => apiRequest('/api/main-admin/connectors'), [], 30000);
  const github = useApi<any>(() => apiRequest('/api/main-admin/github/monitor'), [], 60000);

  if (list.loading && !list.data) return <Loading label="Checking connectors..." />;
  if (list.error && !list.data) return <ErrorNote message={list.error} onRetry={list.reload} />;

  const replace = (updated: any) =>
    list.setData((prev: any) => ({ ...prev, connectors: prev.connectors.map((c: any) => (c.id === updated.id ? updated : c)) }));

  return (
    <div className="space-y-5">
      <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-[11px] text-[#4A433C]">
        Status is measured from real requests: the latest feature traffic and the tests run here. A connector is never shown
        as healthy just because a key is configured. Keys are write-only: once saved they are encrypted on the server and never
        shown again.
        <span className="block mt-1"><LiveIndicator updatedAt={list.updatedAt} everySeconds={30} /></span>
        {!list.data.credentialStorageAvailable && (
          <strong className="block mt-1 text-rose-700">
            MFA_ENCRYPTION_KEY is not set on the server, so keys cannot be stored from the console. Use environment variables.
          </strong>
        )}
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {list.data.connectors.map((c: any) => (
          <ConnectorCard
            key={c.id}
            connector={c}
            canStore={list.data.credentialStorageAvailable}
            onUpdated={(updated) => {
              replace(updated);
              if (updated.id === 'github') github.reload();
            }}
            extra={c.id === 'github' ? <GitHubSync monitor={github} /> : null}
          />
        ))}
      </div>
    </div>
  );
};

const ConnectorCard: React.FC<{ connector: any; canStore: boolean; onUpdated: (c: any) => void; extra?: React.ReactNode }> = ({
  connector: c,
  canStore,
  onUpdated,
  extra,
}) => {
  const [busy, setBusy] = useState<'' | 'test' | 'reconnect' | 'save' | 'remove'>('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [keyValue, setKeyValue] = useState('');
  const [showLog, setShowLog] = useState(false);
  const [events, setEvents] = useState<any[] | null>(null);

  const run = async (kind: typeof busy, request: () => Promise<any>, describe: (r: any) => { ok: boolean; text: string }) => {
    setBusy(kind);
    setMessage(null);
    try {
      const resp = await request();
      onUpdated(resp.connector);
      setMessage(describe(resp));
      if (showLog) loadEvents();
    } catch (err: any) {
      setMessage({ ok: false, text: err.message });
    } finally {
      setBusy('');
    }
  };

  const resultText = (verb: string) => (resp: any) =>
    resp.result.ok
      ? { ok: true, text: `${verb} succeeded in ${resp.result.latencyMs} ms.` }
      : { ok: false, text: `${verb} failed: ${resp.result.error || 'no response'}` };

  const loadEvents = async () => {
    try {
      setEvents((await apiRequest(`/api/main-admin/connectors/${c.id}/events?limit=30`)).events);
    } catch (err: any) {
      setMessage({ ok: false, text: err.message });
    }
  };

  return (
    <Panel
      title={
        <>
          <Plug className="w-4 h-4 text-brand-ink" /> {c.name} <StatusBadge status={c.status} />
        </>
      }
      actions={
        <>
          <Button busy={busy === 'test'} onClick={() => run('test', () => apiRequest(`/api/main-admin/connectors/${c.id}/test`, { method: 'POST' }), resultText('Test'))}>
            <PlugZap className="w-3.5 h-3.5" /> Test connection
          </Button>
          <Button busy={busy === 'reconnect'} onClick={() => run('reconnect', () => apiRequest(`/api/main-admin/connectors/${c.id}/reconnect`, { method: 'POST' }), resultText('Reconnect'))}>
            <RefreshCw className="w-3.5 h-3.5" /> Reconnect
          </Button>
        </>
      }
    >
      <p className="text-[11px] text-[#6A6158]">{c.purpose}</p>
      <div className="text-xs text-[#2D2824]">{c.statusReason}</div>
      {message && (
        <div role="status" className={`text-xs px-3 py-2 rounded-lg ${message.ok ? 'bg-brand-accent/10 text-brand-accent-ink' : 'bg-rose-600/10 text-rose-700'}`}>
          {message.text}
        </div>
      )}

      <dl className="grid grid-cols-2 gap-y-1.5 gap-x-3 text-xs">
        <dt className="text-[#6A6158]">Last successful connection</dt>
        <dd className="font-semibold text-[#17151B]">{formatTime(c.lastSuccessAt)}</dd>
        <dt className="text-[#6A6158]">Last response time</dt>
        <dd className="font-semibold text-[#17151B]">{c.lastLatencyMs != null ? `${c.lastLatencyMs} ms` : '—'}</dd>
        {c.model && (
          <>
            <dt className="text-[#6A6158]">Configured model</dt>
            <dd className="font-semibold text-[#17151B] font-mono">{c.model}</dd>
          </>
        )}
        {c.engine && (
          <>
            <dt className="text-[#6A6158]">Engine / pool</dt>
            <dd className="font-semibold text-[#17151B]">
              {c.engine}
              {c.pool?.max ? ` • ${c.pool.inUse ?? '?'} in use of ${c.pool.max}` : ''}
            </dd>
          </>
        )}
        <dt className="text-[#6A6158]">Usage (24 h)</dt>
        <dd className="font-semibold text-[#17151B]">
          {c.usage.requests24h} requests • {c.usage.failures24h} failed
          {c.usage.avgLatencyMs24h != null && ` • avg ${c.usage.avgLatencyMs24h} ms`}
        </dd>
        {c.rateLimit && (
          <>
            <dt className="text-[#6A6158]">Provider rate limit</dt>
            <dd className="font-semibold text-[#17151B]">
              {c.rateLimit.requestsRemaining ?? '?'} requests left
              {c.rateLimit.requestLimit ? ` of ${c.rateLimit.requestLimit}` : ''}
              {c.rateLimit.tokensRemaining ? ` • ${c.rateLimit.tokensRemaining} tokens left` : ''}
            </dd>
          </>
        )}
      </dl>

      {c.supportsCredential && (
        <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-2">
          <div className="text-xs font-semibold text-[#17151B] flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5 text-brand-ink" /> Credential ({c.credential.envName})
          </div>
          <div className="text-[11px] text-[#4A433C]">
            {c.credential.source ? CREDENTIAL_SOURCE[c.credential.source] : c.credential.optional ? 'Not set (optional)' : 'Not set'}
            {c.credential.source === 'console' && c.credential.updatedAt && ` • updated ${formatTime(c.credential.updatedAt)}`}
          </div>
          {canStore && (
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const value = keyValue;
                setKeyValue('');                               // never keep the secret in component state
                run('save', () => apiRequest(`/api/main-admin/connectors/${c.id}/credential`, { method: 'PUT', body: JSON.stringify({ value }) }),
                  (resp) => resp.result.ok
                    ? { ok: true, text: 'Credential saved and verified with the provider.' }
                    : { ok: false, text: `Credential saved, but the test failed: ${resp.result.error}` });
              }}
            >
              <input
                type="password"
                autoComplete="off"
                required
                minLength={8}
                value={keyValue}
                onChange={(e) => setKeyValue(e.target.value)}
                placeholder={c.credential.source ? 'Enter a new key to replace the current one' : 'Paste the key'}
                aria-label={`${c.name} credential`}
                className={`${inputClass} flex-1 min-w-[12rem]`}
              />
              <Button type="submit" variant="primary" busy={busy === 'save'}>
                Save & test
              </Button>
              {c.credential.source === 'console' && (
                <Button
                  type="button"
                  variant="danger"
                  busy={busy === 'remove'}
                  onClick={() => {
                    if (!window.confirm(`Remove the console-stored key for ${c.name}? The environment variable (if any) will be used instead.`)) return;
                    run('remove', () => apiRequest(`/api/main-admin/connectors/${c.id}/credential`, { method: 'DELETE' }),
                      () => ({ ok: true, text: 'Console key removed.' }));
                  }}
                >
                  Remove stored key
                </Button>
              )}
            </form>
          )}
        </div>
      )}

      {extra}

      {c.recentErrors.length > 0 && (
        <div className="space-y-1">
          <div className="text-xs font-semibold text-rose-700">Recent errors</div>
          {c.recentErrors.map((e: any) => (
            <div key={e.id} className="text-[11px] text-[#4A433C] flex gap-2">
              <span className="whitespace-nowrap text-[#6A6158]">{formatTime(e.at)}</span>
              <span className="truncate" title={e.error}>
                [{e.source}] {e.error}
              </span>
            </div>
          ))}
        </div>
      )}

      <div>
        <button
          onClick={() => {
            setShowLog(!showLog);
            if (!showLog) loadEvents();
          }}
          className="text-xs text-brand-ink font-semibold flex items-center gap-1 cursor-pointer"
        >
          <ListChecks className="w-3.5 h-3.5" /> {showLog ? 'Hide' : 'Show'} activity log
        </button>
        {showLog && (
          <div className="mt-2 max-h-56 overflow-y-auto rounded-lg border border-[#DFD7C8] divide-y divide-[#DFD7C8]">
            {events === null && <div className="p-2 text-[11px] text-[#6A6158]">Loading...</div>}
            {events?.length === 0 && <div className="p-2 text-[11px] text-[#6A6158]">No activity recorded.</div>}
            {events?.map((e) => (
              <div key={e.id} className="p-2 text-[11px] flex flex-wrap gap-x-3">
                <span className="text-[#6A6158] whitespace-nowrap">{formatTime(e.at)}</span>
                <span className={e.ok ? 'text-brand-accent-ink font-semibold' : 'text-rose-700 font-semibold'}>{e.ok ? 'OK' : 'FAILED'}</span>
                <span className="text-[#4A433C]">{e.source}</span>
                {e.statusCode && <span>HTTP {e.statusCode}</span>}
                {e.latencyMs != null && <span>{e.latencyMs} ms</span>}
                {e.error && <span className="text-rose-700 break-all">{e.error}</span>}
              </div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
};

const GitHubSync: React.FC<{ monitor: { data: any; error: string; reload: () => void } }> = ({ monitor }) => {
  if (monitor.error) return <ErrorNote message={monitor.error} onRetry={monitor.reload} />;
  if (!monitor.data) return null;
  const s = monitor.data.verificationSync;
  return (
    <div className="p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-1.5 text-xs">
      <div className="font-semibold text-[#17151B] flex items-center gap-1.5">
        <GitBranch className="w-3.5 h-3.5 text-brand-ink" /> Repository verification sync
        <StatusBadge status={s.repositoryEvidence === 0 ? 'unknown' : s.synchronised ? 'healthy' : 'degraded'} />
      </div>
      {s.repositoryEvidence === 0 ? (
        <Empty>No repository evidence has been submitted yet.</Empty>
      ) : (
        <div className="text-[#4A433C]">
          {s.analysed} of {s.repositoryEvidence} repository evidence items have stored analysis results
          {s.analysisFailed > 0 && `; ${s.analysisFailed} failed analysis`}
          {s.notAnalysed > 0 && `; ${s.notAnalysed} never analysed`}.
        </div>
      )}
      <div className="text-[#6A6158]">
        Last contribution verification: {formatTime(s.lastVerificationAt)} • {s.verificationsLast7Days} in the last 7 days
      </div>
    </div>
  );
};
