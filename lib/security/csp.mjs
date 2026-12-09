/**
 * Content-Security-Policy (gap A7, invariant I-6).
 *
 * Enforced: no plugins, no <base> hijack, no framing by other sites, forms
 * post only to this site, and images only from this site, our media host (R2),
 * our Supabase storage and Google profile photos. A tight img-src blocks the
 * zero-click exfiltration route (an injected image URL carrying data). The
 * markdown sanitiser (components/markdown/SafeMarkdown.tsx) is the first
 * control; this is the second. Enforced on 9 Dec 2026 after checking every
 * stored image URL in production (avatars, chat images, link previews, group
 * photos: none from any other host). Chat link previews no longer show the
 * linked site's picture. Violations are still logged at /api/csp-report.
 * tests/unit/csp.test.ts pins the policy.
 */
export function cspHeaders(env = process.env) {
  const origin = (u) => {
    try {
      return u ? ` ${new URL(u).origin}` : ''
    } catch {
      return ''
    }
  }
  const media = env.R2_PUBLIC_HOST ? ` https://${env.R2_PUBLIC_HOST}` : ''
  const supabase = origin(env.NEXT_PUBLIC_SUPABASE_URL)
  const enforced = [
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'",
    "form-action 'self'",
    `img-src 'self' data: blob:${media}${supabase} https://*.googleusercontent.com`,
    'report-uri /api/csp-report',
  ].join('; ')
  return [
    { key: 'Content-Security-Policy', value: enforced },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  ]
}
