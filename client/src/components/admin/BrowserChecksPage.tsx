import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleSlash, FileUp, Globe, MonitorSmartphone, Terminal, XCircle } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, formatTime, inputClass, useApi } from './ui';

const CELL: Record<string, { label: string; className: string; Icon: React.FC<{ className?: string }> }> = {
  passed: { label: 'Passed', className: 'bg-brand-accent/12 text-brand-accent-ink border-brand-accent/35', Icon: CheckCircle2 },
  flaky: { label: 'Passed on retry', className: 'bg-amber-500/15 text-amber-800 border-amber-600/35', Icon: AlertTriangle },
  partial: { label: 'Some failed', className: 'bg-amber-500/15 text-amber-800 border-amber-600/35', Icon: AlertTriangle },
  failed: { label: 'Failed', className: 'bg-rose-600/12 text-rose-700 border-rose-600/35', Icon: XCircle },
  'not-run': { label: 'Not run', className: 'bg-[#EAE3D5] text-[#6A6158] border-[#CFC4B2]', Icon: CircleSlash },
};
const SUPPORTED = ['Chrome', 'Edge', 'Firefox', 'Safari'];

/**
 * Browser compatibility: the automated cross-browser checks (client/e2e, one row per browser and screen size, one column
 * per QA area) next to what real users' browsers report: which browsers they use and the JavaScript errors they hit.
 */
export const BrowserChecksPage: React.FC = () => {
  const data = useApi<any>(() => apiRequest('/api/main-admin/browser-checks'), [], 60000);
  const [runId, setRunId] = useState<number | null>(null);
  const run = useApi<any>(() => (runId ? apiRequest(`/api/main-admin/browser-checks/runs/${runId}`) : Promise.resolve(null)), [runId]);
  const [cell, setCell] = useState<{ project: string; area: string } | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [importing, setImporting] = useState(false);

  if (data.loading && !data.data) return <Loading label="Loading browser checks..." />;
  if (data.error && !data.data) return <ErrorNote message={data.error} onRetry={data.reload} />;
  const d = data.data;
  const shown = (runId && run.data) || d.latestRun;

  const importFile = async (file: File) => {
    setImporting(true);
    setNotice(null);
    try {
      const parsed = JSON.parse(await file.text());
      const res = await apiRequest('/api/main-admin/browser-checks/runs', { method: 'POST', body: JSON.stringify(parsed) });
      setNotice({ ok: true, text: `Imported run #${res.id}: ${res.passed} passed, ${res.failed} failed of ${res.total}.` });
      setRunId(null);
      data.reload();
    } catch (err: any) {
      setNotice({ ok: false, text: err instanceof SyntaxError ? 'That file is not valid JSON.' : err.message });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-5">
      {notice && (notice.ok ? <div role="status" className="text-xs px-3 py-2 rounded-lg bg-brand-accent/10 text-brand-accent-ink">{notice.text}</div> : <ErrorNote message={notice.text} />)}

      <Panel
        title={
          <>
            <MonitorSmartphone className="w-4 h-4 text-brand-ink" /> Automated cross-browser checks
          </>
        }
        actions={
          <>
            {d.runs.length > 1 && (
              <select
                aria-label="Test run"
                value={runId ?? ''}
                onChange={(e) => {
                  setRunId(e.target.value ? Number(e.target.value) : null);
                  setCell(null);
                }}
                className={inputClass}
              >
                <option value="">Latest run</option>
                {d.runs.slice(1).map((r: any) => (
                  <option key={r.id} value={r.id}>
                    #{r.id} • {formatTime(r.finishedAt)} • {r.failed ? `${r.failed} failed` : 'all passed'}
                  </option>
                ))}
              </select>
            )}
            <label className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#F3EFE7] border border-[#CFC4B2] hover:border-brand ${importing ? 'opacity-60' : 'cursor-pointer'}`}>
              <FileUp className="w-3.5 h-3.5" /> {importing ? 'Importing...' : 'Import results file'}
              <input
                type="file"
                accept=".json,application/json"
                className="hidden"
                disabled={importing}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) importFile(file);
                }}
              />
            </label>
          </>
        }
      >
        {!shown ? (
          <Empty>No automated run yet. Run the browser checks (below) and they appear here.</Empty>
        ) : runId && run.loading ? (
          <Loading label="Loading run..." />
        ) : (
          <>
            <RunSummary run={shown} />
            <Matrix run={shown} areas={d.areas} targets={d.targets} selected={cell} onSelect={setCell} />
            {cell && <CellDetail run={shown} cell={cell} onClose={() => setCell(null)} />}
          </>
        )}
        <HowToRun />
      </Panel>

      <RealUsers realUsers={d.realUsers} />
      <ErrorReports errors={d.errors} days={d.realUsers.days} onChanged={data.reload} />
    </div>
  );
};

