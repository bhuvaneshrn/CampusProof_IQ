import React from 'react';
import { KeyRound, ShieldAlert, ShieldCheck, Users } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { Button, Empty, ErrorNote, Loading, Panel, formatTime, LiveIndicator, useApi } from './ui';

/** Security posture computed from live data: MFA coverage, tenant integrity, failed MFA sign-ins and access denials. */
export const SecurityPage: React.FC = () => {
  const sec = useApi<any>(() => apiRequest('/api/main-admin/security'), [], 60000);
  if (sec.loading && !sec.data) return <Loading label="Checking security posture..." />;
  if (sec.error && !sec.data) return <ErrorNote message={sec.error} onRetry={sec.reload} />;
  const s = sec.data;
  const orphanTotal = Object.values(s.tenantIntegrity.rowsWithoutCollege as Record<string, number>).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-5">
      <Panel
        title={<><ShieldAlert className="w-4 h-4 text-brand-ink" /> Findings</>}
        actions={
          <>
            <LiveIndicator updatedAt={sec.updatedAt} everySeconds={60} />
            <span className="text-[11px] text-[#6A6158]">Checked {formatTime(s.checkedAt)}</span>
            <Button onClick={sec.reload} busy={sec.loading}>
              Re-check
            </Button>
          </>
        }
      >
        {s.findings.length === 0 ? (
          <div className="text-xs font-semibold text-brand-accent-ink flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4" /> No open findings.
          </div>
        ) : (
          <ul className="space-y-2">
            {s.findings.map((f: any, i: number) => (
              <li key={i} className="p-3 rounded-xl bg-rose-600/8 border border-rose-600/25 text-xs">
                <div className="font-semibold text-rose-700">{f.title}</div>
                <div className="text-[#4A433C]">{f.detail}</div>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[11px] text-[#6A6158]">{s.enforcement.tenantScoping}</p>
      </Panel>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Panel title={<><KeyRound className="w-4 h-4 text-brand-ink" /> Multi-factor authentication</>}>
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-900">
            <div className="font-semibold">Off platform-wide</div>
            <div>{s.mfa.detail}</div>
          </div>
          <p className="text-[11px] text-[#6A6158]">Failed password sign-ins appear under Access denials (401).</p>
        </Panel>

        <Panel title={<><Users className="w-4 h-4 text-brand-ink" /> Tenant data integrity</>}>
          <dl className="grid grid-cols-2 gap-y-1 text-xs">
            {Object.entries(s.tenantIntegrity.rowsWithoutCollege as Record<string, number>).map(([table, count]) => (
              <React.Fragment key={table}>
                <dt className="text-[#6A6158] font-mono">{table}</dt>
                <dd className={count ? 'text-rose-700 font-semibold' : 'text-brand-accent-ink'}>{count ? `${count} rows without a college` : 'OK'}</dd>
              </React.Fragment>
            ))}
          </dl>
          <div className="text-xs text-[#4A433C]">
            {orphanTotal === 0 && s.tenantIntegrity.accountsWithoutCollege.length === 0 && s.tenantIntegrity.profileTenantMismatches.length === 0
              ? 'Every college-scoped record and account belongs to exactly one tenant.'
              : `${s.tenantIntegrity.accountsWithoutCollege.length} college-scoped account(s) without a college; ${s.tenantIntegrity.profileTenantMismatches.length} profile/account tenant mismatch(es).`}
          </div>
        </Panel>
      </div>

      <div>
        <Panel title="Access denials (401 / 403)">
          <p className="text-[11px] text-[#6A6158]">{s.accessDenials.note}</p>
          {s.accessDenials.byRoute.length === 0 ? (
            <Empty>No denials since this server process started.</Empty>
          ) : (
            <ul className="text-xs divide-y divide-[#DFD7C8]">
              {s.accessDenials.byRoute.map((r: any) => (
                <li key={r.route} className="py-1.5 flex justify-between gap-2">
                  <span className="font-mono text-[11px] break-all">{r.route}</span>
                  <span className="font-semibold">{r.count}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
};
