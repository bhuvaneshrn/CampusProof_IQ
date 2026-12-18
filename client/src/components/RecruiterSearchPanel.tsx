'use client';

import React, { useState } from 'react';
import { apiRequest } from '../lib/api';

const input = 'px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs';
const TONE: Record<string, string> = {
  SKILL_VERIFIED: 'bg-brand-accent/15 text-brand-accent-ink', SKILL_EVIDENCE_LINKED: 'bg-amber-500/15 text-amber-800', SKILL_EXPIRED: 'bg-rose-600/10 text-rose-700',
  SKILL_AI_INFERRED: 'bg-[#EAE3D5] text-[#4A433C]', SKILL_SELF_DECLARED: 'bg-[#EAE3D5] text-[#4A433C]', SKILL_MISSING: 'bg-[#EAE3D5] text-[#4A433C]',
};

/** Recruiter: verified-skill search with a reason for every match. Only consenting students are ever searched. */
export const RecruiterSearchPanel: React.FC = () => {
  const [skills, setSkills] = useState('');
  const [require, setRequire] = useState('verified');
  const [mode, setMode] = useState('all');
  const [minCgpa, setMinCgpa] = useState('');
  const [res, setRes] = useState<any>(null);
  const [err, setErr] = useState('');
  const run = async () => {
    setErr('');
    try {
      const q = new URLSearchParams({ skills, require, mode });
      if (minCgpa) q.set('minCgpa', minCgpa);
      setRes(await apiRequest<any>(`/api/recruiter/search?${q}`));
    } catch (e: any) { setErr(e.message); setRes(null); }
  };
  return (
    <div className="p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2 mb-4">
      <b className="text-sm text-[#17151B]">Candidate Search</b> <span className="text-[#7E746A] font-normal">verified-skill search, consented students only</span>
      <div className="flex flex-wrap gap-2">
        <input className={`${input} flex-1 min-w-[220px]`} placeholder="Skills, comma separated (e.g. Python, SQL)" value={skills} onChange={(e) => setSkills(e.target.value)} />
        <select className={input} value={require} onChange={(e) => setRequire(e.target.value)}><option value="verified">Verified skills only</option><option value="any">Include unverified (labelled)</option></select>
        <select className={input} value={mode} onChange={(e) => setMode(e.target.value)}><option value="all">Has all skills</option><option value="any">Has any skill</option></select>
        <input className={`${input} w-24`} placeholder="Min CGPA" value={minCgpa} onChange={(e) => setMinCgpa(e.target.value)} />
        <button onClick={run} className="px-3 py-2 rounded-lg bg-brand text-white font-semibold">Search</button>
      </div>
      {err && <div className="text-rose-700">{err}</div>}
      {res && <div className="text-[#6A6158]">{res.total} candidate(s). {res.note}</div>}
      {res?.candidates.map((c: any) => (
        <div key={c.studentId} className="py-1.5 border-t border-[#DFD7C8]">
          <b>{c.name}</b> <span className="text-[#7E746A]">{c.branch} · {c.batchYear} · CGPA {c.cgpa} · readiness {c.readinessScore ?? 'n/a'}</span>
          <span className="ml-2 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900">{c.verifiedMatches ?? 0} verified</span>
          <span className="ml-1 px-2 py-0.5 rounded-full bg-[#EAE3D5] text-[#4A433C]">{c.evidenceLinkedMatches ?? 0} evidence-linked</span>
          {c.hasResume && <span className="ml-1 px-2 py-0.5 rounded-full bg-[#EAE3D5] text-[#4A433C]">Resume uploaded</span>}
          <span className="ml-1 text-[#7E746A]">Contact details are released only through the Dashboard, for consenting students.</span>
          <div className="flex flex-wrap gap-1 mt-1">
            {c.reasons.map((r: any, i: number) => <span key={i} className={`px-2 py-0.5 rounded-full ${TONE[r.code] || 'bg-[#EAE3D5] text-[#4A433C]'}`} title={r.code}>{r.detail}</span>)}
          </div>
        </div>
      ))}
    </div>
  );
};
