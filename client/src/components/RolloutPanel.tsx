'use client';

import React, { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

const card = 'p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2';
const STAGES: Record<string, string> = { not_started: 'Not started', configuring: 'Configuring', pilot_ready: 'Ready for pilot', rollout_ready: 'Ready for rollout' };

/** Go-live readiness of each college, and (platform admin only) which secrets are set, shared, or too short. Names and verdicts only, never a key. */
export const RolloutPanel: React.FC<{ platform?: boolean; onMessage?: (m: string) => void }> = ({ platform = false, onMessage }) => {
  const [data, setData] = useState<any>(null);
  const [keys, setKeys] = useState<any>(null);
  useEffect(() => {
    (async () => {
      try {
        setData(await apiRequest<any>(platform ? '/api/main-admin/rollout' : '/api/university/rollout'));
        if (platform) setKeys(await apiRequest<any>('/api/main-admin/security/keys'));
      } catch (e: any) { onMessage?.(e.message); }
    })();
  }, [platform]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <div className={card}>Loading rollout status…</div>;
  return (
    <div className="space-y-4">
      <div className={card}>
        <b className="text-sm text-[#17151B]">Rollout readiness</b>
        <div className="flex flex-wrap gap-3 text-[#4A433C]">{Object.entries(data.byStage).map(([k, n]) => <span key={k}>{STAGES[k]}: <b>{n as number}</b></span>)}</div>
        {data.colleges.map((c: any) => (
          <details key={c.collegeId} className="border-t border-[#DFD7C8] pt-2">
            <summary className="cursor-pointer"><b>{c.college}</b> · {STAGES[c.stage]} · {c.requiredDone}/{c.requiredTotal} required steps</summary>
            <ul className="mt-1 space-y-1">{c.checks.map((x: any) => (
              <li key={x.key} className={x.ok ? 'text-[#4A433C]' : 'text-amber-800'}>{x.ok ? '✓' : '✗'} {x.label}{x.required ? '' : ' (recommended)'}{x.detail ? ` — ${x.detail}` : ''}{x.action ? `. ${x.action}` : ''}</li>
            ))}</ul>
          </details>
        ))}
      </div>
      {keys && (
        <div className={card}>
          <b className="text-sm text-[#17151B]">Key separation {keys.separated ? '· each purpose has its own key' : '· needs attention'}</b>
          <div className="text-[#6A6158]">Rate limits: {keys.rateLimits.enabled ? 'on' : 'off'} · per minute: public {keys.rateLimits.perMinute.public}, AI {keys.rateLimits.perMinute.ai}, signed-in {keys.rateLimits.perMinute.api} · counted in {keys.rateLimits.store}</div>
          <table className="w-full text-left"><thead><tr className="text-[#6A6158]"><th>Setting</th><th>Purpose</th><th>Set</th></tr></thead>
            <tbody>{keys.keys.map((k: any) => <tr key={k.name} className="border-t border-[#DFD7C8]"><td>{k.name}</td><td>{k.purpose}</td><td>{k.set ? (k.longEnough ? 'yes' : 'too short') : 'no'}</td></tr>)}</tbody></table>
          {keys.findings.map((f: any, i: number) => <div key={i} className="text-amber-800"><b>{f.severity}</b> · {f.title}. <span className="text-[#6A6158]">{f.detail}</span></div>)}
        </div>
      )}
    </div>
  );
};
