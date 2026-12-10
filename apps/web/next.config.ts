import path from 'node:path';
import type { NextConfig } from 'next';

const monorepoRoot = path.join(import.meta.dirname, '../../');

// Where /api/* is forwarded. Read at build time and baked into the output (see ADR 0003).
const apiUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Minimal self-contained server for the Docker image (Vercel ignores this).
  output: 'standalone',
  // Trace files from the monorepo root so workspace packages (@bookeasy/shared) are included.
  outputFileTracingRoot: monorepoRoot,
  turbopack: {
    root: monorepoRoot,
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  async rewrites() {
    // The browser only ever calls this origin; the API stays behind it (first-party cookies).
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
