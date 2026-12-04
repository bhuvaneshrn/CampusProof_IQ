import React, { useState } from 'react';
import { X, Lock, ShieldCheck, CheckCircle2, KeyRound } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { AuthUser } from '../types';

interface Props {
  user: AuthUser;
  open: boolean;
  onClose: () => void;
  onUserUpdated: (u: AuthUser) => void;
}

export const AccountSettingsModal: React.FC<Props> = ({ user, open, onClose, onUserUpdated }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  if (!open) return null;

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
      const res = await apiRequest<{ message: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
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

  const handleToggleMfa = async () => {
    try {
      const res = await apiRequest<{ mfaEnabled: boolean }>('/api/auth/toggle-mfa', {
        method: 'POST',
        body: JSON.stringify({ enabled: !user.mfaEnabled }),
      });
      onUserUpdated({ ...user, mfaEnabled: res.mfaEnabled });
    } catch (e: any) {
      setErr(e.message);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2 text-white font-semibold">
            <KeyRound className="w-5 h-5 text-indigo-400" />
            My Account & Portal Settings
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Account Info */}
          <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-1">
            <div className="text-sm font-semibold text-white">{user.name}</div>
            <div className="text-slate-400">{user.email}</div>
            <div className="flex gap-2 pt-1.5">
              <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 uppercase">{user.role.replace('_', ' ')}</span>
              {user.college && <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">{user.college.code}</span>}
              {user.department && <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300">{user.department}</span>}
            </div>
          </div>

          {/* MFA Toggle */}
          <div className="flex items-center justify-between p-4 rounded-xl bg-slate-950 border border-slate-800">
            <div>
              <div className="text-sm font-medium text-white flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-400" /> Two-Factor Authentication (MFA)
              </div>
              <div className="text-xs text-slate-400">Privileged roles enforce MFA at every login (Demo OTP: 123456)</div>
            </div>
            <button
              onClick={handleToggleMfa}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                user.mfaEnabled ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300'
              }`}
            >
              {user.mfaEnabled ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          {/* Change Password */}
          <form onSubmit={handlePasswordChange} className="space-y-3">
            <h4 className="text-sm font-semibold text-white flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-indigo-400" /> Change Password
            </h4>
            <input
              type="password"
              required
              placeholder="Current Password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="New Password (min 6 characters)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Confirm New Password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
            {err && <div className="text-xs text-rose-400">{err}</div>}
            {msg && (
              <div className="text-xs text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> {msg}
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold cursor-pointer"
            >
              {loading ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
