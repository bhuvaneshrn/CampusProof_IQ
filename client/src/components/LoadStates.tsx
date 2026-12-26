import React, { useEffect, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { SERVER_WAKING_EVENT } from '../lib/api';

/** Loading page for a whole portal: a spinner, what is loading, and placeholder blocks where the content will appear. */
export const PageLoader: React.FC<{ label: string }> = ({ label }) => (
  <div role="status" aria-live="polite" aria-busy="true" className="w-full space-y-4 p-4">
    <div className="flex items-center justify-center gap-2 py-4 text-sm text-[var(--text-secondary)]">
      <Loader2 aria-hidden="true" className="w-5 h-5 animate-spin text-brand-ink" /> {label}
    </div>
    <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 rounded-2xl bg-[var(--text-secondary)] opacity-10" />
        ))}
      </div>
      <div className="h-64 rounded-2xl bg-[var(--text-secondary)] opacity-10" />
    </div>
  </div>
);

export const LoadError: React.FC<{ message: string; onRetry: () => void }> = ({ message, onRetry }) => (
  <div role="alert" className="mx-auto max-w-lg space-y-3 p-8 text-center text-sm text-[var(--text-main)]">
    <AlertTriangle aria-hidden="true" className="mx-auto w-8 h-8 text-brand-ink" />
    <p>{message}</p>
    <button type="button" onClick={onRetry} className="min-h-11 rounded-xl border border-[var(--text-secondary)] px-4 font-semibold cursor-pointer">
      Try again
    </button>
  </div>
);

export const ServerWakingNotice: React.FC = () => {
  const [waking, setWaking] = useState(false);
  useEffect(() => {
    const onChange = (e: Event) => setWaking(Boolean((e as CustomEvent<boolean>).detail));
    window.addEventListener(SERVER_WAKING_EVENT, onChange);
    return () => window.removeEventListener(SERVER_WAKING_EVENT, onChange);
  }, []);
  if (!waking) return null;
  return (
    <div role="status" aria-live="polite" className="fixed bottom-4 left-1/2 z-[1000] flex w-[min(92vw,28rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-[#DFD7C8] bg-[#FFFAF4] p-4 text-sm text-[#17151B] shadow-lg">
      <Loader2 aria-hidden="true" className="w-5 h-5 shrink-0 animate-spin" />
      <span>Waking up the server. This can take up to a minute after a quiet period.</span>
    </div>
  );
};

/** A crash inside one page shows a retry message there, while the sidebar and the other pages keep working. */
export class PageErrorBoundary extends React.Component<{ page: string; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  componentDidUpdate(previous: { page: string }) {
    if (this.state.failed && previous.page !== this.props.page) this.setState({ failed: false });
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <LoadError message="This page could not be shown." onRetry={() => this.setState({ failed: false })} />;
  }
}
