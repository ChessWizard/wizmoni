import type { NextConfig } from 'next';

/**
 * wizmoni runs inside the operator's own network and talks to the resources it watches,
 * the cloud APIs the operator connected and nothing else. No analytics, no telemetry.
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  output: 'standalone',
  distDir: process.env.WIZMONI_DIST || '.next',
  serverExternalPackages: ['@nats-io/transport-node', '@nats-io/jetstream'],
  logging: { serverFunctions: false },
  experimental: {
    serverActions: { bodySizeLimit: '4mb' },
    mcpServer: false,
    /*
     * Turbopack's on-disk dev cache can go stale between restarts; a stale one recompiles on
     * every request and sends each open page a reload, so pages refresh without end.
     */
    turbopackFileSystemCacheForDev: false,
  },
};

export default nextConfig;
