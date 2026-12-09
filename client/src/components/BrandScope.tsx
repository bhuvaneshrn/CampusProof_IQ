import React from 'react';
import { BarChart3, LayoutDashboard, ShieldCheck, Users } from 'lucide-react';
import { BrandColors, brandTokens } from '../lib/brand';

/** Re-themes everything inside it with one college's colours, whatever the surrounding portal uses. */
export const BrandScope: React.FC<{ colors: Partial<BrandColors> | null | undefined; className?: string; children: React.ReactNode }> = ({
  colors,
  className,
  children,
}) => (
  <div className={className} style={brandTokens(colors) as React.CSSProperties} data-brand-scope={colors?.primaryColor || 'default'}>
    {children}
  </div>
);

/** A miniature portal (menu, header, card, button, chart, status) drawn with the given branding. */
export const PortalPreview: React.FC<{ colors: Partial<BrandColors>; name: string; code?: string; logoUrl?: string | null }> = ({
  colors,
  name,
  code,
  logoUrl,
}) => (
  <BrandScope colors={colors} className="rounded-xl border border-[#DFD7C8] overflow-hidden bg-[#F3EFE7] text-[10px] select-none">
    <div className="flex" aria-label={`Portal preview for ${name}`}>
      <div className="w-28 shrink-0 bg-[#FFFAF4] border-r border-[#DFD7C8] p-2 space-y-1">
        <div className="flex items-center gap-1.5 pb-1.5 mb-1 border-b border-[#DFD7C8]">
          {logoUrl ? (
            <img src={logoUrl} alt="" className="w-5 h-5 rounded object-contain bg-white" />
          ) : (
            <span className="w-5 h-5 rounded bg-brand flex items-center justify-center">
              <ShieldCheck className="w-3 h-3 text-brand-on" />
            </span>
          )}
          <span className="font-bold truncate text-[#17151B]">{code || name}</span>
        </div>
        <div className="flex items-center gap-1 px-1.5 py-1 rounded bg-brand text-brand-on font-semibold">
          <LayoutDashboard className="w-3 h-3" /> Dashboard
        </div>
        <div className="flex items-center gap-1 px-1.5 py-1 rounded text-[#4A433C]">
          <Users className="w-3 h-3" /> Students
        </div>
        <div className="flex items-center gap-1 px-1.5 py-1 rounded text-[#4A433C]">
          <BarChart3 className="w-3 h-3" /> Reports
        </div>
      </div>
      <div className="flex-1 min-w-0">
        <div className="px-2.5 py-1.5 bg-[#FFFAF4] border-b-2 border-brand/40 font-bold text-[#17151B] truncate">{name}</div>
        <div className="p-2.5 space-y-2">
          <div className="p-2 rounded-lg bg-[#FFFAF4] border border-[#DFD7C8] space-y-1.5">
            <div className="font-bold text-brand-ink">Placement readiness</div>
            <div className="flex items-end gap-1 h-8" aria-hidden>
              {[60, 85, 45, 70].map((h, i) => (
                <span key={i} className={`flex-1 rounded-t ${i % 2 ? 'bg-brand-accent' : 'bg-brand'}`} style={{ height: `${h}%` }} />
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <span className="px-1.5 py-0.5 rounded bg-brand-accent/12 text-brand-accent-ink font-semibold">Verified</span>
              <span className="px-1.5 py-0.5 rounded bg-brand/12 text-brand-ink font-semibold">Pending</span>
            </div>
          </div>
          <span className="inline-block px-2 py-1 rounded-md bg-brand text-brand-on font-semibold">Primary button</span>
        </div>
      </div>
    </div>
  </BrandScope>
);
