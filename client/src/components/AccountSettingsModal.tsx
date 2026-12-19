import React from 'react';
import { X, KeyRound } from 'lucide-react';
import { AuthUser } from '../types';
import { useDialogAccessibility } from './SharedUi';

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

/** Account details. Used inside the student Profile page and in the modal for other roles. */
export const AccountSettingsPanel: React.FC<{ user: AccountPanelUser }> = ({ user }) => {
  return (
    <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] text-xs space-y-1">
      <div className="text-sm font-semibold text-[#17151B]">{user.name}</div>
      <div className="text-[#6A6158]">{user.email}</div>
      <div className="flex flex-wrap gap-2 pt-1.5">
        <span className="px-2 py-0.5 rounded bg-brand/12 text-brand-ink uppercase">{user.roleLabel}</span>
        {user.collegeCode && <span className="px-2 py-0.5 rounded bg-brand-accent/12 text-brand-accent-ink">{user.collegeCode}</span>}
        {user.department && <span className="px-2 py-0.5 rounded bg-[#EAE3D5] text-[#4A433C]">{user.department}</span>}
      </div>
    </div>
  );
};

export const AccountSettingsModal: React.FC<Props> = ({ user, open, onClose }) => {
  const dialogRef = useDialogAccessibility<HTMLDivElement>(open, onClose);
  const close = () => onClose();

  if (!open) return null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-settings-title"
      tabIndex={-1}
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
