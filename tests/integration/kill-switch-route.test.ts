// missing-items 3 (S1.08): the kill-switch reaches the ANSWER routes, proved
// through the routes themselves, not only through handleOverridePost.
// Against a real Postgres (CI migrations job, after prisma/manual is applied,
// so FlagOverride exists). Skips unless DATABASE_URL points at a local database.
//
// 1. The B0 preset is set through the real POST /api/admin/flags/override
//    route (admin session cookie, real DB store, real audit row).
// 2. A separate process loads ONLY an answer route (a bundle that never loaded
//    the override route), with every B1/B2 switch ON in its env, and serves its
//    first request. Its very first read of each switch must already be the
//    override (source "override", the off value): the cache is registered by
//    the answer path itself and is read before the first flag read.
// 3. Every answer route's module graph registers the process override cache.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { PrismaClient } from '@prisma/client'
import { NextRequest } from 'next/server'

const url = process.env.DATABASE_URL ?? ''
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)
const skip = !local && 'no local DATABASE_URL'

const CHILD = 'tests/integration/fixtures/answer-route-child.ts'
const ANSWER_ROUTES = [
  'app/api/nas/bylaws/answer/route.ts',
  'app/api/nas/bylaws/search/route.ts',
  'app/api/nas/bylaws/central/route.ts',
  'app/api/nas/bylaws/states/route.ts',
  'app/api/assistant/message/route.ts',
  'app/api/nas/source/route.ts',
]
const SWITCHES_ON: Record<string, string> = {
  RAG_RETRIEVAL_V2: '1', RAG_RERANK_GATE: '1', RAG_CONTEXT_V2: '1', RAG_ABSENCE_REWRITE: '1',
  RAG_VERIFY_V2: '1', RAG_ANSWER_MODES: '1', RAG_CALCULATOR: '1', RAG_CLARIFY_V2: '1', RAG_ANSWER_LOCAL_FIRST: 'true',
}

interface Read { value: string | number | null; source: string; at: number }
interface ChildResult { status: number | null; cache: boolean; reads: Record<string, { first: Read; last: Read }> }

function runChild(route: string, mode: 'load' | 'call', env: Record<string, string>): ChildResult {
  const r = spawnSync(process.execPath, ['--import', 'tsx', CHILD, route, mode], {
    env: { ...process.env, ...env }, encoding: 'utf8', timeout: 120_000,
  })
  const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('CHILD-RESULT '))
  assert.ok(line, `child for ${route} (${mode}) gave no result; exit ${r.status}; stderr: ${(r.stderr ?? '').slice(-2000)}`)
  return JSON.parse(line.slice('CHILD-RESULT '.length)) as ChildResult
}

