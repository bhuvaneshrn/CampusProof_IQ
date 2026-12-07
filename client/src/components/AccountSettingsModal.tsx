import React, { useState } from 'react';
import { X, Lock, ShieldCheck, CheckCircle2, KeyRound } from 'lucide-react';
import { apiRequest, setToken } from '../lib/api';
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
  const [mfaPassword, setMfaPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [enrollment, setEnrollment] = useState<{ secret: string; enrollmentToken: string } | null>(null);
  const privileged = ['main_admin', 'university_admin', 'college_admin', 'tnp_officer'].includes(user.role);

  const close = () => {
    setMfaPassword('');
    setMfaCode('');
    setEnrollment(null);
    setErr('');
    setMsg('');
    onClose();
  };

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

  const handleToggleMfa = async (event: React.FormEvent) => {
    event.preventDefault();
    setErr('');
    setMsg('');
    setLoading(true);
    try {
      if (!user.mfaEnabled && !enrollment) {
        setEnrollment(await apiRequest('/api/auth/mfa/setup', {
          method: 'POST',
          body: JSON.stringify({ password: mfaPassword }),
        }));
        return;
      }
      const res = await apiRequest<{ mfaEnabled: boolean; token: string }>('/api/auth/toggle-mfa', {
        method: 'POST',
        body: JSON.stringify({
          enabled: !user.mfaEnabled,
          password: mfaPassword,
          code: mfaCode,
          enrollmentToken: enrollment?.enrollmentToken,
        }),
      });
      setToken(res.token);
      onUserUpdated({ ...user, mfaEnabled: res.mfaEnabled });
      setEnrollment(null);
      setMfaPassword('');
      setMfaCode('');
      setMsg(res.mfaEnabled ? 'Authenticator enabled.' : 'Authenticator disabled.');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#17151B]/55 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl border border-[#CFC4B2] bg-[#FFFAF4] shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#DFD7C8]">
          <div className="flex items-center gap-2 text-[#17151B] font-semibold">
            <KeyRound className="w-5 h-5 text-[#BF3B0B]" />
            My Account & Portal Settings
          </div>
          <button onClick={close} className="p-1.5 rounded-lg bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[#4A433C] cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Account Info */}
          <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-xs space-y-1">
            <div className="text-sm font-semibold text-[#17151B]">{user.name}</div>
            <div className="text-[#6A6158]">{user.email}</div>
            <div className="flex gap-2 pt-1.5">
              <span className="px-2 py-0.5 rounded bg-[#F05A28]/12 text-[#BF3B0B] uppercase">{user.role.replace('_', ' ')}</span>
              {user.college && <span className="px-2 py-0.5 rounded bg-[#1F7A4D]/12 text-[#1F7A4D]">{user.college.code}</span>}
              {user.department && <span className="px-2 py-0.5 rounded bg-[#EAE3D5] text-[#4A433C]">{user.department}</span>}
            </div>
          </div>

          <form onSubmit={handleToggleMfa} className="space-y-3 p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
            <h4 className="text-sm font-semibold text-[#17151B] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#1F7A4D]" /> Two-Factor Authentication
            </h4>
            {privileged ? (
              <p className="text-xs text-[#6A6158]">Your role requires MFA at sign-in.</p>
            ) : (
              <>
                <p className="text-xs text-[#6A6158]">Authenticator {user.mfaEnabled ? 'enabled' : 'disabled'}</p>
                <input
                  aria-label="Password for authenticator settings" type="password" required
                  autoComplete="current-password" placeholder="Current password"
                  value={mfaPassword} onChange={e => setMfaPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#CFC4B2] text-sm"
                />
                {enrollment && (
                  <p className="text-xs break-all">
                    Add a time-based account in your authenticator and enter this setup key manually.
                    <strong className="block select-all font-mono">{enrollment.secret}</strong>
                  </p>
                )}
                {(enrollment || user.mfaEnabled) && (
                  <input
                    aria-label="Authenticator code" required autoComplete="one-time-code" inputMode="numeric"
                    pattern="[0-9]{6}" placeholder="6-digit authenticator code"
                    value={mfaCode} onChange={e => setMfaCode(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#CFC4B2] text-sm"
                  />
                )}
                <button type="submit" disabled={loading} className="px-3 py-2 rounded-lg bg-[#1F7A4D] text-white text-xs">
                  {user.mfaEnabled ? 'Disable authenticator' : enrollment ? 'Confirm setup' : 'Set up authenticator'}
                </button>
                {enrollment && (
                  <button type="button" onClick={() => { setEnrollment(null); setMfaCode(''); }} className="ml-2 text-xs">
                    Start over
                  </button>
                )}
              </>
            )}
          </form>

          {/* Change Password */}
          <form onSubmit={handlePasswordChange} className="space-y-3">
            <h4 className="text-sm font-semibold text-[#17151B] flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-[#BF3B0B]" /> Change Password
            </h4>
            <input
              type="password"
              required
              placeholder="Current Password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="New Password (min 6 characters)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Confirm New Password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-sm text-[#17151B]"
            />
            {err && <div className="text-xs text-rose-700">{err}</div>}
            {msg && (
              <div className="text-xs text-[#1F7A4D] flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> {msg}
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-[#F05A28] hover:bg-[#D94A1A] text-white text-sm font-semibold cursor-pointer"
            >
              {loading ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
