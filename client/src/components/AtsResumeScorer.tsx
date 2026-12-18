import React, { useState } from 'react';
import { CheckCircle2, FileCheck2, Loader2, Sparkles, Upload } from 'lucide-react';
import { apiRequest } from '../lib/api';

export interface AtsScoreResult {
  provider?: string;
  model?: string;
  candidateName: string;
  targetRole?: string;
  atsScore: number;
  verdict: string;
  breakdown?: {
    formatting?: number;
    skillsMatch?: number;
    impactMetrics?: number;
    experienceProjects?: number;
  };
  matchedSkills?: string[];
  missingKeywords?: string[];
  strengths?: string[];
  improvementTips?: string[];
  summary?: string;
  extractedText?: string;
}

interface AtsResumeScorerProps {
  title?: string;
  subtitle?: string;
  showToast?: (msg: string) => void;
  /** Student portal only: show a button that saves the scored resume to the student's own profile. */
  allowSaveToProfile?: boolean;
  onSaved?: () => void;
}

export const AtsScoreCard: React.FC<{ result: AtsScoreResult }> = ({ result }) => {
  const scoreColor =
    result.atsScore >= 80
      ? 'bg-emerald-600/12 text-emerald-700 border-emerald-600/30'
      : result.atsScore >= 65
      ? 'bg-brand-accent/12 text-brand-accent-ink border-brand-accent/30'
      : 'bg-amber-600/12 text-amber-800 border-amber-600/30';

  const breakdownItems = [
    { label: 'Formatting', val: result.breakdown?.formatting ?? 0 },
    { label: 'Skills Match', val: result.breakdown?.skillsMatch ?? 0 },
    { label: 'Impact & Metrics', val: result.breakdown?.impactMetrics ?? 0 },
    { label: 'Experience & Projects', val: result.breakdown?.experienceProjects ?? 0 },
  ];

  return (
    <div className="p-4 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] space-y-3 text-xs text-[#17151B]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DFD7C8] pb-2.5">
        <div>
          <div className="text-sm font-bold text-[#17151B]">{result.candidateName || 'Candidate'}</div>
          <div className="text-[11px] text-[#6A6158]">
            Target: {result.targetRole || 'General Placement'} • {result.verdict}
          </div>
        </div>
        <span className={`px-3 py-1 rounded-full border text-xs font-bold ${scoreColor}`}>
          ATS Score: {result.atsScore}/100
        </span>
      </div>

      {result.summary && <p className="text-[#4A433C] leading-relaxed">{result.summary}</p>}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {breakdownItems.map((b) => (
          <div key={b.label} className="p-2 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8]">
            <div className="flex items-center justify-between text-[10px] text-[#6A6158]">
              <span>{b.label}</span>
              <span className="font-bold text-[#17151B]">{b.val}%</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-[#EAE3D5] overflow-hidden">
              <div className="h-full bg-brand rounded-full" style={{ width: `${Math.min(100, Math.max(0, b.val))}%` }} />
            </div>
          </div>
        ))}
      </div>

      {(result.matchedSkills?.length || 0) > 0 && (
        <div>
          <div className="font-semibold text-[10px] uppercase text-[#6A6158] mb-1">Matched Skills</div>
          <div className="flex flex-wrap gap-1">
            {result.matchedSkills!.map((sk, idx) => (
              <span key={idx} className="px-2 py-0.5 rounded-md bg-brand-accent/12 text-brand-accent-ink text-[11px] font-medium">
                {sk}
              </span>
            ))}
          </div>
        </div>
      )}

      {(result.missingKeywords?.length || 0) > 0 && (
        <div>
          <div className="font-semibold text-[10px] uppercase text-[#6A6158] mb-1">Recommended Keywords to Add</div>
          <div className="flex flex-wrap gap-1">
            {result.missingKeywords!.map((kw, idx) => (
              <span key={idx} className="px-2 py-0.5 rounded-md bg-[#EAE3D5] text-[#4A433C] text-[11px]">
                + {kw}
              </span>
            ))}
          </div>
        </div>
      )}

      {(result.strengths?.length || 0) > 0 && (
        <div className="space-y-1">
          <div className="font-semibold text-[10px] uppercase text-[#6A6158]">Strengths</div>
          <ul className="space-y-0.5 text-[#4A433C]">
            {result.strengths!.map((s, idx) => (
              <li key={idx} className="flex items-start gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <span>{s}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(result.improvementTips?.length || 0) > 0 && (
        <div className="p-2.5 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] text-[#17151B]">
          <div className="font-semibold text-[10px] uppercase text-brand-ink mb-1">ATS Improvement Tips</div>
          <ul className="list-disc ml-4 space-y-0.5 text-[#4A433C]">
            {result.improvementTips!.map((tip, idx) => (
              <li key={idx}>{tip}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export const AtsResumeScorer: React.FC<AtsResumeScorerProps> = ({
  title = 'ATS Resume Checker (Score Any Resume)',
  subtitle = 'Upload any PDF/TXT/MD resume or paste resume text to get an independent ATS score — not tied to your demo profile.',
  showToast,
  allowSaveToProfile = false,
  onSaved,
}) => {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [targetRole, setTargetRole] = useState('');
  const [scoring, setScoring] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<AtsScoreResult | null>(null);

  const handleSaveToProfile = async () => {
    if (!file && text.trim().length < 30) return;
    setSaving(true);
    try {
      const fd = new FormData();
      fd.append('resumeText', text);
      if (file) fd.append('resume', file);
      await apiRequest('/api/student/resume/upload', { method: 'POST', body: fd });
      setSaved(true);
      showToast?.('Resume saved to your profile. Your T&P officer will review it.');
      onSaved?.();
    } catch (err: any) {
      showToast?.(err?.message || 'Could not save the resume to your profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleScore = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!file && text.trim().length < 30) {
      setError('Please upload a resume file (.pdf, .txt, .md) or paste at least 30 characters of resume text.');
      return;
    }
    setScoring(true);
    setSaved(false);
    try {
      const fd = new FormData();
      fd.append('resumeText', text);
      fd.append('targetRole', targetRole);
      if (file) fd.append('resume', file);
      const res = await apiRequest<AtsScoreResult>('/api/ai/resume/ats-score', {
        method: 'POST',
        body: fd,
      });
      setResult(res);
      if (res.extractedText && !text.trim()) {
        setText(res.extractedText);
      }
      showToast?.(`ATS Score ready: ${res.atsScore}/100`);
    } catch (err: any) {
      const msg = err?.message || 'Could not score resume.';
      setError(msg);
      showToast?.(msg);
    } finally {
      setScoring(false);
    }
  };

  return (
    <div className="p-5 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#17151B] flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-brand-ink" /> {title}
          </h3>
          <p className="text-xs text-[#6A6158] mt-0.5">{subtitle}</p>
        </div>
      </div>

      <form onSubmit={handleScore} className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4A433C]">
              <Upload className="w-3.5 h-3.5 text-brand-ink" />
              <input
                type="file"
                accept=".pdf,.txt,.md"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="text-xs text-[#4A433C] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-brand file:text-white cursor-pointer"
              />
            </label>
          </div>
          <input
            type="text"
            value={targetRole}
            onChange={(e) => setTargetRole(e.target.value)}
            placeholder="Target Role (optional, e.g. Full-Stack Developer, Backend Engineer)"
            className="w-full px-3 py-2 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
          />
          <textarea
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste any resume text here (or choose a PDF/TXT file above)..."
            className="w-full p-3 rounded-xl bg-[#F3EFE7] border border-[#CFC4B2] text-xs text-[#17151B]"
          />
          {error && <div className="text-xs text-rose-700 bg-rose-600/10 border border-rose-600/20 px-3 py-2 rounded-lg">{error}</div>}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={scoring}
              className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-strong text-brand-on text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {scoring ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {scoring ? 'Scoring Resume...' : 'Score Resume with ATS'}
            </button>
            {allowSaveToProfile && result && (
              <button
                type="button"
                onClick={handleSaveToProfile}
                disabled={saving || saved}
                className="px-4 py-2 rounded-xl bg-brand-accent hover:bg-brand-accent-strong text-brand-accent-on text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                {saved ? 'Saved to profile' : saving ? 'Saving...' : 'Save this resume to my profile'}
              </button>
            )}
            {(file || text || result) && (
              <button
                type="button"
                onClick={() => {
                  setFile(null);
                  setText('');
                  setResult(null);
                  setSaved(false);
                  setError('');
                }}
                className="px-3 py-2 rounded-xl bg-[#EAE3D5] hover:bg-[#DFD7C8] text-[#17151B] text-xs font-medium cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div>
          {result ? (
            <AtsScoreCard result={result} />
          ) : (
            <div className="h-full min-h-[220px] p-6 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8] flex flex-col items-center justify-center text-center text-xs text-[#6A6158]">
              <FileCheck2 className="w-7 h-7 text-brand-ink/70 mb-2" />
              <div className="font-semibold text-[#17151B]">Independent ATS Resume Evaluation</div>
              <p className="mt-1 max-w-sm">
                Upload any resume PDF or paste text on the left and click <strong>Score Resume with ATS</strong> to get an instant score out of 100, keyword match, and improvement tips.
              </p>
            </div>
          )}
        </div>
      </form>
    </div>
  );
};
