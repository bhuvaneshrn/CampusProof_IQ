import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-3 bg-[var(--page-background)] text-sm text-[var(--text-main)]">
      <p>This page does not exist.</p>
      <Link href="/" className="font-semibold underline">Go to CampusProof IQ</Link>
    </main>
  );
}
