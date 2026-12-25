// RIG's view of all firms (C2): numbers and kinds, never a word of a firm. And the timed look at one job that a firm's
// admin may allow: written down each time, over by itself.
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

import { jobReport } from '../../../lib/coworkers/job-report'
import { onRigList, rigView } from '../../../lib/coworkers/rig-view'
import { appendRecord } from '../../../lib/coworkers/record'
import { RigAccess } from '../../../lib/coworkers/rig-access'
import { adminWorld, asha, boss, must, ravi, why, zoya, type AdminWorld } from './admin-world'
import { skip } from './harness'

const MARK = 'zebrasecret'

test('RIG’s list names a person in a firm; the same name in another firm is not on it', () => {
  const list = ['firm-a:omar']
  assert.deepEqual([onRigList(list, { orgId: 'firm-a', userId: 'omar' }), onRigList(list, { orgId: 'firm-b', userId: 'omar' }), onRigList(list, { orgId: 'firm-a', userId: 'boss' }), onRigList([], { orgId: '', userId: '' })], [true, false, false, false])
})

describe('RIG looks', { skip }, () => {
  let w: AdminWorld
  let access: RigAccess
  before(async () => { w = await adminWorld() })
  after(async () => { await w?.close() })
  beforeEach(async () => {
    await w.clear(); await w.q(`DELETE FROM "CoworkerWorker"`); await w.q(`DELETE FROM "CoworkerFault"`)
    await w.q(`UPDATE "User" SET "role" = 'ADMIN' WHERE "id" = 'boss'`)
    access = new RigAccess({ db: w.db, now: w.now })
  })
  const view = () => rigView(w.db, ['firm-a', 'firm-b'], w.now())
  const step = (n: number, jobId: string, over: object) => w.put('CoworkerAction', { id: `s${n}-${jobId}`, organizationId: 'firm-a', jobId, tool: MARK, action: MARK, risk: 'S', hash: 'a'.repeat(64), status: 'failed', reason: null, requestKey: `k${n}`, undoes: null, sameAs: null, fit: 'fits', finishedAt: null, approvedBy: null, approvedAt: null, seniorUserId: null, expiresAt: null, createdAt: w.at(0), ...over }, MARK)

  test('every text of every table holds one word, in every state, and the view does not show it anywhere', async () => {
    for (const [who, mark] of [[asha, MARK], [ravi, `${MARK}2`], [zoya, `${MARK}3`]] as const) {
      const id = await w.fill(who, mark)
      for (const status of ['queued', 'working', 'waiting', 'failed', 'unsure', 'paused']) await w.job(who, 0, { status, goal: mark, answer: mark, statusReason: mark, title: mark, modelId: mark, coworkerId: mark })
      let n = 0
      for (const o of [{ status: 'waiting', createdAt: w.at(1), expiresAt: w.at(-1) }, { status: 'approved', approvedBy: 'asha', approvedAt: w.at(1) }, { status: 'unsure', reason: mark, finishedAt: w.at(0.1) }, { status: 'failed', reason: mark, finishedAt: w.at(0.1) }, { status: 'failed', reason: `job-failed:${mark}`, finishedAt: w.at(0.1) }]) await step(++n, id, { organizationId: who.orgId, ...o })
      for (const reason of [mark, 'TimeoutError']) await w.put('CoworkerModelCall', { organizationId: who.orgId, userId: who.userId, jobId: id, modelId: 'qwen', status: 'failed', requestKey: `x-${reason}`, reason, reservedMicros: 5, costMicros: 5, finishedAt: w.at(0.1), createdAt: w.at(0.1) }, mark)
      await w.put('CoworkerRigAccess', { organizationId: who.orgId, jobId: id, byUserId: who.userId, why: mark, at: w.at(0), until: w.at(-1), endedAt: null }, mark)
      await w.put('CoworkerProblem', { organizationId: who.orgId, userId: who.userId, jobId: id, status: 'new' }, mark)
    }
    const seen = JSON.stringify(await view())
    assert.doesNotMatch(seen, new RegExp(MARK, 'i'))
    assert.doesNotMatch(seen, /Asha"|Ravi|asha|ravi/, 'no person either')
    assert.match(seen, /Asha & Sons/, 'the firm’s name is there: RIG knows its customers')
  })

  test('the numbers are right, each firm for itself', async () => {
    await w.job(asha, 0, { status: 'working' }); await w.job(asha, 5 / 1440, { status: 'queued' }); await w.job(ravi, 20 / 1440, { status: 'queued' }); await w.job(zoya, 0, { status: 'working' })
    const id = await w.job(asha, 0, { status: 'waiting' })
    await step(1, id, { status: 'waiting', createdAt: w.at(0.5), expiresAt: w.at(-1) }); await step(2, id, { status: 'waiting', createdAt: w.at(0), expiresAt: w.at(-1) }); await step(3, id, { status: 'waiting', createdAt: w.at(2), expiresAt: w.at(1) })
    await step(4, id, { status: 'approved', approvedBy: 'asha', approvedAt: w.at(0.1) }); await step(5, id, { status: 'unsure', finishedAt: w.at(0.2) }); await step(6, id, { status: 'unsure', finishedAt: w.at(3) })
    for (const n of [7, 8]) await step(n, id, { status: 'failed', reason: 'switched-off', finishedAt: w.at(0.1) })
    await step(9, id, { status: 'failed', reason: 'Asha typed this', finishedAt: w.at(0.1) }); await step(10, id, { status: 'failed', reason: 'switched-off', finishedAt: w.at(2) })
    const spend = (micros: number, days: number, over = {}) => w.put('CoworkerModelCall', { organizationId: 'firm-a', userId: 'asha', jobId: id, modelId: 'qwen', requestKey: `c${Math.random()}`, status: 'done', reason: null, reservedMicros: 9, costMicros: micros, createdAt: w.at(days), finishedAt: w.at(days), ...over })
    await spend(30_000_000, 1); await spend(99_000_000, 40); await spend(0, 0.1, { status: 'failed', reason: 'TimeoutError' })
    await w.put('CoworkerBudget', { organizationId: 'firm-a', scope: 'firm', target: '*', limitMicros: 40_000_000 }); await w.put('CoworkerSwitch', { organizationId: 'firm-b', scope: 'all', target: 'all', offBy: 'zoya' })
    const v = await view()
    const [a, b] = [v.firms.find((f) => f.id === 'firm-a')!, v.firms.find((f) => f.id === 'firm-b')!]
    assert.deepEqual([a.running, a.waiting, a.oldestMinutes, a.stuckYes, a.stuckAfterYes, a.unsure, a.rupees, a.percent, a.off], [1, 2, 20, 1, 1, 1, 30, 75, false])
    assert.deepEqual(a.faults, [{ kind: 'step: switched-off', n: 2 }, { kind: 'model: TimeoutError', n: 1 }, { kind: 'step: other', n: 1 }])
    assert.deepEqual([b.running, b.waiting, b.oldestMinutes, b.stuckYes, b.faults, b.rupees, b.percent, b.off], [1, 0, null, 0, [], 0, null, true])
  })

  test('the workers, their version and their last sign of life', async () => {
    const put = (id: string, seen: number, stopped: number | null) => w.q(`INSERT INTO "CoworkerWorker" ("id","version","startedAt","seenAt","stoppedAt") VALUES ($1,$1,$2::timestamptz,$2::timestamptz,$3::timestamptz)`, id, w.at(seen).toISOString(), stopped === null ? null : w.at(stopped).toISOString())
    await put('1.2', 0, null); await put('1.1', 1, 1); await put('1.0', 2, null)
    await w.q(`INSERT INTO "CoworkerFault" ("hour","part","kind","n","lastAt") VALUES ($1::timestamptz,'carry out','Error',3,$1::timestamptz), ($2::timestamptz,'carry out','Error',9,$2::timestamptz)`, w.at(0.1).toISOString(), w.at(3).toISOString())
    const v = await view()
    assert.deepEqual([v.workers.map((x) => [x.version, x.state]), v.silent, v.parts.map((p) => [p.part, p.n])], [[['1.2', 'alive'], ['1.1', 'stopped'], ['1.0', 'silent']], false, [['carry out', 3]]])
  })

  test('only an admin lets RIG look, for one job of this firm, for 1 to 72 hours, with a reason', async () => {
    const [id, other] = [await w.job(asha, 1), await w.job(zoya, 1)]
    const give = (who: typeof boss, o: Partial<{ jobId: string; hours: number; why: string }> = {}) => access.give(who, { jobId: id, hours: 2, why: 'It stands still', ...o })
    assert.deepEqual([why(await give(asha)), why(await give(zoya)), why(await give(boss, { jobId: other })), why(await give(boss, { hours: 0 })), why(await give(boss, { hours: 73 })), why(await give(boss, { hours: 1.5 })), why(await give(boss, { why: ' ' }))], ['not-allowed', 'not-found', 'not-found', 'bad-time', 'bad-time', 'bad-time', 'say-why'])
    assert.equal(await w.count('CoworkerRigAccess', 'firm-a'), 0)
    must(await give(boss)); assert.equal(why(await give(boss)), 'already-open')
    // The person whose job it is hears it, in the talk and by the bell. The reason stays with the admins.
    assert.match((await w.q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "jobId" = $1`, id))[0]!.text, /^An admin let RIG look at this job until .+ RIG sees what was done and when, not what you wrote\.$/)
    assert.deepEqual(await w.q(`SELECT "userId","title" FROM "Notification"`), [{ userId: 'asha', title: 'RIG may look at one of your jobs' }])
    assert.deepEqual([await access.list(asha), (await access.list(zoya))!.length, (await access.list(boss))!.map((a) => [a.why, a.by, a.open])], [null, 0, [['It stands still', 'Boss', true]]])
  })

  test('RIG sees what was done, not the words; each look is a line in the firm’s record', async () => {
    // A name can say as much as a sentence: of a project, of a coworker somebody made, of a colleague who said yes.
    await w.q(`INSERT INTO "Project" ("id","organizationId","name") VALUES ('p-look','firm-a',$1)`, `Project ${MARK}`)
    const id = await w.fill(asha, MARK, { CoworkerRigAccess: { at: w.at(2), until: w.at(1), endedAt: null, byUserId: 'boss' }, CoworkerJob: { coworkerId: `own-${MARK}-asha`, projectId: 'p-look' } })
    await w.db.tx((q) => appendRecord(q, { orgId: 'firm-a', event: 'approved', jobId: id, actionId: `act-${id}`, actorId: 'asha', summary: MARK }, w.at(1)))
    const a = must(await access.give(boss, { jobId: id, hours: 2, why: 'Look' }))
    const r = await access.look(a.id)
    assert.ok(r); assert.equal(r.id, id)
    assert.equal(r.goal, null); assert.equal(r.opened, null)
    assert.ok([...r.done, ...r.read, ...r.blocked, ...r.unsure].length > 0 && [...r.done, ...r.read, ...r.blocked].every((l) => l.words === null))
    assert.doesNotMatch(JSON.stringify(r), new RegExp(`${MARK}|Asha|Boss`, 'i'))
    assert.deepEqual([r.person, r.project, r.coworker, r.agreed.map((l) => [l.yes?.by, l.what])], ['Someone', null, 'A coworker of their own', [['Someone', 'A step of an added tool']]])
    // The admin still reads the names, and of the admin's own job RIG reads all: that is what the screen says.
    assert.match(JSON.stringify(await jobReport(w.db, boss, id)), new RegExp(`Project ${MARK}`))
    await access.look(a.id)
    assert.deepEqual((await access.list(boss))!.filter((x) => x.id === a.id).map((x) => x.looks), [2])
    assert.equal((await w.q(`SELECT 1 AS x FROM "CoworkerRecord" WHERE "organizationId" = 'firm-a' AND "event" = 'rig-looked' AND "jobId" = $1`, id)).length, 2)
  })

  test('it ends by its time, by the admin, and when that admin is no admin any more', async () => {
    const id = await w.job(asha, 1)
    const open = async () => must(await access.give(boss, { jobId: id, hours: 1, why: 'Look' })).id
    const first = await open()
    w.clock.ms += 3_599_000; assert.ok(await access.look(first))
    w.clock.ms += 1_000; assert.equal(await access.look(first), null, 'the hour is over')
    assert.equal((await view()).access.length, 0)
    const second = await open()
    assert.deepEqual([await access.end(asha, second), await access.end(zoya, second), await access.end(boss, second), await access.end(boss, second)], [false, false, true, false])
    assert.equal(await access.look(second), null)
    const third = await open()
    await w.q(`UPDATE "User" SET "role" = 'EMPLOYEE' WHERE "id" = 'boss'`)
    assert.equal(await access.look(third), null)
    assert.deepEqual(await w.q(`SELECT "looks" FROM "CoworkerRigAccess" WHERE "id" = $1`, third), [{ looks: 0 }], 'nothing was shown, so no look is written down')
    assert.equal(await access.look('nothing'), null)
  })
})
