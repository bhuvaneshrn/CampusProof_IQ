'use client';

import React, { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

const card = 'p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2';
const pct = (r: any) => (r?.pct == null ? <span className="text-[#8A7E6B]">{r?.note || 'insufficient data'} (n={r?.n ?? 0})</span> : <b>{r.pct}% <span className="font-normal text-[#6B6354]">({r.gained}/{r.n})</span></b>);

/** Skill gaps drawn from job postings, and what each training programme actually changed, with small samples reported as such. */
export const TrainingImpactPanel: React.FC<{ onMessage: (m: string) => void }> = ({ onMessage }) => {
  const [rec, setRec] = useState<any>(null);
  const [imp, setImp] = useState<any[]>([]);
  useEffect(() => {
    apiRequest<any>('/api/tnp/training/recommendations').then(setRec).catch((e: any) => onMessage(e.message));
    apiRequest<any>('/api/tnp/training/impact').then((r) => setImp(r.programmes || [])).catch((e: any) => onMessage(e.message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={card}>
      <h3 className="font-bold text-sm">Training recommendations and measured impact</h3>
      {!rec ? <p>Loading…</p> : rec.insufficientData ? <p className="text-[#8A7E6B]">{rec.reason || 'Not enough recent job postings to recommend training.'}</p> : (
        <table className="w-full text-left">
          <thead><tr className="text-[#6B6354]"><th>Skill</th><th>Students lacking</th><th>Existing programmes</th><th>Suggested action</th></tr></thead>
          <tbody>{rec.items.map((i: any) => (
            <tr key={i.skill} className="border-t border-[#DFD7C8]"><td className="py-1 font-semibold">{i.skill}</td><td>{i.studentsLacking}</td>
              <td>{(i.existingProgrammes || []).map((p: any) => p.title).join(', ') || '—'}</td><td>{i.action}</td></tr>
          ))}</tbody>
        </table>
      )}
      <h4 className="font-semibold pt-2">Programme outcomes</h4>
      {imp.length === 0 && <p className="text-[#8A7E6B]">No programmes yet.</p>}
      {imp.map((p: any) => (
        <div key={p.programme.id} className="border-t border-[#DFD7C8] pt-2">
          <div className="font-semibold">{p.programme.title} <span className="font-normal text-[#6B6354]">· {p.programme.skillArea || 'no skill area'} · {p.enrolled} enrolled</span></div>
          {p.reason ? <p className="text-[#8A7E6B]">{p.reason}</p> : (<>
            <p>Verified the skill after enrolling: enrolled {pct(p.skillGain.enrolled)} vs not enrolled {pct(p.skillGain.notEnrolled)}. {p.skillGain.reading}</p>
            <p>Applications shortlisted, enrolled students: before {pct(p.shortlisting.enrolled.before)}, after {pct(p.shortlisting.enrolled.after)}.</p>
          </>)}
          <p className="text-[#8A7E6B]">{p.caveat}</p>
        </div>
      ))}
    </div>
  );
};
