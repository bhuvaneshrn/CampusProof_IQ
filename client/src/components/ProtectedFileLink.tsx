import React, { useState } from 'react';
import { AlertTriangle, ExternalLink, Loader2 } from 'lucide-react';
import { openProtectedFile } from '../lib/api';

/**
 * Opens an uploaded evidence or resume file through the authenticated file endpoint.
 * `fileAvailable === false` (reported by the backend) shows the file as missing instead of a dead link.
 */
export const ProtectedFileLink: React.FC<{
  fileUrl: string;
  fileAvailable?: boolean | null;
  label?: string;
  className?: string;
  /** Demo switch (see lib/demoMode): render nothing instead of the "file missing" badge. */
  hideIfMissing?: boolean;
}> = ({ fileUrl, fileAvailable, label = 'View Uploaded File', className, hideIfMissing }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (fileAvailable === false) {
    if (hideIfMissing) return null;
    return (
      <span
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600/10 text-rose-700 text-[11px] font-medium"
        title="The record exists but its file is not stored on the server. It cannot be verified until it is re-uploaded."
      >
        <AlertTriangle className="w-3 h-3" /> File missing on server
      </span>
    );
  }

  return (
    <span className="inline-flex flex-col gap-0.5">
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            await openProtectedFile(fileUrl);
          } catch (err: any) {
            setError(err?.message || 'Could not open the file.');
          } finally {
            setBusy(false);
          }
        }}
        className={
          className ||
          'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand/12 hover:bg-brand/20 text-brand-ink text-xs font-medium cursor-pointer disabled:opacity-60'
        }
      >
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ExternalLink className="w-3.5 h-3.5" />} {label}
      </button>
      {error && (
        <span role="alert" className="text-[11px] text-rose-700 flex items-center gap-1">
          <AlertTriangle className="w-3 h-3" /> {error}
        </span>
      )}
    </span>
  );
};
