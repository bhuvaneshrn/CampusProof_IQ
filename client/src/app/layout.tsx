import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '../index.css';

export const metadata: Metadata = {
  title: 'CampusProof IQ',
  description: 'Campus placement intelligence platform',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  // Browser extensions (password managers, reading tools) add attributes to <html> and <body> before React loads.
  // This ignores attribute differences on these two tags only; mismatches anywhere else are still reported.
  return (
    <html lang="en" suppressHydrationWarning>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
