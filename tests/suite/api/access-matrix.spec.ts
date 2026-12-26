/**
 * Access matrix over EVERY route in app/api (discovered from the file system):
 *  1. no session      -> 401 (or the documented public answer)
 *  2. external client -> 403 everywhere outside the client allowlist
 *  3. employee        -> 403 on every admin-only route
 *  4. admin GET smoke -> no route crashes (5xx) on a plain GET
 */
import { expect, test } from '@playwright/test'

import { as, call } from '../support/api'
import { fx } from '../support/fixtures'
import { discoverRoutes, externalAllowed, fill } from '../support/routes'

const routes = discoverRoutes()

/** Routes that answer without a session, and what they answer to an empty request. */
const PUBLIC: Record<string, number[]> = {
  'POST /api/auth/login': [400],
  'POST /api/auth/forgot-password': [200, 400],
  'POST /api/auth/logout': [200],
  'GET /api/auth/google/callback': [302, 307, 400],
  'GET /api/branding': [200],
  'POST /api/csp-report': [204],
  'GET /api/health': [200],
  'GET /api/version': [200],
  'GET /api/nas/shared': [400],
  'GET /api/socket': [200],
  'POST /api/whatsapp/incoming': [401, 503],
  // Says that Google is not set up here, before it looks at who asks.
  'GET /api/auth/google/connect': [401, 503],
  // The new chat engine is off in the practice run: "on: false" is all that anybody hears, and the signed door hides.
  'GET /api/forge-door/on': [200],
  'POST /api/forge-door/facts': [404],
}
/** Coworkers hide themselves while they are switched off, as in the practice run: 404 to everybody, never data. */
const refusals = (pattern: string): number[] => (pattern.startsWith('/api/coworkers/') ? [401, 403, 404] : [401, 403])

test('route discovery found the API', () => {
  expect(routes.length).toBeGreaterThan(100)
})

test.describe('1. no session', () => {
  for (const r of routes) {
    for (const m of r.methods) {
      const key = `${m} ${r.pattern}`
      test(key, async () => {
        const res = await call(null, m, fill(r.pattern), m === 'GET' || m === 'DELETE' ? undefined : {})
        const allowed = PUBLIC[key] ?? refusals(r.pattern)
        expect(allowed, `${key} answered ${res.status} ${res.error ?? res.text.slice(0, 80)}`).toContain(res.status)
        if (!PUBLIC[key]) expect(res.data ?? null).toBeNull()
      })
    }
  }
})

test.describe('2. external client is held to the client portal', () => {
  for (const r of routes.filter((x) => !externalAllowed(x.pattern))) {
    for (const m of r.methods) {
      test(`${m} ${r.pattern}`, async () => {
        const s = await as('trijya', 'client')
        const res = await call(s, m, fill(r.pattern), m === 'GET' || m === 'DELETE' ? undefined : {})
        expect(res.status, `${m} ${r.pattern} -> ${res.status} ${res.error ?? ''}`).toBe(403)
      })
    }
  }

  test('client sees only the projects they were added to', async () => {
    const s = await as('trijya', 'client')
    const r = await call(s, 'GET', '/api/projects?limit=100')
    expect(r.status).toBe(200)
    const ids = r.data.items.map((p: { id: string }) => p.id)
    expect(ids).toContain(fx('trijya').project.id)
    expect(ids).not.toContain(fx('trijya').privateProject.id)
    expect((await call(s, 'GET', `/api/projects/${fx('trijya').privateProject.id}`)).status).toBe(404)
  })

  test('client cannot open internal dashboard pages', async () => {
    const s = await as('trijya', 'client')
    for (const page of ['/dashboard', '/dashboard/people', '/dashboard/workspace', '/dashboard/chat', '/dashboard/issues']) {
      const r = await call(s, 'GET', page)
      expect([302, 307], page).toContain(r.status)
      expect(r.headers.get('location'), page).toContain('/dashboard/projects')
    }
  })
})

