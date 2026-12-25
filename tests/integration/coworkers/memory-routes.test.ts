// The page's own addresses for memory: Forge's sign-in, whose notes they are, and that nothing goes while an admin keeps it.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

import type { NextRequest, NextResponse } from 'next/server'

import { lessonsGoal } from '../../../lib/coworkers/memory-lessons'
import type { Lesson } from '../../../lib/coworkers/memory-lessons'
import type { WeekAsk } from '../../../lib/coworkers/memory-week'
import { unlearn } from '../../../lib/coworkers/learned'
import { Notes } from '../../../lib/coworkers/notes'
import { Skills } from '../../../lib/coworkers/skills'
import { freshDatabase, skip, type TestDb } from './harness'

type Handler = (r: NextRequest, ctx?: { params: Record<string, string> }) => Promise<NextResponse>
const PATHS = ['notes', 'notes/week', 'notes/lessons', 'notes/remove', 'notes/undo', 'skills/change'] as const
type At = (typeof PATHS)[number]
const PEOPLE = [['boss', 'firm-a', 'ADMIN'], ['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['zoya', 'firm-b', 'ADMIN']] as const
const P = (userId: string, orgId = 'firm-a') => ({ orgId, userId })

describe('the addresses of memory', { skip }, () => {
  let t: TestDb
  const at = {} as Record<At, { GET?: Handler; POST?: Handler }>
  let closeForge = async (): Promise<void> => {}
  let ask: <T = never>(who: string | null, path: At, body?: unknown, origin?: string) => Promise<{ status: number; data: T; error: string | null }>
  const notes = (kind: 'fact' | 'skill' = 'fact') => new Notes({ db: t.db, kind })
  const hold = (scope: string, target: string) => t.q(`INSERT INTO "CoworkerHold" ("id","organizationId","scope","target","why","byUserId","byAdmin","at") VALUES ('h-${scope}','firm-a',$1,$2,'Court','boss',true,now())`, scope, target)
  const endHolds = () => t.q(`UPDATE "CoworkerHold" SET "endedAt" = now()`)
  const write = async (who: string, scope: 'me' | 'firm', topic: string, text: string): Promise<string> => { const r = await notes().write(P(who), { scope, projectId: null, topic, text }); assert.ok(r.ok, JSON.stringify(r)); return r.id }

  before(async () => {
    t = await freshDatabase({ withForge: true })
    Object.assign(process.env, { DATABASE_URL: t.url, DIRECT_URL: t.url, JWT_SECRET: 'x'.repeat(40), FIELD_ENCRYPTION_KEY: 'only for this test', COWORKERS_ORG_IDS: 'firm-a,firm-b', COWORKERS_SITE_ID: 'forge.example', COWORKERS_ORIGINS: 'https://forge.example' })
    const { prisma } = await import('../../../lib/db')
    closeForge = () => prisma.$disconnect()
    const { signToken, COOKIE_NAME } = await import('../../../lib/auth')
    const { NextRequest: Real } = await import('next/server')
    for (const p of PATHS) at[p] = (await import(`../../../app/api/coworkers/${p}/route`)) as (typeof at)[At]
    await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
    for (const [id, org, role] of PEOPLE) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x',$4::"Role",false,now())`, id, org, `${id}@forge.test`, role)
    await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','Qwen','q','http://x',true,60000,4000,0,0,'{tools}',true)`)
    ask = async (who, path, body, origin = 'https://forge.example') => {
      const p = PEOPLE.find(([id]) => id === who)
      const token = p && signToken({ userId: p[0], email: `${p[0]}@forge.test`, role: p[2], organizationId: p[1], isOnboarding: false, isExternal: false, mustChangePassword: false } as never)
      const h = at[path][body === undefined ? 'GET' : 'POST']
      assert.ok(h, path)
      const res = await h(new Real(`https://forge.example/api/coworkers/${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { ...(token ? { cookie: `${COOKIE_NAME}=${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json', origin }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }))
      const json = (await res.json()) as { data?: unknown; error?: string }
      return { status: res.status, data: json.data as never, error: json.error ?? null }
    }
  })
  after(async () => { await closeForge(); await t?.close() })
  beforeEach(async () => { for (const x of ['CoworkerNote', 'CoworkerMemoryAsk', 'CoworkerHold', 'CoworkerFile', 'CoworkerForgotten']) await t.q(`DELETE FROM "${x}"`); await t.q(`DELETE FROM "CoworkerJob"`) })

  test('no sign-in, another website and words nobody reads are refused', async () => {
    for (const p of PATHS) {
      if (at[p].GET) assert.equal((await ask(null, p)).status, 401, p)
      assert.equal((await ask('asha', p, {}, 'https://evil.example')).status, 403, p)
      assert.equal((await ask('asha', p, { id: 'x', extra: 1 })).status, 400, p)
    }
  })

  test('the small questions of the week are there by looking, only for the one they are about, and an answer counts once', async () => {
    const id = await write('asha', 'me', 'Coffee place', 'Meets clients at the corner cafe')
    for (let i = 0; i < 2; i++) await notes().markWrong(P('asha'), id)
    const open = async (who = 'asha') => (await ask<{ week: WeekAsk[] }>(who, 'notes')).data.week
    const asks = await open()
    assert.deepEqual(asks.map((a) => [a.kind, a.notes[0]!.topic]), [['wrong', 'Coffee place']])
    for (const who of ['ravi', 'boss', 'zoya']) {
      assert.deepEqual(await open(who), [], who)
      assert.deepEqual([(await ask(who, 'notes/week', { id: asks[0]!.id, answer: 'forget' })).error, (await notes().list(P('asha'))).length], ['already-answered', 1], who)
    }
    // An admin keeps things on purpose: it is said, and the question stays.
    await hold('person', 'asha')
    assert.deepEqual(await ask('asha', 'notes/week', { id: asks[0]!.id, answer: 'forget' }), { status: 409, data: null, error: 'on-hold' })
    assert.equal((await open()).length, 1)
    await endHolds()
    assert.equal((await ask('asha', 'notes/week', { id: asks[0]!.id, answer: 'forget' })).status, 200)
    assert.deepEqual([await notes().list(P('asha')), (await ask('asha', 'notes/week', { id: asks[0]!.id, answer: 'forget' })).error], [[], 'already-answered'])
  })

  test('learning from older letters: a job of its own with the files, and all it left is forgotten with one press', async () => {
    await t.q(`INSERT INTO "CoworkerFile" ("id","organizationId","userId","name","type","size","sha256","bytes","source","createdAt") VALUES ('f1','firm-a','asha','offer-1.pdf','pdf',1,'x','x','person',now()),('f2','firm-a','ravi','offer-2.pdf','pdf',1,'x','x','person',now())`)
    const learn = (files: string[], forTheFirm = true) => ask<{ id: string }>('asha', 'notes/lessons', { do: 'start', files, forTheFirm })
    assert.equal((await learn([])).status, 400)
    assert.equal((await learn(Array.from({ length: 11 }, (_, i) => `f${i}`))).status, 400)
    assert.deepEqual([(await learn(['f2'])).error, (await t.q(`SELECT 1 FROM "CoworkerJob"`)).length], ['files-not-found', 0], 'a file of somebody else')
    const { data, status, error } = await learn(['f1'])
    assert.equal(status, 200, String(error))
    const [job] = await t.q<{ goal: string; coworkerId: string; label: number; how: string; files: number }>(`SELECT j."goal", j."coworkerId", j."label", j."goalParts"->0->>'how' AS how, (SELECT count(*)::int FROM "CoworkerFile" f WHERE f."jobId" = j."id") AS files FROM "CoworkerJob" j WHERE "id" = $1`, data.id)
    assert.deepEqual(job, { goal: lessonsGoal(true), coworkerId: 'w05', label: 2, how: 'link', files: 1 })
    assert.equal((await t.q(`SELECT 1 FROM "CoworkerKnownValue" WHERE "jobId" = $1`, data.id)).length, 0, 'Forge wrote these words, not the person')
    const seen = async (who = 'asha') => (await ask<{ lessons: Lesson[] }>(who, 'notes/lessons', { do: 'list', jobId: data.id })).data.lessons.map((l) => l.topic).sort()
    assert.deepEqual(await seen(), [])
    await t.q(`UPDATE "CoworkerJob" SET "status" = 'done'`)
    for (const [id, scope, topic, status] of [['l1', 'me', 'Letter ending', 'proposed'], ['l2', 'firm', 'Offer validity', 'kept']]) await t.q(`INSERT INTO "CoworkerNote" ("id","organizationId","scope","userId","topic","text","status","fromOutside","writtenBy","jobId","createdAt","changedAt") VALUES ($1,'firm-a',$2,'asha',$3,'Always so',$5,true,'coworker',$4,now(),now())`, id, scope, topic, data.id, status)
    assert.deepEqual([await seen(), await seen('zoya')], [['Letter ending', 'Offer validity'], []])
    assert.ok(!(await seen('ravi')).includes('Letter ending'), 'what is about one person is theirs')
    await hold('person', 'asha')
    assert.deepEqual((await ask('asha', 'notes/lessons', { do: 'forget', jobId: data.id })).data, { forgotten: 0, left: 2, held: 1 }, 'the one of the firm is not theirs to delete')
    await endHolds()
    assert.deepEqual((await ask('zoya', 'notes/lessons', { do: 'forget', jobId: data.id })).data, { forgotten: 0, left: 0, held: 0 })
    assert.deepEqual((await ask('asha', 'notes/lessons', { do: 'forget', jobId: data.id })).data, { forgotten: 1, left: 1, held: 0 })
    assert.deepEqual(await seen(), ['Offer validity'])
  })

  test('while an admin keeps it, no way of deleting works, and each says so; the day after it does', async () => {
    const mine = await write('asha', 'me', 'Letters', 'Sign as A. Rao')
    await write('asha', 'me', 'Tea', 'Tea is at three')
    const tea = await write('asha', 'me', 'Tea', 'Tea is at four')
    const firm = await write('boss', 'firm', 'Doors', 'Two-hour doors')
    const own = new Skills({ db: t.db }).own
    const s = await own.write(P('asha'), { scope: 'me', projectId: null, topic: 'Make an offer', text: '1. Look at the plan.', useWhen: 'An offer is wanted' })
    assert.ok(s.ok, JSON.stringify(s))
    const tries = async () => [
      (await ask('asha', 'notes/remove', { id: mine })).error, (await ask('asha', 'notes/undo', { id: tea })).error, (await ask('asha', 'skills/change', { id: s.id, what: 'remove', seen: '' })).error,
      (await ask('boss', 'notes/remove', { id: firm })).error,
    ]
    const count = async () => (await t.q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerNote"`))[0]!.n
    const all = await count()
    await hold('firm', 'firm-a')
    assert.deepEqual([await tries(), await count()], [['on-hold', 'on-hold', 'on-hold', 'on-hold'], all])
    await endHolds()
    await t.q(`DELETE FROM "CoworkerHold"`)
    // Only what this person wrote is kept.
    await hold('person', 'asha')
    assert.deepEqual([await tries(), await count()], [['on-hold', 'on-hold', 'on-hold', null], all - 1])
    assert.equal((await ask('ravi', 'notes/remove', { id: mine })).status, 404, 'somebody else learns nothing of it')
    await endHolds()
    assert.deepEqual(await tries(), [null, null, null, 'not-allowed'])
    assert.deepEqual((await notes().list(P('asha'))).map((n) => n.text), ['Tea is at three'])
  })

  test('a note from a talk that is kept stays with it, also when a helper noted it or an older version came from there', async () => {
    const job = (id: string, parent: string | null) => t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","parentJobId","createdAt","updatedAt","deadlineAt") VALUES ($1,'firm-a','asha','w03','x','done',$2,now(),now(),now())`, id, parent)
    await job('lead', null); await job('help', 'lead'); await job('other', null)
    const cases = [['help', 'on-hold'], ['lead', 'on-hold'], ['other', null]] as const
    const ids: string[] = []
    for (const [from] of cases) { await write('asha', 'me', `From ${from}`, 'One'); await t.q(`UPDATE "CoworkerNote" SET "jobId" = $1 WHERE "topic" = $2`, from, `From ${from}`); ids.push(await write('asha', 'me', `From ${from}`, 'Two')) }
    await hold('job', 'lead')
    // Taken back from under the talk it is the same refusal.
    const direct = await write('asha', 'me', 'Direct', 'One')
    await t.q(`UPDATE "CoworkerNote" SET "jobId" = 'lead' WHERE "id" = $1`, direct)
    assert.deepEqual([await unlearn(t.db, P('asha'), 'lead', direct), await unlearn(t.db, P('ravi'), 'lead', direct)], [{ ok: false, why: 'on-hold' }, { ok: false, why: 'already-gone' }])
    for (const [i, [from, want]] of cases.entries()) assert.equal((await ask('asha', 'notes/remove', { id: ids[i] })).error, want, from)
  })
})
