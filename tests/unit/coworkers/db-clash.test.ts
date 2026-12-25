// Two that wait for each other: the database throws one out. It is done again, whole, a few times, and nothing else is.
import assert from 'node:assert/strict'
import test from 'node:test'

import { isClash, prismaCoworkerDb } from '@/lib/coworkers/db'

const deadlock = Object.assign(new Error('Raw query failed. Code: `40P01`. Message: `deadlock detected`'), { code: 'P2010', meta: { code: '40P01' } })
function played(faults: unknown[]) {
  let runs = 0
  const clashes: unknown[] = []
  const prisma = { $transaction: async (fn: (t: unknown) => Promise<unknown>) => { runs += 1; const r = await fn({ $queryRawUnsafe: async () => [] }); const f = faults.shift(); if (f) throw f; return r } }
  return { db: prismaCoworkerDb(prisma as never, { onClash: (e) => clashes.push(e) }), runs: () => runs, clashes }
}

test('thrown out twice, then it works: the answer of the last time counts', async () => {
  const w = played([deadlock, Object.assign(new Error('conflict'), { code: 'P2034' })])
  let n = 0
  assert.equal(await w.db.tx(async () => ++n), 3)
  assert.deepEqual([w.runs(), w.clashes.length], [3, 2])
})

test('it gives up after three more times, and says why', async () => {
  const w = played([deadlock, deadlock, deadlock, deadlock, deadlock])
  await assert.rejects(w.db.tx(async () => 1), /deadlock detected/)
  assert.equal(w.runs(), 4)
})

test('any other fault is passed on at once', async () => {
  for (const e of [new Error('mine'), Object.assign(new Error('unique'), { code: 'P2010', meta: { code: '23505' } }), Object.assign(new Error('time'), { code: 'P2028' }), null, 'text']) {
    assert.equal(isClash(e), false)
    if (e === null || e === 'text') continue
    const w = played([e])
    await assert.rejects(w.db.tx(async () => 1))
    assert.equal(w.runs(), 1)
  }
})
