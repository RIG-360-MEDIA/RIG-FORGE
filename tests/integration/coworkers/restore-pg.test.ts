// After a restore (S14), with a real copy of the database that is really put back: nothing goes on by itself, nothing is sent
// twice, and what was deleted since the copy is deleted again.
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

import { bookInMemory, Bookkeeper, isRestoring, type Book } from '../../../lib/coworkers/book'
import { say } from '../../../lib/coworkers/chat'
import type { CoworkerDb } from '../../../lib/coworkers/db'
import { FirmDeleter } from '../../../lib/coworkers/firm-gone'
import { House } from '../../../lib/coworkers/house'
import { Keep } from '../../../lib/coworkers/keep'
import type { Person } from '../../../lib/coworkers/passkeys'
import { Leavers } from '../../../lib/coworkers/person-leaves'
import { PersonWipe } from '../../../lib/coworkers/person-wipe'
import { firmChain } from '../../../lib/coworkers/record-cut'
import { Ear } from '../../../lib/coworkers/recordings'
import { Restorer } from '../../../lib/coworkers/restore'
import { standingRound } from '../../../lib/coworkers/standing-round'
import { turnOff } from '../../../lib/coworkers/switches'
import { dropTalk } from '../../../lib/coworkers/take-away'
import { adminWorld, asha, boss, meera, must, omar, ravi, type AdminWorld } from './admin-world'
import { skip } from './harness'

