const apiOrigin = process.env.API_ORIGIN || 'http://127.0.0.1:5000';

/** @type {import('next').NextConfig} */
const config = {
  poweredByHeader: false,
  output: "standalone",
  distDir: process.env.NEXT_DIST_DIR || ".next",
  async rewrites() {
    return [
      { source: '/api/:path*', destination: apiOrigin + '/api/:path*' },
      { source: '/uploads/:path*', destination: apiOrigin + '/uploads/:path*' },
    ];
  },
};

export default config;
