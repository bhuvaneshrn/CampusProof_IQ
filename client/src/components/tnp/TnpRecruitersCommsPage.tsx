import React, { useMemo, useState } from 'react';
import {
  Building2,
  Mail,
  KeyRound,
  UserCheck,
  Send,
  RefreshCw,
} from 'lucide-react';
import { TnpCommonProps } from './types';
import { apiRequest } from '../../lib/api';
import { DeleteAccountButton } from '../admin/DeleteAccountButton';

const RECRUITER_TABS = [
  'All',
  'Pending',
  'Approved',
  'Rejected',
] as const;

export const TnpRecruitersCommsPage: React.FC<TnpCommonProps> = ({
  workspace,
  onRefresh,
  showToast,
}) => {
  const [subTab, setSubTab] = useState<'recruiters' | 'comms'>('recruiters');
  const [recFilter, setRecFilter] = useState<(typeof RECRUITER_TABS)[number]>('All');

  // Generate Recruiter Credentials
  const [companyName, setCompanyName] = useState('');
  const [recruiterName, setRecruiterName] = useState('');
  const [recruiterEmail, setRecruiterEmail] = useState('');
  const [generatedCreds, setGeneratedCreds] = useState<any>(null);

  // Targeted Notifications & Bulk Mail
  const [targetSegment, setTargetSegment] = useState('All Students');
  const [targetYear, setTargetYear] = useState('All');
  const [targetDept, setTargetDept] = useState('All');
  const [eventKind, setEventKind] = useState<'drive' | 'mock_drive'>('mock_drive');
  const [eventId, setEventId] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sendingMail, setSendingMail] = useState(false);

  const recruiters = workspace.recruiters || [];
  const filteredRecruiters = useMemo(() => {
    if (recFilter === 'All') return recruiters;
    return recruiters.filter((r) => String(r.status || '').toLowerCase() === recFilter.toLowerCase());
  }, [recruiters, recFilter]);

  const generateRecruiter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName.trim() || !recruiterEmail.trim()) return;
    try {
      const res = await apiRequest('/api/tnp/recruiters/generate', {
        method: 'POST',
        body: JSON.stringify({
          companyName: companyName.trim(),
          recruiterName: recruiterName.trim() || companyName.trim(),
          email: recruiterEmail.trim(),
        }),
      });
      setGeneratedCreds(res?.credentials || null);
      showToast(`Generated recruiter credentials for ${companyName}.`);
      setCompanyName('');
      setRecruiterName('');
      setRecruiterEmail('');
      await onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Failed to generate recruiter credentials.', true);
    }
  };

  const setRecruiterStatus = async (id: number, status: 'active' | 'rejected') => {
    try {
      await apiRequest(`/api/tnp/recruiters/${id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      showToast(`Recruiter #${id} marked ${status}.`);
      await onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Failed to update recruiter status.', true);
    }
  };

  const resetPassword = async (id: number) => {
    try {
      const res = await apiRequest(`/api/tnp/recruiters/${id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setGeneratedCreds(res?.credentials || null);
      showToast(res?.message || 'Password reset.');
    } catch (err: any) {
      showToast(err?.message || 'Password reset failed.', true);
    }
  };

  const sendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !body.trim()) return;
    setSendingMail(true);
    try {
      await apiRequest('/api/tnp/bulk-mail', {
        method: 'POST',
        body: JSON.stringify({
          segment: targetSegment,
          yearFilter: targetYear,
          departmentFilter: targetDept,
          eventKind: targetSegment === 'Registered Students' ? eventKind : undefined,
          eventId: targetSegment === 'Registered Students' && eventId ? Number(eventId) : undefined,
          subject: subject.trim(),
          body: body.trim(),
        }),
      });
      showToast(`Notification broadcast dispatched to ${targetSegment}.`);
      setSubject('');
      setBody('');
      await onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Failed to send broadcast.', true);
    } finally {
      setSendingMail(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex gap-2 border-b border-[var(--border)] pb-3">
        <button
          onClick={() => setSubTab('recruiters')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
            subTab === 'recruiters'
              ? 'bg-[var(--accent)] text-white'
              : 'border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-muted)]'
          }`}
        >
          <Building2 className="h-3.5 w-3.5" /> Company Directory &amp; Recruiter Access
        </button>
        <button
          onClick={() => setSubTab('comms')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
            subTab === 'comms'
              ? 'bg-[var(--accent)] text-white'
              : 'border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-muted)]'
          }`}
        >
          <Mail className="h-3.5 w-3.5" /> Targeted Notifications &amp; Bulk Mail
        </button>
      </div>

      {subTab === 'recruiters' && (
        <div className="space-y-4">
          <form
            onSubmit={generateRecruiter}
            className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 text-xs md:grid-cols-4"
          >
            <input
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="Company Name"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <input
              value={recruiterName}
              onChange={(e) => setRecruiterName(e.target.value)}
              placeholder="Recruiter Contact Name"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <input
              type="email"
              value={recruiterEmail}
              onChange={(e) => setRecruiterEmail(e.target.value)}
              placeholder="Recruiter Email"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <button className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-2 font-semibold text-white">
              <KeyRound className="h-3.5 w-3.5" /> Generate Recruiter Access
            </button>
          </form>

          {generatedCreds && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs">
              <div className="font-bold text-emerald-400">Issued Recruiter Credentials</div>
              <div className="mt-1 text-[var(--text-main)]">
                Email: <strong>{generatedCreds.email}</strong> • Temporary Password: <strong>{generatedCreds.password}</strong>
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {RECRUITER_TABS.map((t) => (
              <button
                key={t}
                onClick={() => setRecFilter(t)}
                className={`rounded-lg px-3 py-1 text-xs font-medium ${
                  recFilter === t
                    ? 'bg-[var(--accent)] text-white'
                    : 'border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="space-y-2">
            {filteredRecruiters.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3.5 text-xs"
              >
                <div>
                  <span className="font-bold text-[var(--text-main)]">{r.name}</span>
                  <span className="ml-2 text-[var(--text-muted)]">{r.email}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-blue-500/15 px-2 py-0.5 capitalize text-blue-400">
                    {r.status}
                  </span>
                  <button
                    onClick={() => setRecruiterStatus(r.id, 'active')}
                    className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                  >
                    <UserCheck className="h-3 w-3" /> Approve
                  </button>
                  <button
                    onClick={() => resetPassword(r.id)}
                    className="inline-flex items-center gap-1 rounded border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--text-main)]"
                  >
                    <RefreshCw className="h-3 w-3" /> Reset PW
                  </button>
                  <DeleteAccountButton
                    userId={r.id}
                    name={r.name}
                    onDeleted={() => onRefresh()}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'comms' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form
            onSubmit={sendBroadcast}
            className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 text-xs lg:col-span-6"
          >
            <h3 className="text-sm font-bold text-[var(--text-main)]">Targeted Notification &amp; Bulk Mailer</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <select
                value={targetSegment}
                onChange={(e) => setTargetSegment(e.target.value)}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
              >
                <option value="All Students">All Students</option>
                <option value="Registered Students">Registered Students (By Event)</option>
                <option value="Approved Recruiters">Approved Recruiters</option>
                <option value="Department Coordinators">Department Coordinators</option>
                <option value="Notify All">Notify All Roles</option>
              </select>
              <select
                value={targetYear}
                onChange={(e) => setTargetYear(e.target.value)}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
              >
                <option value="All">All Years</option>
                <option value="FE">FE</option>
                <option value="SE">SE</option>
                <option value="TE">TE</option>
                <option value="BE">BE</option>
              </select>
              <select
                value={targetDept}
                onChange={(e) => setTargetDept(e.target.value)}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
              >
                <option value="All">All Departments</option>
                <option value="CSE">CSE</option>
                <option value="IT">IT</option>
                <option value="AIDS">AIDS</option>
                <option value="EXTC">EXTC</option>
              </select>
            </div>

            {targetSegment === 'Registered Students' && (
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={eventKind}
                  onChange={(e) => setEventKind(e.target.value as any)}
                  className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
                >
                  <option value="mock_drive">Mock Drive</option>
                  <option value="drive">Placement Drive</option>
                </select>
                <select
                  value={eventId}
                  onChange={(e) => setEventId(e.target.value)}
                  className="rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
                >
                  <option value="">Select Event...</option>
                  {(eventKind === 'mock_drive' ? workspace.mockDrives || [] : workspace.drives || []).map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.company_name || 'Campus'} — {ev.title || ev.role_title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Broadcast Subject"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-main)] px-3 py-2 text-[var(--text-main)]"
            />
            <textarea
              rows={4}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Message body..."
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-main)] p-3 text-[var(--text-main)]"
            />
            <button
              disabled={sendingMail}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 font-semibold text-white"
            >
              <Send className="h-3.5 w-3.5" /> {sendingMail ? 'Sending...' : 'Send Broadcast'}
            </button>
          </form>

          <div className="space-y-2 lg:col-span-6">
            <h3 className="text-sm font-bold text-[var(--text-main)]">Recent Broadcasts</h3>
            {(workspace.bulkMails || []).map((bm) => (
              <div key={bm.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] p-3 text-xs">
                <div className="font-semibold text-[var(--text-main)]">{bm.subject}</div>
                <div className="mt-1 text-[var(--text-muted)]">
                  Segment: {bm.segment} • Recipients: {bm.recipient_count ?? bm.recipients_count ?? '—'}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
