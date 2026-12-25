// The wait for a far database does not count against a job. Everything else does.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { FarLine } from '../../coworkers-lab/exam/far'

test('only the time in which nothing but the database is waited for is taken off', async () => {
  let now = 0
  const far = new FarLine(() => now)
  const ends: Array<() => void> = []
  const wait = (): Promise<void> => new Promise((r) => ends.push(r))
  const [a, b] = [far.database(wait), far.database(wait)]
  now = 10
  assert.equal(far.ms, 10, 'two at once count once')
  ends[0]!(); await a
  now = 15
  const model = far.model(wait)
  now = 100
  assert.equal(far.ms, 15, 'the model was thinking')
  ends[2]!(); await model
  now = 105
  ends[1]!(); await b
  now = 500
  assert.equal(far.ms, 20)
  await assert.rejects(far.database(async () => { now = 503; throw new Error('gone') }))
  now = 900
  assert.equal(far.ms, 23, 'a question that failed has ended too')
})

test('the same question with the same details is counted as asked again until the model speaks', async () => {
  const far = new FarLine()
  const q = far.count((async () => []) as never)
  await q('SELECT  1\n FROM x WHERE a = $1', 5)
  await q('SELECT 1 FROM x WHERE a = $1', 5)
  await q('SELECT 1 FROM x WHERE a = $1', 6)
  await far.model(async () => 'words')
  await q('SELECT 1 FROM x WHERE a = $1', 5)
  assert.deepEqual([far.all.trips, far.all.most], [6, [{ sql: 'SELECT 1 FROM x WHERE a = $1', n: 4, again: 1 }]])
})

test('a question that stands alone waits and counts as well, as one trip', async () => {
  let now = 0
  const far = new FarLine(() => now)
  const rows = await far.alone<{ x: number }>((async () => { now = 7; return [{ x: 1 }] }) as never, 'SELECT 1 AS x', [])
  assert.deepEqual([rows, far.ms, far.all.trips], [[{ x: 1 }], 7, 1])
})
