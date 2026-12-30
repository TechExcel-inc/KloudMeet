/** @type {import('next').NextConfig} */

const { buildDevApiRewrites } = require('./config/devApiProxy.js');

// Read remote API URL from .env.local — set it locally for dev proxy, leave empty on server.
const REMOTE_API = (process.env.NEXT_PUBLIC_REMOTE_API || '').trim();

const nextConfig = {
  reactStrictMode: false,
  // Disable Next.js Dev Tools indicator (bottom-left "N" / Turbopack menu) in development.
  devIndicators: false,
  /** Ship a minimal Node server for Electron / self-host (see scripts/prepare-standalone.js). */
  output: 'standalone',
  productionBrowserSourceMaps: true,
  images: {
    formats: ['image/webp'],
  },
  serverExternalPackages: ['better-sqlite3'],
  webpack: (config, { buildId, dev, isServer, defaultLoaders, nextRuntime, webpack }) => {
    // Important: return the modified config
    config.module.rules.push({
      test: /\.mjs$/,
      enforce: 'pre',
      use: ['source-map-loader'],
    });

    return config;
  },
  headers: async () => {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'Cross-Origin-Opener-Policy',
            value: 'same-origin',
          },
          // No Cross-Origin-Embedder-Policy: embedding third-party iframes (e.g. LiveDoc on kloud.cn)
          // requires their CORP headers or omitting COEP on the parent; we omit COEP for compatibility.
        ],
      },
      {
        // HTML 页面不缓存，每次部署后浏览器立即拿到新版本
        source: '/:path((?!_next/|api/|mediapipe/|backgrounds/).*)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
        ],
      },
      {
        // 摄像头背景的模型和图片（约 3 MB）：浏览器留一份，每次按 ETag 校验，没变就不再下载
        source: '/:dir(mediapipe|backgrounds)/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, no-cache',
          },
        ],
      },
    ];
  },
  // Proxy SkyMeet backend /api/* to remote — see config/devApiProxy.mjs for local-only exclusions.
  rewrites: async () => {
    // People type /Download; pages are case-sensitive, rewrite sources are not
    const afterFiles = [{ source: '/download', destination: '/download' }, { source: '/aiwriter/:code', destination: '/AIWriter/:code' }];
    if (!REMOTE_API) return { beforeFiles: [], afterFiles, fallback: [] };
    return { ...buildDevApiRewrites(REMOTE_API), afterFiles, fallback: [] };
  },
};

module.exports = nextConfig;
