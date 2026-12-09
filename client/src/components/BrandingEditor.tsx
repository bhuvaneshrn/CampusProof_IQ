import React, { useEffect, useState } from 'react';
import { Image, Palette, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { BRANDING_EVENT, DEFAULT_ACCENT, DEFAULT_PRIMARY, brandReport } from '../lib/brand';
import { PortalPreview } from './BrandScope';
import { Button, ErrorNote, Loading, formatTime, inputClass } from './admin/ui';

const HEX = /^#[0-9A-Fa-f]{6}$/;

/** College name, logo and colours. The backend restricts College Admins to their own college and audits every change. */
export const BrandingEditor: React.FC<{ collegeId: number; onSaved?: (branding: any) => void }> = ({ collegeId, onSaved }) => {
  const [branding, setBranding] = useState<any>(null);
  const [name, setName] = useState('');
  const [primary, setPrimary] = useState(DEFAULT_PRIMARY);
  const [accent, setAccent] = useState(DEFAULT_ACCENT);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const apply = (b: any, saved = false) => {
    setBranding(b);
    setName(b.name);
    setPrimary(b.primaryColor);
    setAccent(b.accentColor);
    if (saved) {
      onSaved?.(b);
      window.dispatchEvent(new CustomEvent(BRANDING_EVENT, { detail: b }));
    }
  };

  useEffect(() => {
    setBranding(null);
    setError('');
    apiRequest(`/api/colleges/${collegeId}/branding`).then((b) => apply(b)).catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collegeId]);

  const run = async (label: string, request: () => Promise<any>, done: string) => {
    setBusy(label);
    setError('');
    setNotice('');
    try {
      apply(await request(), true);
      setNotice(done);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const previewColors = { primaryColor: HEX.test(primary) ? primary : branding?.primaryColor, accentColor: HEX.test(accent) ? accent : branding?.accentColor };
  const report = branding ? brandReport(previewColors) : null;
  const dirty = branding && (name !== branding.name || primary.toUpperCase() !== branding.primaryColor || accent.toUpperCase() !== branding.accentColor);

  if (!branding && error) return <ErrorNote message={error} />;
  if (!branding) return <Loading label="Loading branding..." />;

  return (
    <div className="space-y-4">
      {error && <ErrorNote message={error} />}
      {notice && <div role="status" className="text-xs px-3 py-2 rounded-lg bg-brand-accent/10 text-brand-accent-ink">{notice}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <div className="space-y-2">
          <div className="text-[11px] font-semibold text-[#6A6158]">
            Live preview{dirty ? ' (unsaved changes)' : ''}: these colours apply to menus, buttons, cards, charts and status labels across the whole portal.
          </div>
          <PortalPreview colors={previewColors} name={name || branding.name} code={branding.code} logoUrl={branding.logoUrl} />
        </div>
        {report && (
          <div className="text-[11px] text-[#4A433C] space-y-1.5 p-3 rounded-xl bg-[#F3EFE7] border border-[#DFD7C8]">
            <div className="font-semibold text-[#17151B]">Readability</div>
            <div>Button text: {report.buttonContrast.toFixed(1)}:1 • Headings and links: {report.textContrast.toFixed(1)}:1 • Status text: {report.accentTextContrast.toFixed(1)}:1</div>
            {report.notes.length ? (
              <ul className="list-disc pl-4 space-y-0.5">
                {report.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            ) : (
              <div>Both colours read well as chosen.</div>
            )}
            <div className="text-[#6A6158]">The accent colour is also used for positive states such as Verified and Placed, so a green or blue reads best.</div>
          </div>
        )}
      </div>

      <form
        className="grid grid-cols-1 md:grid-cols-3 gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          run('save', () => apiRequest(`/api/colleges/${collegeId}/branding`, {
            method: 'PUT',
            body: JSON.stringify({ name, primaryColor: primary, accentColor: accent }),
          }), 'Branding saved.');
        }}
      >
        <label className="text-[11px] text-[#6A6158] space-y-1 md:col-span-3">
          <span>College name</span>
          <input required minLength={3} maxLength={150} value={name} onChange={(e) => setName(e.target.value)} className={`${inputClass} w-full`} />
        </label>
        {([['Primary colour', primary, setPrimary], ['Accent colour', accent, setAccent]] as const).map(([label, value, setter]) => (
          <label key={label} className="text-[11px] text-[#6A6158] space-y-1">
            <span className="flex items-center gap-1">
              <Palette className="w-3 h-3" /> {label}
            </span>
            <span className="flex gap-2">
              <input type="color" value={HEX.test(value) ? value : '#000000'} onChange={(e) => setter(e.target.value.toUpperCase())} className="w-10 h-9 rounded border border-[#CFC4B2]" aria-label={`${label} picker`} />
              <input value={value} onChange={(e) => setter(e.target.value)} pattern="#[0-9A-Fa-f]{6}" className={`${inputClass} flex-1 font-mono`} aria-label={label} />
            </span>
          </label>
        ))}
        <div className="flex items-end">
          <Button type="submit" variant="primary" busy={busy === 'save'} className="w-full justify-center">
            Save branding
          </Button>
        </div>
      </form>

      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#F3EFE7] border border-[#CFC4B2] cursor-pointer hover:border-brand">
          <Image className="w-3.5 h-3.5" /> {busy === 'logo' ? 'Uploading...' : branding.logoUrl ? 'Replace logo' : 'Upload logo'}
          <input
            type="file"
            accept=".png,.jpg,.jpeg,image/png,image/jpeg"
            className="hidden"
            disabled={busy !== ''}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              if (file.size > 1024 * 1024) {
                setError('Logo must be 1 MB or smaller.');
                return;
              }
              const form = new FormData();
              form.append('logo', file);
              run('logo', () => apiRequest(`/api/colleges/${collegeId}/branding/logo`, { method: 'POST', body: form }), 'Logo updated.');
            }}
          />
        </label>
        {branding.logoUrl && (
          <Button variant="danger" busy={busy === 'remove'} onClick={() => run('remove', () => apiRequest(`/api/colleges/${collegeId}/branding/logo`, { method: 'DELETE' }), 'Logo removed.')}>
            <Trash2 className="w-3.5 h-3.5" /> Remove logo
          </Button>
        )}
        <span className="text-[11px] text-[#6A6158]">PNG or JPEG, up to 1 MB. Last change: {formatTime(branding.updatedAt)}</span>
      </div>
    </div>
  );
};
