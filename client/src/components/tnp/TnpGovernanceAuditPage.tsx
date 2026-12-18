import React, { useEffect, useState } from 'react';
import { Shield, Lock, History, Bot, CheckCircle2, AlertTriangle } from 'lucide-react';
import { TnpCommonProps } from './types';
import { apiRequest } from '../../lib/api';

export const TnpGovernanceAuditPage: React.FC<TnpCommonProps> = ({
  workspace,
}) => {
  const [subTab, setSubTab] = useState<'privacy' | 'flight_recorder' | 'ai_logs' | 'audit'>('privacy');
  const [gov, setGov] = useState<any>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [flightEvents, setFlightEvents] = useState<any[]>([]);

  const students = workspace.students || [];

  useEffect(() => {
    apiRequest('/api/tnp/governance')
      .then((res) => setGov(res))
      .catch(() => setGov(null));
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
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-3">
        {[
          { id: 'privacy', label: 'Privacy & Consent Firewall', icon: Lock },
          { id: 'flight_recorder', label: 'Placement Flight Recorder', icon: History },
          { id: 'ai_logs', label: 'AI Automation Log', icon: Bot },
          { id: 'audit', label: 'Immutable Audit Trail & Hash-Chain', icon: Shield },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as any)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                subTab === t.id
                  ? 'bg-[var(--accent)] text-white'
                  : 'border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-muted)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {subTab === 'privacy' && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
              <div className="text-[var(--text-muted)]">Recruiter Visible</div>
              <div className="mt-1 text-xl font-bold text-emerald-400">{consent.recruiterVisible ?? 0}</div>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
              <div className="text-[var(--text-muted)]">Consent Withdrawn</div>
              <div className="mt-1 text-xl font-bold text-rose-400">{consent.withdrawnCount ?? 0}</div>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
              <div className="text-[var(--text-muted)]">AI Processing Enabled</div>
              <div className="mt-1 text-xl font-bold text-blue-400">{consent.aiProcessingEnabled ?? consent.aiEnabled ?? 0}</div>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4">
              <div className="text-[var(--text-muted)]">Analytics Sharing</div>
              <div className="mt-1 text-xl font-bold text-[var(--text-main)]">{consent.analyticsEnabled ?? 0}</div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border)] bg-[var(--bg-main)] text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-2.5">Student</th>
                  <th className="px-4 py-2.5">Branch</th>
                  <th className="px-4 py-2.5">Recruiter Visibility</th>
                  <th className="px-4 py-2.5">AI Processing</th>
                  <th className="px-4 py-2.5">Analytics Sharing</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {(gov?.consentRows || []).map((row: any) => (
                  <tr key={row.studentId}>
                    <td className="px-4 py-2.5 font-medium text-[var(--text-main)]">{row.name}</td>
                    <td className="px-4 py-2.5 text-[var(--text-muted)]">{row.branch}</td>
                    <td className="px-4 py-2.5">{row.recruiterVisibility ? 'Consented' : 'Withdrawn'}</td>
                    <td className="px-4 py-2.5">{row.aiProcessing ? 'Enabled' : 'Disabled'}</td>
                    <td className="px-4 py-2.5">{row.analyticsSharing ? 'Enabled' : 'Disabled'}</td>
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
              <h3 className="text-sm font-bold text-[var(--text-main)]">Placement Flight Recorder</h3>
              <p className="text-[var(--text-muted)]">
                Chronological replay of every verification, drive stage, appeal, and audit event for a student.
              </p>
            </div>
            <select
              value={selectedStudentId}
              onChange={(e) => loadFlightRecorder(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            >
              <option value="">Select Student to Replay...</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.branch} • {s.roll_no})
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
                  <span className="mr-2 rounded bg-[var(--accent)]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                    {ev.category}
                  </span>
                  <span className="font-semibold text-[var(--text-main)]">{ev.title}</span>
                  <span className="ml-2 text-[var(--text-muted)]">
                    [{ev.status}] • {ev.actor}
                  </span>
                </div>
                <span className="text-[var(--text-muted)]">{String(ev.timestamp || '').slice(0, 19)}</span>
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
          {(gov?.aiAutomationLogs || workspace.aiApprovals || []).map((a: any) => (
            <div key={a.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3.5">
              <div className="flex justify-between">
                <span className="font-bold text-[var(--text-main)]">
                  {a.student_name} — {a.action_type || a.title}
                </span>
                <span className="rounded bg-blue-500/15 px-2 py-0.5 text-blue-400">{a.status}</span>
              </div>
              <p className="mt-1 text-[var(--text-muted)]">{a.reason || a.summary}</p>
            </div>
          ))}
        </div>
      )}

      {subTab === 'audit' && (
        <div className="space-y-4 text-xs">
          {chain && (
            <div
              className={`flex items-center gap-2 rounded-xl border p-3.5 ${
                chain.valid !== false
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-400'
              }`}
            >
              {chain.valid !== false ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
              <span>
                Audit Hash-Chain Integrity: {chain.valid !== false ? 'VERIFIED (No tampering detected)' : 'TAMPER WARNING'}
                {chain.checked != null ? ` • ${chain.checked} entries verified` : ''}
              </span>
            </div>
          )}

          <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
            {(gov?.auditLogs || workspace.auditLogs || []).map((log: any) => (
              <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <div>
                  <span className="font-bold text-[var(--text-main)]">{log.action}</span>
                  <span className="ml-2 text-[var(--text-muted)]">
                    by {log.actor_name} ({log.actor_role})
                  </span>
                </div>
                <span className="text-[var(--text-muted)]">{String(log.created_at || '').slice(0, 19)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