test('kill-switch through the real routes: B0 set by the override route is what a separate answer-route process reads first', { skip }, async () => {
  process.env.FORGE_KILL_SWITCH = '1'
  process.env.JWT_SECRET ||= 'integration-only-placeholder-not-a-secret-000'
  const { signToken } = await import('../../lib/auth')
  const prisma = new PrismaClient({ datasourceUrl: url })
  const email = `ks-route-${Date.now()}@example.invalid`
  const user = await prisma.user.create({ data: { name: 'kill-switch route test', email, passwordHash: 'not-a-hash', role: 'ADMIN' } })
  try {
    await prisma.flagOverride.deleteMany({})
    const token = signToken({ userId: user.id, email, role: 'ADMIN', isOnboarding: false, mustChangePassword: false, organizationId: user.organizationId })
    assert.ok(token)

    const { POST } = await import('../../app/api/admin/flags/override/route')
    const res = await POST(new NextRequest('http://localhost/api/admin/flags/override', {
      method: 'POST',
      headers: { cookie: `forge-token=${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ preset: 'B0', reason: 'integration test: B0 preset through the real route' }),
    }))
    assert.equal(res.status, 200, await res.clone().text())
    const rows = Object.fromEntries((await prisma.flagOverride.findMany()).map((r) => [r.name, r.value]))
    for (const name of Object.keys(SWITCHES_ON)) assert.ok(name in rows, `B0 preset row for ${name}`)
    assert.equal(rows.LLM_ROUTER_V2, '0')

    const child = runChild('app/api/nas/bylaws/answer/route.ts', 'call', {
      ...SWITCHES_ON,
      FORGE_KILL_SWITCH: '1',
      TEST_FORGE_TOKEN: token!,
      // Reach retrieve() and fail fast there: nothing listens on port 9.
      TRIJYA_NAS_BASE_URL: 'http://127.0.0.1:9',
      NAS_ORG_ID: user.organizationId,
      QDRANT_URL: 'http://127.0.0.1:9',
      RAG_QUERY_EMBED_TIMEOUT_MS: '2000',
    })
    assert.equal(child.cache, true, 'the answer route registered the process override cache itself')
    assert.ok(child.status !== 401 && child.status !== 403, `the request got past auth (status ${child.status})`)
    const first = child.reads.RAG_RETRIEVAL_V2?.first
    assert.ok(first, 'the answer route read RAG_RETRIEVAL_V2')
    assert.equal(first.source, 'override', 'the FIRST read already came from the kill-switch, not env')
    assert.equal(String(first.value), '0')
    for (const [name, r] of Object.entries(child.reads)) {
      if (name in rows) assert.equal(r.first.source, 'override', `${name}: first read must be the override`)
    }
  } finally {
    await prisma.flagOverride.deleteMany({})
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})

test('every answer route registers the process override cache in its own module graph', { skip }, () => {
  for (const route of ANSWER_ROUTES) {
    const r = runChild(route, 'load', { FORGE_KILL_SWITCH: '1' })
    assert.equal(r.cache, true, `${route} must register the override cache (import lib/config/runtime-flags)`)
  }
})

// ── B1 blocker (S1.08 finding, driver 16 Dec): the Bylaws search route ──────
// POST /api/nas/bylaws/search must use retrieval v2 when RAG_RETRIEVAL_V2 is
// on, with the same precedence as the answer path (kill-switch override > env
// > config/flags.json), and stay on today's v1 search when it is off. In this
// file (not its own) so it never races the test above on the FlagOverride
// table: tests in one file run in order. Which path ran is read from the flag
// runtime's read record: the v2 path reads its settings (RAG_POOL and the rest)
// before any network call; the v1 search never does.

const SEARCH_ROUTE = 'app/api/nas/bylaws/search/route.ts'

const callSearch = (env: Record<string, string>): ChildResult => runChild(SEARCH_ROUTE, 'call', env)

test('bylaws search route: v2 when RAG_RETRIEVAL_V2 is on, v1 when off, and the kill-switch wins over env', { skip }, async () => {
  process.env.JWT_SECRET ||= 'integration-only-placeholder-not-a-secret-000'
  const { signToken } = await import('../../lib/auth')
  const prisma = new PrismaClient({ datasourceUrl: url })
  const email = `search-v2-${Date.now()}@example.invalid`
  const user = await prisma.user.create({ data: { name: 'search v2 route test', email, passwordHash: 'not-a-hash', role: 'ADMIN' } })
  try {
    await prisma.flagOverride.deleteMany({})
    const token = signToken({ userId: user.id, email, role: 'ADMIN', isOnboarding: false, mustChangePassword: false, organizationId: user.organizationId })
    assert.ok(token)
    const base = {
      TEST_FORGE_TOKEN: token!,
      JWT_SECRET: process.env.JWT_SECRET!,
      TRIJYA_NAS_BASE_URL: 'http://127.0.0.1:9',
      NAS_ORG_ID: user.organizationId,
      QDRANT_URL: 'http://127.0.0.1:9',
      RAG_QUERY_EMBED_TIMEOUT_MS: '2000',
      FORGE_KILL_SWITCH: '1',
    }

    // On (env): the route takes the v2 path.
    const on = callSearch({ ...base, RAG_RETRIEVAL_V2: '1' })
    assert.ok(on.status !== 401 && on.status !== 403, `past auth (status ${on.status})`)
    assert.equal(String(on.reads.RAG_RETRIEVAL_V2?.first.value), '1', 'the search route reads RAG_RETRIEVAL_V2')
    assert.ok(on.reads.RAG_POOL, 'RAG_RETRIEVAL_V2 on: the search went through retrieval v2 (its settings were read)')

    // Off (env): today's v1 search, untouched.
    const off = callSearch({ ...base, RAG_RETRIEVAL_V2: '0' })
    assert.equal(String(off.reads.RAG_RETRIEVAL_V2?.first.value), '0')
    assert.equal(off.reads.RAG_POOL, undefined, 'RAG_RETRIEVAL_V2 off: v1 search, no v2 settings read')

    // Env on, kill-switch override off: the override wins, as in the answer path.
    await prisma.flagOverride.create({ data: { name: 'RAG_RETRIEVAL_V2', value: '0', setBy: user.id, setAt: new Date(), reason: 'integration test: search route precedence' } })
    const killed = callSearch({ ...base, RAG_RETRIEVAL_V2: '1' })
    assert.equal(killed.reads.RAG_RETRIEVAL_V2?.first.source, 'override', 'the first read already sees the kill-switch')
    assert.equal(String(killed.reads.RAG_RETRIEVAL_V2?.first.value), '0')
    assert.equal(killed.reads.RAG_POOL, undefined, 'kill-switch off: v1 search')
  } finally {
    await prisma.flagOverride.deleteMany({})
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
