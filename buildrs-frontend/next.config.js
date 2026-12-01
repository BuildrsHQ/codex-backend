/** @type {import('next').NextConfig} */
const path = require('path');

// Strip trailing slashes and a trailing `/api` so a `NEXT_PUBLIC_API_URL` such
// as `https://host/api` can't double the prefix into `/api/api/...` in rewrites.
const API_ORIGIN = String(
  process.env.NEXT_PUBLIC_API_URL || 'https://codex-backend-7utu.onrender.com'
)
  .trim()
  .replace(/\/+$/, '')
  .replace(/\/api$/i, '')
  .replace(/\/+$/, '');

const nextConfig = {
  reactStrictMode: true,
  // Emit .next/standalone for the minimal runtime image (see buildrs-frontend/Dockerfile).
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname),
  // Do not advertise the framework in every frontend response.
  poweredByHeader: false,
  // Phase 3 — COOP/COEP cross-origin isolation (WebContainer requires this).
  async headers() {
    return [
      // These baseline headers apply to every frontend route, including the
      // sign-in flow. The CSP is intentionally limited to frame protection
      // for now: the app currently uses inline scripts/styles, so adding
      // script-src/style-src restrictions here without nonces/hashes would
      // break production pages.
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Camera/microphone remain same-origin because Meetings uses them;
          // permissions not used by the app are disabled outright.
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()' },
        ],
      },
      {
        source: '/workspace/:path*',
        headers: [
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Embedder-Policy', value: 'require-corp' },
        ],
      },
      {
        source: '/editor',
        headers: [
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Embedder-Policy', value: 'require-corp' },
        ],
      },
      {
        source: '/editor/:path*',
        headers: [
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Embedder-Policy', value: 'require-corp' },
        ],
      },
    ];
  },
  async rewrites() {    return [
      {
        source: '/api/:path*',
        destination: `${API_ORIGIN}/api/:path*`,
      },
      {
        source: '/api-docs/:path*',
        destination: `${API_ORIGIN}/api-docs/:path*`,
      },
      {
        source: '/uploads/:path*',
        destination: `${API_ORIGIN}/uploads/:path*`,
      },
    ];
  },
  async redirects() {
    return [
      {
        source: '/ai-pair',
        destination: '/ai-agents',
        permanent: true,
      },
    ];
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'ui-avatars.com',
      },
      {
        protocol: 'https',
        hostname: 'buildrshq.dev',
      },
      {
        protocol: 'http',
        hostname: 'buildrshq.dev',
      },
    ],
  },
};

module.exports = nextConfig;
