'use client';

import React, { useState } from 'react';

const TONE: Record<string, string> = { high: 'text-emerald-700', medium: 'text-amber-800', low: 'text-rose-700' };

/** "Why?" disclosure for any score or recommendation that carries an explanation object. */
export const WhyBox: React.FC<{ e?: any; className?: string }> = ({ e, className = '' }) => {
  const [open, setOpen] = useState(false);
  if (!e) return null;
  return (
    <span className={className}>
      <button type="button" onClick={(ev) => { ev.stopPropagation(); setOpen(!open); }} className="text-[11px] underline text-brand-ink cursor-pointer">
        {open ? 'Hide why' : 'Why?'} · <span className={TONE[e.confidence?.label] || ''}>{e.confidence?.label} confidence</span>
      </button>
      {open && (
        <span className="block mt-1 p-2 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] text-[11px] text-[#4A433C] space-y-1 font-normal">
          <span className="block">{e.why}</span>
          <span className="block">{(e.factors || []).map((f: any, i: number) => <span key={i} className="block">• {f.name}: <b>{f.value}</b>{f.effect ? ` — ${f.effect}` : ''}</span>)}</span>
          <span className="block text-[#7E746A]">Confidence {Math.round((e.confidence?.value || 0) * 100)}%: {e.confidence?.meaning} Basis: {e.basis}.</span>
        </span>
      )}
    </span>
  );
};
