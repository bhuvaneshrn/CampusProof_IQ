'use client';

import React, { useState } from 'react';
import { apiRequest } from '../lib/api';

/** Reads the solved-problem count from the student's public LeetCode profile. It shows where the number came from; it does not prove account ownership. */
export const LeetCodeSync: React.FC<{ initialUsername?: string; solved?: number | null; source?: string | null; syncedAt?: string | null; onMessage: (m: string) => void; onDone?: () => void }> = ({ initialUsername = '', solved, source, syncedAt, onMessage, onDone }) => {
  const [username, setUsername] = useState(initialUsername);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<any>(null);
  const run = async () => {
    setBusy(true);
    try {
      const r = await apiRequest<any>('/api/student/leetcode/sync', { method: 'POST', body: JSON.stringify({ username }) });
      setLast(r.leetcode);
      onMessage(r.message);
      onDone?.();
    } catch (e: any) { onMessage(e.message); } finally { setBusy(false); }
  };
  const label = last ? `${last.solved} solved (${last.easy ?? '–'} easy, ${last.medium ?? '–'} medium, ${last.hard ?? '–'} hard), read just now`
    : solved ? `${solved} solved, ${source === 'fetched' && syncedAt ? `read from your public profile on ${String(syncedAt).slice(0, 10)}` : 'self-reported'}` : 'No count recorded yet';
  return (
    <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2">
      <div className="text-sm font-semibold text-[#17151B]">LeetCode</div>
      <div className="flex flex-wrap gap-2 items-center">
        <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Username or https://leetcode.com/u/you" className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] w-72" />
        <button onClick={run} disabled={busy || !username.trim()} className="px-3 py-2 rounded-xl bg-brand-accent text-brand-accent-on font-semibold disabled:opacity-50">{busy ? 'Reading…' : 'Read my solved count'}</button>
      </div>
      <div className="text-[#6A6158]">{label}. Reading a public profile does not prove you own it, so resumes say where the number came from.</div>
    </div>
  );
};
