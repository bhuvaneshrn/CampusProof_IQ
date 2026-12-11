'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, downloadFile } from '../lib/api';

const card = 'p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] text-xs space-y-2';
const inp = 'px-2 py-1 rounded-lg border border-[#CFC4B2]';
const rupees = (n: number | null) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN')}`);

/** NAAC 5.2.1 / 5.2.2 and NIRF graduation-outcome figures, a data-completeness list, and the higher-studies records that feed them. */
export const AccreditationPanel: React.FC<{ onMessage: (m: string) => void; canEdit?: boolean }> = ({ onMessage, canEdit = true }) => {
  const [years, setYears] = useState(3);
  const [data, setData] = useState<any>(null);
  const [hs, setHs] = useState<any[]>([]);
  const [form, setForm] = useState({ studentId: '', programme: '', institution: '', admissionYear: '', proofUrl: '' });
  const load = useCallback(async () => {
    try {
      setData(await apiRequest<any>(`/api/tnp/accreditation?years=${years}`));
      setHs((await apiRequest<any>('/api/tnp/higher-studies')).items);
    } catch (e: any) { onMessage(e.message); }
  }, [years]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  const get = (f: string, ext: string) => downloadFile(`/api/tnp/accreditation?years=${years}&format=${f}`, `NAAC_NIRF_Report.${ext}`).catch((e: any) => onMessage(e.message));
  const post = async (url: string, body: any, done: string) => {
    try { await apiRequest(url, { method: 'POST', body: JSON.stringify(body) }); onMessage(done); await load(); } catch (e: any) { onMessage(e.message); }
  };
  const add = async () => {
    await post('/api/tnp/higher-studies', { ...form, studentId: Number(form.studentId) }, 'Recorded. It counts once verified.');
    setForm({ studentId: '', programme: '', institution: '', admissionYear: '', proofUrl: '' });
  };
  const review = (id: number, decision: string) => {
    const note = window.prompt(decision === 'verified' ? 'What did you check? (at least 10 characters)' : 'Why is it rejected? (at least 10 characters)');
    if (note) post(`/api/tnp/higher-studies/${id}/review`, { decision, note }, `Marked ${decision}.`);
  };
  const addProof = (id: number) => {
    const proofUrl = window.prompt('Link to the proof (https://…)');
    if (proofUrl) post(`/api/tnp/higher-studies/${id}/proof`, { proofUrl }, 'Proof added.');
  };
  if (!data) return <div className={card}>Loading accreditation report…</div>;
  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex flex-wrap justify-between gap-2 items-center">
          <b className="text-sm text-[#17151B]">NAAC / NIRF placement and progression</b>
          <div className="flex flex-wrap gap-2 items-center">
            <select value={years} onChange={(e) => setYears(Number(e.target.value))} className={inp}>
              <option value={3}>Last 3 years (NIRF)</option><option value={5}>Last 5 years (NAAC)</option>
            </select>
            <button onClick={() => get('pdf', 'pdf')} className="px-3 py-1 rounded-lg border border-[#CFC4B2] font-semibold">PDF</button>
            <button onClick={() => get('xlsx', 'xlsx')} className="px-3 py-1 rounded-lg bg-brand-accent text-brand-accent-on font-semibold">Excel</button>
            <button onClick={() => get('csv', 'csv')} className="px-3 py-1 rounded-lg border border-[#CFC4B2] font-semibold">CSV</button>
          </div>
        </div>
        <div className="text-[#6A6158]">{data.templateNote}</div>
        <table className="w-full text-left">
          <thead><tr className="text-[#6A6158]"><th>Year</th><th>Outgoing</th><th>Placed</th><th>Placed %</th><th>Median salary</th><th>Max salary</th><th>Higher studies</th><th>Progression %</th></tr></thead>
          <tbody>{data.years.map((y: any) => (
            <tr key={y.year} className="border-t border-[#DFD7C8]"><td>{y.year}</td><td>{y.outgoing}</td><td>{y.placed}</td><td>{y.placementPct ?? '—'}</td><td>{rupees(y.medianSalaryRupees)}</td><td>{rupees(y.maxSalaryRupees)}</td><td>{y.higherStudies}</td><td>{y.progressionPct ?? '—'}</td></tr>
          ))}</tbody>
        </table>
        {!data.years.length && <div className="text-[#7E746A]">No students have a batch year, so no year can be reported.</div>}
        <details className="text-[#6A6158]"><summary className="cursor-pointer font-semibold">How the figures are counted</summary>
          <ul className="list-disc ml-5 mt-1 space-y-1">{data.definitions.filter((d: string) => d.trim()).map((d: string, i: number) => <li key={i}>{d.replace(/^- /, '')}</li>)}</ul>
        </details>
      </div>

      <div className={card}>
        <b className="text-sm text-[#17151B]">Data completeness {data.ready ? '· ready to submit' : '· fix before submitting'}</b>
        {data.dataIssues.length === 0 && <div className="text-[#4A433C]">No open issues.</div>}
        {data.dataIssues.map((i: any) => (
          <div key={i.key} className="text-amber-800"><b>{i.count}</b> · {i.label}. <span className="text-[#6A6158]">{i.action}</span></div>
        ))}
      </div>

      <div className={card}>
        <b className="text-sm text-[#17151B]">Higher-studies records (NAAC 5.2.2 / NIRF)</b>
        <div className="text-[#6A6158]">An entry counts only after it has a proof link and an officer has verified it.</div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <input value={form.studentId} onChange={(e) => setForm({ ...form, studentId: e.target.value })} placeholder="Student ID" className={`${inp} w-24`} />
            <input value={form.programme} onChange={(e) => setForm({ ...form, programme: e.target.value })} placeholder="Programme" className={`${inp} w-40`} />
            <input value={form.institution} onChange={(e) => setForm({ ...form, institution: e.target.value })} placeholder="Institution" className={`${inp} w-44`} />
            <input value={form.admissionYear} onChange={(e) => setForm({ ...form, admissionYear: e.target.value })} placeholder="Year" className={`${inp} w-20`} />
            <input value={form.proofUrl} onChange={(e) => setForm({ ...form, proofUrl: e.target.value })} placeholder="Proof link (https://…)" className={`${inp} w-56`} />
            <button onClick={add} className="px-3 py-1 rounded-lg bg-brand-accent text-brand-accent-on font-semibold">Add</button>
          </div>
        )}
        <table className="w-full text-left">
          <thead><tr className="text-[#6A6158]"><th>Student</th><th>Programme</th><th>Institution</th><th>Status</th><th /></tr></thead>
          <tbody>{hs.map((h) => (
            <tr key={h.id} className="border-t border-[#DFD7C8]">
              <td>{h.studentName} <span className="text-[#9A8F80]">#{h.studentId} {h.rollNo || ''}</span></td><td>{h.programme}</td><td>{h.institution}</td>
              <td>{h.status}{h.reviewNote ? <span className="text-[#9A8F80]"> · {h.reviewNote}</span> : null}</td>
              <td className="space-x-2">{canEdit && h.status === 'pending' && <>
                {!h.proofUrl && <button onClick={() => addProof(h.id)} className="underline">Add proof</button>}
                {h.proofUrl && <a href={h.proofUrl} target="_blank" rel="noreferrer" className="underline">Proof</a>}
                {h.proofUrl && <button onClick={() => review(h.id, 'verified')} className="underline font-semibold">Verify</button>}
                <button onClick={() => review(h.id, 'rejected')} className="underline">Reject</button></>}
                {h.status !== 'pending' && h.proofUrl && <a href={h.proofUrl} target="_blank" rel="noreferrer" className="underline">Proof</a>}
              </td>
            </tr>
          ))}</tbody>
        </table>
        {!hs.length && <div className="text-[#7E746A]">None recorded yet.</div>}
      </div>
    </div>
  );
};
