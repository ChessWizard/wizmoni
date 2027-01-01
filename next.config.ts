import type { NextConfig } from 'next';
import { normalizeBasePath } from './docker/base-path.mjs';

/**
 * The path wizmoni is served under. The image builds with a placeholder that the entrypoint
 * replaces at start (WIZMONI_BUILD_BASE_PATH); elsewhere WIZMONI_BASE_PATH is read here.
 */
const basePath = normalizeBasePath(process.env.WIZMONI_BUILD_BASE_PATH ?? process.env.WIZMONI_BASE_PATH);

/**
 * wizmoni runs inside the operator's own network and talks to the resources it watches,
 * the cloud APIs the operator connected and nothing else. No analytics, no telemetry.
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  output: 'standalone',
  ...(basePath ? { basePath } : {}),
  env: { NEXT_PUBLIC_WIZMONI_BASE_PATH: basePath },
  distDir: process.env.WIZMONI_DIST || '.next',
  serverExternalPackages: ['@nats-io/transport-node', '@nats-io/jetstream', 'onnxruntime-web', '@huggingface/tokenizers'],
  outputFileTracingIncludes: { '/**': ['./node_modules/onnxruntime-web/dist/ort.node.min.mjs', './node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', './node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs', './src/services/documents/fonts/*'] },
  logging: { serverFunctions: false },
  experimental: {
    serverActions: { bodySizeLimit: '16mb' },
    proxyClientMaxBodySize: '16mb',
    mcpServer: false,
    /*
     * Turbopack's on-disk dev cache can go stale between restarts; a stale one recompiles on
     * every request and sends each open page a reload, so pages refresh without end.
     */
    turbopackFileSystemCacheForDev: false,
  },
};

export default nextConfig;
