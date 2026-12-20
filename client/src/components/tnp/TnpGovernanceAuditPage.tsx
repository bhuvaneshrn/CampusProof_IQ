import React, { useEffect, useState } from 'react';
import { TnpCommonProps } from './types';
import { apiRequest } from '../../lib/api';

export const TnpGovernanceAuditPage: React.FC<TnpCommonProps> = ({
  workspace,
}) => {
  const [subTab, setSubTab] = useState<'privacy' | 'flight_recorder' | 'ai_logs' | 'audit'>('privacy');
  const [gov, setGov] = useState<any>(null);
  const [govError, setGovError] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [flightEvents, setFlightEvents] = useState<any[]>([]);

  const students = workspace.students || [];

  useEffect(() => {
    apiRequest('/api/tnp/governance')
      .then((res) => setGov(res))
      .catch((e: any) => {
        setGov(null);
        setGovError(e?.message || 'Could not load governance data.');
      });
  }, []);

  const loadFlightRecorder = async (sid: string) => {
    setSelectedStudentId(sid);
    if (!sid) {
      setFlightEvents([]);
      return;
    }
    try {
      const res = await apiRequest(`/api/tnp/students/${sid}/flight-recorder`);
      setFlightEvents(res?.events || []);
    } catch {
      setFlightEvents([]);
    }
  };

  const consent = gov?.consentSummary || workspace.consentSummary || {};
  const chain = gov?.hashChain;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1 border-b border-[var(--border)]">
        {[
          { id: 'privacy', label: 'Privacy & consent' },
          { id: 'flight_recorder', label: 'Student timeline' },
          { id: 'ai_logs', label: 'AI activity' },
          { id: 'audit', label: 'Audit trail' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id as any)}
            className="tab-line" data-active={subTab === t.id}
          >
            {t.label}
          </button>
        ))}
      </div>

      {govError && (
        <p className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-500">{govError}</p>
      )}

      {subTab === 'privacy' && (
        <div className="space-y-4 text-xs">
          <p className="text-[var(--text-muted)]">
            <strong className="text-[var(--text-main)]">{consent.recruiterVisible ?? 0}</strong> visible to recruiters ·{' '}
            <strong className="text-[var(--text-main)]">{consent.withdrawnCount ?? 0}</strong> withdrawn ·{' '}
            <strong className="text-[var(--text-main)]">{consent.aiProcessingEnabled ?? consent.aiEnabled ?? 0}</strong> AI profiling on
          </p>

          <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border)] bg-[var(--bg-main)] text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Student</th>
                  <th className="px-4 py-2.5 font-medium">Recruiter visibility</th>
                  <th className="px-4 py-2.5 font-medium">AI profiling</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {(gov?.consentRows || []).map((row: any) => (
                  <tr key={row.studentId}>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[var(--text-main)]">{row.name}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{row.branch}</div>
                    </td>
                    <td className="px-4 py-2.5">{row.recruiterVisibility ? 'Consented' : 'Withdrawn'}</td>
                    <td className="px-4 py-2.5">{row.aiProcessing ? 'Enabled' : 'Disabled'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'flight_recorder' && (
        <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[var(--text-muted)]">
                Every verification, drive stage, appeal and audit event for one student, in order.
              </p>
            </div>
            <select
              value={selectedStudentId}
              onChange={(e) => loadFlightRecorder(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            >
              <option value="">Select a student</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.branch} · {s.roll_no})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            {flightEvents.map((ev, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2"
              >
                <div>
                  <span className="font-semibold text-[var(--text-main)]">{ev.title}</span>
                  <span className="ml-2 text-[var(--text-muted)]">
                    {[ev.category, ev.actor].filter(Boolean).join(' · ')}
                  </span>
                </div>
                <span className="text-[var(--text-muted)]">{String(ev.timestamp || '').slice(0, 10)}</span>
              </div>
            ))}
            {selectedStudentId && flightEvents.length === 0 && (
              <p className="text-[var(--text-muted)]">No events recorded for this student.</p>
            )}
          </div>
        </div>
      )}

      {subTab === 'ai_logs' && (
        <div className="space-y-2 text-xs">
          {(gov?.aiAutomationLogs || workspace.aiApprovals || []).slice(0, 50).map((a: any) => (
            <div key={a.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3.5">
              <div className="flex justify-between">
                <span className="font-semibold text-[var(--text-main)]">
                  {a.student_name} · {a.action_type || a.title}
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">{a.status}</span>
              </div>
              <p className="mt-1 text-[var(--text-muted)]">{a.reason || a.summary}</p>
            </div>
          ))}
        </div>
      )}

      {subTab === 'audit' && (
        <div className="space-y-4 text-xs">
          {chain && (
            <p className={chain.valid !== false ? 'text-emerald-500' : 'text-rose-500'}>
              {chain.valid !== false ? 'Audit chain verified, no tampering detected' : 'Tamper warning: audit chain mismatch'}
              {chain.checked != null ? ` · ${chain.checked} entries checked` : ''}
            </p>
          )}

          <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
            {(gov?.auditLogs || workspace.auditLogs || []).slice(0, 100).map((log: any) => (
              <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <div>
                  <span className="font-semibold text-[var(--text-main)]">{log.action}</span>
                  <span className="ml-2 text-[var(--text-muted)]">
                    {log.actor_name} · {log.actor_role}
                  </span>
                </div>
                <span className="text-[var(--text-muted)]">{String(log.created_at || '').slice(0, 16).replace('T', ' ')}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
