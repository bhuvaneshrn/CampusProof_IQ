import React, { useEffect } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, X } from 'lucide-react';
import { ErrorNote, Loading } from '../../../components/admin/ui';
import { Pill } from '../ui';

/** Full-height panel that slides in from the right: the evaluation workspaces open in it. */
export const SidePanel: React.FC<{
  title: string;
  subtitle?: React.ReactNode;
  onClose: () => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  children?: React.ReactNode;
}> = ({ title, subtitle, onClose, loading, error, onRetry, children }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex justify-end" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-6xl h-full bg-[#F3EFE7] border-l border-[#CFC4B2] shadow-2xl flex flex-col"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#DFD7C8] bg-[#FFFAF4]">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-[#17151B] truncate">{title}</h3>
            {subtitle && <div className="text-[11px] text-[#6A6158] flex flex-wrap items-center gap-2 mt-0.5">{subtitle}</div>}
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-[#6A6158] hover:bg-[#EAE3D5] cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          {loading ? <Loading label="Loading…" /> : error ? <ErrorNote message={error} onRetry={onRetry} /> : children}
        </div>
      </div>
    </div>
  );
};

export const Block: React.FC<{ icon?: React.FC<{ className?: string }>; title: string; children: React.ReactNode; right?: React.ReactNode; className?: string }> = ({
  icon: Icon,
  title,
  children,
  right,
  className = '',
}) => (
  <section className={`p-4 rounded-2xl bg-[#FFFAF4] border border-[#DFD7C8] space-y-2.5 ${className}`}>
    <div className="flex items-center justify-between gap-2">
      <h4 className="text-[12.5px] font-bold text-[#17151B] inline-flex items-center gap-1.5">
        {Icon && <Icon className="w-4 h-4 text-brand-ink" />} {title}
      </h4>
      {right}
    </div>
    <div className="text-[11.5px] text-[#2D2824] space-y-2">{children}</div>
  </section>
);

export const Muted: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="text-[11px] text-[#7E746A]">{children}</div>;

export const Fact: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <div className="text-[10px] uppercase tracking-wide text-[#7E746A] font-semibold">{label}</div>
    <div className="text-[12px] text-[#17151B] font-semibold">{children ?? '—'}</div>
  </div>
);

const TREND = {
  improved: { label: 'Improved', tone: 'good' as const, Icon: ArrowUpRight },
  declined: { label: 'Declined', tone: 'bad' as const, Icon: ArrowDownRight },
  consistent: { label: 'Consistent', tone: 'neutral' as const, Icon: ArrowRight },
  unchanged: { label: 'Unchanged', tone: 'neutral' as const, Icon: ArrowRight },
};

/** Improved / declined / consistent against the previous attempt; nothing for a first attempt. */
export const TrendPill: React.FC<{ trend?: string | null; delta?: number | null; unit?: string }> = ({ trend, delta, unit = ' pts' }) => {
  const t = TREND[(trend || '') as keyof typeof TREND];
  if (!t) return trend === 'first' ? <Pill>First attempt</Pill> : null;
  return (
    <Pill tone={t.tone}>
      <t.Icon className="w-3 h-3" /> {t.label}
      {delta != null && ` ${delta > 0 ? '+' : ''}${delta}${unit}`}
    </Pill>
  );
};

export const CodeBlock: React.FC<{ code?: string | null; language?: string | null; empty?: string }> = ({ code, language, empty }) =>
  code ? (
    <div className="rounded-xl border border-[var(--border-color)] overflow-hidden">
      {language && <div className="px-3 py-1 text-[10px] uppercase tracking-wide bg-[var(--surface-background)] text-[var(--text-secondary)]">{language}</div>}
      <pre className="max-h-80 overflow-auto p-3 bg-[var(--surface-elevated)] text-[var(--text-main)] text-[11px] leading-relaxed whitespace-pre">{code}</pre>
    </div>
  ) : (
    <Muted>{empty || 'No code recorded.'}</Muted>
  );

export const pctText = (v?: number | null) => (v == null ? '—' : `${Math.round(v * 10) / 10}%`);
