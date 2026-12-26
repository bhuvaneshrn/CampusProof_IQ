'use client';

import { LoadError } from '../components/LoadStates';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--page-background)]">
      <LoadError message="Something went wrong." onRetry={reset} />
    </main>
  );
}
