import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileCheck2, Info, Loader2, Sparkles, Upload } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { AtsScoreCard, AtsScoreResult } from './AtsResumeScorer';
import { ProtectedFileLink } from './ProtectedFileLink';

export interface ResumeNameCheck {
  status: 'match' | 'partial' | 'mismatch' | 'not_found' | 'unreadable';
  message: string;
  extractedName?: string | null;
  registeredName?: string;
  needsReview?: boolean;
  needsAttention?: boolean;
  resolution?: string | null;
}

/** Advisory identity-consistency notice. Never blocks the student; a mismatch is "please review", not an accusation. */
export const ResumeNameCheckBanner: React.FC<{
  check: ResumeNameCheck;
  onConfirm?: (note: string) => Promise<void>;
  onReplace?: () => void;
}> = ({ check, onConfirm, onReplace }) => {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  if (check.status === 'match') {
    return (
      <div className="p-2.5 rounded-lg bg-emerald-600/10 border border-emerald-600/25 text-xs text-emerald-800 flex items-center gap-2">
        <CheckCircle2 className="w-4 h-4 shrink-0" /> Name on resume matches your registered name.
      </div>
    );
  }
  if (check.resolution) {
    return (
      <div className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] text-xs text-[#4A433C] flex items-center gap-2">
        <Info className="w-4 h-4 shrink-0 text-brand-ink" /> You confirmed this resume is yours. Your T&amp;P officer can see that note.
      </div>
    );
  }
  return (
    <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/40 text-xs text-amber-900 space-y-2">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="font-semibold">Please check your resume</div>
          <div>{check.message}</div>
          {check.extractedName && (
            <div>
              Name found on resume: <strong>{check.extractedName}</strong> • Registered name: <strong>{check.registeredName}</strong>
            </div>
          )}
          <div className="text-[11px] opacity-80">This is only a consistency check. Nothing is rejected because of it.</div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-6">
        {onReplace && (
          <button type="button" onClick={onReplace} className="px-3 py-1.5 rounded-lg bg-brand text-brand-on font-semibold cursor-pointer">
            Upload the correct resume
          </button>
        )}
        {onConfirm && (
          <>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note, e.g. I use my short name on resumes"
              className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg bg-[#FFFAF4] border border-[#CFC4B2] text-xs text-[#17151B]"
            />
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try { await onConfirm(note); } finally { setBusy(false); }
              }}
              className="px-3 py-1.5 rounded-lg bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[#17151B] font-semibold cursor-pointer disabled:opacity-60"
            >
              This is my resume
            </button>
          </>
        )}
      </div>
    </div>
  );
};

/**
 * The student's one resume: uploaded once (at sign-up or here), then reused for ATS scoring, AI interviews and
 * T&P review. ATS scoring runs on the stored resume, so there is no second upload.
 */
export const ProfileResumeCard: React.FC<{ showToast?: (m: string) => void; onChanged?: () => void }> = ({ showToast, onChanged }) => {
  const [status, setStatus] = useState<any>(null);
  const [uploading, setUploading] = useState(false);
  const [targetRole, setTargetRole] = useState('');
  const [scoring, setScoring] = useState(false);
  const [result, setResult] = useState<AtsScoreResult | null>(null);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    try {
      setStatus(await apiRequest('/api/student/resume/status'));
    } catch {}
  };
  useEffect(() => { void load(); }, []);

  const upload = async (file: File) => {
    setUploading(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('resumeText', '');
      fd.append('resume', file);
      const res = await apiRequest('/api/student/resume/upload', { method: 'POST', body: fd });
      setResult(null);
      showToast?.(res.nameCheck?.needsAttention ? 'Resume saved. Please review the name check below.' : 'Resume saved to your profile.');
      await load();
      onChanged?.();
    } catch (err: any) {
      setError(err?.message || 'Could not upload the resume.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const score = async () => {
    setScoring(true);
    setError('');
    try {
      const res = await apiRequest<AtsScoreResult>('/api/student/resume/ats-score', {
        method: 'POST',
        body: JSON.stringify({ targetRole }),
      });
      setResult(res);
      showToast?.(`ATS score ready: ${res.atsScore}/100`);
    } catch (err: any) {
      setError(err?.message || 'Could not score the resume.');
    } finally {
      setScoring(false);
    }
  };

  const confirmName = async (note: string) => {
    try {
      await apiRequest('/api/student/resume/name-check/resolve', { method: 'POST', body: JSON.stringify({ note }) });
      showToast?.('Saved. Your T&P officer will see your confirmation.');
      await load();
      onChanged?.();
    } catch (err: any) {
      showToast?.(err?.message || 'Could not save your confirmation.');
    }
  };

  const hasResume = Boolean(status?.hasResume);
  const readable = hasResume && (status?.textLength || 0) >= 30;

  return (
    <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-[#17151B] flex items-center gap-2">
          <FileCheck2 className="w-4 h-4 text-brand-ink" /> Your resume &amp; ATS score
        </h3>
        <p className="text-xs text-[#6A6158] mt-0.5">
          Upload your resume once. The same file is used for your ATS score, AI interviews and T&amp;P review, so you never upload it again.
        </p>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept=".pdf,.txt,.md"
        className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }}
      />

      <div className="flex flex-wrap items-center gap-2">
        {hasResume ? (
          <>
            {status?.fileUrl && String(status.fileUrl).startsWith('http') ? (
              <a href={status.fileUrl} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-brand-ink underline">Open resume on file</a>
            ) : status?.fileUrl ? (
              <ProtectedFileLink fileUrl={status.fileUrl} label="Open resume on file" />
            ) : (
              <span className="text-xs text-[#4A433C]">Resume text is on file.</span>
            )}
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="px-3 py-1.5 rounded-lg bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[#17151B] text-xs font-semibold cursor-pointer flex items-center gap-1.5 disabled:opacity-60"
            >
              {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />} Replace resume
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} Upload resume (PDF / TXT / MD)
          </button>
        )}
      </div>

      {status?.nameCheck && (
        <ResumeNameCheckBanner check={status.nameCheck} onConfirm={confirmName} onReplace={() => fileRef.current?.click()} />
      )}

      {hasResume && !readable && (
        <div className="p-2.5 rounded-lg bg-[#F3EFE7] border border-[#DFD7C8] text-xs text-[#4A433C]">
          We could not read text from this file, so it cannot be scored yet. Upload a text-based PDF.
        </div>
      )}

      {readable && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-3">
            <input
              type="text"
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
              placeholder="Target role (optional, e.g. Backend Engineer)"
              className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
            />
            <button
              type="button"
              disabled={scoring}
              onClick={score}
              className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {scoring ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {scoring ? 'Scoring...' : 'Score my resume with ATS'}
            </button>
          </div>
          <div>{result && <AtsScoreCard result={result} />}</div>
        </div>
      )}

      {error && <div className="text-xs text-rose-700 bg-rose-600/10 border border-rose-600/20 px-3 py-2 rounded-lg">{error}</div>}
    </div>
  );
};
