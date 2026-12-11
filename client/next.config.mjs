import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

const apiOrigin = process.env.API_ORIGIN || 'http://127.0.0.1:5000';

/** @type {(phase: string) => import('next').NextConfig} */
const config = (phase) => ({
  poweredByHeader: false,
  output: "standalone",
  distDir: process.env.NEXT_DIST_DIR || (phase === PHASE_DEVELOPMENT_SERVER ? ".next-dev" : ".next"),
  async rewrites() {
    return [
      { source: '/api/:path*', destination: apiOrigin + '/api/:path*' },
      { source: '/uploads/:path*', destination: apiOrigin + '/uploads/:path*' },
    ];
  },
});

export default config;