const RunSummary: React.FC<{ run: any }> = ({ run }) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#4A433C]">
    <span className="font-semibold text-[#17151B]">Run #{run.id}</span>
    <span>{formatTime(run.finishedAt)}</span>
    {run.commit && <span className="font-mono">commit {String(run.commit).slice(0, 7)}</span>}
    <span className="text-brand-accent-ink font-semibold">{run.passed} passed</span>
    {run.failed > 0 && <span className="text-rose-700 font-semibold">{run.failed} failed</span>}
    {run.flaky > 0 && <span className="text-amber-800">{run.flaky} passed on retry</span>}
    {run.skipped > 0 && <span>{run.skipped} skipped</span>}
    {run.uploadedBy && <span className="text-[#6A6158]">uploaded by {run.uploadedBy}</span>}
  </div>
);

const Matrix: React.FC<{ run: any; areas: string[]; targets: any[]; selected: any; onSelect: (c: any) => void }> = ({
  run,
  areas,
  targets,
  selected,
  onSelect,
}) => {
  const rows = useMemo(() => {
    const byProject = Object.fromEntries(run.matrix.map((r: any) => [r.project, r]));
    const known = targets.map((t) => byProject[t.project] || { ...t, cells: {}, missing: true });
    return [...known, ...run.matrix.filter((r: any) => !targets.some((t) => t.project === r.project))];
  }, [run, targets]);
  const columns = [...areas, ...Array.from(new Set(run.matrix.flatMap((r: any) => Object.keys(r.cells)))).filter((a: any) => !areas.includes(a))] as string[];

  return (
    <div className="overflow-x-auto rounded-xl border border-[#DFD7C8]">
      <table className="w-full text-xs" aria-label="Browser compatibility matrix">
        <thead className="bg-[#F3EFE7] text-[#6A6158]">
          <tr>
            <th className="px-3 py-2 text-left sticky left-0 bg-[#F3EFE7] min-w-40">Browser</th>
            {columns.map((a) => (
              <th key={a} className="px-2 py-2 text-left font-semibold min-w-24 align-bottom">
                {a}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#DFD7C8] bg-[#FFFAF4]">
          {rows.map((r: any) => (
            <tr key={r.project}>
              <th scope="row" className="px-3 py-2 text-left sticky left-0 bg-[#FFFAF4] font-semibold text-[#17151B]">
                {r.label}
                <div className="text-[10px] font-normal text-[#6A6158]">
                  {r.missing ? 'not in this run' : `${r.device}${r.browserVersion ? ` • v${r.browserVersion}` : ''}`}
                </div>
              </th>
              {columns.map((area) => {
                const c = r.cells[area];
                const style = CELL[c?.status || 'not-run'];
                const isSelected = selected?.project === r.project && selected?.area === area;
                return (
                  <td key={area} className="px-2 py-2">
                    <button
                      type="button"
                      disabled={!c}
                      onClick={() => onSelect(isSelected ? null : { project: r.project, area })}
                      title={c ? `${c.passed} passed, ${c.failed} failed${c.flaky ? `, ${c.flaky} on retry` : ''}` : 'Not run'}
                      aria-label={`${r.label}, ${area}: ${style.label}`}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap enabled:cursor-pointer ${style.className} ${isSelected ? 'ring-2 ring-brand' : ''}`}
                    >
                      <style.Icon className="w-3.5 h-3.5" />
                      {c ? `${c.passed + c.flaky}/${c.passed + c.flaky + c.failed}` : '—'}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const CellDetail: React.FC<{ run: any; cell: { project: string; area: string }; onClose: () => void }> = ({ run, cell, onClose }) => {
  const row = run.matrix.find((r: any) => r.project === cell.project);
  const tests = row?.cells[cell.area]?.tests || [];
  return (
    <div className="p-4 rounded-xl border border-[#DFD7C8] bg-[#F3EFE7] space-y-2">
      <div className="flex justify-between items-center gap-2">
        <div className="text-xs font-bold text-[#17151B]">
          {row?.label} • {cell.area}
        </div>
        <Button onClick={onClose}>Close</Button>
      </div>
      {tests.map((t: any, i: number) => {
        const style = CELL[t.status === 'timedOut' || t.status === 'interrupted' ? 'failed' : t.status] || CELL['not-run'];
        return (
          <div key={i} className="p-2.5 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${style.className}`}>
                <style.Icon className="w-3 h-3" /> {t.status}
              </span>
              <span className="font-semibold text-[#17151B]">{t.title}</span>
              <span className="text-[#6A6158]">{(t.durationMs / 1000).toFixed(1)}s</span>
            </div>
            {t.error && <pre className="whitespace-pre-wrap break-words text-[11px] text-rose-700 bg-rose-600/5 p-2 rounded">{t.error}</pre>}
            {t.consoleErrors?.length > 0 && (
              <div className="text-[11px] text-[#4A433C]">
                <div className="font-semibold">Browser console errors during this test:</div>
                <ul className="list-disc pl-5">
                  {t.consoleErrors.map((c: string, j: number) => (
                    <li key={j} className="break-words font-mono">
                      {c}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

const HowToRun: React.FC = () => (
  <details className="text-xs text-[#4A433C]">
    <summary className="cursor-pointer font-semibold flex items-center gap-1.5">
      <Terminal className="w-3.5 h-3.5" /> How to run the browser checks
    </summary>
    <div className="mt-2 space-y-2">
      <p>
        From the <code>client</code> folder, run the suite in every supported browser (Chrome, Edge, Firefox, Safari&apos;s WebKit engine,
        plus phone and tablet sizes). It starts its own API and web server on a throwaway database.
      </p>
      <pre className="p-2.5 rounded-lg bg-[#17151B] text-[#F3EFE7] overflow-x-auto">npx playwright install chromium firefox webkit{'\n'}npm run test:browsers</pre>
      <p>
        The results are written to <code>client/test-results/browser-checks.json</code>; import that file here. To upload automatically
        instead, set <code>BROWSER_CHECKS_API</code> (this platform&apos;s address), <code>BROWSER_CHECKS_EMAIL</code> and{' '}
        <code>BROWSER_CHECKS_PASSWORD</code> (a Main Admin account) before running.
      </p>
    </div>
  </details>
);

const RealUsers: React.FC<{ realUsers: any }> = ({ realUsers }) => (
  <Panel
    title={
      <>
        <Globe className="w-4 h-4 text-brand-ink" /> Browsers in use (last {realUsers.days} days)
      </>
    }
    actions={<span className="text-[11px] text-[#6A6158]">{realUsers.totalVisits} visits</span>}
  >
    {realUsers.browsers.length === 0 ? (
      <Empty>No visits recorded yet. Production builds report the browser once per visit.</Empty>
    ) : (
      <div className="space-y-2.5">
        {realUsers.browsers.map((b: any) => (
          <div key={b.browser} className="grid grid-cols-1 md:grid-cols-[10rem_1fr_auto] gap-x-4 gap-y-1 items-center text-xs">
            <div className="font-semibold text-[#17151B] flex items-center gap-1.5">
              {b.browser}
              {!SUPPORTED.includes(b.browser) && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 text-[10px] font-semibold" title="Not covered by the automated checks">
                  untested
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex-1 h-2 rounded-full bg-[#EAE3D5] overflow-hidden" role="img" aria-label={`${b.share}% of visits`}>
                <div className="h-full bg-brand" style={{ width: `${b.share}%` }} />
              </div>
              <span className="w-12 text-right font-semibold">{b.share}%</span>
            </div>
            <div className="text-[11px] text-[#6A6158]">
              {Object.entries(b.devices)
                .map(([k, n]) => `${k} ${n}`)
                .join(' • ')}{' '}
              • versions {b.versions.map((v: any) => v.version).join(', ')}
              {b.openErrors > 0 && <span className="ml-2 text-rose-700 font-semibold">{b.openErrors} errors</span>}
            </div>
          </div>
        ))}
      </div>
    )}
  </Panel>
);

const ErrorReports: React.FC<{ errors: any[]; days: number; onChanged: () => void }> = ({ errors, days, onChanged }) => {
  const [browser, setBrowser] = useState('');
  const [showResolved, setShowResolved] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState('');
  const browsers = Array.from(new Set(errors.map((e) => e.browser))).sort();
  const shown = errors.filter((e) => (!browser || e.browser === browser) && (showResolved || !e.resolvedAt));

  const resolve = async (id: number) => {
    setBusy(id);
    setError('');
    try {
      await apiRequest(`/api/main-admin/browser-checks/errors/${id}/resolve`, { method: 'POST' });
      onChanged();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Panel
      title={
        <>
          <AlertTriangle className="w-4 h-4 text-brand-ink" /> Browser console errors from real users (last {days} days)
        </>
      }
      actions={
        <>
          <select aria-label="Filter by browser" value={browser} onChange={(e) => setBrowser(e.target.value)} className={inputClass}>
            <option value="">All browsers</option>
            {browsers.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs text-[#4A433C] cursor-pointer">
            <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} /> Show resolved
          </label>
        </>
      }
    >
      {error && <ErrorNote message={error} />}
      {shown.length === 0 ? (
        <Empty>{errors.length ? 'No open errors match.' : 'No browser errors reported.'}</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#DFD7C8]">
          <table className="w-full text-xs">
            <thead className="bg-[#F3EFE7] text-[#6A6158] text-left">
              <tr>
                <th className="px-3 py-2">Error</th>
                <th className="px-3 py-2">Browser</th>
                <th className="px-3 py-2">Page</th>
                <th className="px-3 py-2 text-right">Count</th>
                <th className="px-3 py-2">Last seen</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DFD7C8] bg-[#FFFAF4]">
              {shown.map((e) => (
                <tr key={e.id} className={e.resolvedAt ? 'opacity-60' : ''}>
                  <td className="px-3 py-2 max-w-md">
                    <div className="font-mono break-words text-[#17151B]">{e.message}</div>
                    <div className="text-[10px] text-[#6A6158]">
                      {e.kind}
                      {e.source ? ` • ${e.source}` : ''}
                      {e.role ? ` • ${e.role.replace(/_/g, ' ')}` : ' • signed out'}
                      {e.collegeId ? ` • college #${e.collegeId}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {e.browser} {e.browserVersion}
                    <div className="text-[10px] text-[#6A6158]">
                      {e.os} • {e.device}
                    </div>
                  </td>
                  <td className="px-3 py-2 font-mono">{e.page || '—'}</td>
                  <td className="px-3 py-2 text-right font-semibold">{e.occurrences}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {formatTime(e.lastSeen)}
                    <div className="text-[10px] text-[#6A6158]">first {formatTime(e.firstSeen)}</div>
                  </td>
                  <td className="px-3 py-2">
                    {e.resolvedAt ? (
                      <span className="text-[11px] text-[#6A6158]">Resolved</span>
                    ) : (
                      <Button busy={busy === e.id} onClick={() => resolve(e.id)} title="Hide until it happens again">
                        Mark fixed
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
};
