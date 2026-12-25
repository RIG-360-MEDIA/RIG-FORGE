// "Write a reminder" on an answer that did not come in time: one job, no second one, nothing sent, and the address is told
// to the coworker without counting as typed by the person.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { standingNote } from '../../../lib/coworkers/standing'
import { skip } from './harness'
import { routeWorld, type Routes, type User, whoIs } from './route-world'

let r: Routes
before(async () => { if (!skip) r = await routeWorld() })
after(async () => { if (!skip) await r.close() })
beforeEach(async () => { if (!skip) for (const x of ['CoworkerReplyWait', 'CoworkerJob']) await r.t.q(`DELETE FROM "${x}"`) })

const wait = (id: string, o: { u?: User; state?: string; late?: boolean } = {}): Promise<unknown> => { const w = whoIs(o.u ?? 'asha'); return r.t.q(
  `INSERT INTO "CoworkerReplyWait" ("id","organizationId","userId","name","address","about","quote","until","state","since","lateAt","createdAt","changedAt","sentence","mailId") VALUES ($1,$2,$3,'Ravi','ravi@build.example','Q-184','Tell me when Ravi answers about Q-184 by Thursday','2026-12-17T18:29:00Z',$4,now(),CASE WHEN $5::boolean THEN now() END,now(),now(),CASE WHEN $4 = 'came' THEN 'Yes.' END,CASE WHEN $4 = 'came' THEN 'm1' END)`, id, w.orgId, w.userId, o.state ?? 'waiting', o.late ?? true) }
const press = (id: string, u: User | null = 'asha') => r.post(u, 'awaited', { nudge: id })
const jobs = () => r.t.q<{ id: string; userId: string; coworkerId: string; goal: string; label: number; title: string; standing: { kind: string; address: string }; mode: string | null; known: string }>(`SELECT j."id",j."userId",j."coworkerId",j."goal",j."label",j."title",j."standing",j."mode",(SELECT count(*)::text FROM "CoworkerKnownValue" k WHERE k."jobId" = j."id") AS "known" FROM "CoworkerJob" j`)

test('a late answer: one press, one job, and the list knows it; a second press gives the same job', { skip }, async () => {
  await wait('w1')
  const a = await r.ok<{ id: string; again: boolean }>(press('w1'))
  const b = await r.ok<{ id: string; again: boolean }>(press('w1'))
  assert.deepEqual([a.again, b.again, b.id], [false, true, a.id])
  const [j, ...more] = await jobs()
  assert.equal(more.length, 0)
  assert.deepEqual([j!.id, j!.userId, j!.coworkerId, j!.title, j!.standing.kind], [a.id, 'asha', 'w08', 'Reminder to Ravi: Q-184', 'nudge'])
  assert.match(j!.goal, /to Ravi about: Q-184\.[\s\S]*Thursday 17 December 2026[\s\S]*draft[\s\S]*same talk[\s\S]*Do not send it\./u)
  const { answers } = await r.ok<{ answers: Array<{ id: string; nudge: string | null }> }>(r.get('asha', 'awaited'))
  assert.deepEqual(answers.map((x) => x.nudge), [a.id])
})

test('the address stands only in the note to the coworker: it is not taken for typed by the person', { skip }, async () => {
  await wait('w1')
  await r.ok(press('w1'))
  const [j] = await jobs()
  assert.ok(!j!.goal.includes('@'))
  assert.equal(j!.label, 2)
  assert.equal(j!.known, '0')
  const note = standingNote({ standing: j!.standing, mode: null, parentJobId: null })
  assert.match(note, /ravi@build\.example/)
  assert.match(note, /nobody else/)
})

test('two presses at the same moment start one job', { skip }, async () => {
  await wait('w1')
  const both = await Promise.all([press('w1'), press('w1'), press('w1')])
  assert.deepEqual(both.map((x) => x.status), [200, 200, 200])
  assert.equal((await jobs()).length, 1)
})

test('one that broke or was stopped can be asked for again', { skip }, async () => {
  for (const status of ['failed', 'stopped']) {
    await wait(`w-${status}`)
    const a = await r.ok<{ id: string }>(press(`w-${status}`))
    await r.t.q(`UPDATE "CoworkerJob" SET "status" = $2 WHERE "id" = $1`, a.id, status)
    const b = await r.ok<{ id: string; again: boolean }>(press(`w-${status}`))
    assert.ok(b.id !== a.id && !b.again, status)
  }
})

test('not late yet, or answered: no reminder; no longer waited for after the day: still possible', { skip }, async () => {
  await wait('early', { late: false }); await wait('came', { state: 'came' }); await wait('over', { state: 'over' }); await wait('ended', { state: 'stopped' })
  await r.no(press('early'), 409, 'not-late')
  await r.no(press('came'), 409, 'not-late')
  await r.no(press('ended'), 404, 'not-found')
  assert.equal((await jobs()).length, 0)
  await r.ok(press('over'))
})

test('somebody else’s wait is not found, in the firm and outside it; nobody signed in gets nothing', { skip }, async () => {
  await wait('w1')
  for (const u of ['ravi', 'boss', 'zoya'] as const) await r.no(press('w1', u), 404, 'not-found')
  assert.equal((await press('w1', null)).status, 401)
  assert.equal((await r.post('asha', 'awaited', { nudge: 'w1', stop: 'w1' })).status, 400)
  assert.equal((await jobs()).length, 0)
  // The other thing this address does goes on as before.
  await r.ok(r.post('asha', 'awaited', { stop: 'w1' }))
})
