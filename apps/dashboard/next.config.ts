import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  transpilePackages: ['@uba/shared'],
  reactStrictMode: true,
  poweredByHeader: false,
};

export default nextConfig;
