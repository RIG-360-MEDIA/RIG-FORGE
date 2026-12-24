// The real addresses of keeping, leaving, stopping, setting up, telling RIG and RIG's own view: Forge's own sign-in, who may,
// what a wrong request gets, and the look for a silent worker. The device check itself is in the browser test.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import type { NextRequest, NextResponse } from 'next/server'

import { freshDatabase, skip, type TestDb } from './harness'

type Handler = (r: NextRequest, ctx?: { params: Record<string, string> }) => Promise<NextResponse>
const PATHS = ['switches', 'stop-all', 'keep', 'leave-person', 'hand-overs', 'leave-firm', 'leave-firm/file', 'setup', 'problem', 'rig', 'rig-access', 'alerts'] as const
type At = (typeof PATHS)[number]
const PEOPLE = [['boss', 'firm-a', 'ADMIN'], ['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['zoya', 'firm-b', 'ADMIN'], ['rigo', 'firm-b', 'EMPLOYEE'], ['nils', 'firm-c', 'ADMIN']] as const

describe('the addresses', { skip }, () => {
  let t: TestDb
  const at = {} as Record<At, { GET?: Handler; POST?: Handler }>
  let cron: Handler
  let ask: (who: string | null, path: At, body?: unknown, o?: { origin?: string | null; query?: string }) => Promise<{ status: number; data: never; error: string | null; res: NextResponse }>
  let closeForge = async (): Promise<void> => {}

  before(async () => {
    t = await freshDatabase({ withForge: true })
    Object.assign(process.env, { DATABASE_URL: t.url, DIRECT_URL: t.url, JWT_SECRET: 'x'.repeat(40), FIELD_ENCRYPTION_KEY: 'only for this test', COWORKERS_ORG_IDS: 'firm-a,firm-b', COWORKERS_SITE_ID: 'forge.example', COWORKERS_ORIGINS: 'https://forge.example', COWORKERS_RIG_PEOPLE: 'firm-b:rigo', CRON_SECRET: 'only-for-this-test' })
    const { prisma } = await import('../../../lib/db')
    closeForge = () => prisma.$disconnect()
    const { signToken, COOKIE_NAME } = await import('../../../lib/auth')
    const { NextRequest: Real } = await import('next/server')
    for (const p of PATHS) at[p] = (await import(`../../../app/api/coworkers/${p}/route`)) as (typeof at)[At]
    cron = ((await import('../../../app/api/cron/coworkers-watch/route')) as { POST: Handler }).POST
    await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','Asha & Sons','a',now()),('firm-b','Zoya Builders','b',now()),('firm-c','C','c',now())`)
    for (const [id, org, role] of PEOPLE) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x',$4::"Role",false,now())`, id, org, `${id}@forge.test`, role)
    await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","enabled") VALUES ('*','qwen','Qwen','q','http://x',true,60000,4000,0,0,true)`)
    ask = async (who, path, body, o = {}) => {
      const p = PEOPLE.find(([id]) => id === who)
      const token = p && signToken({ userId: p[0], email: `${p[0]}@forge.test`, role: p[2], organizationId: p[1], isOnboarding: false, isExternal: false, mustChangePassword: false } as never)
      const origin = o.origin === undefined ? 'https://forge.example' : o.origin
      const headers = { ...(token ? { cookie: `${COOKIE_NAME}=${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(origin ? { origin } : {}) }
      const h = at[path][body === undefined ? 'GET' : 'POST']
      assert.ok(h, path)
      const res = await h(new Real(`https://forge.example/api/coworkers/${path}${o.query ?? ''}`, { method: body === undefined ? 'GET' : 'POST', headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }))
      const json = /json/.test(res.headers.get('content-type') ?? '') ? ((await res.json()) as { data?: never; error?: string }) : {}
      return { status: res.status, data: json.data as never, error: json.error ?? null, res }
    }
  })
  after(async () => { await closeForge(); await t?.close() })
  const job = async (id: string, who: string, org: string, status = 'done'): Promise<string> => { await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","modelId","goal","answer","status","deadlineAt","createdAt","updatedAt") VALUES ($1,$2,$3,'w03','qwen','Write the letter','Here it is',$4,now() + interval '1 day',now(),now())`, id, org, who, status); return id }
  const TIMES = { talkDays: null, stepDays: 100, pictureDays: 1, fileDays: null, recordDays: 1095 }

  test('nobody without a sign-in, no firm that has it off, and no other website gets in anywhere', async () => {
    for (const p of PATHS) {
      if (at[p].GET) { assert.equal((await ask(null, p)).status, 401, p); assert.equal((await ask('nils', p)).status, 404, p) }
      if (at[p].POST) assert.equal((await ask('boss', p, {}, { origin: 'https://evil.example' })).status, 403, p)
      // Something nobody reads is refused, not ignored.
      if (at[p].POST) assert.equal((await ask('boss', p, { what: 'x', extra: 1 })).status, 400, p)
    }
  })

  test('what only an admin may see is refused to others; what everyone may see is not', async () => {
    for (const p of ['leave-person', 'leave-firm', 'setup', 'rig-access', 'alerts'] as const) { assert.equal((await ask('asha', p)).status, 403, p); assert.equal((await ask('boss', p)).status, 200, p) }
    for (const p of ['switches', 'keep', 'hand-overs', 'problem'] as const) assert.equal((await ask('asha', p)).status, 200, p)
    assert.equal(((await ask('asha', 'switches')).data as { targets: unknown }).targets, null)
    assert.equal(((await ask('boss', 'leave-person')).data as { people: unknown[] }).people.length, 2, 'only people of this firm, without oneself')
    for (const [p, body] of [['switches', { on: false, scope: 'all', target: 'all' }], ['keep', { what: 'try', times: TIMES }], ['keep', { what: 'hold', scope: 'firm', target: '', why: 'x' }], ['leave-person', { what: 'look', userId: 'ravi' }], ['rig-access', { what: 'give', jobId: 'x', hours: 1, why: 'x' }], ['alerts', { userId: 'asha' }]] as const) assert.equal((await ask('asha', p, body)).status, 403, p)
  })

  test('RIG’s page is only there for RIG’s list, not for the admin of the same firm', async () => {
    for (const who of ['zoya', 'boss', 'asha']) assert.deepEqual([(await ask(who, 'rig')).status, (await ask(who, 'rig', { what: 'tell', userId: who })).status], [404, 404], who)
    await job('told', 'asha', 'firm-a')
    const { data } = (await ask('asha', 'problem', { what: 'look', jobId: 'told', along: [], words: 'It stood still' })) as { data: { hash: string } }
    assert.equal((await ask('asha', 'problem', { what: 'send', jobId: 'told', along: [], words: 'It stood still', hash: data.hash })).status, 200)
    const v = (await ask('rigo', 'rig')).data as { firms: Array<{ id: string }>; reports: Array<{ id: string; firm: string }>; told: { people: Array<{ id: string }> } }
    assert.deepEqual([v.firms.map((f) => f.id), v.reports.map((r) => r.firm), v.told.people.map((p) => p.id)], [['firm-a', 'firm-b'], ['Asha & Sons'], ['rigo']])
    assert.equal((await ask('rigo', 'rig', { what: 'answer', id: v.reports[0]!.id, reply: 'It runs again.', close: true })).status, 200)
    assert.deepEqual(((await ask('asha', 'problem', undefined, { query: '?job=told' })).data as { mine: Array<{ reply: string }> }).mine.map((m) => m.reply), ['It runs again.'])
    assert.equal((await ask('rigo', 'rig', { what: 'tell', userId: 'zoya' })).status, 404, 'only someone who may see the page')
    assert.equal((await ask('rigo', 'rig', { what: 'tell', userId: 'rigo' })).status, 200)
    const { data: given } = (await ask('boss', 'rig-access', { what: 'give', jobId: 'told', hours: 2, why: 'Look' })) as { data: { id: string } }
    const seen = (await ask('rigo', 'rig', { what: 'look', id: given.id })).data as { goal: string | null; person: string }
    assert.equal(seen.goal, null)
    assert.equal((await ask('zoya', 'rig-access', { what: 'end', id: given.id })).status, 404)
    assert.equal((await ask('boss', 'rig-access', { what: 'end', id: given.id })).status, 200)
    assert.equal((await ask('rigo', 'rig', { what: 'look', id: given.id })).status, 404)
  })

  test('keeping: read, tried, set, held and let go; a talk of one’s own is deleted', async () => {
    const go = ((await ask('boss', 'keep', { what: 'try', times: TIMES })).data as { go: object }).go
    assert.equal((await ask('boss', 'keep', { what: 'set', times: TIMES, seen: go })).status, 200)
    assert.deepEqual([((await ask('asha', 'keep')).data as { times: object }).times, ((await ask('zoya', 'keep')).data as { times: { stepDays: number } }).times.stepDays], [TIMES, 180])
    assert.equal((await ask('boss', 'keep', { what: 'try', times: { ...TIMES, recordDays: 10 } })).error, 'out-of-range')
    await job('mine', 'asha', 'firm-a')
    const held = (await ask('asha', 'keep', { what: 'hold', scope: 'job', target: 'mine', why: 'Court' })).data as { id: string }
    assert.equal((await ask('asha', 'keep', { what: 'drop', jobId: 'mine' })).error, 'on-hold')
    assert.equal((await ask('ravi', 'keep', { what: 'release', id: held.id })).status, 404)
    assert.equal((await ask('asha', 'keep', { what: 'release', id: held.id })).status, 200)
    assert.equal((await ask('ravi', 'keep', { what: 'drop', jobId: 'mine' })).status, 404)
    assert.equal((await ask('asha', 'keep', { what: 'drop', jobId: 'mine' })).status, 200)
    assert.deepEqual(await t.q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "id" = 'mine'`), [])
  })

  test('stopping: a tap; lifting without a real device check is refused', async () => {
    await job('open', 'asha', 'firm-a', 'working'); await job('theirs', 'zoya', 'firm-b', 'working')
    assert.deepEqual((await ask('asha', 'stop-all', {})).data, { stopped: 1 })
    assert.deepEqual((await ask('boss', 'switches', { on: false, scope: 'person', target: 'ravi' })).data, { stopped: 0 })
    const [s] = ((await ask('ravi', 'switches')).data as { off: Array<{ hash: string; name: string }> }).off
    assert.equal(s!.name, 'ravi')
    assert.deepEqual(((await ask('asha', 'switches')).data as { off: unknown[] }).off, [], 'a colleague is not told')
    assert.equal((await ask('boss', 'switches', { on: true, scope: 'person', target: 'ravi', hash: s!.hash, check: { stepUpId: 'made-up', assertion: { id: 'x' } } })).error, 'check-failed')
    assert.deepEqual(await t.q(`SELECT "status" FROM "CoworkerJob" WHERE "id" = 'theirs'`), [{ status: 'working' }])
  })

  test('a silent worker is noticed while someone uses the page, at most once a minute, and by the clock service with its secret', async (ctx) => {
    await t.q(`INSERT INTO "CoworkerWorker" ("id","version","startedAt","seenAt") VALUES ('w1','1',now() - interval '1 hour',now() - interval '1 hour')`)
    const rang = async () => (await t.q<{ userId: string }>(`SELECT "userId" FROM "Notification" WHERE "title" = 'Coworkers stand still'`)).map((n) => n.userId)
    await ask('asha', 'keep')
    assert.deepEqual(await rang(), [], 'it was looked for a moment ago')
    const later = Date.now() + 61_000
    ctx.mock.method(Date, 'now', () => later)
    await ask('asha', 'keep')
    ctx.mock.restoreAll()
    assert.deepEqual(await rang(), ['rigo'])
    const { NextRequest: Real } = await import('next/server')
    const call = (secret: string) => cron(new Real('https://forge.example/api/cron/coworkers-watch', { method: 'POST', headers: { 'x-cron-secret': secret } }))
    assert.equal((await call('wrong-secret')).status, 401)
    assert.deepEqual(((await (await call('only-for-this-test')).json()) as { data: object }).data, { silent: true })
  })

  test('while an older copy is put right nothing is taken; while a firm is deleted only the page about that answers', async () => {
    await t.q(`INSERT INTO "CoworkerBeat" ("one","beat","beatAt","restoreAt") VALUES (true,1,now(),now()) ON CONFLICT ("one") DO UPDATE SET "restoreAt" = now()`)
    assert.deepEqual([await ask('asha', 'stop-all', {})].map((r) => [r.status, r.error]), [[503, 'restoring']])
    assert.equal((await ask('asha', 'keep')).status, 200)
    await t.q(`UPDATE "CoworkerBeat" SET "restoreAt" = NULL`)
    await t.q(`INSERT INTO "CoworkerLeaving" ("id","organizationId","kind","byUserId","status","askedAt","confirmedBy","confirmedAt") VALUES ('l1','firm-a','firm','boss','deleting',now(),'boss',now())`)
    for (const p of ['switches', 'keep', 'setup', 'problem'] as const) assert.equal((await ask('boss', p)).error, 'firm-leaves', p)
    assert.equal(((await ask('boss', 'leave-firm')).data as { state: string }).state, 'deleting')
    assert.equal((await ask('zoya', 'keep')).status, 200, 'another firm works on')
    assert.equal((await ask('boss', 'leave-firm/file', { what: 'part', no: 1 })).status, 404)
  })
})
