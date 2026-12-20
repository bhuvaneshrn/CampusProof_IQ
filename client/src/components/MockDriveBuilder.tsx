'use client';

import { todayISO } from '../lib/dates';
import { readRegistrationWindow, RegistrationWindowFields } from './MockRegistration';
import React, { useState } from 'react';
import { Briefcase, Download, Loader2, Trophy } from 'lucide-react';
import { apiRequest, getToken } from '../lib/api';

export async function downloadMockDrivePdf(mockId: number) {
  const token = getToken();
  const res = await fetch(`/api/tnp/mock-drives/${mockId}/report/pdf`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error(`PDF download failed (${res.status})`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Mock_Drive_Report_${mockId}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

interface BuilderProps {
  mode: 'tnp' | 'recruiter';
  recruiters?: any[];
  onCreated: (msg: string) => void;
}

export const MockDriveBuilder: React.FC<BuilderProps> = ({ mode, recruiters = [], onCreated }) => {
  const [company, setCompany] = useState('');
  const [role, setRole] = useState('');
  const [date, setDate] = useState(todayISO(7));
  const [timeStr, setTimeStr] = useState('10:00 AM');
  const [duration, setDuration] = useState('60');
  const [assignedRecId, setAssignedRecId] = useState('');
  const [minCgpa, setMinCgpa] = useState('');
  const [min12th, setMin12th] = useState('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);

  const [aptCount, setAptCount] = useState('30');
  const [parCount, setParCount] = useState('2');
  const [codCount, setCodCount] = useState('2');
  const [macCount, setMacCount] = useState('0');
  const [itvCount, setItvCount] = useState('3');
  const [topics, setTopics] = useState('');

  const [designerOpen, setDesignerOpen] = useState(false);
  const [mcqList, setMcqList] = useState<any[]>([]);
  const [parList, setParList] = useState<any[]>([]);
  const [codList, setCodList] = useState<any[]>([]);

  const [draftMcqQ, setDraftMcqQ] = useState('');
  const [draftMcqOpts, setDraftMcqOpts] = useState('Option A, Option B, Option C, Option D');
  const [draftMcqAns, setDraftMcqAns] = useState('0');
  const [draftParTitle, setDraftParTitle] = useState('');
  const [draftParPrompt, setDraftParPrompt] = useState('');
  const [draftCodTitle, setDraftCodTitle] = useState('');
  const [draftCodPrompt, setDraftCodPrompt] = useState('');
  const [draftCodMarks, setDraftCodMarks] = useState('10');
  const [draftTests, setDraftTests] = useState<{ input: string; expected: string; hidden: boolean }[]>([
    { input: '', expected: '', hidden: false },
    { input: '', expected: '', hidden: true },
  ]);
  const [codError, setCodError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!role.trim()) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('companyName', company.trim() || 'Company Recruiter');
      fd.append('targetRole', role.trim());
      fd.append('scheduledDate', date);
      fd.append('scheduledTime', timeStr);
      if (mode === 'tnp') {
        const { registrationStartsAt, registrationEndsAt } = readRegistrationWindow(e.currentTarget);
        if (registrationStartsAt && registrationEndsAt) {
          fd.append('registrationStartsAt', registrationStartsAt);
          fd.append('registrationEndsAt', registrationEndsAt);
        }
      }
      fd.append('durationMinutes', String(Math.max(10, Number(duration || 60))));
      if (assignedRecId) fd.append('assignedRecruiterId', assignedRecId);
      if (minCgpa.trim()) fd.append('minCgpa', minCgpa.trim());
      if (min12th.trim()) fd.append('minTwelfthPct', min12th.trim());
      fd.append('aptitudeCount', String(Math.max(0, Number(aptCount || 0))));
      fd.append('paragraphCount', String(Math.max(0, Number(parCount || 0))));
      fd.append('codingCount', String(Math.min(2, Math.max(0, Number(codCount || 0)))));
      fd.append('machineCount', String(Math.max(0, Number(macCount || 0))));
      fd.append('interviewCount', String(Math.max(0, Number(itvCount || 0))));
      if (topics.trim()) fd.append('manualTopics', topics.trim());
      if (mcqList.length > 0) fd.append('customAptitudeJson', JSON.stringify(mcqList));
      if (parList.length > 0) fd.append('customParagraphJson', JSON.stringify(parList));
      if (codList.length > 0) fd.append('customCodingJson', JSON.stringify(codList));
      if (pdfFile) fd.append('requirementPdf', pdfFile);

      const res = await apiRequest<any>('/api/tnp/company-mock-drives', { method: 'POST', body: fd });
      onCreated(res.message || 'Mock Drive saved!');
      setCompany('');
      setRole('');
      setMinCgpa('');
      setMin12th('');
      setPdfFile(null);
      setTopics('');
      setMcqList([]);
      setParList([]);
      setCodList([]);
      setDesignerOpen(false);
    } catch (err: any) {
      onCreated(err.message || 'Failed to create Mock Drive');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="glass-card p-5 rounded-2xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-[#17151B] flex items-center gap-2">
            <Briefcase className="w-4 h-4 text-brand" />
            {mode === 'recruiter'
              ? 'Request Company Mock Drive (Sent to T&P Officer for Confirmation & Scheduling)'
              : 'Create / Assign Company Recruiter Mock Drive (MCQ, Paragraph, Coding & Optional PDF)'}
          </h3>
          <p className="text-xs text-[#6A6158]">
            Set optional CGPA &amp; 12th % eligibility, choose exact counts for MCQ, Paragraph, and Coding questions, or design them manually.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDesignerOpen((v) => !v)}
          className="px-3 py-1.5 rounded-xl glass-option text-xs font-semibold cursor-pointer shrink-0"
        >
          {designerOpen ? 'Hide Question Designer' : 'Design MCQ / Paragraph / Coding'}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <input
          placeholder="Company Name (e.g. TechCorp Global)"
          value={company}
          onChange={(e) => setCompany(e.target.value)}
          className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
        />
        <input
          required
          placeholder="Required Role * (e.g. Backend Developer)"
          value={role}
          onChange={(e) => setRole(e.target.value)}
          className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
        />
        <div className="grid grid-cols-2 gap-2">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="px-2.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs" />
          <input placeholder="Time (10:00 AM)" value={timeStr} onChange={(e) => setTimeStr(e.target.value)} className="px-2.5 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs" />
        </div>
        <input
          type="number"
          step="0.1"
          placeholder="Min CGPA (Optional)"
          value={minCgpa}
          onChange={(e) => setMinCgpa(e.target.value)}
          className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
        />
        <input
          type="number"
          step="0.5"
          placeholder="Min 12th % (Optional)"
          value={min12th}
          onChange={(e) => setMin12th(e.target.value)}
          className="px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
        />
        <label className="px-3 py-2 rounded-xl glass-option text-xs flex items-center justify-between gap-2 cursor-pointer">
          <span className="truncate">{pdfFile ? pdfFile.name : 'Upload Requirement PDF (Optional)'}</span>
          <input type="file" accept=".pdf,.txt,.md,.doc,.docx" onChange={(e) => setPdfFile(e.target.files?.[0] || null)} className="hidden" />
        </label>
      </div>

      {mode === 'tnp' && <RegistrationWindowFields />}

      <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5">
        <div>
          <label className="block text-[10px] text-[#6A6158] mb-1">MCQ #</label>
          <input type="number" min="0" max="30" value={aptCount} onChange={(e) => setAptCount(e.target.value)} className="w-full px-2.5 py-1.5 rounded-xl text-xs border border-[#CFC4B2]" />
        </div>
        <div>
          <label className="block text-[10px] text-[#6A6158] mb-1">Paragraph #</label>
          <input type="number" min="0" max="10" value={parCount} onChange={(e) => setParCount(e.target.value)} className="w-full px-2.5 py-1.5 rounded-xl text-xs border border-[#CFC4B2]" />
        </div>
        <div>
          <label className="block text-[10px] text-[#6A6158] mb-1">Machine tests # (max 2)</label>
          <input type="number" min="0" max="2" value={codCount} onChange={(e) => setCodCount(e.target.value)} className="w-full px-2.5 py-1.5 rounded-xl text-xs border border-[#CFC4B2]" />
        </div>
        <div>
          <label className="block text-[10px] text-[#6A6158] mb-1">Old-style text task #</label>
          <input type="number" min="0" max="5" value={macCount} onChange={(e) => setMacCount(e.target.value)} className="w-full px-2.5 py-1.5 rounded-xl text-xs border border-[#CFC4B2]" />
        </div>
        <div>
          <label className="block text-[10px] text-[#6A6158] mb-1">Interview #</label>
          <input type="number" min="0" max="10" value={itvCount} onChange={(e) => setItvCount(e.target.value)} className="w-full px-2.5 py-1.5 rounded-xl text-xs border border-[#CFC4B2]" />
        </div>
        {mode === 'tnp' ? (
          <div>
            <label className="block text-[10px] text-[#6A6158] mb-1">Assign Recruiter (Opt.)</label>
            <select value={assignedRecId} onChange={(e) => setAssignedRecId(e.target.value)} className="w-full px-2.5 py-1.5 rounded-xl text-xs border border-[#CFC4B2]">
              <option value="">None (T&amp;P Direct)</option>
              {recruiters.map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
        ) : (
          <div>
            <label className="block text-[10px] text-[#6A6158] mb-1">Duration (mins)</label>
            <input type="number" min="15" max="180" value={duration} onChange={(e) => setDuration(e.target.value)} className="w-full px-2.5 py-1.5 rounded-xl text-xs border border-[#CFC4B2]" />
          </div>
        )}
      </div>

      {designerOpen && (
        <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] space-y-3">
          <div className="text-xs font-bold text-[#17151B]">Manual Question Designer (MCQ, Paragraph &amp; Coding)</div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-center">
            <input placeholder="MCQ Question" value={draftMcqQ} onChange={(e) => setDraftMcqQ(e.target.value)} className="md:col-span-2 px-2.5 py-1.5 rounded-lg text-xs border border-[#DFD7C8]" />
            <input placeholder="4 comma options" value={draftMcqOpts} onChange={(e) => setDraftMcqOpts(e.target.value)} className="px-2.5 py-1.5 rounded-lg text-xs border border-[#DFD7C8]" />
            <div className="flex gap-1.5">
              <select value={draftMcqAns} onChange={(e) => setDraftMcqAns(e.target.value)} className="px-2 py-1.5 rounded-lg text-xs border border-[#DFD7C8]">
                <option value="0">Ans: A</option>
                <option value="1">Ans: B</option>
                <option value="2">Ans: C</option>
                <option value="3">Ans: D</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  if (!draftMcqQ.trim()) return;
                  const opts = draftMcqOpts.split(',').map((s) => s.trim());
                  if (opts.length < 2 || opts.some((o) => !o)) { alert('Enter at least two non-blank comma-separated options.'); return; }
                  if (new Set(opts.map((o) => o.toLowerCase())).size !== opts.length) { alert('Options must be distinct.'); return; }
                  if (Number(draftMcqAns) >= opts.length) { alert(`Correct answer ${'ABCD'[Number(draftMcqAns)]} does not exist: only ${opts.length} options entered.`); return; }
                  setMcqList([...mcqList, { q: draftMcqQ.trim(), options: opts, ans: Number(draftMcqAns), topic: 'Custom' }]);
                  setDraftMcqQ('');
                }}
                className="px-2.5 py-1.5 rounded-lg bg-brand text-brand-on text-xs font-semibold cursor-pointer"
              >
                +MCQ ({mcqList.length})
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2 items-center">
            <input placeholder="Paragraph Question Title" value={draftParTitle} onChange={(e) => setDraftParTitle(e.target.value)} className="px-2.5 py-1.5 rounded-lg text-xs border border-[#DFD7C8]" />
            <input placeholder="Paragraph / Descriptive Prompt" value={draftParPrompt} onChange={(e) => setDraftParPrompt(e.target.value)} className="px-2.5 py-1.5 rounded-lg text-xs border border-[#DFD7C8]" />
            <button
              type="button"
              onClick={() => {
                if (!draftParTitle.trim() || !draftParPrompt.trim()) return;
                setParList([...parList, { id: parList.length + 1, title: draftParTitle.trim(), prompt: draftParPrompt.trim(), maxMarks: 15 }]);
                setDraftParTitle('');
                setDraftParPrompt('');
              }}
              className="px-2.5 py-1.5 rounded-lg bg-[#38BDF8] text-[#070B14] text-xs font-bold cursor-pointer"
            >
              +Paragraph ({parList.length})
            </button>
          </div>

          <div className="space-y-2 rounded-xl border border-[#DFD7C8] p-3">
            <div className="text-xs font-bold text-[#17151B]">Machine test problems ({codList.length}/2) — each runs against its own test cases</div>
            {codList.map((cq, i) => (
              <div key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F3EFE7] p-2 text-xs">
                <span><b>{cq.title}</b> • {cq.marks} marks • {cq.testCases.length} tests ({cq.testCases.filter((t: any) => t.hidden).length} hidden)</span>
                <button type="button" onClick={() => setCodList(codList.filter((_, j) => j !== i))} className="cursor-pointer text-rose-700">Remove</button>
              </div>
            ))}
            {codList.length < 2 && (
              <div className="space-y-2">
                <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
                  <input placeholder="Problem title" value={draftCodTitle} onChange={(e) => setDraftCodTitle(e.target.value)} className="px-2.5 py-1.5 rounded-lg text-xs border border-[#DFD7C8] md:col-span-3" />
                  <input type="number" min="1" max="50" placeholder="Marks" value={draftCodMarks} onChange={(e) => setDraftCodMarks(e.target.value)} className="px-2.5 py-1.5 rounded-lg text-xs border border-[#DFD7C8]" />
                </div>
                <textarea rows={3} placeholder="Problem statement, input format and output format" value={draftCodPrompt} onChange={(e) => setDraftCodPrompt(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg text-xs border border-[#DFD7C8]" />
                <div className="text-[11px] font-semibold text-[#4A433C]">Test cases (input is fed to the program; the output must match the expected output). Visible tests are shown to students as examples; hidden tests are used for scoring.</div>
                {draftTests.map((t, i) => (
                  <div key={i} className="grid grid-cols-1 items-start gap-2 md:grid-cols-[1fr_1fr_auto_auto]">
                    <textarea rows={2} placeholder="Input" value={t.input} onChange={(e) => setDraftTests(draftTests.map((x, j) => (j === i ? { ...x, input: e.target.value } : x)))} className="px-2.5 py-1.5 rounded-lg font-mono text-xs border border-[#DFD7C8]" />
                    <textarea rows={2} placeholder="Expected output" value={t.expected} onChange={(e) => setDraftTests(draftTests.map((x, j) => (j === i ? { ...x, expected: e.target.value } : x)))} className="px-2.5 py-1.5 rounded-lg font-mono text-xs border border-[#DFD7C8]" />
                    <label className="flex items-center gap-1 pt-2 text-[11px] text-[#4A433C]"><input type="checkbox" checked={t.hidden} onChange={(e) => setDraftTests(draftTests.map((x, j) => (j === i ? { ...x, hidden: e.target.checked } : x)))} /> Hidden</label>
                    <button type="button" disabled={draftTests.length <= 2} onClick={() => setDraftTests(draftTests.filter((_, j) => j !== i))} className="cursor-pointer pt-2 text-[11px] text-rose-700 disabled:opacity-40">Remove</button>
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" disabled={draftTests.length >= 10} onClick={() => setDraftTests([...draftTests, { input: '', expected: '', hidden: true }])} className="px-2.5 py-1.5 rounded-lg glass-option text-xs font-semibold cursor-pointer disabled:opacity-50">+ Test case</button>
                  <button
                    type="button"
                    onClick={() => {
                      const tests = draftTests.filter((t) => t.expected.trim() !== '');
                      if (!draftCodTitle.trim() || !draftCodPrompt.trim()) return setCodError('Give the problem a title and a statement.');
                      if (tests.length < 2) return setCodError('Add at least 2 test cases with an expected output.');
                      if (!tests.some((t) => t.hidden)) return setCodError('Mark at least one test case as hidden, so scoring is not just the visible examples.');
                      setCodError('');
                      setCodList([...codList, { id: codList.length + 1, title: draftCodTitle.trim(), difficulty: 'Medium', prompt: draftCodPrompt.trim(), marks: Math.min(50, Math.max(1, Number(draftCodMarks) || 10)), sampleInput: (tests.find((t) => !t.hidden) || tests[0]).input, sampleOutput: (tests.find((t) => !t.hidden) || tests[0]).expected, starterCode: 'def solve():\n    pass\n\n\nsolve()\n', testCases: tests.map((t) => ({ input: t.input, expected: t.expected, hidden: t.hidden })) }]);
                      setDraftCodTitle('');
                      setDraftCodPrompt('');
                      setDraftTests([{ input: '', expected: '', hidden: false }, { input: '', expected: '', hidden: true }]);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-brand-accent text-brand-accent-on text-xs font-semibold cursor-pointer"
                  >
                    Add machine test problem
                  </button>
                  {codError && <span role="alert" className="text-[11px] text-rose-700">{codError}</span>}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <input
          placeholder="Topics / JD Focus (Optional, e.g. System Design, SQL, DSA)"
          value={topics}
          onChange={(e) => setTopics(e.target.value)}
          className="flex-1 min-w-[220px] px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs"
        />
        <button
          type="submit"
          disabled={busy}
          className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60"
        >
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {mode === 'recruiter' ? 'Submit Mock Drive Request to T&P' : 'Publish / Assign Mock Drive'}
        </button>
      </div>
    </form>
  );
};

export const MockDriveReportModal: React.FC<{ report: any; onClose: () => void }> = ({ report: initial, onClose }) => {
  const [fresh, setFresh] = useState<any>(null);
  const [resuming, setResuming] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const report = fresh || initial;
  if (!report) return null;

  // A student auto-submitted by a stray ESC or a camera warning can be let back in. Finished rounds stay; they restart from the round they were in.
  const resume = async (row: any) => {
    const reason = window.prompt(`Let ${row.studentName} continue from ${row.resumeFrom}? ${row.keeps.length ? `Kept: ${row.keeps.join(', ')}. ` : ''}Add a short note (optional):`, '');
    if (reason === null) return;
    setResuming(row.studentId);
    try {
      const res = await apiRequest<any>(`/api/tnp/mock-drives/${report.mockDrive.id}/students/${row.studentId}/resume`, { method: 'POST', body: JSON.stringify({ reason }) });
      setNotice(res.message);
      setFresh(await apiRequest<any>(`/api/tnp/mock-drives/${report.mockDrive.id}/report`));
    } catch (err: any) {
      setNotice(err?.message || 'Could not resume this student.');
    } finally {
      setResuming(null);
    }
  };
  const interrupted: any[] = report.interrupted || [];
  const md = report.mockDrive || {};
  const m = report.metrics || {};
  const top = report.topPerformers || [];
  return (
    <div className="glass-card rounded-2xl p-5 space-y-4 border border-brand/40">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-bold text-[#17151B]">Mock Drive Report: {md.title}</h4>
          <div className="text-xs text-[#6A6158]">
            {md.scheduled_date} at {md.scheduled_time || '10:00 AM'} • Avg Score: <b>{m.avgScorePct}%</b> • Red-Flagged/COPY: <b className="text-rose-600">{m.redFlaggedCount ?? 0}</b>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void downloadMockDrivePdf(md.id)}
            className="px-3 py-1.5 rounded-xl bg-brand-accent text-brand-accent-on text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Download Systematic PDF
          </button>
          <button onClick={onClose} className="px-3 py-1.5 rounded-xl glass-option text-xs cursor-pointer">Close</button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
        <div className="p-3 rounded-xl glass-option">Registered: <b>{m.registeredCount}</b></div>
        <div className="p-3 rounded-xl glass-option">Present: <b>{m.presentCount}</b></div>
        <div className="p-3 rounded-xl glass-option">Attempted: <b>{m.attemptedCount}</b></div>
        <div className="p-3 rounded-xl glass-option">Qualified: <b className="text-brand-accent-ink">{m.qualifiedCount}</b></div>
        <div className="p-3 rounded-xl glass-option">Avg Score: <b>{m.avgScorePct}%</b></div>
      </div>

      {(interrupted.length > 0 || notice) && (
        <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
          <div className="text-xs font-bold text-[#17151B]">Auto-submitted by proctoring ({interrupted.length})</div>
          <p className="text-[11px] text-[#4A433C]">
            If the cause was accidental (for example pressing Esc), let the student continue. Rounds they already finished are kept with their answers; they restart only from the round they were in.
          </p>
          {notice && <div role="status" className="text-[11px] font-semibold text-brand-ink">{notice}</div>}
          {interrupted.map((row: any) => (
            <div key={row.studentId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#FFFAF4] p-2 text-xs">
              <div>
                <b className="text-[#17151B]">{row.studentName}</b> <span className="text-[#6A6158]">({row.rollNo || '—'} • {row.branch || '—'})</span>
                <div className="text-[11px] text-[#6A6158]">
                  {row.proctoringStatus === 'RED_FLAGGED' ? 'Left fullscreen / pressed Esc' : 'Camera warnings'} • resumes from <b>{row.resumeFrom}</b>
                  {row.keeps.length ? ` • keeps ${row.keeps.join(', ')}` : ' • nothing finished yet'}
                </div>
              </div>
              <button type="button" disabled={resuming === row.studentId} onClick={() => void resume(row)} className="cursor-pointer rounded-lg bg-brand px-3 py-1.5 text-[11px] font-semibold text-brand-on disabled:opacity-60">
                {resuming === row.studentId ? 'Allowing…' : `Let ${row.studentName.split(' ')[0]} resume`}
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2">
        <div className="text-xs font-bold text-[#17151B] flex items-center gap-1.5">
          <Trophy className="w-4 h-4 text-brand" /> Top Performers
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[#6A6158] border-b border-[#DFD7C8]">
                <th className="py-1.5 pr-3">Rank</th>
                <th className="py-1.5 pr-3">Student</th>
                <th className="py-1.5 pr-3">Dept</th>
                <th className="py-1.5 pr-3">Score</th>
                <th className="py-1.5 pr-3">Proctoring</th>
                <th className="py-1.5">Status</th>
              </tr>
            </thead>
            <tbody>
              {top.length === 0 ? (
                <tr><td colSpan={6} className="py-3 text-[#6A6158]">No submissions recorded yet.</td></tr>
              ) : top.map((p: any) => (
                <tr key={`${p.rank}-${p.student_id}`} className="border-b border-[#EAE3D5]/60">
                  <td className="py-2 pr-3 font-extrabold text-brand">#{p.rank}</td>
                  <td className="py-2 pr-3 font-semibold text-[#17151B]">{p.student_name} <span className="text-[#6A6158] font-normal">({p.roll_no})</span></td>
                  <td className="py-2 pr-3">{p.branch}</td>
                  <td className="py-2 pr-3 font-bold">{p.totalScore}/{p.totalMax} ({p.totalPct}%)</td>
                  <td className="py-2 pr-3">
                    <span className={`semantic-status-label px-2 py-0.5 rounded-full text-[10px] font-bold ${p.proctoringStatus === 'CLEAN' ? 'semantic-status-surface--success' : 'semantic-status-surface--error'}`}>
                      {p.proctoringStatus}
                    </span>
                  </td>
                  <td className="py-2">{p.qualified ? 'Qualified' : 'Not Qualified'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
