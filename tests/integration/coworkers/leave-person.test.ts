// Someone leaves (S13): the admin reads first what will happen, does it once, and can do it again. A colleague's things and
// another firm's things are the same afterwards, to the letter.
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import type { CoworkerDb } from '../../../lib/coworkers/db'
import { HandOvers } from '../../../lib/coworkers/hand-over'
import { chainOf } from '../../../lib/coworkers/job-report'
import { Keep } from '../../../lib/coworkers/keep'
import { LEFT_WORDS, Leavers, type LeavePlan } from '../../../lib/coworkers/person-leaves'
import { PersonWipe } from '../../../lib/coworkers/person-wipe'
import { putScheduleFile, scheduleFileBytes, scheduleFiles } from '../../../lib/coworkers/schedule-files'
import { Schedules } from '../../../lib/coworkers/schedules'
import { NO_EXTRAS, type Extras } from '../../../lib/coworkers/standing-set'
import { TABLES } from '../../../lib/coworkers/tables'
import { Watches } from '../../../lib/coworkers/watches'
import type { Rule } from '../../../lib/coworkers/when'
import { adminWorld, asha, boss, meera, must, omar, P, ravi, why, zoya, type AdminWorld } from './admin-world'
import { skip } from './harness'

describe('a person leaves', { skip }, () => {
  let w: AdminWorld
  let leavers: Leavers
  let wipe: PersonWipe
  let hands: HandOvers
  before(async () => { w = await adminWorld(); leavers = new Leavers({ db: w.db, now: w.now }); wipe = new PersonWipe({ db: w.db, now: w.now }); hands = new HandOvers({ db: w.db, now: w.now }) })
  after(async () => { await w?.close() })
  beforeEach(() => w.clear())

  const plan = async (userId = 'ravi', who = boss): Promise<{ plan: LeavePlan; seen: string }> => must(await leavers.plan(who, userId))
  const leave = async (o: { handTo?: Record<string, string>; senior?: string } = {}): Promise<void> => { must(await leavers.leave(boss, 'ravi', { seen: (await plan()).seen, ...o })) }
  const wipeAll = async (p = wipe): Promise<number> => { let n = 0; while (await p.runOne()) assert.ok(++n < 20); return n }
  /** Every row that is not this person's, as text. Lines that say something about the leaving itself are left out. */
  const others = async (leaver: string): Promise<Record<string, string[]>> => {
    const out: Record<string, string[]> = {}
    const cols = await w.q<{ t: string; c: string }>(`SELECT table_name::text AS t, column_name::text AS c FROM information_schema.columns WHERE table_schema = current_schema() AND table_name LIKE 'Coworker%'`)
    const has = (t: string, c: string): boolean => cols.some((x) => x.t === t && x.c === c)
    for (const t of new Set(cols.map((x) => x.t))) {
      if (!has(t, 'organizationId') || ['CoworkerRecord', 'CoworkerRecordStart', 'CoworkerGone', 'CoworkerLeaving'].includes(t)) continue
      // A version or a file of somebody's own way of working goes with it.
      const whose = ['CoworkerSkillVersion', 'CoworkerSkillFile'].includes(t) ? `NOT EXISTS (SELECT 1 FROM "CoworkerSkill" s WHERE s."id" = x."skillId" AND s."scope" = 'me' AND s."userId" = '${leaver}')` : has(t, 'userId') ? `x."userId" IS DISTINCT FROM '${leaver}'` : has(t, 'jobId') ? `x."jobId" NOT IN (SELECT "id" FROM "CoworkerJob" WHERE "userId" = '${leaver}')` : 'true'
      out[t] = (await w.q<{ r: string }>(`SELECT to_jsonb(x)::text AS r FROM "${t}" x WHERE ${whose} AND NOT (x."organizationId" = 'firm-a' AND '${t}' = 'CoworkerSwitch' AND to_jsonb(x)->>'scope' = 'person') ORDER BY 1`)).map((r) => r.r)
    }
    return out
  }

  test('only an admin, not oneself, not someone of another firm, and the head only by a head', async () => {
    for (const [who, id, no] of [[asha, 'ravi', 'not-allowed'], [boss, 'boss', 'yourself'], [boss, 'omar', 'not-found'], [zoya, 'ravi', 'not-found']] as const) {
      assert.equal(why(await leavers.plan(who, id)), no)
      assert.equal(why(await leavers.leave(who, id, { seen: 'x' })), no)
    }
    assert.equal(await leavers.list(asha), null)
    await w.q(`UPDATE "User" SET "role" = 'SUPER_ADMIN' WHERE "id" = 'meera'`)
    assert.equal(why(await leavers.plan(boss, 'meera')), 'not-allowed')
    assert.equal((await leavers.plan(P('firm-a', 'meera'), 'boss')).ok, true)
    await w.q(`UPDATE "User" SET "role" = 'EMPLOYEE' WHERE "id" = 'meera'`)
  })

  test('the plan says in numbers what will happen, holds none of the person\'s words, and changes nothing', async () => {
    await w.fill(ravi, 'PRIVATEWORD')
    await w.q(`UPDATE "CoworkerSignIn" SET "status" = 'in' WHERE "userId" = 'ravi'`)
    await w.q(`UPDATE "CoworkerNote" SET "scope" = 'me'`)
    await w.put('CoworkerNote', { organizationId: 'firm-a', userId: 'ravi', scope: 'firm', projectId: null, status: 'kept', kind: 'fact', replacesId: null })
    const before = await w.counts('firm-a')
    const { plan: p } = await plan()
    assert.deepEqual(await w.counts('firm-a'), before)
    assert.deepEqual([p.name, p.stillSignsIn, p.jobs, p.devices, p.privateNotes, p.ownCoworkers, p.repeats.length, p.google, p.held, p.stays], ['Ravi', true, 0, 1, 1, 1, 1, false, false, { jobs: 1, files: 1, sharedNotes: 1 }])
    assert.deepEqual(p.repeats[0]!.when, 'Every day at 9 am')
    // Names of computers, addresses and services may be read; notes, goals and talks may not.
    assert.equal(JSON.stringify({ ...p, computers: [], callers: [], signedIn: [], knowsKey: [] }).includes('PRIVATEWORD'), false)
  })

  test('the key of a paid model they typed is named, so that it is changed; that of a colleague or another firm is not', async () => {
    const own = async (organizationId: string, id: string, setBy: string): Promise<void> => {
      await w.put('CoworkerModel', { organizationId, id, name: `Model ${id}`, address: 'https://models.example/v1', isPrivate: false, contextTokens: 8000, maxOutput: 1000, inMicros: 1, outMicros: 1, backupId: null, enabled: true })
      await w.put('CoworkerModelKey', { organizationId, modelId: id, setBy, secret: 'sealed' })
    }
    await own('firm-a', 'm1', 'ravi'); await own('firm-a', 'm2', 'asha'); await own('firm-b', 'm3', 'ravi')
    assert.deepEqual((await plan()).plan.knowsKey, ['Model m1'])
  })

  test('what the admin did not read does not happen', async () => {
    await w.fill(ravi, 'X')
    const { seen } = await plan()
    await w.job(ravi, 0, { status: 'queued' })
    assert.equal(why(await leavers.leave(boss, 'ravi', { seen })), 'content-changed')
    assert.equal(await w.count('CoworkerComputer', 'firm-a', '"removedAt" IS NOT NULL'), 0)
    // More finished work is no reason to ask again: it stays anyway.
    const again = await plan()
    await w.job(ravi, 0)
    must(await leavers.leave(boss, 'ravi', { seen: again.seen }))
  })

  test('at once: nothing of theirs runs, no device counts, nobody waits for them', async () => {
    await w.fill(ravi, 'RAVI')
    const [work, helper] = [await w.job(ravi, 0, { status: 'waiting', statusReason: 'needs-a-yes' }), '']
    const under = await w.job(ravi, 0, { status: 'working', parentJobId: work })
    const card = (jobId: string, o: Record<string, unknown>) => w.put('CoworkerAction', { organizationId: 'firm-a', jobId, risk: 'S', hash: 'b'.repeat(64), status: 'waiting', expiresAt: w.at(-1), undoes: null, fit: null, sameAs: null, seniorUserId: null, approvedAt: null, startedAt: null, finishedAt: null, ...o })
    const [asked, undo, done] = [await card(under, {}), await card(await w.job(ravi, 1), { undoes: 'x' }), await w.job(asha, 0, { status: 'waiting', statusReason: 'needs-a-yes' })]
    const forSenior = await card(done, { seniorUserId: 'ravi' })
    const own = await card(await w.job(meera, 0, { status: 'waiting', statusReason: 'needs-a-yes' }), {})
    await w.q(`UPDATE "CoworkerSignIn" SET "status" = 'in', "refresh" = 'v1:r', "pluginId" = (SELECT "id" FROM "CoworkerPlugin") WHERE "userId" = 'ravi'`)
    await w.q(`UPDATE "CoworkerAutodeskSignIn" SET "status" = 'in', "access" = 'v1:a', "refresh" = 'v1:r', "why" = NULL WHERE "userId" = 'ravi'`)
    await w.q(`UPDATE "CoworkerPlugin" SET "kind" = 'mcp'`)
    await w.put('CoworkerCommand', { organizationId: 'firm-a', userId: 'ravi', computerId: 'pc-RAVI', jobId: work, status: 'ready', hasEffect: true, expiresAt: w.at(-1), finishedAt: null })
    await w.put('CoworkerRule', { organizationId: 'firm-a', kind: 'allow', userId: 'ravi', place: 'p', seniorUserId: null, expiresAt: w.at(-9), revokedAt: null })
    await w.q(`UPDATE "CoworkerCall" SET "state" = 'held' WHERE "userId" = 'ravi'`)
    assert.deepEqual([(await plan()).plan.cards, (await plan()).plan.cardsOfOthers, (await plan()).plan.jobs, helper], [2, 1, 1, ''])
    await leave({ senior: 'meera' })

    const state = async (id: unknown): Promise<unknown[]> => { const [a] = await w.q<{ status: string; reason: string }>(`SELECT "status","reason" FROM "CoworkerAction" WHERE "id" = $1`, id); return [a!.status, a!.reason] }
    assert.deepEqual([await state(asked.id), await state(undo.id), await state(forSenior.id), await state(own.id)], [['cancelled', 'job-stopped'], ['cancelled', 'person-left'], ['expired', 'senior-left'], ['waiting', 'x']])
    const jobs = await w.q<{ id: string; status: string }>(`SELECT "id","status" FROM "CoworkerJob" WHERE "id" = ANY($1::text[])`, [work, under, done])
    assert.deepEqual(Object.fromEntries(jobs.map((j) => [j.id, j.status])), { [work]: 'stopped', [under]: 'stopped', [done]: 'queued' }, 'the colleague\'s job goes on and asks again')
    for (const [table, still] of [['CoworkerComputer', '"removedAt" IS NULL'], ['CoworkerPasskey', '"removedAt" IS NULL'], ['CoworkerStepUp', 'true'], ['CoworkerPasskeySetup', 'true'], ['CoworkerPairing', 'true'], ['CoworkerSiteSignIn', 'true'], ['CoworkerCommand', `"status" IN ('ready','sent')`], ['CoworkerSchedule', `"status" <> 'ended'`], ['CoworkerCaller', `"status" <> 'ended' OR "secret" <> 'v1:gone'`], ['CoworkerCall', `"state" IN ('waits','held')`]] as const) assert.equal(await w.count(table, 'firm-a', `"userId" = 'ravi' AND (${still})`), 0, table)
    assert.equal(await w.count('CoworkerRule', 'firm-a', `"kind" = 'allow' AND "revokedAt" IS NULL`), 0)
    assert.equal(await w.count('CoworkerRule', 'firm-a', `"kind" = 'senior' AND "seniorUserId" = 'meera' AND "revokedAt" IS NULL`), 1, 'the rule stands, with a new senior')
    assert.deepEqual(await w.q(`SELECT "secret","status" FROM "CoworkerPlugin"`), [{ secret: null, status: 'off' }])
    assert.deepEqual(await w.q(`SELECT "status" FROM "CoworkerSignIn"`), [{ status: 'ending' }], 'the service is still told')
    assert.deepEqual(await w.q(`SELECT "status" FROM "CoworkerAutodeskSignIn" WHERE "userId" = 'ravi'`), [{ status: 'ending' }], 'and Autodesk too')
    assert.equal(await w.count('CoworkerSwitch', 'firm-a', `"scope" = 'person' AND "target" = 'ravi'`), 1)
    assert.equal(await w.count('CoworkerGone', 'firm-a', `"kind" = 'person' AND "ref" = 'ravi'`), 1)
    assert.equal((await chainOf(w.db, 'firm-a')).ok, true)
  })

  test('then what was private goes, everything of colleagues and other firms stays to the letter, and the work stays', async () => {
    const [mine] = [await w.fill(ravi, 'RAVIWORD'), await w.fill(asha, 'ASHAWORD'), await w.fill(omar, 'OMARWORD')]
    await w.put('CoworkerNote', { organizationId: 'firm-a', userId: 'ravi', scope: 'firm', projectId: null, status: 'kept', kind: 'fact', replacesId: null, text: 'Shared' })
    await w.put('CoworkerNote', { organizationId: 'firm-a', userId: 'ravi', scope: 'me', projectId: null, status: 'old', kind: 'skill', replacesId: null, text: 'Old' })
    await w.put('CoworkerFile', { organizationId: 'firm-a', userId: 'ravi', jobId: null, messageId: null, actionId: null, source: 'person', type: 'txt', size: 1, no: null, goneAt: null })
    const recall = await w.put('CoworkerAction', { organizationId: 'firm-a', jobId: mine, tool: 'memory', risk: 'R', hash: 'c'.repeat(64), status: 'done', undoes: null, fit: null, sameAs: null })
    await w.q(`INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo") VALUES ('r1','firm-a','ravi','TASK_DONE','t','RAVIWORD','/dashboard/coworkers?job=1'), ('r2','firm-a','ravi','TASK_DONE','t','other','/dashboard/tasks'), ('a1','firm-a','asha','TASK_DONE','t','x','/dashboard/coworkers?job=2')`)
    const before = await others('ravi')
    await leave({ senior: 'asha' })
    assert.equal(await wipeAll(), 1)
    const now = await others('ravi')
    // The rule that names a senior belongs to the firm, and somebody has to be named in it.
    const [ruleBefore, ruleNow] = [before.CoworkerRule!.map((r) => r.replace('"seniorUserId": "ravi"', '"seniorUserId": "asha"')).sort(), now.CoworkerRule!]
    assert.deepEqual(ruleNow, ruleBefore)
    for (const t of Object.keys(before)) if (t !== 'CoworkerRule') assert.deepEqual(now[t], before[t], t)

    for (const [name, r] of Object.entries(TABLES)) if (r.person === 'gone' && before[name]) assert.equal(await w.count(name, 'firm-a', `"userId" = 'ravi'`), 0, `${name} still holds private rows`)
    assert.equal(await w.count('CoworkerNote', 'firm-a', `"userId" = 'ravi' AND "scope" = 'me'`), 0)
    assert.equal(await w.count('CoworkerNote', 'firm-a', `"userId" = 'ravi' AND "scope" = 'firm'`), 1)
    assert.equal(await w.count('CoworkerFile', 'firm-a', `"userId" = 'ravi' AND "jobId" IS NULL`), 0)
    assert.equal(await w.count('CoworkerAction', 'firm-a', `"id" = '${String(recall.id)}'`), 0, 'what was looked up in memory')
    assert.equal(await w.count('CoworkerModelCall', 'firm-a', `"userId" = 'ravi' AND "answer" IS NOT NULL`), 0)
    assert.deepEqual((await w.q<{ id: string }>(`SELECT "id" FROM "Notification" ORDER BY "id"`)).map((n) => n.id), ['a1', 'r2'])
    // The work: the job, its answer, its talk, the step that did something, its file.
    const [j] = await w.q<{ goal: string; answer: string; remembered: string | null }>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, mine)
    assert.deepEqual([j!.goal, j!.answer, j!.remembered], ['RAVIWORD', 'RAVIWORD', null])
    for (const t of ['CoworkerMessage', 'CoworkerFile', 'CoworkerAction', 'CoworkerModelCall']) assert.equal(await w.count(t, 'firm-a', `"jobId" = '${mine}'`), 1, t)
    const left = (await leavers.list(boss))!.left.filter((l) => l.userId === 'ravi')
    assert.deepEqual(left.map((l) => [l.name, l.by, l.status, l.waitsForHold]), [['Ravi', 'Boss', 'done', false]])

    // A second time: only what is new, and nothing of the others.
    await w.put('CoworkerPasskey', { organizationId: 'firm-a', userId: 'ravi', removedAt: null })
    assert.equal((await plan()).plan.devices, 1)
    await leave()
    await wipeAll()
    assert.equal((await plan()).plan.devices, 0)
    for (const t of Object.keys(before)) if (t !== 'CoworkerRule') assert.deepEqual((await others('ravi'))[t], before[t], t)
    // If they come back, an old talk is not read again: parts of it are gone.
    assert.equal(why(await say(w.db, ravi, mine, 'Go on', new Date(w.now()))), 'steps-gone')
    w.clock.ms += 1000
    const fresh = await w.job(ravi, 0)
    // Coming back means that an admin lets them work again. Until then the page says at once that they are stopped.
    assert.equal(why(await say(w.db, ravi, fresh, 'Go on', new Date(w.now()))), 'switched-off')
    await w.q(`DELETE FROM "CoworkerSwitch" WHERE "organizationId" = 'firm-a' AND "scope" = 'person' AND "target" = 'ravi'`)
    assert.equal((await say(w.db, ravi, fresh, 'Go on', new Date(w.now()))).ok, true)
  })

  test('cut off in the middle, the next round goes on; small bites end too', async () => {
    await w.fill(ravi, 'R')
    for (let i = 0; i < 7; i++) await w.put('CoworkerNote', { organizationId: 'firm-a', userId: 'ravi', scope: 'me', projectId: null, status: 'kept', kind: 'fact', replacesId: null, topic: `topic ${i}` })
    await leave()
    let left = 4
    const breaks: CoworkerDb = { tx: (fn) => (left-- > 0 ? w.db.tx(fn) : Promise.reject(new Error('down'))) }
    await assert.rejects(new PersonWipe({ db: breaks, now: w.now, bite: 2 }).runOne(), /down/)
    const n = await w.count('CoworkerNote', 'firm-a', `"userId" = 'ravi'`)
    assert.ok(n > 0 && n < 8, String(n))
    await wipeAll(new PersonWipe({ db: w.db, now: w.now, bite: 2 }))
    const [l] = await w.q<{ status: string; counts: Record<string, number> }>(`SELECT * FROM "CoworkerLeaving" WHERE "organizationId" = 'firm-a' AND "status" = 'done' AND "userId" = 'ravi'`)
    assert.equal(l!.counts.notes, 8, 'counted once each, over both rounds')
  })

  test('what goes on by itself stops at once, also while something is kept on purpose, and is gone afterwards', async () => {
    const mine = { organizationId: 'firm-a', userId: 'ravi' }
    const job = await w.job(ravi, 1)
    await w.put('CoworkerBoard', { ...mine, id: 'b1', goal: 'Bid', state: 'on', createdAt: w.at(1), endedAt: null })
    await w.q(`INSERT INTO "CoworkerBoardCard" ("boardId","no","place","title","task") VALUES ('b1',1,1,'Read it','Read the papers')`)
    await w.put('CoworkerAgain', { ...mine, id: 'g1', jobId: job, why: 'An answer?', at: w.at(-1), status: 'open', createdAt: w.at(1) })
    await w.put('CoworkerReminder', { ...mine, id: 'r1', title: 'Call the bank' })
    await w.put('CoworkerReminderDate', { ...mine, id: 'd1', reminderId: 'r1', what: 'Call', state: 'open', ringAt: w.at(-1) })
    const book = (id: string, scope: string, state: string) => w.put('CoworkerBook', { ...mine, id, scope, state, name: id, jobId: null, why: null })
    await book('k1', 'firm', 'reading'); await book('k2', 'firm', 'in-use'); await book('k3', 'me', 'in-use')
    const p = await plan()
    assert.deepEqual([p.plan.boards, p.plan.reminders], [1, 2])
    await w.put('CoworkerHold', { organizationId: 'firm-a', scope: 'person', target: 'ravi', why: 'A court asked', byUserId: 'boss', at: w.at(0), endedAt: null })
    await leave()
    await wipeAll()
    assert.deepEqual(await w.q(`SELECT "state" FROM "CoworkerBoard"`), [{ state: 'stopped' }])
    assert.deepEqual([await w.q(`SELECT "status" FROM "CoworkerAgain"`), await w.q(`SELECT "ringAt" FROM "CoworkerReminderDate"`)], [[{ status: 'dropped' }], [{ ringAt: null }]])
    assert.deepEqual(await w.q(`SELECT "id","state","why" FROM "CoworkerBook" ORDER BY "id"`), [{ id: 'k1', state: 'stuck', why: LEFT_WORDS }, { id: 'k2', state: 'in-use', why: null }, { id: 'k3', state: 'in-use', why: null }])
    await w.q(`UPDATE "CoworkerHold" SET "endedAt" = $1::timestamptz`, w.at(0).toISOString())
    await wipeAll()
    assert.deepEqual([await w.count('CoworkerBoard', 'firm-a'), await w.count('CoworkerReminder', 'firm-a'), (await w.q(`SELECT 1 AS x FROM "CoworkerBoardCard"`)).length], [0, 0, 0])
    assert.deepEqual(await w.q(`SELECT "id" FROM "CoworkerBook" ORDER BY "id"`), [{ id: 'k1' }, { id: 'k2' }], 'what the firm learned stays')
  })

  test('their own written ways of working go with every version, file and trace; what the firm wrote stays', async () => {
    const note = (id: string, over: Record<string, unknown>) => w.put('CoworkerNote', { organizationId: 'firm-a', userId: 'ravi', id, scope: 'me', projectId: null, status: 'kept', kind: 'skill', replacesId: null, topic: id, text: 'PRIVATEWAY', useWhen: 'PRIVATEWAY', jobId: null, ...over })
    const job = await w.job(ravi, 1, { offered: [{ id: 'x', name: 'PRIVATEWAY' }], books: [{ id: 'k', name: 'PRIVATEWAY' }] })
    await note('Mine', {}); await note('Shared', { scope: 'firm', text: 'All read this', useWhen: 'Always' }); await note('Idea', { status: 'proposed', jobId: job })
    const [s] = await w.q<{ id: string }>(`SELECT "id" FROM "CoworkerSkill" WHERE "scope" = 'me'`)
    await w.put('CoworkerSkillFile', { organizationId: 'firm-a', id: 'f1', skillId: s!.id, name: 'PRIVATEWAY.txt', type: 'txt', bytes: Buffer.from('PRIVATEWAY') })
    await w.q(`UPDATE "CoworkerSkill" SET "says" = '{PRIVATEWAY}' WHERE "id" = $1`, s!.id)
    // A coworker read it during a job: the step holds the whole text.
    await w.put('CoworkerAction', { organizationId: 'firm-a', jobId: job, tool: 'skills', action: 'read', risk: 'R', hash: 'c'.repeat(64), status: 'done', undoes: null, fit: null, sameAs: null, result: { steps: 'PRIVATEWAY' } })
    await leave()
    await wipeAll()
    assert.deepEqual(await w.q(`SELECT "topic" FROM "CoworkerSkill"`), [{ topic: 'shared' }])
    for (const t of ['CoworkerSkillVersion', 'CoworkerSkillFile', 'CoworkerSkillUse', 'CoworkerNote', 'CoworkerOffer', 'CoworkerAction', 'CoworkerJob']) assert.equal(/PRIVATEWAY|Idea/.test(JSON.stringify(await w.q(`SELECT to_jsonb(x) AS "row" FROM "${t}" x`))), false, t)
  })

  test('kept on purpose: devices end at once, private things only when the hold ends', async () => {
    await w.fill(ravi, 'R')
    await w.q(`UPDATE "CoworkerNote" SET "scope" = 'me'`)
    const keep = new Keep({ db: w.db, now: w.now })
    const h = must(await keep.hold(boss, { scope: 'person', target: 'ravi', why: 'Court' }))
    assert.equal((await plan()).plan.held, true)
    await leave()
    await wipeAll()
    assert.equal(await w.count('CoworkerNote', 'firm-a', `"userId" = 'ravi'`), 1)
    assert.equal(await w.count('CoworkerPasskey', 'firm-a', `"userId" = 'ravi' AND "removedAt" IS NULL`), 0)
    assert.equal((await leavers.list(boss))!.left.find((l) => l.userId === 'ravi')!.waitsForHold, true)
    must(await keep.release(boss, h.id))
    await wipeAll()
    assert.equal(await w.count('CoworkerNote', 'firm-a', `"userId" = 'ravi'`), 0)
    assert.equal((await leavers.list(boss))!.left.find((l) => l.userId === 'ravi')!.status, 'done')
  })

  test('with memory\'s own way of forgetting, each note goes through it', async () => {
    await w.fill(ravi, 'R')
    await w.q(`UPDATE "CoworkerNote" SET "scope" = 'me'`)
    const seen: string[] = []
    await leave()
    await wipeAll(new PersonWipe({ db: w.db, now: w.now, forget: async (_q, org, id) => { seen.push(`${org} ${id.length > 5}`) } }))
    assert.deepEqual(seen, ['firm-a true'])
    assert.equal(await w.count('CoworkerNote', 'firm-a', `"userId" = 'ravi'`), 0)
  })

  describe('repeating jobs', () => {
    const repeats = (who = ravi) => new Schedules({ db: w.db, now: w.now }).create(who, { kind: 'job', goal: 'Write the weekly letter', coworkerId: 'w03', modelId: 'qwen', projectId: null, rule: { every: 'day', time: '09:00' }, needsComputer: false })

    test('one is offered to a colleague and runs only after their yes; the other ends', async () => {
      const [a, b] = [must(await repeats()), must(await repeats())]
      const { seen } = await plan()
      assert.equal(why(await leavers.leave(boss, 'ravi', { seen, handTo: { [a.id]: 'ravi' } })), 'no-such-colleague')
      assert.equal(why(await leavers.leave(boss, 'ravi', { seen, handTo: { [a.id]: 'omar' } })), 'no-such-colleague', 'not to another firm')
      assert.equal(why(await leavers.leave(boss, 'ravi', { seen, handTo: { other: 'asha' } })), 'content-changed')
      await leave({ handTo: { [a.id]: 'asha' } })
      assert.equal(await w.count('CoworkerSchedule', 'firm-a', `"status" <> 'ended'`), 0)
      assert.deepEqual(await hands.forMe(ravi), []); assert.deepEqual(await hands.forMe(meera), []); assert.deepEqual(await hands.forMe(omar), [])
      const [o] = await hands.forMe(asha)
      assert.deepEqual([o!.from, o!.goal, o!.when, o!.coworker, o!.ownCoworker], ['Ravi', 'Write the weekly letter', 'Every day at 9 am', 'Research', null])
      assert.equal(JSON.stringify(await hands.sent(boss)).includes('weekly letter'), false, 'the admin sees how it went, not what it is')
      assert.deepEqual(await hands.sent(asha), [])
      assert.equal(why(await hands.accept(meera, o!.id)), 'not-found')
      const r = must(await hands.accept(asha, o!.id))
      const [s] = await w.q<{ userId: string; goal: string; status: string }>(`SELECT * FROM "CoworkerSchedule" WHERE "id" = $1`, r.scheduleId)
      assert.deepEqual([s!.userId, s!.goal, s!.status], ['asha', 'Write the weekly letter', 'on'])
      assert.equal(why(await hands.accept(asha, o!.id)), 'not-found', 'once')
      assert.deepEqual((await hands.sent(boss)).map((x) => [x.from, x.to, x.status]), [['Ravi', 'Asha', 'accepted']])
      assert.deepEqual(await w.q(`SELECT "job" FROM "CoworkerHandOver"`), [{ job: null }], 'its words are not kept a second time')
      assert.ok(b.id)
    })

    test('the offer names the model as it is today, also when none was chosen or it is gone', async () => {
      const make = async (goal: string, modelId: string | null) => must(await new Schedules({ db: w.db, now: w.now }).create(ravi, { kind: 'job', goal, coworkerId: 'w03', modelId, projectId: null, rule: { every: 'day', time: '09:00' }, needsComputer: false }))
      const [a, b] = [await make('Usual', null), await make('Gone', 'qwen')]
      await leave({ handTo: { [a.id]: 'asha', [b.id]: 'asha' } })
      await w.q(`UPDATE "CoworkerHandOver" SET "job" = jsonb_set("job", '{modelId}', '"left"') WHERE "job"->>'goal' = 'Gone'`)
      const offers = await hands.forMe(asha)
      assert.deepEqual(['Usual', 'Gone'].map((g) => offers.find((o) => o.goal === g)!.model), ['The usual one', 'One that is no longer here'])
    })

    test('a watch of a web page can go on with a colleague, one of their own emails or folders ends, and no email starts a job any more', async () => {
      const watches = new Watches({ db: w.db, now: w.now })
      const base = { state: { seen: 'PRIVATEWORD' }, rule: { every: 'hours', hours: 2 } as const, coworkerId: 'w03', modelId: 'qwen', projectId: null }
      const page = must(await watches.create(ravi, { ...base, watch: { what: 'page', address: 'https://tenders.example/', title: 'Tenders', words: [], then: 'job' }, task: 'Write what is new' }))
      const mail = must(await watches.create(ravi, { ...base, watch: { what: 'mail', from: 'city@tenders.example', then: 'tell' }, task: '' }))
      must(await watches.create(ravi, { ...base, watch: { what: 'folder', folder: 'Drawings', then: 'tell' }, task: '' }))
      await w.put('CoworkerMailStart', { organizationId: 'firm-a', userId: 'ravi', from: 'city@tenders.example', words: null, coworkerId: 'w08', modelId: 'qwen', projectId: null, status: 'on', statusReason: null, lastAt: null })
      const p = await plan()
      assert.deepEqual([p.plan.repeats, p.plan.ends, p.plan.mailStarts], [[{ id: page.id, coworker: 'Research', when: 'Every 2 hours', page: true }], 2, 1])
      assert.equal(why(await leavers.leave(boss, 'ravi', { seen: p.seen, handTo: { [mail.id]: 'asha' } })), 'content-changed', 'their emails go to nobody')
      await leave({ handTo: { [page.id]: 'asha' } })
      assert.equal(await w.count('CoworkerSchedule', 'firm-a', `"status" <> 'ended'`), 0)
      const [o] = await hands.forMe(asha)
      assert.deepEqual([o!.goal, o!.when, o!.watches, o!.model, o!.tools], ['Write what is new', 'Every 2 hours', 'https://tenders.example/', 'Qwen', []])
      const r = must(await hands.accept(asha, o!.id))
      const [s] = await w.q<{ userId: string; kind: string; status: string; state: unknown; goal: string }>(`SELECT * FROM "CoworkerSchedule" WHERE "id" = $1`, r.scheduleId)
      assert.deepEqual([s!.userId, s!.kind, s!.status, s!.state, s!.goal], ['asha', 'page', 'on', null, 'Write what is new'], 'it begins anew: what the leaver’s watch had seen is not handed on')
      await wipeAll()
      assert.equal(await w.count('CoworkerMailStart', 'firm-a'), 0)
      assert.deepEqual(await w.q(`SELECT "kind","status" FROM "CoworkerSchedule" WHERE "userId" = 'ravi'`), [{ kind: 'page', status: 'ended' }], 'whose emails and which folder: that is private, and gone')
    })

    test('every limit goes along: a job that may only read does not come back as one that may send', async () => {
      const make = async (o: Partial<Extras>, rule: Rule = { every: 'day', time: '09:00' }) => must(await new Schedules({ db: w.db, now: w.now }).create(ravi, { kind: 'job', goal: 'Look at the tenders', coworkerId: 'w03', modelId: 'qwen', projectId: null, rule, needsComputer: false, extras: { ...NO_EXTRAS, ...o } }))
      const a = await make({ mode: 'watch', doneWhen: 'every new tender is named', endsOn: '2027-03-01', quiet: { from: '20:00', to: '07:00' }, times: 5 })
      const b = await make({ onlyIf: 'new-file', tryUntil: null }, { every: 'happening' })
      await leave({ handTo: { [a.id]: 'asha', [b.id]: 'asha' } })
      const offers = await hands.forMe(asha)
      const of = (x: boolean) => offers.find((o) => (o.when === 'As soon as something new is there') === x)!
      assert.deepEqual(of(false).limits, ['It only reads and tells.', 'It is done when: every new tender is named', 'Not between 20:00 and 07:00.', 'Its last day is 2027-03-01.', 'It runs 5 more times.'])
      assert.deepEqual(of(true).limits, ['It starts when a new file is in a project.', 'In its first two weeks with you it only writes what it would do.'])
      const row = async (id: string) => (await w.q(`SELECT "mode","doneWhen","endsOn","quietFrom","quietTo","timesLeft","onlyIf","tryUntil" FROM "CoworkerSchedule" WHERE "id" = $1`, id))[0]
      assert.deepEqual(await row(must(await hands.accept(asha, of(false).id)).scheduleId), { mode: 'watch', doneWhen: 'every new tender is named', endsOn: '2027-03-01', quietFrom: '20:00', quietTo: '07:00', timesLeft: 5, onlyIf: null, tryUntil: null })
      assert.deepEqual(await row(must(await hands.accept(asha, of(true).id)).scheduleId), { mode: null, doneWhen: null, endsOn: null, quietFrom: null, quietTo: null, timesLeft: null, onlyIf: 'new-file', tryUntil: '2027-01-05' }, 'the two weeks of only writing begin anew with the colleague')
    })

    test('the most a run may cost and how long it may work go along, and so do its files; the leaver’s own copy of them goes', async () => {
      const make = async (goal: string, mostRupees: number | null, mostMinutes: number | null) => must(await new Schedules({ db: w.db, now: w.now }).create(ravi, { kind: 'job', goal, coworkerId: 'w03', modelId: 'qwen', projectId: null, rule: { every: 'day', time: '09:00' }, needsComputer: false, extras: { ...NO_EXTRAS, mostRupees, mostMinutes } }))
      const give = (id: string, name: string) => w.db.tx((q) => putScheduleFile(q, ravi, id, name, Buffer.from(`words of ${name}`), new Date(w.now())))
      const [a, b, c] = [await make('Fill the list', 12.5, 20), await make('Second', null, 1), await make('Third', null, null)]
      must(await give(a.id, 'plan.txt')); must(await give(a.id, 'List.txt')); must(await give(b.id, 'b.txt')); must(await give(c.id, 'nobody gets it.txt'))
      const stands = async (): Promise<string[]> => (await w.q<{ x: string }>(`SELECT "userId" || ' ' || "name" AS x FROM "CoworkerScheduleFile" ORDER BY "userId", lower("name")`)).map((f) => f.x)
      await leave({ handTo: { [a.id]: 'asha', [b.id]: 'asha' } })
      assert.deepEqual(await stands(), ['ravi b.txt', 'ravi List.txt', 'ravi plan.txt'], 'a job that nobody gets has no files any more')
      const of = async (goal: string) => (await hands.forMe(asha)).find((o) => o.goal === goal)!
      assert.deepEqual((await of('Fill the list')).limits, ['Each run costs at most ₹12.50.', 'Each run works at most 20 minutes.', 'These files go with every run: List.txt, plan.txt.'])
      assert.deepEqual((await of('Second')).limits, ['Each run works at most one minute.', 'These files go with every run: b.txt.'])
      const r = must(await hands.accept(asha, (await of('Fill the list')).id))
      const [s] = await w.q<{ m: string; n: number }>(`SELECT "mostMicros"::text AS m, "mostMinutes" AS n FROM "CoworkerSchedule" WHERE "id" = $1`, r.scheduleId)
      assert.deepEqual([s!.m, s!.n], ['12500000', 20])
      const files = await w.db.tx((q) => scheduleFiles(q, asha, r.scheduleId))
      assert.deepEqual(files.map((f) => f.name), ['List.txt', 'plan.txt'])
      assert.equal((await w.db.tx((q) => scheduleFileBytes(q, asha, files[1]!.id)))!.bytes.toString(), 'words of plan.txt')
      must(await hands.refuse(asha, (await of('Second')).id))
      assert.deepEqual(await stands(), ['asha List.txt', 'asha plan.txt'])
    })

    test('nothing of the leaver may be deleted now: the files stay, the colleague has their own copy, and later they go', async () => {
      const s = must(await repeats())
      must(await w.db.tx((q) => putScheduleFile(q, ravi, s.id, 'plan.txt', Buffer.from('plan'), new Date(w.now()))))
      await w.put('CoworkerHold', { organizationId: 'firm-a', scope: 'person', target: 'ravi', why: 'A court asked', byUserId: 'boss', at: w.at(0), endedAt: null })
      await leave({ handTo: { [s.id]: 'asha' } })
      must(await hands.accept(asha, (await hands.forMe(asha))[0]!.id))
      const whose = async (): Promise<string[]> => (await w.q<{ u: string }>(`SELECT "userId" AS u FROM "CoworkerScheduleFile" ORDER BY 1`)).map((x) => x.u)
      assert.deepEqual(await whose(), ['asha', 'ravi'])
      await w.q(`UPDATE "CoworkerHold" SET "endedAt" = $1::timestamptz`, w.at(0).toISOString())
      const { Keeper } = await import('../../../lib/coworkers/keep-run')
      await new Keeper({ db: w.db, now: w.now }).firm('firm-a')
      assert.deepEqual(await whose(), ['asha'])
    })

    test('with a coworker they had made: the colleague reads its instructions and gets a copy', async () => {
      const m = await w.put('CoworkerMate', { id: 'own-1', organizationId: 'firm-a', userId: 'ravi', name: 'Tender helper', does: 'Finds tenders', instructions: 'Look at the list first', tools: ['web', 'google'], removedAt: null, firstTask: null })
      const s = must(await new Schedules({ db: w.db, now: w.now }).create(ravi, { kind: 'job', goal: 'Find tenders', coworkerId: String(m.id), modelId: 'qwen', projectId: null, rule: { every: 'day', time: '09:00' }, needsComputer: false }))
      await w.put('CoworkerMate', { id: 'own-2', organizationId: 'firm-a', userId: 'asha', name: 'tender helper', does: 'x', instructions: 'x', tools: [], removedAt: null, firstTask: null })
      await leave({ handTo: { [s.id]: 'asha' } })
      await wipeAll()
      const [o] = await hands.forMe(asha)
      assert.deepEqual([o!.coworker, o!.ownCoworker], ['Tender helper', { does: 'Finds tenders', instructions: 'Look at the list first' }])
      assert.deepEqual([o!.tools, o!.model, o!.watches], [['Search and read the web', 'Email, calendar, Drive and OneDrive'], 'Qwen', null], 'what it may use is read before the yes')
      const r = must(await hands.accept(asha, o!.id))
      const [c] = await w.q<{ name: string; userId: string }>(`SELECT m."name", m."userId" FROM "CoworkerMate" m JOIN "CoworkerSchedule" s ON s."coworkerId" = m."id" WHERE s."id" = $1`, r.scheduleId)
      assert.deepEqual(c, { name: 'Tender helper (2)', userId: 'asha' })
    })

    test('in a project the colleague is not in: nothing is made, and the offer stays open', async () => {
      await w.q(`INSERT INTO "Project" ("id","organizationId","name") VALUES ('p9','firm-a','Tower') ON CONFLICT DO NOTHING`)
      const s = must(await repeats())
      await w.put('CoworkerMate', { id: 'own-3', organizationId: 'firm-a', userId: 'ravi', name: 'Mine', does: 'x', instructions: 'x', tools: [], removedAt: null, firstTask: null })
      await w.q(`UPDATE "CoworkerSchedule" SET "projectId" = 'p9', "coworkerId" = 'own-3' WHERE "id" = $1`, s.id)
      await leave({ handTo: { [s.id]: 'asha' } })
      const [o] = await hands.forMe(asha)
      assert.equal(o!.project, 'Tower')
      assert.equal(why(await hands.accept(asha, o!.id)), 'no-such-project')
      assert.equal(await w.count('CoworkerMate', 'firm-a', `"userId" = 'asha'`), 0, 'no half of it is left')
      assert.equal((await hands.forMe(asha)).length, 1)
      must(await hands.refuse(asha, o!.id))
      assert.equal(why(await hands.refuse(asha, o!.id)), 'not-found')
    })

    test('nobody answers for a month: it ends. The colleague leaves too: it ends', async () => {
      const s = must(await repeats())
      await leave({ handTo: { [s.id]: 'asha' } })
      w.clock.ms += 31 * 86_400_000
      assert.deepEqual(await hands.forMe(asha), [])
      const { Keeper } = await import('../../../lib/coworkers/keep-run')
      await new Keeper({ db: w.db, now: w.now }).firm('firm-a')
      assert.deepEqual(await w.q(`SELECT "status","job" FROM "CoworkerHandOver"`), [{ status: 'over', job: null }])
      const t = must(await repeats(meera))
      must(await leavers.leave(boss, 'meera', { seen: (await plan('meera')).seen, handTo: { [t.id]: 'asha' } }))
      must(await leavers.leave(boss, 'asha', { seen: (await plan('asha')).seen }))
      assert.equal(await w.count('CoworkerHandOver', 'firm-a', `"status" = 'offered'`), 0)
    })
  })
})
