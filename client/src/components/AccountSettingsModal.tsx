import React, { useState } from 'react';
import { Lock, CheckCircle2, KeyRound } from 'lucide-react';
import { apiRequest, setToken } from '../lib/api';
import { AuthUser } from '../types';
import { TnpSettingsPoliciesPage } from './tnp/TnpSettingsPoliciesPage';

export interface AccountPanelUser {
  name: string;
  email: string;
  roleLabel: string;
  collegeCode?: string | null;
  department?: string | null;
}

/** Account details and the change-password form. Used inside the student Profile page and in the modal for other roles. */
export const AccountSettingsPanel: React.FC<{ user: AccountPanelUser }> = ({ user }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    setErr('');
    if (newPassword !== confirmPassword) {
      setErr('New passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string; token: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setToken(res.token);
      setMsg(res.message);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
          {/* Account Info */}
          <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-xs space-y-1">
            <div className="text-sm font-semibold text-[#17151B]">{user.name}</div>
            <div className="text-[#6A6158]">{user.email}</div>
            <div className="flex gap-2 pt-1.5">
              <span className="px-2 py-0.5 rounded bg-brand/12 text-brand-ink uppercase">{user.roleLabel}</span>
              {user.collegeCode && <span className="px-2 py-0.5 rounded bg-brand-accent/12 text-brand-accent-ink">{user.collegeCode}</span>}
              {user.department && <span className="px-2 py-0.5 rounded bg-[#EAE3D5] text-[#4A433C]">{user.department}</span>}
            </div>
          </div>

          {/* Change Password */}
          <form onSubmit={handlePasswordChange} className="space-y-3">
            <h4 className="text-sm font-semibold text-[#17151B] flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-brand-ink" /> Change Password
            </h4>
            <input
              type="password"
              required
              placeholder="Current Password"
              aria-label="Current password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="New Password (min 6 characters)"
              aria-label="New password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Confirm New Password"
              aria-label="Confirm new password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
            />
            {err && <div role="alert" aria-live="assertive" className="text-xs text-rose-700">{err}</div>}
            {msg && (
              <div role="status" aria-live="polite" className="text-xs text-brand-accent-ink flex items-center gap-1">
                <CheckCircle2 aria-hidden="true" className="w-3.5 h-3.5" /> {msg}
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-sm font-semibold cursor-pointer"
            >
              {loading ? 'Updating...' : 'Update Password'}
            </button>
          </form>
    </div>
  );
};

/** Portal Settings as a page: account details and change password, plus the T&P officer's Settings & Policies. */
export const PortalSettingsPage: React.FC<{ user: AuthUser }> = ({ user }) => {
  const [toast, setToast] = useState<{ msg: string; isError?: boolean } | null>(null);
  const isTnp = user.role === 'tnp_officer';
  const showToast = (msg: string, isError = false) => {
    setToast({ msg, isError });
    setTimeout(() => setToast(null), 4000);
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 text-lg font-semibold text-[var(--text-main)]">
        <KeyRound className="w-5 h-5 text-brand-ink" />
        Portal Settings
      </div>
      <div className={`grid gap-5 ${isTnp ? 'xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]' : 'max-w-lg'}`}>
        <div className="h-fit rounded-2xl border border-[#CFC4B2] bg-[#FFFAF4] p-6">
          <AccountSettingsPanel user={{ name: user.name, email: user.email, roleLabel: user.role.replace('_', ' '), collegeCode: user.college?.code, department: user.department }} />
        </div>
        {isTnp && (
          <div className="rounded-2xl border border-[#CFC4B2] bg-[#FFFAF4] p-6">
            <h3 className="mb-3 text-sm font-semibold text-[#17151B]">Settings &amp; Policies</h3>
            {toast && (
              <div role="status" className={`mb-3 rounded-lg border px-3 py-2 text-xs font-semibold ${toast.isError ? 'border-rose-300 bg-rose-50 text-rose-700' : 'border-emerald-300 bg-emerald-50 text-emerald-700'}`}>
                {toast.msg}
              </div>
            )}
            <TnpSettingsPoliciesPage workspace={null as any} onRefresh={() => {}} onNavigate={() => {}} showToast={showToast} />
          </div>
        )}
      </div>
    </div>
  );
};
