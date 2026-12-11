'use client';

import React, { useState } from 'react';
import { apiRequest } from '../lib/api';

/** Proves the declared GitHub account is the student's: a one-time code goes in the account's Bio, which only its owner can edit. */
export const GitHubOwnership: React.FC<{ username?: string | null; verifiedUsername?: string | null; onMessage: (m: string) => void; onDone?: () => void }> = ({ username, verifiedUsername, onMessage, onDone }) => {
  const [step, setStep] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const verified = !!username && !!verifiedUsername && username.toLowerCase() === verifiedUsername.toLowerCase();
  const call = async (path: string, done: (r: any) => void) => {
    setBusy(true);
    try { done(await apiRequest<any>(path, { method: 'POST', body: JSON.stringify({}) })); } catch (e: any) { onMessage(e.message); } finally { setBusy(false); }
  };
  if (!username) return null;
  return (
    <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2">
      <div className="text-sm font-semibold text-[#17151B]">GitHub account ownership</div>
      {verified ? <div className="text-[#1F7A4D]">@{username} is confirmed as your account. Repository authorship can be checked against it.</div> : (
        <>
          <div className="text-[#6A6158]">@{username} is currently self-declared, so reviewers see authorship as unconfirmed. To confirm it is yours, add a one-time code to that profile&apos;s Bio.</div>
          {!step && <button disabled={busy} onClick={() => call('/api/student/github/ownership/start', setStep)} className="px-3 py-2 rounded-xl border border-[#CFC4B2] font-semibold">Get a code</button>}
          {step && (
            <div className="space-y-2">
              <div>{step.instructions}</div>
              <button disabled={busy} onClick={() => call('/api/student/github/ownership/confirm', (r) => { onMessage(r.message); setStep(null); onDone?.(); })} className="px-3 py-2 rounded-xl bg-brand-accent text-brand-accent-on font-semibold">Confirm</button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
