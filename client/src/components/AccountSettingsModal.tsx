import React, { useState } from 'react';
import { X, Lock, CheckCircle2, KeyRound } from 'lucide-react';
import { apiRequest, setToken } from '../lib/api';
import { AuthUser } from '../types';

interface Props {
  user: AuthUser;
  open: boolean;
  onClose: () => void;
  onUserUpdated: (u: AuthUser) => void;
}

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

export const AccountSettingsModal: React.FC<Props> = ({ user, open, onClose }) => {
  const close = () => onClose();

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-settings-title"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
        if (event.key !== 'Tab') return;
        const focusable = event.currentTarget.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
      className="fixed inset-0 z-50 bg-[#17151B]/55 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#CFC4B2] bg-[#FFFAF4] shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#DFD7C8]">
          <div id="account-settings-title" className="flex items-center gap-2 text-[#17151B] font-semibold">
            <KeyRound className="w-5 h-5 text-brand-ink" />
            My Account & Portal Settings
          </div>
          <button autoFocus onClick={close} aria-label="Close account settings" className="min-h-11 min-w-11 p-1.5 rounded-lg bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[#4A433C] cursor-pointer">
            <X aria-hidden="true" className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6">
          <AccountSettingsPanel user={{ name: user.name, email: user.email, roleLabel: user.role.replace('_', ' '), collegeCode: user.college?.code, department: user.department }} />
        </div>
      </div>
    </div>
  );
};
