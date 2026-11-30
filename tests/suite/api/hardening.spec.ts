/**
 * Hostile and broken input against every write route (discovered from the file
 * system): invalid JSON, JSON null, arrays, strings, a 2 MB body; bad query
 * values on list routes; and error responses that do not leak internals.
 * The expectation is always the same: a clean 4xx, never a 5xx.
 */
import { expect, test } from '@playwright/test'

import { as, call } from '../support/api'
import { fx } from '../support/fixtures'
import { discoverRoutes, fill } from '../support/routes'

// Routes that would start real work or reach outside systems even with a bad
// body (reindex, cron, AI, mail, WhatsApp). They are covered by their own specs.
const SKIP = /^\/api\/(cron|nas\/reindex|nas\/bylaws\/reindex|assistant|google|github\/assist|whatsapp|users\/me\/whatsapp|auth\/logout|reports\/generate|nas\/upload|nas\/share-email|proposal-settings)/

const LEAK = /prisma|invocation|stack trace|at \w+ \(|node_modules|ECONNREFUSED|P20\d\d|column "|relation "/i
/** The error text of a JSON error answer ('' for a success or a non-JSON page). */
const errText = (r: { status: number; json: any }) => (r.status >= 400 && r.json && typeof r.json.error === 'string' ? r.json.error : '')

const BODIES: Array<[string, string]> = [
  ['invalid JSON', '{"oops":'],
  ['JSON null', 'null'],
  ['JSON array', '[1,2,3]'],
  ['JSON string', '"hello"'],
  ['2 MB string field', JSON.stringify({ name: 'x'.repeat(2_000_000), title: 'x'.repeat(10), content: 'x'.repeat(10) })],
]

const writes = discoverRoutes().filter((r) => !SKIP.test(r.pattern)).flatMap((r) => r.methods.filter((m) => m !== 'GET').map((m) => ({ ...r, method: m })))

test.describe('broken bodies on every write route', () => {
  for (const r of writes) {
    test(`${r.method} ${r.pattern}`, async () => {
      const f = fx('rig360')
      const s = await as('rig360', 'super')
      const path = fill(r.pattern, { id: 'cl0nope00000000000000000', userId: 'cl0nope00000000000000000' })
      for (const [label, raw] of BODIES) {
        const res = await call(s, r.method, path, undefined, { raw, headers: { 'Content-Type': 'application/json' } })
        // 503 "not configured" is an honest answer from the sandbox (no file storage there).
        const honest = res.status === 503 && /not configured/i.test(res.error ?? '')
        expect(honest ? 0 : res.status, `${label} -> ${res.status} ${res.text.slice(0, 160)}`).toBeLessThan(500)
        expect(errText(res), `${label}: error must not leak internals`).not.toMatch(LEAK)
      }
      void f
    })
  }
})

test.describe('bad query values on list routes', () => {
  const LISTS = ['/api/projects', '/api/users', '/api/notifications', '/api/tasks', '/api/tickets', '/api/clients', '/api/issues',
    '/api/assistant/conversations', '/api/task-templates', '/api/task-categories']
  const QUERIES = ['limit=abc', 'limit=-1', 'limit=99999999', 'cursor=%00%27%22', 'status=EXPLODED', 'priority=NOPE', 'role=GOD', 'search=%27%20OR%201%3D1--', 'sort=%3Cscript%3E']
  for (const path of LISTS) {
    test(path, async () => {
      const s = await as('rig360', 'admin')
      for (const q of QUERIES) {
        const res = await call(s, 'GET', `${path}?${q}`)
        expect(res.status, `${path}?${q} -> ${res.status} ${res.text.slice(0, 120)}`).toBeLessThan(500)
        expect(errText(res)).not.toMatch(LEAK)
      }
    })
  }
})

test.describe('injection is stored as text', () => {
  test('script and SQL fragments round-trip unchanged and do not break queries', async () => {
    const s = await as('rig360', 'admin')
    const evil = `Robert'); DROP TABLE "Project";-- <script>alert(1)</script>`
    // Categories are a Trijya tool (RIG 360 gets 403), so this one goes in as Trijya.
    const r = await call(await as('trijya', 'admin'), 'POST', '/api/task-categories', { name: evil.slice(0, 60) })
    expect([200, 201, 400]).toContain(r.status)
    const search = await call(s, 'GET', `/api/projects?search=${encodeURIComponent(evil)}`)
    expect(search.status).toBe(200)
    const t = await call(s, 'POST', '/api/tasks', { projectId: fx('rig360').project.id, title: evil.slice(0, 200) })
    expect(t.status).toBe(201)
    expect(t.data.title).toBe(evil)
  })
})

test.describe('responses', () => {
  test('errors use the { data: null, error } envelope', async () => {
    const r = await call(await as('rig360', 'emp'), 'GET', '/api/admin/roles')
    expect(r.json).toMatchObject({ data: null })
    expect(typeof r.json.error).toBe('string')
  })

  test('the server does not announce itself and sends no stack traces', async () => {
    const r = await call(null, 'GET', '/api/health')
    expect(r.headers.get('x-powered-by')).toBeNull()
    const nf = await call(null, 'GET', '/api/this-route-does-not-exist')
    expect(nf.status).toBe(404)
    expect(nf.text).not.toMatch(/at \w+ \(|node_modules\/|prisma/i)
  })
})
