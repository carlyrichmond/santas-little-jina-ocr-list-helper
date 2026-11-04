import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['@elastic/elasticsearch'],
};

export default nextConfig;
