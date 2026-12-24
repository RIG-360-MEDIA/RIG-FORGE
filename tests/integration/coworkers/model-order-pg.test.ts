// Limits, switches, another model, messages and the steps of helpers at the same time, on a real Postgres: everybody locks in one
// order, so the database never has to throw one of two out that wait for each other.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import { prismaCoworkerDb } from '../../../lib/coworkers/db'
import { lockAbove } from '../../../lib/coworkers/job-family'
import { ModelAdmin } from '../../../lib/coworkers/model-admin'
import { ModelChanges } from '../../../lib/coworkers/model-change'
import { MoneyPage } from '../../../lib/coworkers/money-page'
import { NEEDS_MODEL, NEEDS_MONEY } from '../../../lib/coworkers/stand-still'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { keys, skip, type TestDb } from './harness'
import { addModel, asha, boss, modelsWorld, must, ravi } from './models-world'
import { makeWorld } from './world'

let t: TestDb
before(async () => { if (!skip) t = await modelsWorld() })
after(async () => { if (!skip) await t.close() })

const ROUNDS = 40

test('limits, switches, changes of model, messages and helpers at work at once: nobody is thrown out', { skip }, async () => {
  const clashes: string[] = []
  const db = prismaCoworkerDb(t.prisma, { onClash: (e) => clashes.push(String((e as Error).message).slice(-300)) })
  const w = await makeWorld({ ...t, db }, () => 'end')
  const now = (): number => w.s.clock.ms
  const [money, admin, changes] = [new MoneyPage({ db, now }), new ModelAdmin({ db, now }), new ModelChanges({ db, now })]
  await addModel(t, 'atlas', { out: 1_000_000 })
  await addModel(t, 'cheap', { out: 1_000 })
  await addModel(t, 'house', { inside: true })
  must(await money.set(boss, { scope: 'firm', rupees: 1000 }))

  // Two talks of two people. Each has helpers that stand still. The younger talk has the older helper, so whoever goes by age alone gets them crosswise.
  const more = new Date(now() + 86_400_000).toISOString()
  const make = async (who: typeof asha, parent: string | null, age: number): Promise<Awaited<ReturnType<typeof w.job>>> => {
    const j = await w.job('part', { orgId: who.orgId, userId: who.userId })
    await t.q(`UPDATE "CoworkerJob" SET "status" = 'working', "modelId" = 'atlas', "parentJobId" = $2, "maxSteps" = 5000, "deadlineAt" = $3::timestamptz, "createdAt" = $4::timestamptz WHERE "id" = $1`, j.jobId, parent, more, new Date(now() - age * 1000).toISOString())
    return j
  }
  const [first, second] = [await make(asha, null, 90), await make(ravi, null, 80)]
  const kids = [
    { who: ravi, job: await make(ravi, second.jobId, 70) }, { who: asha, job: await make(asha, first.jobId, 60) },
    { who: asha, job: await make(asha, first.jobId, 50) }, { who: ravi, job: await make(ravi, second.jobId, 40) },
  ]

  let going = true
  /** As the runner does at the end of a run: the asking job, the job, the record. */
  const stand = async (id: string, reason: string): Promise<void> => {
    while (going) {
      await db.tx(async (q) => {
        await lockAbove(q, 'firm-a', id)
        await q(`UPDATE "CoworkerJob" SET "status" = 'waiting', "statusReason" = $2 WHERE "organizationId" = 'firm-a' AND "id" = $1`, id, reason)
      })
      await new Promise((r) => setTimeout(r, 3))
    }
  }
  const rounds = async (one: (i: number) => Promise<{ ok: boolean }>): Promise<number> => {
    let n = 0
    for (let i = 0; i < ROUNDS; i++) if (must(await one(i))) n += 1
    return n
  }
  const asking = Promise.all(kids.map((k, i) => stand(k.job.jobId, i % 2 === 0 ? NEEDS_MONEY : NEEDS_MODEL)))
  const asked = (async (): Promise<number> => {
    let n = 0
    // A step of a job: it holds its job while it waits for the money and the record.
    for (; going || n < ROUNDS; n++) await w.door.ask(issueTicket(first, 'model-door', keys, now()), `t${n}`, { messages: [{ role: 'user', text: 'hi' }], maxOutput: 50 })
    return n
  })()
  const done = await Promise.all([
    rounds((i) => money.set(boss, { scope: 'firm', rupees: 1000 + i })),
    rounds((i) => money.set(boss, { scope: 'user', person: 'asha', rupees: 500 + i })),
    rounds((i) => admin.turn(boss, 'cheap', i % 2 === 1)),
    rounds((i) => changes.ask(asha, first.jobId, i % 2 === 0 ? 'cheap' : 'atlas').then((r) => (r.ok || r.why === 'model-not-available' || r.why === 'switched-off' ? { ok: true } : r))),
    rounds((i) => changes.ask(ravi, second.jobId, i % 2 === 0 ? 'house' : 'atlas')),
    rounds((i) => say(db, asha, first.jobId, `message ${i}`, new Date(now()))),
    rounds((i) => say(db, ravi, second.jobId, `message ${i}`, new Date(now()))),
  ]).finally(() => { going = false })
  await asking
  assert.deepEqual(done, done.map(() => ROUNDS))
  assert.ok((await asked) >= ROUNDS)
  assert.deepEqual(clashes, [], 'one order of locks everywhere')
})

test('an answer to somebody who asked for more, while they write: both arrive', { skip }, async () => {
  const clashes: string[] = []
  const db = prismaCoworkerDb(t.prisma, { onClash: (e) => clashes.push(String((e as Error).message).slice(-300)) })
  const w = await makeWorld({ ...t, db }, () => 'end')
  const money = new MoneyPage({ db, now: () => w.s.clock.ms })
  for (let i = 0; i < 15; i++) {
    const j = await w.job(`talk ${i}`)
    await t.q(`UPDATE "CoworkerJob" SET "status" = 'waiting', "statusReason" = $2, "stands" = '{"why":"money","scope":"firm"}'::jsonb, "modelId" = 'atlas' WHERE "id" = $1`, j.jobId, NEEDS_MONEY)
    must(await money.askMore(asha, j.jobId, 'please'))
    const ask = (await money.firm(boss))!.asks.find((a) => a.jobId === j.jobId)!
    const both = await Promise.all([money.answer(boss, ask.id, 5000 + i), say(db, asha, j.jobId, 'Is there more now?', new Date(w.s.clock.ms)), money.answer(boss, ask.id, 5000 + i)])
    assert.equal(both[1].ok, true)
    assert.deepEqual([both[0], both[2]].filter((r) => (r as { ok: boolean }).ok).length, 1, 'only the first answer counts')
    assert.equal((await t.q<{ status: string }>(`SELECT "status" FROM "CoworkerJob" WHERE "id" = $1`, j.jobId))[0]!.status, 'queued')
  }
  assert.deepEqual(clashes, [])
})
