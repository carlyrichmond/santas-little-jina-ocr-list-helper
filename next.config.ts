import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['@elastic/elasticsearch'],
  // The browser tests build into their own folder (NEXT_DIST_DIR=.next-e2e) so they never touch the `.next` folder
  // of a running `npm run dev`. Unset, this is Next's default.
  distDir: process.env.NEXT_DIST_DIR || '.next',
};

export default nextConfig;