/** Admin-only route+method pairs. An employee must get 403 (dev tools answer 404 to hide themselves). */
const ADMIN_ONLY: Array<[string, string, number[]?]> = [
  ['GET', '/api/admin/roles'], ['POST', '/api/admin/roles'], ['PATCH', '/api/admin/roles/[id]'], ['DELETE', '/api/admin/roles/[id]'],
  ['POST', '/api/admin/generate-user'], ['GET', '/api/admin/onboarding/pending'],
  ['POST', '/api/admin/onboarding/approve/[userId]'], ['DELETE', '/api/admin/onboarding/reject/[userId]'],
  ['POST', '/api/admin/users/[id]/reset-password'], ['PATCH', '/api/users/[userId]'], ['DELETE', '/api/users/[userId]'],
  ['POST', '/api/notifications/admin-send'], ['GET', '/api/dashboard/admin'],
  ['GET', '/api/dev/forgie-usage', [404]], ['GET', '/api/dev/forgie-usage/[userId]', [404]],
  ['POST', '/api/projects'], ['DELETE', '/api/projects/[id]'], ['POST', '/api/projects/[id]/members'],
  ['DELETE', '/api/projects/[id]/members/[userId]'],
  ['PATCH', '/api/task-categories/[id]'], ['POST', '/api/task-templates'], ['PUT', '/api/task-templates/[id]'], ['PATCH', '/api/task-templates/[id]'],
  ['GET', '/api/reports'], ['GET', '/api/reports/[weekId]'], ['DELETE', '/api/reports/[weekId]'], ['POST', '/api/reports/generate'],
  ['GET', '/api/proposals'], ['POST', '/api/proposals'], ['GET', '/api/proposals/[proposalId]'], ['PATCH', '/api/proposals/[proposalId]'],
  ['DELETE', '/api/proposals/[proposalId]'], ['POST', '/api/proposals/[proposalId]/accept'], ['GET', '/api/proposals/[proposalId]/pdf'],
  ['GET', '/api/proposal-settings'], ['PUT', '/api/proposal-settings'],
  ['GET', '/api/projects/[id]/payments'], ['POST', '/api/projects/[id]/payments'], ['POST', '/api/projects/[id]/payments/fee-changes'],
  ['POST', '/api/projects/[id]/payments/phases'], ['PATCH', '/api/projects/[id]/payments/phases/[phaseId]'],
  ['POST', '/api/projects/[id]/payments/receipts'], ['POST', '/api/projects/[id]/payments/receipts/[receiptId]/allocate'],
  ['POST', '/api/projects/[id]/payments/receipts/[receiptId]/reverse'],
  ['POST', '/api/nas/reindex'], ['GET', '/api/nas/reindex'], ['POST', '/api/nas/bylaws/reindex'], ['GET', '/api/nas/bylaws/reindex'],
  ['GET', '/api/assistant/admin/stats'], ['POST', '/api/tickets/[id]/accept'], ['POST', '/api/tickets/[id]/assign'],
  ['POST', '/api/clients'],
]

test.describe('3. employee is refused admin-only routes', () => {
  for (const [m, pattern, expected] of ADMIN_ONLY) {
    test(`${m} ${pattern}`, async () => {
      const f = fx('rig360')
      const s = await as('rig360', 'emp')
      const path = fill(pattern, { id: pattern.startsWith('/api/tickets') ? f.project.ticketId : pattern.startsWith('/api/admin/roles') ? f.clientRoleId : f.project.id, userId: f.users.outsider.id })
      const res = await call(s, m, path, m === 'GET' || m === 'DELETE' ? undefined : {})
      expect(expected ?? [403], `${m} ${path} -> ${res.status} ${res.error ?? ''}`).toContain(res.status)
    })
  }

  test('every admin-only entry still exists (the table is not stale)', () => {
    const known = new Set(routes.flatMap((r) => r.methods.map((m) => `${m} ${r.pattern}`)))
    const stale = ADMIN_ONLY.map(([m, p]) => `${m} ${p}`).filter((k) => !known.has(k))
    expect(stale).toEqual([])
  })
})

test.describe('4. no route crashes on a plain GET', () => {
  // Routes whose GET needs real outside systems we do not have in the sandbox; they must still not 5xx
  // EXCEPT when they report that the outside system is down (502/503 are honest answers there).
  const OUTSIDE = /^\/api\/(nas|google|github|auth\/google|chat\/realtime-token|chat\/media|issues\/media)/
  for (const r of routes.filter((x) => x.methods.includes('GET'))) {
    for (const org of ['rig360', 'trijya'] as const) {
      test(`${org} admin: GET ${r.pattern}`, async () => {
        const f = fx(org)
        const s = await as(org, 'admin')
        const path = fill(r.pattern, {
          id: r.pattern.startsWith('/api/tickets') ? f.project.ticketId : r.pattern.startsWith('/api/tasks') ? f.project.taskId : f.privateProject.id,
          projectId: f.privateProject.id, taskId: f.privateProject.taskId, userId: f.users.emp.id,
        })
        const res = await call(s, 'GET', path, undefined, { timeoutMs: 30_000 })
        const ok = res.status < 500 || (OUTSIDE.test(r.pattern) && [502, 503].includes(res.status))
        expect(ok, `GET ${path} -> ${res.status} ${res.error ?? res.text.slice(0, 120)}`).toBe(true)
        if (res.status >= 500) expect(res.text, 'a 5xx must not leak internals').not.toMatch(/prisma|at \w+ \(|ECONN|stack/i)
      })
    }
  }
})
