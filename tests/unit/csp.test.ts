// Gap A7: the image policy is enforced, not report-only.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { cspHeaders } from '../../lib/security/csp.mjs'

const env = { R2_PUBLIC_HOST: 'media.example.com', NEXT_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co/' }
const header = (h: Array<{ key: string; value: string }>, key: string) => h.find((x) => x.key === key)?.value

test('A7: img-src is in the enforced policy and there is no report-only header', () => {
  const h = cspHeaders(env)
  const csp = header(h, 'Content-Security-Policy')!
  const img = csp.split('; ').find((d) => d.startsWith('img-src '))!
  assert.equal(img, "img-src 'self' data: blob: https://media.example.com https://abc.supabase.co https://*.googleusercontent.com")
  assert.equal(header(h, 'Content-Security-Policy-Report-Only'), undefined)
  for (const d of ["object-src 'none'", "base-uri 'self'", "frame-ancestors 'self'", "form-action 'self'", 'report-uri /api/csp-report']) {
    assert.ok(csp.includes(d), d)
  }
})

test('A7: no wildcard image source, and bad or missing hosts add nothing', () => {
  const csp = header(cspHeaders({ NEXT_PUBLIC_SUPABASE_URL: 'not a url' }), 'Content-Security-Policy')!
  const img = csp.split('; ').find((d) => d.startsWith('img-src '))!
  assert.equal(img, "img-src 'self' data: blob: https://*.googleusercontent.com")
  assert.ok(!/img-src[^;]*(\s\*(\s|;|$)|https:(\s|;|$)|http:)/.test(csp))
})