describe('an older copy is put back', { skip }, () => {
  let w: AdminWorld
  let book: ReturnType<typeof bookInMemory>
  let house: House
  const problems: string[] = []
  before(async () => { w = await adminWorld() })
  after(async () => { await w?.close() })
  beforeEach(async () => { await w.clear(); await w.q(`DELETE FROM "CoworkerBeat"`); book = bookInMemory(); problems.length = 0; house = newHouse() })

  const newHouse = (b: Book = book, db: CoworkerDb = w.db): House => new House({ db, book: b, version: 'test', now: w.now, canLook: (tool) => tool === 'mail', onError: (part) => problems.push(part) })
  const action = (jobId: string, status: string, risk: string, over: Record<string, unknown> = {}) => w.put('CoworkerAction', {
    id: `${status}-${risk}-${jobId}`, organizationId: 'firm-a', jobId, tool: 'mail', action: 'send', risk, status, hash: 'a'.repeat(64), requestKey: `t1c1-${status}-${risk}`, summary: 'Send the letter', reason: null, fit: null, undoes: null, sameAs: null, seniorUserId: null,
    approvedBy: status === 'waiting' || (risk === 'R' && status === 'running') ? null : 'asha', approvedAt: status === 'waiting' || (risk === 'R' && status === 'running') ? null : w.at(0), finishedAt: null, startedAt: null, expiresAt: w.at(-1), lookAt: null, createdAt: w.at(0), ...over })
  const statusOf = async (id: string) => (await w.q<{ status: string; reason: string | null }>(`SELECT "status","reason" FROM "CoworkerAction" WHERE "id" = $1`, id))[0]
  const jobOf = async (id: string) => (await w.q<{ status: string; statusReason: string | null }>(`SELECT "status","statusReason" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]

  test('every yes and link is cancelled, sends are not sure, jobs stand still until their person writes; other states stay', async () => {
    const [open, done] = [await w.job(asha, 0, { status: 'waiting', answer: null }), await w.job(asha, 2)]
    const helper = await w.job(asha, 0, { status: 'working', parentJobId: open, answer: null })
    for (const [s, r] of [['waiting', 'S'], ['approved', 'S'], ['running', 'S'], ['running', 'R'], ['approved', 'R'], ['done', 'S']] as const) await action(s === 'running' ? helper : open, s, r)
    await w.put('CoworkerComputer', { id: 'pc-1', organizationId: 'firm-a', userId: 'asha', kind: 'windows', publicKey: 'p1', name: 'Asha PC', removedAt: null, seenAt: w.at(0), session: 's' })
    for (const [id, status] of [['c1', 'ready'], ['c2', 'sent'], ['c3', 'done'], ['c4', 'going']] as const) await w.put('CoworkerCommand', { id, organizationId: 'firm-a', userId: 'asha', jobId: open, computerId: 'pc-1', actionId: `waiting-S-${open}`, hasEffect: true, status, expiresAt: w.at(-1), finishedAt: null })
    await w.put('CoworkerStepUp', { organizationId: 'firm-a', userId: 'asha', challenge: 'ch', expiresAt: w.at(-1), usedAt: null }); await w.put('CoworkerPairing', { organizationId: 'firm-a', userId: 'asha', codeHash: 'h', expiresAt: w.at(-1), usedAt: null })
    const plan = { organizationId: 'firm-a', userId: 'asha', kind: 'job', status: 'on', statusReason: null, coworkerId: 'w03', modelId: 'qwen', projectId: null, dueAt: null, lastAt: null, needsComputer: false }
    await w.put('CoworkerSchedule', { ...plan, id: 's1', rule: { every: 'day', time: '09:00' }, nextAt: w.at(1) }); await w.put('CoworkerSchedule', { ...plan, id: 's2', rule: { every: 'once', on: '2026-12-22', time: '09:00' }, nextAt: w.at(1) })
    await w.put('CoworkerRigAccess', { organizationId: 'firm-a', jobId: done, byUserId: 'boss', at: w.at(0), until: w.at(-1), endedAt: null })
    const theirs = await w.job(omar, 0, { status: 'working', answer: null })
    await w.q(`UPDATE "CoworkerJob" SET "heldForCheck" = now() WHERE "id" = $1`, open)
    await w.put('CoworkerCaller', { id: 'shop', organizationId: 'firm-a', userId: 'asha', status: 'on', secret: 'v1:x', projectId: null, fits: [] })
    for (const state of ['waits', 'started', 'dropped']) await w.put('CoworkerCall', { id: state, organizationId: 'firm-a', userId: 'asha', callerId: 'shop', callId: state, state, why: null, jobId: null, tryAt: state === 'waits' ? w.at(0) : null })
    await house.start()
    assert.equal(await house.mayWork(), true)
    const putBack = await w.copy()
    for (let i = 0; i < 3; i++) { w.clock.ms += 31_000; await house.beat() }
    await w.q(`UPDATE "CoworkerAction" SET "status" = 'approved', "approvedBy" = 'asha', "approvedAt" = now() WHERE "id" = $1`, `waiting-S-${open}`)
    await putBack()
    w.clock.ms += 2000
    assert.equal(await house.mayWork(), false, 'a worker that is still running sees it before the next step')
    await w.db.tx(async (q) => assert.equal(await isRestoring(q), false))
    w.clock.ms += 30_000
    await house.beat()
    assert.equal(await house.mayWork(), true)

    assert.deepEqual(await statusOf(`waiting-S-${open}`), { status: 'cancelled', reason: 'restored' })
    assert.deepEqual(await statusOf(`approved-S-${open}`), { status: 'unsure', reason: 'restored' })
    assert.deepEqual(await statusOf(`running-S-${helper}`), { status: 'unsure', reason: 'restored' })
    assert.deepEqual(await statusOf(`running-R-${helper}`), { status: 'failed', reason: 'restored' })
    assert.deepEqual(await statusOf(`approved-R-${open}`), { status: 'cancelled', reason: 'restored' })
    assert.equal((await statusOf(`done-S-${open}`))?.status, 'done')
    assert.equal((await w.q(`SELECT 1 AS x FROM "CoworkerAction" WHERE "lookAt" IS NOT NULL AND "status" = 'unsure'`)).length, 2, 'it is looked at whether they were sent')
    assert.deepEqual([await jobOf(open), await jobOf(helper), await jobOf(theirs), (await jobOf(done))?.status], [...Array(3).fill({ status: 'paused', statusReason: 'restored' }), 'done'])
    assert.deepEqual(await w.q(`SELECT 1 AS x FROM "CoworkerJob" WHERE "heldForCheck" IS NOT NULL`), [], 'what must be right is read again before the job is done')
    assert.deepEqual((await w.q<{ status: string }>(`SELECT "status" FROM "CoworkerCommand" ORDER BY "id"`)).map((c) => c.status), ['cancelled', 'unsure', 'done', 'unsure'])
    assert.deepEqual([await w.count('CoworkerComputer', 'firm-a', '"removedAt" IS NULL'), await w.count('CoworkerStepUp', 'firm-a'), await w.count('CoworkerPairing', 'firm-a'), await w.count('CoworkerRigAccess', 'firm-a', '"endedAt" IS NULL')], [0, 0, 0, 0])
    assert.deepEqual(await w.q(`SELECT "id","state","why","tryAt" FROM "CoworkerCall" ORDER BY "id"`), [{ id: 'dropped', state: 'dropped', why: null, tryAt: null }, { id: 'started', state: 'started', why: null, tryAt: null }, { id: 'waits', state: 'held', why: 'restored', tryAt: null }], 'a call that waited may have started its job already: the person looks')
    const [s1, s2] = await w.q<{ status: string; nextAt: Date | null }>(`SELECT "status","nextAt" FROM "CoworkerSchedule" ORDER BY "id"`)
    assert.deepEqual(s1, { status: 'paused', nextAt: null }, 'it may have been stopped since: its person says go')
    assert.deepEqual(s2, { status: 'ended', nextAt: null })

    const bells = await w.q<{ userId: string; title: string; body: string }>(`SELECT "userId","title","body" FROM "Notification" ORDER BY "userId","title"`)
    assert.deepEqual(bells.map((b) => [b.userId, b.title]), [['asha', 'Some of your work is paused'], ['asha', 'Your coworkers stand still'], ['boss', 'An older copy of Forge was put back'], ['omar', 'Your coworkers stand still'], ['zoya', 'An older copy of Forge was put back']])
    assert.match(bells[1]!.body, /from 23 December/)
    assert.match((await w.q<{ s: string }>(`SELECT "summary" AS s FROM "CoworkerRecord" WHERE "organizationId" = 'firm-a' AND "event" = 'restored' ORDER BY "seq" DESC LIMIT 1`))[0]!.s, /3 open requests cancelled, 2 steps not sure, 1 computers taken off, 1 jobs stand still, 0 deletions done again/)
    assert.equal((await firmChain(w.db, 'firm-a')).ok, true)
    // The person writes, and it goes on, with its helper.
    assert.ok((await say(w.db, asha, open, 'I looked, go on', new Date(w.now()))).ok)
    assert.deepEqual([(await jobOf(open))?.status, (await jobOf(helper))?.status], ['queued', 'queued'])
    assert.deepEqual(problems, [])
  })

  test('what was found or answered since the copy is not found or answered a second time', async () => {
    const watch = { organizationId: 'firm-a', userId: 'asha', status: 'on', statusReason: null, coworkerId: 'w03', modelId: 'qwen', projectId: null, dueAt: null, lastAt: null, needsComputer: false, rule: { every: 'hours', hours: 2 }, nextAt: w.at(0), state: { seen: ['old'] } }
    await w.put('CoworkerSchedule', { ...watch, id: 'w1', kind: 'page', watch: { what: 'page', address: 'https://tenders.example/', title: 'Tenders', words: [], then: 'job' } })
    await w.put('CoworkerSchedule', { ...watch, id: 'w2', kind: 'mail', watch: { what: 'mail', from: 'city@tenders.example', then: 'tell' } })
    const job = await w.job(asha, 0, { status: 'waiting', answer: null })
    const start = (id: string, who: Person) => w.put('CoworkerMailStart', { id, organizationId: who.orgId, userId: who.userId, from: 'ravi@build.example', words: null, coworkerId: 'w08', modelId: 'qwen', projectId: null, status: 'on', statusReason: null, since: w.at(3), lastAt: null })
    await start('m1', asha); await start('m2', omar)
    await w.put('CoworkerMailNote', { organizationId: 'firm-a', userId: 'asha', jobId: job, bellId: 'b1', mark: 'a'.repeat(26), state: 'sent', mailId: null })
    await house.start(); await house.beat()
    const putBack = await w.copy()
    for (let i = 0; i < 3; i++) { w.clock.ms += 31_000; await house.beat() }
    await putBack()
    w.clock.ms += 32_000
    await house.beat()
    assert.equal(await house.mayWork(), true)
    const rows = await w.q<{ id: string; status: string; state: unknown; nextAt: Date | null }>(`SELECT "id","status","state","nextAt" FROM "CoworkerSchedule" ORDER BY "id"`)
    assert.deepEqual(rows.map((r) => [r.id, r.status, r.state]), [['w1', 'paused', null], ['w2', 'paused', { seen: ['old'] }]], 'the one that starts a job looks anew; the one that only tells keeps what it knew')
    for (const r of rows) assert.equal(r.nextAt, null)
    for (const m of await w.q<{ since: Date }>(`SELECT "since" FROM "CoworkerMailStart"`)) assert.ok(m.since.getTime() > w.now() - 60_000, 'an email from before starts nothing')
    assert.equal(await w.count('CoworkerMailNote', 'firm-a'), 0, 'an answer to an older note is not taken again')
  })

  test('boards wait for their person, a look that was due is not done twice, and what is new in Forge is counted from now', async () => {
    const mine = { organizationId: 'firm-a', userId: 'asha' }
    const base = { ...mine, status: 'on', statusReason: null, coworkerId: 'w03', modelId: 'qwen', projectId: null, dueAt: null, lastAt: null, needsComputer: false, nextAt: w.at(0), watch: null, state: null, kind: 'job' }
    await w.put('CoworkerSchedule', { ...base, id: 's1', rule: { every: 'happening' }, onlyIf: 'new-file', freshFrom: w.at(2) })
    await w.put('CoworkerSchedule', { ...base, id: 's2', rule: { every: 'day', time: '09:00' }, endsOn: '2026-12-22' })
    const board = (id: string, state: string, userId: string) => w.put('CoworkerBoard', { ...mine, userId, id, goal: 'Bid', doneWhen: null, projectId: null, state, fromJobId: null, createdAt: w.at(1), endedAt: null })
    await board('b1', 'on', 'asha'); await board('b2', 'on', 'asha'); await board('b3', 'paused', 'ravi')
    const job = await w.job(asha, 1)
    const again = (id: string, at: Date) => w.put('CoworkerAgain', { ...mine, id, jobId: job, why: 'Is there an answer?', at, status: 'open', createdAt: w.at(1), on: null, projectId: null, waitId: null, freshFrom: null })
    await again('g1', w.at(0)); await again('g2', w.at(-3))
    // Two that go on when something comes: a file in Forge is counted from now, an answer by email may have been used already.
    await w.put('CoworkerAgain', { ...mine, id: 'g3', jobId: job, why: 'Compare', at: w.at(-3), status: 'open', createdAt: w.at(1), on: 'new-file', projectId: null, waitId: null, freshFrom: null, byPerson: true })
    await w.put('CoworkerReplyWait', { ...mine, id: 'gone', jobId: job, name: 'Ravi', address: 'ravi@example.com', about: 'the plan', quote: 'when Ravi answers', until: null, state: 'waiting', since: w.at(1), lateAt: null })
    await w.put('CoworkerAgain', { ...mine, id: 'g4', jobId: job, why: 'Answer', at: w.at(-3), status: 'open', createdAt: w.at(1), on: 'mail', projectId: null, waitId: 'gone', freshFrom: null, byPerson: true })
    await house.start(); await house.beat()
    const putBack = await w.copy()
    for (let i = 0; i < 3; i++) { w.clock.ms += 31_000; await house.beat() }
    await putBack()
    w.clock.ms += 32_000
    await house.beat()
    assert.equal(await house.mayWork(), true)
    const [s1, s2] = await w.q<{ status: string; nextAt: Date | null; freshFrom: Date | null }>(`SELECT "status","nextAt","freshFrom" FROM "CoworkerSchedule" ORDER BY "id"`)
    assert.deepEqual([s1!.status, s1!.nextAt], ['paused', null]); assert.ok(s1!.freshFrom!.getTime() > w.now() - 60_000, 'a file from before starts no job')
    assert.deepEqual([s2!.status, s2!.nextAt], ['ended', null], 'its last day has come')
    assert.deepEqual(await w.q(`SELECT "id","state" FROM "CoworkerBoard" ORDER BY "id"`), ['b1', 'b2', 'b3'].map((id) => ({ id, state: 'paused' })))
    assert.deepEqual(await w.q(`SELECT "userId" FROM "Notification" WHERE "title" = 'Your work board is paused'`), [{ userId: 'asha' }], 'once, and only who had one going')
    assert.deepEqual(await w.q(`SELECT "id","status" FROM "CoworkerAgain" ORDER BY "id"`), [{ id: 'g1', status: 'dropped' }, { id: 'g2', status: 'open' }, { id: 'g3', status: 'open' }, { id: 'g4', status: 'dropped' }])
    const [g3] = await w.q<{ freshFrom: Date | null }>(`SELECT "freshFrom" FROM "CoworkerAgain" WHERE "id" = 'g3'`)
    assert.ok(g3!.freshFrom!.getTime() > w.now() - 60_000, 'a file from before wakes no talk')
    assert.deepEqual(await w.q(`SELECT "userId" FROM "Notification" WHERE "title" = 'A talk no longer waits for an email'`), [{ userId: 'asha' }])
  })

  test('no standing work begins while it is put right', async () => {
    let may = false
    const round = standingRound(w.db, async () => true, (part, e) => { throw new Error(part, { cause: e }) }, w.now, undefined, async () => may)
    await round()
    assert.deepEqual(await w.q(`SELECT 1 AS x FROM "CoworkerAlive"`), [])
    may = true
    await round()
    assert.equal((await w.q(`SELECT 1 AS x FROM "CoworkerAlive"`)).length, 1)
  })

  test('no recording is listened to while it is put right', async () => {
    await w.put('CoworkerSound', { id: 'snd', organizationId: 'firm-a', userId: 'asha', name: 'Site visit', status: 'open', why: null, doneTo: 0, of: 0, text: '', tries: 0, lease: null, leaseUntil: null, fileId: null })
    const row = async () => JSON.stringify(await w.q(`SELECT * FROM "CoworkerSound" WHERE "id" = 'snd'`))
    const was = await row()
    let [asked, may] = [0, false]
    const ear = new Ear(w.db, { url: 'http://127.0.0.1:9', key: 'none' }, () => undefined, async () => { asked += 1; return may })
    const round = ear.keepGoing(5)
    const until = async (ok: () => Promise<boolean> | boolean): Promise<void> => { for (let i = 0; i < 400; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 10)) } assert.fail('it did not come') }
    await until(() => asked >= 3)
    assert.equal(await row(), was)
    may = true
    await until(async () => (await row()) !== was)
    ear.stop(); await round
  })

  test('what was deleted since the copy is deleted again; what is older or was given back stays', async () => {
    const [talk, late, steps, kept, held] = [await w.job(asha, 3), await w.job(asha, 3, { status: 'waiting', answer: null }), await w.job(asha, 3), await w.job(asha, 3), await w.job(asha, 3)]
    const theirs = await w.fill(omar, 'THEIRS')
    const note = await w.put('CoworkerNote', { organizationId: 'firm-a', userId: 'asha', scope: 'me', projectId: null, status: 'kept', kind: 'fact', replacesId: null, text: 'FORGET ME' })
    const plugin = await w.put('CoworkerPlugin', { organizationId: 'firm-a', kind: 'service', status: 'on', name: 'Shop', address: 'https://shop.example/api', secret: 'v1:x', createdBy: 'boss', actions: [], older: [], notes: [], settings: {} })
    const mate = await w.put('CoworkerMate', { organizationId: 'firm-a', userId: 'asha', id: 'own-mine-1', name: 'Mine', removedAt: null })
    // Meera left before the copy, and came back before the copy too: that line must not count again.
    const leave = new Leavers({ db: w.db, now: w.now })
    must(await leave.leave(boss, 'meera', { seen: must(await leave.plan(boss, 'meera')).seen }))
    while (await new PersonWipe({ db: w.db, now: w.now }).runOne());
    await w.q(`DELETE FROM "CoworkerSwitch" WHERE "scope" = 'person'`)
    await w.fill(ravi, 'RAVI'); await w.fill(meera, 'MEERA')
    await house.start()
    const putBack = await w.copy()
    const keep = new Keep({ db: w.db, now: w.now })
    const later = async (): Promise<void> => { w.clock.ms += 31_000; await house.beat() }
    must(await dropTalk(w.db, asha, talk, new Date(w.now())))
    await w.q(`UPDATE "CoworkerJob" SET "status" = 'done' WHERE "id" = $1`, late); must(await dropTalk(w.db, asha, late, new Date(w.now())))
    await w.q(`UPDATE "CoworkerJob" SET "stepsGoneAt" = now() WHERE "id" = $1`, steps)
    await later()
    await w.q(`DELETE FROM "CoworkerNote" WHERE "id" = $1`, note.id); await w.q(`DELETE FROM "CoworkerPlugin" WHERE "id" = $1`, plugin.id); await w.q(`UPDATE "CoworkerMate" SET "removedAt" = now() WHERE "id" = $1`, mate.id)
    must(await turnOff(w.db, boss, 'tool', 'web', new Date(w.now()))); must(await turnOff(w.db, boss, 'tool', 'math', new Date(w.now())))
    await w.q(`DELETE FROM "CoworkerSwitch" WHERE "target" = 'math'`)
    must(await keep.hold(boss, { scope: 'job', target: held, why: 'Court' })); const h = must(await keep.hold(boss, { scope: 'job', target: kept, why: 'x' })); must(await keep.release(boss, h.id))
    must(await leave.leave(boss, 'ravi', { seen: must(await leave.plan(boss, 'ravi')).seen, senior: 'boss' }))
    await later()
    assert.equal(book.lines.some((l) => /FORGET ME|Shop|Mine|Court/.test(JSON.stringify(l))), false, 'no words in the book')
    const before = await w.counts('firm-b')
    await putBack()
    assert.equal(await w.count('CoworkerJob', 'firm-a', `"id" = '${talk}'`), 1, 'it is back')
    await later()

    for (const id of [talk, late]) assert.equal(await jobOf(id), undefined)
    assert.deepEqual([(await jobOf(kept))?.status, (await jobOf(theirs))?.status], ['done', 'done'])
    assert.equal(await w.count('CoworkerJob', 'firm-a', `"id" = '${steps}' AND "stepsGoneAt" IS NOT NULL`), 1)
    assert.deepEqual([await w.count('CoworkerNote', 'firm-a', `"id" = '${String(note.id)}'`), await w.count('CoworkerPlugin', 'firm-a', `"id" = '${String(plugin.id)}'`), await w.count('CoworkerMate', 'firm-a', `"id" = '${String(mate.id)}' AND "removedAt" IS NULL`)], [0, 0, 0])
    assert.deepEqual((await w.q<{ x: string }>(`SELECT "scope" || ':' || "target" AS x FROM "CoworkerSwitch" WHERE "organizationId" = 'firm-a' AND "offBy" = 'restore' ORDER BY 1`)).map((r) => r.x), ['person:ravi', 'tool:web'])
    assert.deepEqual(await w.q(`SELECT "target" FROM "CoworkerHold" WHERE "organizationId" = 'firm-a' AND "endedAt" IS NULL`), [{ target: held }], 'kept on purpose is kept again')
    // Ravi's private things go again; Meera's, who came back before the copy was made, stay.
    while (await new PersonWipe({ db: w.db, now: w.now }).runOne());
    assert.equal(await w.count('CoworkerNote', 'firm-a', `"userId" = 'ravi' AND "scope" = 'me'`), 0)
    assert.equal(await w.count('CoworkerNote', 'firm-a', `"userId" = 'meera' AND "scope" = 'me'`), 1)
    assert.equal(await w.count('CoworkerRule', 'firm-a', `"kind" = 'senior' AND "revokedAt" IS NULL AND "seniorUserId" = 'ravi'`), 0)
    assert.deepEqual([await w.count('CoworkerMicrosoft', 'firm-a', `"refresh" IS NOT NULL OR "access" IS NOT NULL OR "account" IS NOT NULL`), await w.count('CoworkerMicrosoftFirm', 'firm-a', 'true')], [0, 0], 'Microsoft is off until an admin turns it on again')
    assert.ok(await w.count('CoworkerMicrosoft', 'firm-a', `"parts" = '{files}'`) > 0, 'what somebody chose stays, so their mail does not go through Google unasked')
    const now = await w.counts('firm-b')
    // The hourly tidying takes what is over by itself, and what Google had to tell a month ago. After a copy is put back everybody signs in at Microsoft again, in every firm, and at every website.
    for (const k of Object.keys(before)) if (!['CoworkerRecord', 'CoworkerStepUp', 'CoworkerPairing', 'CoworkerPasskeySetup', 'CoworkerMailNote', 'CoworkerGoogleLook', 'CoworkerGoogleNews', 'CoworkerMicrosoft', 'CoworkerMicrosoftFirm', 'CoworkerSiteSignIn'].includes(k)) assert.equal(now[k], before[k], `${k} of the other firm`)
    assert.deepEqual(problems, [])
  })

  test('a firm that was deleted is deleted again', async () => {
    await w.fill(asha, 'GONEFIRM'); await w.fill(omar, 'STAYS')
    await house.start()
    const putBack = await w.copy()
    await w.q(`INSERT INTO "CoworkerLeaving" ("id","organizationId","kind","byUserId","status","askedAt","confirmedBy","confirmedAt") VALUES ('l1','firm-a','firm','boss','deleting',now(),'boss',now())`)
    await w.q(`UPDATE "CoworkerSignIn" SET "status" = 'over'`)
    assert.equal(await new FirmDeleter({ db: w.db, now: w.now }).runOne(), true)
    w.clock.ms += 31_000; await house.beat()
    await putBack()
    assert.equal(await w.count('CoworkerJob', 'firm-a'), 1)
    w.clock.ms += 31_000; await house.beat()
    assert.equal(await new FirmDeleter({ db: w.db, now: w.now }).runOne(), true)
    assert.deepEqual([await w.count('CoworkerJob', 'firm-a'), await w.count('CoworkerRecord', 'firm-a'), await w.count('CoworkerJob', 'firm-b')], [0, 0, 1])
    assert.match((await w.q<{ n: string }>(`SELECT "byName" AS n FROM "CoworkerFirmGone" WHERE "organizationId" = 'firm-a' ORDER BY "doneAt" DESC, "firm" LIMIT 1`))[0]!.n, /again after an older copy/)
  })

  test('cut off at any step, the next start ends it, and nothing is said or counted twice', async () => {
    const open = await w.job(asha, 0, { status: 'waiting', answer: null })
    for (let i = 0; i < 4; i++) await action(open, 'waiting', 'S', { id: `card-${i}`, requestKey: `k${i}` })
    const talks = [await w.job(asha, 3), await w.job(asha, 3), await w.job(omar, 3)]
    await house.start()
    const putBack = await w.copy()
    for (const [i, t] of talks.entries()) must(await dropTalk(w.db, i === 2 ? omar : asha, t, new Date(w.now())))
    w.clock.ms += 31_000; await house.beat()
    await putBack()
    let cut = 0
    for (let allowed = 2; ; allowed++) {
      let left = allowed
      const breaks: CoworkerDb = { tx: (fn) => (left-- > 0 ? w.db.tx(fn) : Promise.reject(new Error('down'))) }
      const ended = await newHouse(book, breaks).start().then(() => true, (e: Error) => { assert.match(e.message, /down/); return false })
      if (ended) break
      cut += 1
      assert.ok(cut < 60)
    }
    assert.ok(cut > 5, String(cut))
    assert.equal(await w.count('CoworkerRecord', 'firm-a', `"event" = 'restored' AND "at" = '${new Date(w.now()).toISOString()}'`), 1)
    assert.match((await w.q<{ s: string }>(`SELECT "summary" AS s FROM "CoworkerRecord" WHERE "organizationId" = 'firm-a' AND "event" = 'restored' ORDER BY "seq" DESC LIMIT 1`))[0]!.s, /4 open requests cancelled.* 1 jobs stand still, 2 deletions done again/)
    assert.equal((await w.q(`SELECT 1 AS x FROM "Notification" WHERE "userId" = 'asha'`)).length, 1)
    assert.equal((await w.q(`SELECT 1 AS x FROM "CoworkerMessage" WHERE "role" = 'note'`)).length, 1)
    for (const t of talks) assert.equal(await jobOf(t), undefined)
    // Started again, there is nothing more to do.
    const from = await w.count('CoworkerRecord', 'firm-a')
    await newHouse().start()
    assert.equal(await w.count('CoworkerRecord', 'firm-a'), from)
  })

  test('Autodesk is off after an older copy was put back, until an admin turns it on again', async () => {
    await w.put('CoworkerAutodeskFirm', { organizationId: 'firm-a', on: true, byUserId: 'boss' }); await w.put('CoworkerAutodeskFirm', { organizationId: 'firm-b', on: false, byUserId: 'zoya' })
    // The record is never emptied, so what other tests left there is counted off.
    const lines = async (): Promise<number[]> => [await w.count('CoworkerRecord', 'firm-a', `"event" = 'autodesk-off'`), await w.count('CoworkerRecord', 'firm-b', `"event" = 'autodesk-off'`)]
    const before = await lines()
    await house.start()
    const putBack = await w.copy()
    // An admin turned it off after the copy was made. The copy does not know that.
    await w.q(`UPDATE "CoworkerAutodeskFirm" SET "on" = false`)
    w.clock.ms += 31_000; await house.beat()
    await putBack()
    assert.equal(await w.count('CoworkerAutodeskFirm', 'firm-a', '"on"'), 1)
    w.clock.ms += 31_000; await house.beat()
    assert.deepEqual(await w.q(`SELECT "organizationId" AS o,"on","byUserId" AS by FROM "CoworkerAutodeskFirm" ORDER BY 1`), [{ o: 'firm-a', on: false, by: 'restore' }, { o: 'firm-b', on: false, by: 'zoya' }])
    const [a, b] = await lines()
    assert.deepEqual([a! - before[0]!, b! - before[1]!], [1, 0], 'said once, and only where it was on')
  })

  test('a renewal key of Autodesk works once, so after an older copy each person signs in again', async () => {
    const put = (user: string, status: string, more: Record<string, unknown> = {}) => w.put('CoworkerAutodeskSignIn', { organizationId: 'firm-a', userId: user, status, why: null, stateHash: `s-${user}`, account: null, verifier: null, code: null, access: null, refresh: null, busyUntil: null, keyEndsAt: null, ...more })
    await put('asha', 'in', { access: 'v1:old', refresh: 'v1:used', account: 'asha@studio.example' }); await put('ravi', 'open', { verifier: 'v1:x' }); await put('meera', 'back', { verifier: 'v1:x', code: 'v1:y' }); await put('boss', 'over', { why: 'refused' })
    await house.start()
    const putBack = await w.copy()
    w.clock.ms += 31_000; await house.beat()
    await putBack()
    w.clock.ms += 31_000; await house.beat()
    assert.deepEqual(await w.q(`SELECT "userId","status","why" FROM "CoworkerAutodeskSignIn" ORDER BY "userId"`), [{ userId: 'asha', status: 'over', why: 'connect-again' }, { userId: 'boss', status: 'over', why: 'refused' }, { userId: 'meera', status: 'over', why: 'too-late' }, { userId: 'ravi', status: 'over', why: 'too-late' }])
    assert.equal(await w.count('CoworkerAutodeskSignIn', 'firm-a', `"access" IS NOT NULL OR "refresh" IS NOT NULL OR "code" IS NOT NULL OR "verifier" IS NOT NULL OR "account" IS NOT NULL`), 0, 'no old key is left')
  })

  test('two workers at once put it right once', async () => {
    const open = await w.job(asha, 0, { status: 'waiting', answer: null })
    for (let i = 0; i < 6; i++) await action(open, 'waiting', 'S', { id: `two-${i}`, requestKey: `k${i}` })
    await house.start(); w.clock.ms += 31_000; await house.beat()
    await w.q(`UPDATE "CoworkerBeat" SET "beat" = 1`)
    const from = await w.count('CoworkerRecord', 'firm-a', `"event" = 'restored'`)
    await Promise.all([newHouse().start(), newHouse().start()])
    assert.equal(await w.count('CoworkerRecord', 'firm-a', `"event" = 'restored'`), from + 1)
    assert.equal(await w.count('CoworkerAction', 'firm-a', `"status" = 'cancelled'`), 6)
  })

  test('two workers start for the first time in the same moment: nobody takes the empty book for a lost one', async () => {
    const open = await w.job(asha, 0, { status: 'working', answer: null })
    // The first has counted in the database; the disk with the book is slow.
    const slow: Book = { ...book, beat: () => book.beat(), setBeat: async (n) => { await new Promise((r) => setTimeout(r, 700)); await book.setBeat(n) } }
    const first = newHouse(slow).start()
    while ((await w.q<{ b: bigint }>(`SELECT coalesce(max("beat"),0) AS b FROM "CoworkerBeat"`))[0]!.b < BigInt(1)) await new Promise((r) => setTimeout(r, 10))
    assert.equal(await book.beat(), null)
    await Promise.all([first, newHouse().start()])
    assert.equal((await jobOf(open))?.status, 'working')
  })

  test('a lost book takes the careful way and is written again; a new Forge and an ordinary start do not', async () => {
    const open = await w.job(asha, 0, { status: 'working', answer: null })
    await house.start()
    assert.equal((await jobOf(open))?.status, 'working', 'a new book beside a new number is nothing special')
    must(await dropTalk(w.db, asha, await w.job(asha, 3), new Date(w.now())))
    w.clock.ms += 31_000; await house.beat()
    assert.equal(book.lines.length, 1)
    await newHouse().start()
    assert.equal((await jobOf(open))?.status, 'working')
    const other = bookInMemory()
    await newHouse(other).start()
    assert.equal((await jobOf(open))?.status, 'paused')
    assert.deepEqual(other.lines.map((l) => l.ref), book.lines.map((l) => l.ref))
    assert.match((await w.q<{ b: string }>(`SELECT "body" AS b FROM "Notification" WHERE "userId" = 'boss'`))[0]!.b, /list of what was deleted since is missing/)
    // The owner can also say it.
    await w.q(`UPDATE "CoworkerJob" SET "status" = 'working' WHERE "id" = $1`, open)
    await newHouse(other).start(true)
    assert.equal((await jobOf(open))?.status, 'paused')
  })

  test('the book gets every line, also one of a step that took long, and a broken disk loses none', async () => {
    await house.start()
    let go = (): void => {}
    const slow = w.t.prisma.$transaction(async (tx) => { await tx.$executeRawUnsafe(`INSERT INTO "CoworkerGone" ("organizationId","kind","ref") VALUES ('firm-a','note','slow')`); await new Promise<void>((r) => { go = r }) }, { timeout: 20_000 })
    await new Promise((r) => setTimeout(r, 200))
    await w.q(`INSERT INTO "CoworkerGone" ("organizationId","kind","ref") VALUES ('firm-a','note','quick')`)
    const keeper = new Bookkeeper({ db: w.db, book, now: w.now })
    await keeper.beat()
    go(); await slow
    const broken: Book = { ...book, add: async () => { throw new Error('disk full') } }
    await assert.rejects(new Bookkeeper({ db: w.db, book: broken, now: w.now }).beat(), /disk full/)
    await keeper.beat()
    assert.deepEqual(book.lines.map((l) => l.ref), ['quick', 'slow'])
  })

  test('nothing to put right: the restorer says so and touches nothing', async () => {
    const open = await w.job(asha, 0, { status: 'working', answer: null })
    await house.start()
    assert.equal(await new Restorer({ db: w.db, book, now: w.now, canLook: () => false }).putRight(), null)
    assert.equal((await jobOf(open))?.status, 'working')
  })
})
