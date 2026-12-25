// The real address another program calls: Forge's own route, database, lock for keys and front door, without a login.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, test } from 'node:test'

import type { NextRequest, NextResponse } from 'next/server'

import { signCall } from '../../../lib/coworkers/call-sign'
import { Callers } from '../../../lib/coworkers/callers'
import { must } from './connect-world'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
let post: (r: NextRequest, ctx: { params: { id: string } }) => Promise<NextResponse>
let door: (r: NextRequest) => Promise<NextResponse>
let make: (id: string, init: { headers: Record<string, string>; body: string | ReadableStream }) => NextRequest
let closeForge = async (): Promise<void> => {}
let a: { id: string; key: string; path: string }

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  // Set before Forge's own database file is loaded, so it can only ever reach this throwaway database.
  Object.assign(process.env, { DATABASE_URL: t.url, DIRECT_URL: t.url, JWT_SECRET: 'x'.repeat(40), COWORKERS_ORG_IDS: 'firm-a', FIELD_ENCRYPTION_KEY: 'only for this test' })
  const { prisma } = await import('../../../lib/db')
  closeForge = () => prisma.$disconnect()
  post = (await import('../../../app/api/coworkers/calls/[id]/route')).POST as typeof post
  door = (await import('../../../middleware')).middleware
  const { NextRequest: Real } = await import('next/server')
  make = (id, init) => new Real(`https://forge.example/api/coworkers/calls/${id}`, { method: 'POST', duplex: 'half', ...init } as never)
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org] of [['boss', 'firm-a'], ['zoya', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x','ADMIN'::"Role",false,now())`, id, org, `${id}@forge.test`)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','Qwen','q','http://x',true,60000,4000,0,0,'{tools}',true)`)
  a = must(await new Callers({ db: t.db }).add({ orgId: 'firm-a', userId: 'boss' }, { name: 'Portal', goal: 'Look at it.', coworkerId: 'w03', modelId: 'qwen', projectId: null, fits: [], thing: null, askMe: true }))
})
after(async () => { if (!skip) { await closeForge(); await t.close() } })

const signed = (body: string, id: string, key = a.key): Record<string, string> => { const time = String(Math.floor(Date.now() / 1000)); return { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': time, 'webhook-signature': signCall(key, id, time, Buffer.from(body)) } }
const call = async (body: string, headers: Record<string, string>, id = a.id): Promise<{ status: number; text: string; res: NextResponse }> => { const res = await post(make(id, { headers, body }), { params: { id } }); return { status: res.status, text: await res.text(), res } }
const kept = async (): Promise<number> => (await t.q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerCall"`))[0]!.n

test('Forge’s front door lets a call without a login through to the route, and the route takes it once', { skip }, async () => {
  assert.equal(a.path, `/api/coworkers/calls/${a.id}`)
  const body = '{"tender":"निविदा 5"}'
  const through = await door(make(a.id, { headers: signed(body, 'c1'), body }))
  assert.equal(through.headers.get('x-middleware-next'), '1')
  const [one, two] = [await call(body, signed(body, 'c1')), await call(body, signed(body, 'c1'))]
  assert.deepEqual([one.status, two.status, one.text === two.text, one.res.headers.get('cache-control')], [202, 202, true, 'no-store'])
  assert.equal(await kept(), 1)
  // An address held for the person rings the real bell of Forge.
  assert.deepEqual(await t.q(`SELECT "userId","type"::text AS "type" FROM "Notification"`), [{ userId: 'boss', type: 'ADMIN_MESSAGE' }])
})

test('unsigned, wrongly signed, not there and a firm without coworkers get one and the same answer', { skip }, async () => {
  const other = must(await new Callers({ db: t.db }).add({ orgId: 'firm-b', userId: 'zoya' }, { name: 'Portal', goal: 'Look at it.', coworkerId: 'w03', modelId: 'qwen', projectId: null, fits: [], thing: null, askMe: false }))
  const n = await kept()
  const all = [await call('{}', {}), await call('{}', signed('{}', 'c2', `whsec_${randomBytes(32).toString('base64')}`)), await call('{}', signed('{}', 'c2'), 'nowhere'), await call('{}', signed('{}', 'c2', other.key), other.id), await call('nonsense', { ...signed('{}', 'c2') })]
  assert.deepEqual(all.map((x) => [x.status, x.text]), Array(5).fill([404, all[0]!.text]))
  assert.equal(await kept(), n)
})

test('too long is stopped, also when the sender says nothing about the length; signed nonsense is told so', { skip }, async () => {
  const big = JSON.stringify({ a: 'x'.repeat(70_000) })
  assert.equal((await call(big, signed(big, 'c3'))).status, 413)
  let pulled = 0
  const endless = new ReadableStream({ pull: (c) => { pulled++; c.enqueue(new Uint8Array(10_000)) } })
  assert.equal((await post(make(a.id, { headers: signed('', 'c4'), body: endless }), { params: { id: a.id } })).status, 413)
  assert.ok(pulled < 20, 'it stopped reading')
  assert.equal((await call('not json', signed('not json', 'c5'))).status, 400)
})
