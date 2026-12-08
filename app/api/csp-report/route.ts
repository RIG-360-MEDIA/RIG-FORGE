import { type NextRequest, NextResponse } from 'next/server'

// POST /api/csp-report
//
// Browsers post Content-Security-Policy violation reports here (see the
// report-only img-src policy in next.config.mjs). Public by design: browsers
// send no session. We log only the blocked origin and the directive, never the
// full URL (it may carry the data an attacker tried to exfiltrate, or a token).
const MAX_BODY = 8 * 1024

function originOf(raw: unknown): string {
  if (typeof raw !== 'string' || !raw) return 'none'
  try {
    return new URL(raw).origin
  } catch {
    return raw.slice(0, 40)
  }
}

export async function POST(request: NextRequest) {
  const text = await request.text().catch(() => '')
  if (!text || text.length > MAX_BODY) return new NextResponse(null, { status: 204 })
  try {
    const body = JSON.parse(text) as { 'csp-report'?: Record<string, unknown> }
    const r = body['csp-report'] ?? {}
    console.warn('[csp] violation', {
      directive: String(r['violated-directive'] ?? r['effective-directive'] ?? 'unknown').slice(0, 60),
      blocked: originOf(r['blocked-uri']),
      page: originOf(r['document-uri']) + String(safePath(r['document-uri'])),
    })
  } catch {
    // Malformed report: ignore.
  }
  return new NextResponse(null, { status: 204 })
}

function safePath(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  try {
    return new URL(raw).pathname.slice(0, 80)
  } catch {
    return ''
  }
}
