/**
 * Content-Security-Policy (gap A7, invariant I-6).
 *
 * Enforced now: no plugins, no <base> hijack, no framing by other sites, forms
 * post only to this site. Images: report-only first. A tight img-src blocks the
 * zero-click exfiltration route (an injected image URL carrying data), but the
 * app loads images from several places (R2 media, Google photos, chat link
 * previews), so violations are collected at /api/csp-report before it is
 * enforced. The markdown sanitiser (components/markdown/SafeMarkdown.tsx) is the
 * primary control and already blocks outside images in AI and user text.
 */
function cspHeaders() {
  const media = process.env.R2_PUBLIC_HOST ? ` https://${process.env.R2_PUBLIC_HOST}` : ''
  const enforced = [
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'",
    "form-action 'self'",
  ].join('; ')
  const reportOnly = [
    `img-src 'self' data: blob:${media} https://*.googleusercontent.com`,
    'report-uri /api/csp-report',
  ].join('; ')
  return [
    { key: 'Content-Security-Policy', value: enforced },
    { key: 'Content-Security-Policy-Report-Only', value: reportOnly },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  ]
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,

  // Allow a per-deployment build dir so a second instance (e.g. a white-label
  // TRIJYA FORGE) can run from the same repo on another port without clashing
  // with the default .next of the primary instance.
  distDir: process.env.NEXT_DIST_DIR || '.next',

  // Skip type-checking AND linting during `next build`.
  //
  // WHY: on Render's free tier the build OOMs (JS heap > 2 GB) specifically
  // during the "Linting and checking validity of types" phase — webpack
  // compiles fine, then `tsc` blows the heap and the build dies before
  // writing .next/BUILD_ID, leaving a broken deploy.
  //
  // This is SAFE because types and lint are verified locally (and should be
  // in CI) via `tsc --noEmit` / `next lint` before every push — we don't
  // need to re-run them inside the memory-constrained production build.
  typescript: {
    ignoreBuildErrors: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },

  // pdf-parse (used to read NAS PDFs) is a CommonJS lib that must run at
  // runtime, not be bundled/transpiled by webpack. @react-pdf/renderer (the
  // proposal PDF download) is loaded at runtime too: it is ESM with its own
  // font and layout engines that webpack does not need to touch.
  experimental: {
    serverComponentsExternalPackages: ['pdf-parse', '@react-pdf/renderer'],
  },

  // Image Optimization API off: the app uses no next/image, and the optimizer
  // is the attack surface of GHSA-2xp9-vwfh-vxw4 and GHSA-2464-fhr4-w9xw
  // (docs/runbooks/security-exceptions.md).
  images: { unoptimized: true },

  async headers() {
    return [{ source: '/:path*', headers: cspHeaders() }]
  },
}

export default nextConfig
